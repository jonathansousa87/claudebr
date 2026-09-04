import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createWebServer } from '../dist/web-server.js'
import { MemoryTranslationCache } from '../dist/translation-cache.js'
import { MemoryUserPreferencesStore } from '../dist/user-preferences.js'
import { MemoryWorkflowSessionStore } from '../dist/workflow-sessions.js'

/**
 * E2E REAL de recovery de checkpoint do Antigravity.
 *
 * Prova empiricamente onde vive o estado quebrado do
 * `could not find doneCh for checkpoint` — session-scoped, process-scoped,
 * workspace-scoped ou model-scoped — usando o MESMO caminho de produção
 * (/api/turn com discovery, agent manager e adapter reais), sem fakes.
 *
 * Cenário A: checkpoint failure → discard de sessão → session/new → retry.
 * Cenário B: se A repetir CHECKPOINT_LIFECYCLE_FAILURE → restart do
 *            agy_acp_server → initialize/auth/session/new → retry.
 *
 * Gate: GO somente se um checkpoint failure real for recuperado com
 * comportamento válido; INCONCLUSIVE se o bug intermitente não ocorrer.
 */

const REPORT_PATH = new URL('../docs/antigravity-checkpoint-recovery-real-e2e-20260902.json', import.meta.url)
const MAX_ATTEMPTS = Number(process.env.ANTIGRAVITY_E2E_MAX_ATTEMPTS ?? 6)
const PROBE = process.env.ANTIGRAVITY_E2E_PROBE === '1'

const TURN_TIMEOUT_MS = Number(process.env.ANTIGRAVITY_E2E_TURN_TIMEOUT_MS ?? 240_000)
const DISCOVERY_TIMEOUT_MS = 45_000
const CHECKPOINT_TAG = 'CHECKPOINT_LIFECYCLE_FAILURE'
const DONECH_PATTERN = /could not find doneCh for checkpoint|doneCh/i

function trace(message) {
  process.stderr.write(`[antigravity-checkpoint-recovery-e2e] ${message}\n`)
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function safeText(value, workspace, limit = 1_200) {
  const text = String(value ?? '').split(workspace).join('<workspace>')
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function parseDetails(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value !== 'string') return undefined
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** O ACP serializa o sessionId no payload de cada session/update. */
function eventSessionId(event) {
  const root = parseDetails(event.details)
  return typeof root?.sessionId === 'string' && root.sessionId.trim()
    ? root.sessionId.trim()
    : null
}

function agyPids() {
  const result = spawnSync('pgrep', ['-f', 'agy_acp_server'])
  const stdout = result.stdout?.toString().trim()
  if (!stdout) return []
  return stdout.split('\n').map(part => Number.parseInt(part, 10)).filter(Number.isFinite)
}

function killAgyProcesses() {
  const before = agyPids()
  if (before.length) spawnSync('pkill', ['-f', 'agy_acp_server'])
  return before
}

function disabledDiscovery(issue) {
  return { status: 'unavailable', available: false, authenticated: false, issue, models: [] }
}

function createCodexStub() {
  return {
    probe: async () => ({ available: false, error: 'Codex não participa deste E2E.' }),
    listModels: async () => [],
    startOrResumeThread: async () => 'unused',
    runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    startImplementationThread: async () => 'unused',
    startReviewThread: async () => 'unused',
    runImplementationTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    close: () => undefined,
  }
}

async function openApp(workspace) {
  // Nenhum override de Antigravity: discovery, agent manager e adapter reais.
  const server = createWebServer({
    cwd: workspace,
    translate: false,
    translationCache: new MemoryTranslationCache(),
    workflowStore: new MemoryWorkflowSessionStore(),
    preferencesStore: new MemoryUserPreferencesStore(),
    resolvePermissionMode: async () => 'auto',
    fetchClaudeCatalog: async () => ({ commands: [], models: [] }),
    discoverKiro: async () => disabledDiscovery('kiro-disabled-in-e2e'),
    discoverClaudeCode: async () => disabledDiscovery('claude-disabled-in-e2e'),
    createCodex: createCodexStub,
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('O servidor E2E não abriu uma porta local.')
  return { origin: `http://127.0.0.1:${address.port}`, close: () => new Promise(resolve => server.close(() => resolve())) }
}

async function waitForAntigravity(origin) {
  const deadline = Date.now() + DISCOVERY_TIMEOUT_MS
  while (Date.now() < deadline) {
    const response = await fetch(`${origin}/api/antigravity`)
    const state = await response.json()
    if (state.available && state.authenticated && Array.isArray(state.models) && state.models.length) return state
    await sleep(250)
  }
  throw new Error('O Antigravity autenticado não ficou disponível no tempo limite.')
}

async function postInteraction(origin, event) {
  const details = parseDetails(event.details)
  const expected = details?.policy === 'automatic-human-review:allowlisted-command-sequence'
  const decision = expected
    ? { choice: 'once', reason: 'Aprovação humana controlada do E2E para sequência allowlisted.' }
    : { choice: 'deny', reason: 'Interaction inesperada em modo automático.' }
  const response = await fetch(`${origin}/api/interactions/${encodeURIComponent(String(event.id))}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(decision),
  })
  return { expectedEscalation: expected, choice: decision.choice, responseStatus: response.status }
}

/** Cada tentativa precisa de uma conversa NOVA: sem isso o servidor reusa a
 * conversa corrente (mesmo adapter, mesma sessão ACP, mesmo PID). */
async function newConversation(origin) {
  const response = await fetch(`${origin}/api/sessions/new`, { method: 'POST' })
  return response.status
}

async function collectTurn(origin, body) {
  const response = await fetch(`${origin}/api/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
  })
  if (!response.body) throw new Error(`O Chat não abriu stream NDJSON: HTTP ${response.status}.`)
  const events = []
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    buffer += decoder.decode(chunk.value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line)
      events.push(event)
      if (event.type === 'interaction') await postInteraction(origin, event)
    }
  }
  if (buffer.trim()) events.push(JSON.parse(buffer))
  return { status: response.status, events }
}

let workspace_placeholder = '<workspace>'

function summarizeAttempt(index, { events, pidBefore, pidAfter, logs }) {
  const activities = events.filter(event => event.type === 'activity')
  const sessionIds = [...new Set(activities.map(event => eventSessionId(event)).filter(Boolean))]
  const eventSequence = activities.map(event => ({
    toolName: event.toolName,
    lifecycle: event.lifecycle ?? null,
    doneCh: DONECH_PATTERN.test(String(event.details ?? '')),
  }))
  const progress = events
    .filter(event => event.type === 'consensus' && event.phase === 'implementation_progress')
    .map(event => ({ state: event.state, message: safeText(event.message, workspace_placeholder, 600), evidence: event.evidence ?? null }))
  const failures = events
    .filter(event => event.type === 'provider_failure' || event.type === 'error')
    .map(event => safeText(event.message, workspace_placeholder, 600))
  const statusMessages = events
    .filter(event => event.type === 'status')
    .map(event => safeText(event.text, workspace_placeholder, 300))
  const firstActivity = activities[0]?.toolName ?? null
  const doneChDetected = events.some(event =>
    DONECH_PATTERN.test(String(event.details ?? ''))
    || DONECH_PATTERN.test(String(event.message ?? ''))
    || DONECH_PATTERN.test(String(event.text ?? '')))
    || logs.some(log => DONECH_PATTERN.test(log))
  const checkpointClassified = progress.some(item => String(item.message ?? '').includes(CHECKPOINT_TAG))
  const resumedSameSession = progress.some(item => /Retomando a mesma sessão/.test(String(item.message ?? '')))
  const failure = events.find(event => event.type === 'provider_failure')
  return {
    attemptId: index,
    taskId: `checkpoint-recovery-${index}`,
    model: failure?.modelId ?? null,
    pidBefore,
    pidAfter,
    pidsChanged: JSON.stringify(pidBefore) !== JSON.stringify(pidAfter),
    sessionIds,
    firstActivity,
    eventSequence,
    progress,
    statusMessages,
    failures,
    doneChDetected,
    checkpointClassified,
    resumedSameSession,
    done: events.some(event => event.type === 'done'),
    providerFailure: events.some(event => event.type === 'provider_failure'),
    adapterLogLines: logs.length,
    contextSource: 'persisted platform state (chat prompt is self-contained; no session resume)',
    timestamp: new Date().toISOString(),
  }
}

async function fileVerified(workspace, name, content) {
  try {
    return (await readFile(join(workspace, name), 'utf8')) === content
  } catch {
    return false
  }
}

async function main() {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-checkpoint-recovery-'))
  workspace_placeholder = workspace
  const report = {
    observedAt: new Date().toISOString().slice(0, 10),
    scenario: 'Checkpoint recovery real: session-scoped vs process-scoped vs model-scoped',
    runtime: { agent: 'Antigravity ACP', authentication: 'oauth-personal', version: null, workspace: '<workspace>' },
    discovery: null,
    attempts: [],
    recoveryLevelAResult: null,
    recoveryLevelBResult: null,
    checkpointFailureCount: 0,
    conclusion: null,
    recommendedFix: null,
    gate: 'INCONCLUSIVE',
    evidence: { adapterLogs: [], assertions: [] },
  }
  let app
  const collectedLogs = []
  const originalWrite = process.stderr.write.bind(process.stderr)
  process.stderr.write = (chunk, ...args) => {
    const text = typeof chunk === 'string' ? chunk : chunk.toString()
    if (text.includes('[Antigravity]')) collectedLogs.push(text.trim())
    return originalWrite(chunk, ...args)
  }

  const assert = (condition, label) => {
    report.evidence.assertions.push({ label, passed: Boolean(condition) })
    return Boolean(condition)
  }

  try {
    await writeFile(join(workspace, 'README.md'), 'Workspace do E2E real de checkpoint recovery.\n')
    app = await openApp(workspace)
    const discovered = await waitForAntigravity(app.origin)
    report.discovery = {
      version: discovered.version ?? null,
      models: Array.isArray(discovered.models) ? discovered.models.map(model => model.id) : [],
    }
    report.runtime.version = discovered.version ?? null
    const currentModel = discovered.models.find(model => /medium/i.test(model.id)) ?? discovered.models[0]
    const alternativeModel = discovered.models.find(model => model.id !== currentModel.id && /(?:high|pro)/i.test(model.id)) ?? null
    trace(`model=${currentModel.id} fallback=${alternativeModel?.id ?? 'NONE'}`)

    let previousSessionId = null
    let previousConversationId = null
    let sawCheckpointFailure = false
    let recoveredAfterFailure = false
    let lastFailureAttempt = null
    let processRestartUsed = false

    for (let attemptIndex = 1; attemptIndex <= MAX_ATTEMPTS; attemptIndex += 1) {
      await newConversation(app.origin)
      const pidBefore = agyPids()
      const logStart = collectedLogs.length
      trace(`attempt #${attemptIndex} pid=${JSON.stringify(pidBefore)}`)
      let result
      try {
        result = await collectTurn(app.origin, {
          prompt: `Crie o arquivo checkpoint-recovery-${attemptIndex}.txt exatamente com o conteúdo CHECKPOINT_RECOVERY_OK${attemptIndex} e verifique lendo o arquivo antes de encerrar.`,
          mode: 'chat',
          providerId: 'antigravity',
          modelId: currentModel.id,
          permissionMode: 'auto',
        })
      } catch (error) {
        report.attempts.push({
          attemptId: attemptIndex,
          error: safeText(error?.message ?? error, workspace),
          pidBefore,
          pidAfter: agyPids(),
          timestamp: new Date().toISOString(),
        })
        break
      }
      const pidAfter = agyPids()
      const logs = collectedLogs.slice(logStart)
      const summary = summarizeAttempt(attemptIndex, { events: result.events, pidBefore, pidAfter, logs })
      const fileOk = await fileVerified(workspace, `checkpoint-recovery-${attemptIndex}.txt`, `CHECKPOINT_RECOVERY_OK${attemptIndex}\n`)
      summary.fileVerified = fileOk
      summary.newSessionId = summary.sessionIds.at(-1) ?? null
      if (summary.conversationId && previousConversationId) {
        summary.conversationChanged = summary.conversationId !== previousConversationId
        assert(summary.conversationChanged, `attempt #${attemptIndex}: conversa nova criada (contexto isolado por tentativa)`)
      }
      previousConversationId = summary.conversationId ?? previousConversationId
      if (previousSessionId && summary.newSessionId) {
        summary.sessionChangedSincePreviousAttempt = summary.newSessionId !== previousSessionId
      }
      previousSessionId = summary.newSessionId ?? previousSessionId
      const doneEvent = result.events.find(event => event.type === 'done')
      summary.conversationId = doneEvent?.conversationId ?? null
      report.attempts.push(summary)
      trace(`attempt #${attemptIndex}: doneCh=${summary.doneChDetected} classified=${summary.checkpointClassified} done=${summary.done} file=${fileOk}`)

      if (summary.doneChDetected || summary.checkpointClassified) {
        sawCheckpointFailure = true
        report.checkpointFailureCount += 1
        lastFailureAttempt = summary
        if (summary.sessionIds.length > 1) {
          const changed = summary.sessionIds[0] !== summary.sessionIds.at(-1)
          assert(changed, `attempt #${attemptIndex}: sessionId mudou após recovery (oldSessionId !== newSessionId)`)
        }
        assert(
          !summary.progress.some(item => /turno terminou sem evidência/.test(String(item.message ?? ''))) || summary.checkpointClassified,
          `attempt #${attemptIndex}: CHECKPOINT_LIFECYCLE_FAILURE preservado como motivo primário`,
        )
        if (summary.done && fileOk) {
          recoveredAfterFailure = true
          report.recoveryLevelAResult = {
            level: 'session recovery + model fallback (platform automatic)',
            sessionIdChanged: summary.sessionIds.length > 1 && summary.sessionIds[0] !== summary.sessionIds.at(-1),
            pidChanged: summary.pidsChanged,
            model: currentModel.id,
            selectedFallback: alternativeModel?.id ?? 'NONE',
            fallbackReason: alternativeModel ? 'modelo alternativo disponível no discovery' : 'nenhum modelo alternativo anunciado',
            result: 'valid behavior after recovery',
          }
          break
        }
        if (!processRestartUsed) {
          processRestartUsed = true
          const killed = killAgyProcesses()
          await sleep(2_000)
          const pidSurvivors = agyPids()
          trace(`runtime restart: killed=${JSON.stringify(killed)} survivors=${JSON.stringify(pidSurvivors)}`)
          const restartPidBefore = agyPids()
          const restartLogStart = collectedLogs.length
          const restart = await collectTurn(app.origin, {
            prompt: `Responda somente RESTART_OK${attemptIndex}.`,
            mode: 'chat',
            providerId: 'antigravity',
            modelId: currentModel.id,
            permissionMode: 'auto',
          })
          const restartSummary = summarizeAttempt(`${attemptIndex}-B`, {
            events: restart.events,
            pidBefore: restartPidBefore,
            pidAfter: agyPids(),
            logs: collectedLogs.slice(restartLogStart),
          })
          restartSummary.processRestart = { killed, survivors: pidSurvivors }
          report.recoveryLevelBResult = {
            level: 'runtime restart (terminate agy_acp_server + reinitialize + reauth + session/new)',
            newPid: restartSummary.pidAfter,
            pidChangedFromFailure: JSON.stringify(lastFailureAttempt?.pidAfter ?? []) !== JSON.stringify(restartSummary.pidAfter),
            newSessionId: restartSummary.newSessionId,
            model: currentModel.id,
            doneChAfterRestart: restartSummary.doneChDetected,
            done: restartSummary.done,
            result: restartSummary.done && !restartSummary.doneChDetected ? 'valid behavior after restart' : 'failed again',
            contextSource: restartSummary.contextSource,
          }
          if (restartSummary.done && !restartSummary.doneChDetected) {
            recoveredAfterFailure = true
            assert(
              !lastFailureAttempt?.newSessionId || restartSummary.newSessionId !== lastFailureAttempt.newSessionId,
              'após restart do runtime, sessionId é novo',
            )
            break
          }
        }
      }
      if (sawCheckpointFailure && recoveredAfterFailure) break
      await sleep(1_000)
    }
    const healthyAttempts = report.attempts.filter(attempt => attempt.done && !attempt.doneChDetected && !attempt.checkpointClassified)
    const failureAttempts = report.attempts.filter(attempt => attempt.doneChDetected || attempt.checkpointClassified)
    if (!sawCheckpointFailure) {
      report.conclusion = {
        bugReproduced: false,
        scope: 'inconclusivo — o erro intermitente não ocorreu nas tentativas reais executadas',
        healthyAttempts: healthyAttempts.length,
        totalAttempts: report.attempts.length,
        note: 'O bug é intermitente no runtime. Rode novamente com ANTIGRAVITY_E2E_MAX_ATTEMPTS maior para tentar reproduzir.',
      }
      report.gate = 'INCONCLUSIVE'
    } else {
      const levelA = report.recoveryLevelAResult
      const levelB = report.recoveryLevelBResult
      report.conclusion = {
        bugReproduced: true,
        checkpointFailureCount: report.checkpointFailureCount,
        failureSessionIds: failureAttempts.map(attempt => attempt.sessionIds.at(-1) ?? null),
        failurePids: failureAttempts.map(attempt => attempt.pidAfter ?? null),
        failureModels: [...new Set(failureAttempts.map(attempt => attempt.model ?? currentModel.id))],
        scope: recoveredAfterFailure
          ? (levelB?.result === 'valid behavior after restart'
            ? 'process-scoped: somente restart do agy_acp_server recuperou'
            : (levelA?.sessionIdChanged ? 'session-scoped: nova sessão recuperou' : 'inconclusivo entre sessão e processo'))
          : 'não recuperado: o erro sobreviveu à troca de sessão e ao restart do processo',
        sameSessionReusedByPlatform: failureAttempts.some(attempt => attempt.resumedSameSession),
        survivedModelChange: Boolean(levelA?.selectedFallback && levelA.selectedFallback !== 'NONE' && levelA.result !== 'valid behavior after recovery'),
        survivedSessionChange: failureAttempts.length > 1
          || (levelB?.result === 'failed again' && Boolean(levelB.newSessionId)),
        survivedProcessRestart: levelB?.result === 'failed again',
      }
      if (recoveredAfterFailure) {
        report.gate = levelB?.result === 'valid behavior after restart'
          ? 'GO WITH LIMITATIONS — recovery requer restart do runtime'
          : 'GO — recovery por sessão/modelo produz comportamento válido'
      } else {
        report.gate = 'NO-GO — nem restart do runtime recuperou de forma confiável'
      }
      report.recommendedFix = levelB?.result === 'valid behavior after restart'
        ? 'CHECKPOINT_LIFECYCLE_FAILURE → runtime hard reset (fechar adapter, encerrar agy_acp_server, reinitialize, reauth, session/new) antes do retry; manter fallback de modelo.'
        : levelA?.sessionIdChanged
          ? 'Manter o comportamento atual: descarte de sessão + fallback de modelo é suficiente.'
          : 'Classificar como provider/runtime failure e encaminhar para WAITING_HUMAN sem retries infinitos.'
    }
    report.evidence.adapterLogs = collectedLogs.slice(-200).map(log => safeText(log, workspace, 500))
  } catch (error) {
    report.error = safeText(error?.message ?? error, workspace, 1_500)
    report.gate = report.gate === 'INCONCLUSIVE' ? 'ERROR — E2E não completou' : report.gate
  } finally {
    if (app) await app.close().catch(() => undefined)
    await rm(workspace, { recursive: true, force: true })
    process.stderr.write = originalWrite
    await writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify(report, null, 2))
  if (report.gate.startsWith('NO-GO') || report.gate.startsWith('ERROR')) process.exitCode = 1
  else if (report.gate.startsWith('GO WITH LIMITATIONS') || report.gate.startsWith('INCONCLUSIVE')) process.exitCode = 2
}

await main()





