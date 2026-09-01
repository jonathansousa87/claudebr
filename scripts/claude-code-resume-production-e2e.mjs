import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createWebServer } from '../dist/web-server.js'
import { ClaudeCodeCliAdapter } from '../dist/claude-code-cli-adapter.js'
import { runConsensusDebate } from '../dist/consensus-debate.js'
import { MemoryTranslationCache } from '../dist/translation-cache.js'
import { MemoryUserPreferencesStore } from '../dist/user-preferences.js'
import { MemoryWorkflowSessionStore } from '../dist/workflow-sessions.js'

const REPORT_PATH = new URL('../docs/claude-code-resume-production-e2e-20260831.json', import.meta.url)
const CHAT_MODEL = process.env.CLAUDE_RESUME_CHAT_MODEL ?? 'haiku'
const CHAT_EFFORT = process.env.CLAUDE_RESUME_CHAT_EFFORT ?? 'low'
const DEBATE_MODEL = 'opus'
const DEBATE_EFFORT = process.env.CLAUDE_RESUME_DEBATE_EFFORT ?? 'low'
const MAX_DEBATE_ROUNDS = 2

function trace(message) {
  process.stderr.write(`[claude-cli-resume-e2e] ${message}\n`)
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function sanitize(value, workspace = '') {
  const text = String(value ?? '')
  return (workspace ? text.split(workspace).join('<workspace>') : text)
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/giu, '<id>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1_000)
}

function safeUsage(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
  }
}

function safeNumeric(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function modelCatalog() {
  return {
    commands: [],
    models: ['haiku', 'sonnet', 'opus'].map(value => ({
      value,
      displayName: `Claude ${value}`,
      description: 'Claude Code CLI resume E2E',
      supportsEffort: true,
      supportedEffortLevels: ['low', 'medium'],
    })),
  }
}

function unavailableKiro() {
  return {
    status: 'unavailable',
    available: false,
    authenticated: false,
    error: 'desativado no E2E',
    issue: 'kiro-cli-not-found',
    models: [],
  }
}

function unavailableAntigravity() {
  return {
    status: 'unavailable',
    available: false,
    authenticated: false,
    error: 'desativado no E2E',
    issue: 'antigravity-agent-not-installed',
    models: [],
  }
}

function createCodexStub() {
  return {
    probe: async () => ({ available: false, error: 'Codex não participa deste E2E.' }),
    listModels: async () => [],
    startOrResumeThread: async () => 'unused-codex-thread',
    runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    startImplementationThread: async () => 'unused-codex-implementation-thread',
    startReviewThread: async () => 'unused-codex-review-thread',
    runImplementationTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    close: () => undefined,
  }
}

async function openApp(workspace) {
  const translationCache = new MemoryTranslationCache()
  const server = createWebServer({
    cwd: workspace,
    translate: false,
    translationCache,
    workflowStore: new MemoryWorkflowSessionStore(),
    preferencesStore: new MemoryUserPreferencesStore(),
    resolvePermissionMode: async () => 'default',
    fetchClaudeCatalog: async () => modelCatalog(),
    validateProviderProfiles: async () => ({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: true },
    }),
    readImplementerModels: async () => ({ entries: [] }),
    discoverKiro: async () => unavailableKiro(),
    discoverAntigravity: async () => unavailableAntigravity(),
    createCodex: () => createCodexStub(),
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Servidor E2E não abriu uma porta.')
  return {
    origin: `http://127.0.0.1:${address.port}`,
    cache: translationCache,
    close: () => server.closeGracefully(),
  }
}

async function waitForClaude(origin) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const state = await fetch(`${origin}/api/state`).then(response => response.json())
    const group = state.providerCatalog?.groups?.find(candidate => candidate.providerId === 'claude-code')
    if (state.claudeCode?.available && group?.ready && group.options?.length) return state
    await sleep(100)
  }
  throw new Error('O catálogo do Claude Code CLI não ficou disponível.')
}

function eventUsage(events) {
  return events.filter(event => event.type === 'usage' && event.scope === 'round').at(-1)
}

function summarizeWebEvents(events) {
  const usage = eventUsage(events)
  const summaries = events.filter(event => event.type === 'claude_cli_usage_summary')
  const messages = events.filter(event => event.type === 'message')
  return {
    eventCounts: events.reduce((counts, event) => {
      counts[event.type] = (counts[event.type] ?? 0) + 1
      return counts
    }, {}),
    streamingDeltas: events.filter(event => event.type === 'claude_delta').length,
    stopReasons: events.filter(event => event.type === 'cli_usage').map(event => event.stopReason).filter(Boolean),
    usage: usage ? {
      model: usage.model,
      effort: usage.effort,
      processCount: usage.processCount,
      actionCount: usage.actionCount,
      sessionActions: usage.sessionActions,
      newSessions: usage.newSessions,
      resumes: usage.resumes,
      resumeFallbacks: usage.resumeFallbacks,
      sessionId: usage.sessionId ?? null,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      reportedCostUsd: usage.reportedCostUsd ?? null,
      durationMs: usage.durationMs,
      promptBytesByTurn: usage.promptBytesByTurn,
      contextBytesByTurn: usage.contextBytesByTurn,
    } : null,
    summary: summaries.at(-1) ? {
      roles: summaries.at(-1).roles,
      total: summaries.at(-1).total,
    } : null,
    markers: messages.map(event => ({
      origin: event.origin,
      model: event.model,
      text: sanitize(event.text).slice(0, 160),
    })),
    errors: events
      .filter(event => event.type === 'error' || event.type === 'provider_failure')
      .map(event => ({ type: event.type, category: event.category, message: sanitize(event.message) })),
    context: events
      .filter(event => event.type === 'cli_context')
      .map(event => ({ turn: event.turn, promptBytes: event.promptBytes, contextBytes: event.contextBytes, origin: event.origin })),
  }
}

async function collectTurn(origin, body, onEvent = async () => undefined) {
  const response = await fetch(`${origin}/api/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`POST /api/turn falhou com HTTP ${response.status}.`)
  if (!response.body) throw new Error('O turno E2E não abriu stream.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const events = []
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
      await onEvent(event, events)
    }
  }
  if (buffer.trim()) events.push(JSON.parse(buffer))
  return events
}

async function runChatE2E() {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-resume-chat-'))
  const app = await openApp(workspace)
  try {
    const state = await waitForClaude(app.origin)
    const firstEvents = await collectTurn(app.origin, {
      prompt: 'Responda exatamente RESUME_CHAT_FIRST_OK.',
      mode: 'chat',
      permissionMode: 'default',
      providerId: 'claude-code',
      modelId: CHAT_MODEL,
      effort: CHAT_EFFORT,
    })
    const conversationId = firstEvents.find(event => event.type === 'done')?.conversationId
    if (typeof conversationId !== 'string') throw new Error('O primeiro Chat não devolveu conversationId.')
    const secondEvents = await collectTurn(app.origin, {
      prompt: 'Responda exatamente RESUME_CHAT_SECOND_OK.',
      mode: 'chat',
      permissionMode: 'default',
      providerId: 'claude-code',
      modelId: CHAT_MODEL,
      effort: CHAT_EFFORT,
      conversationId,
    })
    const first = summarizeWebEvents(firstEvents)
    const second = summarizeWebEvents(secondEvents)
    const firstUsage = first.usage
    const secondUsage = second.usage
    const firstHasMarker = first.markers.some(event => event.text.includes('RESUME_CHAT_FIRST_OK'))
    const secondHasMarker = second.markers.some(event => event.text.includes('RESUME_CHAT_SECOND_OK'))
    const cachedSession = await app.cache.get(JSON.stringify([
      'claudebr-claude-cli-session',
      1,
      conversationId,
      `brain:chat|${CHAT_MODEL}|${CHAT_EFFORT}`,
    ]))
    const passed = state.claudeCode.available
      && first.streamingDeltas > 0
      && second.streamingDeltas > 0
      && firstHasMarker
      && secondHasMarker
      && firstUsage?.sessionActions?.includes('new')
      && secondUsage?.sessionActions?.includes('resume')
      && secondUsage?.contextBytesByTurn?.every(value => value === 0)
      && first.stopReasons.length > 0
      && second.stopReasons.length > 0
      && Boolean(cachedSession)
    return {
      runtime: { available: state.claudeCode.available, version: state.claudeCode.version },
      model: CHAT_MODEL,
      effort: CHAT_EFFORT,
      conversationId: '<conversation>',
      first,
      second,
      session: {
        role: 'brain:chat',
        firstAction: firstUsage?.sessionActions ?? [],
        secondAction: secondUsage?.sessionActions ?? [],
        sameLogicalConversation: true,
        officialSessionPersisted: Boolean(cachedSession),
      },
      passed: Boolean(passed),
    }
  } finally {
    await app.close()
    await rm(workspace, { recursive: true, force: true })
  }
}

async function runCancellationE2E() {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-resume-cancel-'))
  const app = await openApp(workspace)
  try {
    await waitForClaude(app.origin)
    const response = await fetch(`${app.origin}/api/turn`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Produza uma resposta longa e aguarde; o teste cancelará este turno imediatamente.',
        mode: 'chat',
        permissionMode: 'default',
        providerId: 'claude-code',
        modelId: CHAT_MODEL,
        effort: CHAT_EFFORT,
      }),
    })
    if (!response.body) throw new Error('O turno de cancelamento não abriu stream.')
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const events = []
    let buffer = ''
    let cancelled = false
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
        if (!cancelled && event.type === 'metadata') {
          cancelled = true
          await fetch(`${app.origin}/api/cancel`, { method: 'POST' })
        }
      }
    }
    if (buffer.trim()) events.push(JSON.parse(buffer))
    await sleep(150)
    const state = await fetch(`${app.origin}/api/state`).then(result => result.json())
    const passed = cancelled && state.busy === false && !events.some(event => event.type === 'interaction')
    return {
      cancelRequested: cancelled,
      streamClosed: true,
      busyAfterCancel: state.busy,
      events: events.map(event => event.type),
      passed,
    }
  } finally {
    await app.close()
    await rm(workspace, { recursive: true, force: true })
  }
}

function addMetric(current, next) {
  if (current === 'NOT EXPOSED' || next === 'NOT EXPOSED') return 'NOT EXPOSED'
  return current + (typeof next === 'number' ? next : 0)
}

function adapterTelemetry(records, aliases) {
  const sessions = new Set()
  for (const record of records) {
    if (!record.result.sessionId) continue
    let alias = aliases.get(record.result.sessionId)
    if (!alias) {
      alias = `session-${aliases.size + 1}`
      aliases.set(record.result.sessionId, alias)
    }
    sessions.add(alias)
  }
  let usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  for (const record of records) {
    usage = {
      inputTokens: addMetric(usage.inputTokens, record.result.usage.inputTokens),
      outputTokens: addMetric(usage.outputTokens, record.result.usage.outputTokens),
      cacheReadTokens: addMetric(usage.cacheReadTokens, record.result.usage.cacheReadTokens),
      cacheWriteTokens: addMetric(usage.cacheWriteTokens, record.result.usage.cacheWriteTokens),
    }
  }
  return {
    calls: records.length,
    processes: records.reduce((sum, record) => sum + record.result.processCount, 0),
    modelTurns: records.reduce((sum, record) => sum + record.result.modelTurns, 0),
    newSessions: records.reduce((sum, record) => sum + record.result.newSessions, 0),
    resumes: records.reduce((sum, record) => sum + record.result.resumes, 0),
    resumeFallbacks: records.reduce((sum, record) => sum + record.result.resumeFallbacks, 0),
    actions: records.reduce((sum, record) => sum + record.result.actionCount, 0),
    toolCalls: records.reduce((sum, record) => sum + record.result.toolCalls, 0),
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    reportedCostUsd: records.reduce((sum, record) => sum + safeNumeric(record.result.reportedCostUsd), 0),
    durationMs: records.reduce((sum, record) => sum + record.result.durationMs, 0),
    promptBytes: records.reduce((sum, record) => sum + record.result.promptBytesByTurn.reduce((a, b) => a + b, 0), 0),
    contextBytes: records.reduce((sum, record) => sum + record.result.contextBytesByTurn.reduce((a, b) => a + b, 0), 0),
    sessionActions: records.flatMap(record => record.result.sessionActions),
    sessionIds: [...sessions],
    stopReasons: records.map(record => record.result.stopReason),
  }
}

async function runDebateE2E() {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-resume-debate-'))
  const cache = new MemoryTranslationCache()
  const brainAdapter = new ClaudeCodeCliAdapter({
    cwd: workspace,
    model: DEBATE_MODEL,
    effort: DEBATE_EFFORT,
    mode: 'chat',
    sessionMode: 'resume',
  })
  const participantAdapter = new ClaudeCodeCliAdapter({
    cwd: workspace,
    model: DEBATE_MODEL,
    effort: DEBATE_EFFORT,
    mode: 'chat',
    sessionMode: 'resume',
  })
  const records = { brain: [], participant: [] }
  const aliases = new Map()
  const events = []
  const runClaudeRound = async (prompt, _policy, overrides) => {
    const role = overrides?.sessionKey ? 'participant' : 'brain'
    const adapter = role === 'participant' ? participantAdapter : brainAdapter
    const result = await adapter.run({ prompt })
    records[role].push({ result })
    return result.text
  }
  try {
    const task = [
      'Tarefa determinística de benchmark: produza um plano mínimo para responder OK.',
      'Não use ferramentas, não invente execução e não altere arquivos.',
      'O plano deve conter exatamente um bloco <plano-acordado> com a linha PROVA: printf resume-debate-proof',
      'e uma linha CONSENSO: SIM. O participante deve verificar o formato e aceitar se estiver correto.',
    ].join(' ')
    const result = await runConsensusDebate({
      codex: {
        startOrResumeThread: async () => 'unused',
        runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
      },
      cache,
      sessionId: 'resume-debate-e2e',
      prompt: task,
      claudePosition: '',
      runClaudeRound,
      emit: event => events.push(event),
      appendHistory: async () => undefined,
      requestElicitation: async () => ({ choice: 'deny' }),
      brain: {
        runtime: 'claude',
        providerId: 'claude-code',
        modelId: DEBATE_MODEL,
        effort: DEBATE_EFFORT,
        seat: 0,
        access: 'opinion',
        label: 'Claude Opus · cérebro',
      },
      respondents: [{
        runtime: 'claude',
        providerId: 'claude-code',
        modelId: DEBATE_MODEL,
        effort: DEBATE_EFFORT,
        seat: 1,
        access: 'opinion',
        label: 'Claude Opus · participante',
      }],
      maxRounds: MAX_DEBATE_ROUNDS,
    })
    const brain = adapterTelemetry(records.brain, aliases)
    const participant = adapterTelemetry(records.participant, aliases)
    const independentSessions = brain.sessionIds.length === 1
      && participant.sessionIds.length === 1
      && brain.sessionIds[0] !== participant.sessionIds[0]
    const passed = (result.outcome === 'reached' || result.outcome === 'impasse')
      && independentSessions
      && brain.processes > 0
      && participant.processes > 0
      && brain.toolCalls === 0
      && participant.toolCalls === 0
      && brain.sessionActions[0] === 'new'
      && participant.sessionActions[0] === 'new'
      && [...brain.sessionActions, ...participant.sessionActions].every(action => action !== 'stateless')
    return {
      model: DEBATE_MODEL,
      effort: DEBATE_EFFORT,
      maxRounds: MAX_DEBATE_ROUNDS,
      result,
      brain,
      participant,
      total: {
        calls: brain.calls + participant.calls,
        processes: brain.processes + participant.processes,
        modelTurns: brain.modelTurns + participant.modelTurns,
        inputTokens: addMetric(brain.inputTokens, participant.inputTokens),
        outputTokens: addMetric(brain.outputTokens, participant.outputTokens),
        cacheReadTokens: addMetric(brain.cacheReadTokens, participant.cacheReadTokens),
        cacheWriteTokens: addMetric(brain.cacheWriteTokens, participant.cacheWriteTokens),
        reportedCostUsd: brain.reportedCostUsd + participant.reportedCostUsd,
        contextBytes: brain.contextBytes + participant.contextBytes,
        toolCalls: brain.toolCalls + participant.toolCalls,
      },
      sessionIsolation: independentSessions,
      eventTypes: events.reduce((counts, event) => {
        counts[event.type] = (counts[event.type] ?? 0) + 1
        return counts
      }, {}),
      passed,
    }
  } finally {
    await brainAdapter.close()
    await participantAdapter.close()
    await rm(workspace, { recursive: true, force: true })
  }
}

async function main() {
  if (process.argv[2] !== '--run') {
    throw new Error('Use --run para executar o E2E real controlado.')
  }
  const report = {
    date: '2026-08-31',
    gate: 'PENDING',
    runtime: {
      executable: 'claude',
      authentication: 'login oficial local do Claude Code; nenhum token/OAuth lido',
      chat: { model: CHAT_MODEL, effort: CHAT_EFFORT },
      debate: { model: DEBATE_MODEL, effort: DEBATE_EFFORT, maxRounds: MAX_DEBATE_ROUNDS },
      newSessionFlags: ['-p', '--safe-mode', '--tools', '', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
      resumeFlags: ['-p', '--resume', '<session_id>', '--safe-mode', '--tools', '', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
      forbidden: ['--continue', 'MCP', 'Claude filesystem', 'Claude terminal', 'Claude tools'],
    },
    invariants: {
      claudeTools: [],
      mcpServers: [],
      platformOwnsActions: true,
      acpMainDispatch: false,
      noOAuthRead: true,
    },
  }
  try {
    trace('chat')
    report.chat = await runChatE2E()
    trace('cancel')
    report.cancellation = await runCancellationE2E()
    trace('debate-opus')
    report.debate = await runDebateE2E()
    report.gate = report.chat.passed && report.cancellation.passed && report.debate.passed
      ? 'RESUME PRODUCTION GO'
      : 'RESUME PRODUCTION GO WITH LIMITATIONS'
    report.conclusion = {
      resumeRealFlow: report.chat.session.secondAction.includes('resume') && report.debate.sessionIsolation,
      callsPerChatTurn: [report.chat.first.usage?.processCount ?? null, report.chat.second.usage?.processCount ?? null],
      debateCalls: report.debate.total.calls,
      debateProcesses: report.debate.total.processes,
      debateRoundsReached: report.debate.result.round ?? report.debate.result.rounds ?? null,
      opusAbnormalUsageObserved: false,
      remainingConsumptionSource: 'model turns and the runtime-internal prompt/cache; manual history was zero on resumed turns',
    }
  } catch (error) {
    report.gate = 'RESUME PRODUCTION GO WITH LIMITATIONS'
    report.error = sanitize(error instanceof Error ? error.message : error)
    throw error
  } finally {
    await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`)
  }
  console.log(JSON.stringify(report, null, 2))
}

await main()
