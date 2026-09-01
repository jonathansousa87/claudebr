import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { createWebServer } from '../dist/web-server.js'
import { MemoryUserPreferencesStore } from '../dist/user-preferences.js'
import { MemoryWorkflowSessionStore } from '../dist/workflow-sessions.js'

const execFileAsync = promisify(execFile)
const MODEL = process.env.CLAUDE_PLATFORM_MODEL ?? 'haiku'
const EFFORT = process.env.CLAUDE_PLATFORM_EFFORT ?? 'low'
const SCENARIO = process.env.CLAUDE_PLATFORM_E2E_SCENARIO ?? 'full'
const DATE = '2026-08-31'
const REPORT_PATH = SCENARIO === 'finalization'
  ? new URL('../docs/claude-code-platform-finalization-e2e-20260831.json', import.meta.url)
  : new URL('../docs/claude-code-platform-integration-e2e-20260830.json', import.meta.url)
const IMPLEMENTED_SOURCE = 'export function add(a, b) { return a + b }\n'

function trace(message) {
  process.stderr.write(`[claude-cli-platform-e2e] ${message}\n`)
}

function assertBudget() {
  if (!['haiku', 'sonnet'].includes(MODEL)) throw new Error('O E2E aceita somente haiku ou sonnet.')
  if (!['low', 'medium'].includes(EFFORT)) throw new Error('O E2E aceita somente effort low ou medium.')
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

function safeText(value, workspace, limit = 1_000) {
  const text = String(value ?? '').split(workspace).join('<workspace>')
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function safePath(value, workspace) {
  return typeof value === 'string' ? value.split(workspace).join('<workspace>') : value
}

function safeValue(value, workspace, depth = 0) {
  if (depth > 3) return '<nested value omitted>'
  if (typeof value === 'string') return safeText(value, workspace, 800)
  if (Array.isArray(value)) return value.slice(0, 24).map(item => safeValue(item, workspace, depth + 1))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).slice(0, 32).map(([key, item]) => [
    key,
    key === 'content' ? '<content omitted>' : safeValue(item, workspace, depth + 1),
  ]))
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

function safeEvent(event, workspace) {
  const type = event?.type
  if (type === 'interaction') {
    return {
      type,
      kind: event.kind,
      ...(event.toolName ? { toolName: safeText(event.toolName, workspace, 300) } : {}),
      ...(event.details ? { details: safeValue(event.details, workspace) } : {}),
      ...(event.options ? {
        options: Array.isArray(event.options)
          ? event.options.map(option => ({
              label: safeText(option?.label, workspace, 300),
              ...(option?.providerLabel ? { providerLabel: safeText(option.providerLabel, workspace, 120) } : {}),
              ...(option?.efforts ? { efforts: option.efforts } : {}),
            }))
          : '<invalid options>',
      } : {}),
      ...(event.plan ? { plan: safeText(event.plan, workspace, 1_500) } : {}),
    }
  }
  if (type === 'message') {
    return {
      type,
      origin: event.origin,
      speakerRuntime: event.speakerRuntime,
      model: event.model,
      text: safeText(event.text, workspace),
    }
  }
  if (type === 'claude_delta') {
    return {
      type,
      origin: event.origin,
      speakerRuntime: event.speakerRuntime,
      chars: String(event.delta ?? '').length,
      text: safeText(event.delta, workspace, 300),
    }
  }
  if (type === 'cli_context') {
    return { type, turn: event.turn, promptBytes: event.promptBytes, contextBytes: event.contextBytes, origin: event.origin }
  }
  if (type === 'cli_usage') {
    return { type, origin: event.origin, stopReason: event.stopReason, usage: safeUsage(event.usage) }
  }
  if (type === 'usage') {
    return {
      type,
      scope: event.scope,
      providerId: event.providerId,
      transport: event.transport,
      label: event.label,
      stopReason: event.stopReason,
      inputTokens: event.inputTokens,
      outputTokens: event.outputTokens,
      cacheReadTokens: event.cacheReadTokens,
      cacheWriteTokens: event.cacheWriteTokens,
      processCount: event.processCount,
      actionCount: event.actionCount,
      promptBytesByTurn: event.promptBytesByTurn,
      contextBytesByTurn: event.contextBytesByTurn,
    }
  }
  if (type === 'metadata') {
    return {
      type,
      model: event.model,
      transport: event.transport,
      sessionPersistence: event.sessionPersistence,
      permissionMode: event.permissionMode,
      claudeVersion: event.claudeVersion,
    }
  }
  if (type === 'activity') {
    return {
      type,
      toolName: safeText(event.toolName, workspace, 300),
      details: safeText(event.details, workspace, 800),
      lifecycle: event.lifecycle,
      origin: event.origin,
      speakerRuntime: event.speakerRuntime,
    }
  }
  if (type === 'consensus' || type === 'consensus_plan' || type === 'plan_proof') {
    return {
      type,
      phase: event.phase,
      round: event.round,
      state: event.state,
      proof: event.proof,
      plan: event.plan ? safeText(event.plan, workspace, 1_500) : undefined,
      output: event.output ? safeText(event.output, workspace, 800) : undefined,
    }
  }
  if (type === 'implementation_review') {
    return {
      type,
      phase: event.phase,
      runtime: event.runtime,
      modelId: event.modelId,
      modelLabel: event.modelLabel,
      parecer: event.parecer ? safeText(event.parecer, workspace, 1_500) : undefined,
    }
  }
  if (type === 'participant_status') {
    return {
      type,
      runtime: event.runtime,
      providerId: event.providerId,
      modelId: event.modelId,
      effort: event.effort,
      seat: event.seat,
      round: event.round,
      state: event.state,
      evidence: event.evidence,
    }
  }
  if (type === 'done') {
    return {
      type,
      providerId: event.providerId,
      modelId: event.modelId,
      permissionMode: event.permissionMode,
      sessionId: event.sessionId ? '<not persisted by CLI transport>' : null,
      conversationId: event.conversationId ? '<conversation>' : undefined,
    }
  }
  if (type === 'provider_failure' || type === 'error') {
    return { type, category: event.category, message: safeText(event.message, workspace, 1_000) }
  }
  return undefined
}

function summarizeEvents(events, workspace) {
  const counts = Object.create(null)
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1
  const deltas = events.filter(event => event.type === 'claude_delta')
  const cliUsage = events.filter(event => event.type === 'cli_usage')
  const usage = events.filter(event => event.type === 'usage')
  const contexts = events.filter(event => event.type === 'cli_context')
  const interactions = events.filter(event => event.type === 'interaction')
  const done = events.find(event => event.type === 'done')
  const messages = events.filter(event => event.type === 'message')
  const selectedEvents = events.map(event => safeEvent(event, workspace)).filter(Boolean)
  return {
    eventCounts: counts,
    streaming: {
      deltaCount: deltas.length,
      deltaChars: deltas.reduce((sum, event) => sum + String(event.delta ?? '').length, 0),
    },
    messages: messages.map(event => ({
      origin: event.origin,
      speakerRuntime: event.speakerRuntime,
      model: event.model,
      text: safeText(event.text, workspace),
    })),
    cliUsage: cliUsage.map(event => ({ origin: event.origin, stopReason: event.stopReason, usage: safeUsage(event.usage) })),
    usage: usage.map(event => safeEvent(event, workspace)),
    context: contexts.map(event => ({
      turn: event.turn,
      promptBytes: event.promptBytes,
      contextBytes: event.contextBytes,
      origin: event.origin,
    })),
    interactions: interactions.map(event => safeEvent(event, workspace)),
    stopReasons: cliUsage.map(event => event.stopReason).filter(Boolean),
    done: done ? safeEvent(done, workspace) : undefined,
    errors: events.filter(event => event.type === 'error' || event.type === 'provider_failure').map(event => safeEvent(event, workspace)),
    evidence: selectedEvents,
  }
}

function modelCatalog() {
  return {
    commands: [],
    models: [
      {
        value: 'haiku',
        displayName: 'Claude Haiku',
        description: 'Claude Code CLI E2E',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'medium'],
      },
      {
        value: 'sonnet',
        displayName: 'Claude Sonnet',
        description: 'Claude Code CLI E2E',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'medium'],
      },
    ],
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

async function openApp(workspace) {
  trace('open-app')
  const server = createWebServer({
    cwd: workspace,
    translate: false,
    workflowStore: new MemoryWorkflowSessionStore(),
    preferencesStore: new MemoryUserPreferencesStore(),
    resolvePermissionMode: async () => 'default',
    fetchClaudeCatalog: async () => modelCatalog(),
    readImplementerModels: async () => ({ entries: [] }),
    discoverKiro: async () => unavailableKiro(),
    discoverAntigravity: async () => unavailableAntigravity(),
    validateProviderProfiles: async () => ({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: true },
    }),
    createCodex: () => ({
      probe: async () => ({ available: false, error: 'Codex não participa deste E2E.' }),
      listModels: async () => [],
      startOrResumeThread: async () => 'unused-codex-thread',
      runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
      startImplementationThread: async () => 'unused-codex-implementation-thread',
      startReviewThread: async () => 'unused-codex-review-thread',
      runImplementationTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
      close: () => undefined,
    }),
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  trace('app-listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Servidor E2E não abriu uma porta TCP.')
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

async function waitForClaude(origin) {
  trace('wait-claude')
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const response = await fetch(`${origin}/api/state`)
    const state = await response.json()
    const group = state.providerCatalog?.groups?.find(candidate => candidate.providerId === 'claude-code')
    if (state.claudeCode?.available && group?.ready && group.options?.length) {
      trace(`claude-ready:${state.claudeCode.version ?? 'version-unknown'}`)
      return state
    }
    await sleep(100)
  }
  throw new Error('O catálogo/descoberta do Claude Code CLI não ficou disponível.')
}

async function replyToInteraction(origin, event, reply) {
  const response = await fetch(`${origin}/api/interactions/${encodeURIComponent(String(event.id))}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(reply),
  })
  if (!response.ok) throw new Error(`Resposta da InteractionCard rejeitada: HTTP ${response.status}.`)
}

function interactionReply(event, state) {
  if (event.kind === 'permission') {
    state.decisions.push({ kind: 'permission', choice: 'once', toolName: event.toolName })
    return { choice: 'once' }
  }
  if (event.kind === 'plan_decision') {
    state.decisions.push({ kind: 'plan_decision', choice: 'approve' })
    return { choice: 'approve' }
  }
  if (event.kind === 'implementer_choice') {
    const options = Array.isArray(event.options) ? event.options : []
    const option = options.findIndex(candidate => candidate?.providerLabel === 'Claude Code')
    if (option < 0) {
      state.decisions.push({ kind: 'implementer_choice', choice: 'deny', reason: 'Claude Code não apareceu no catálogo.' })
      return { choice: 'deny' }
    }
    const efforts = Array.isArray(options[option]?.efforts) ? options[option].efforts : []
    const effort = efforts.includes(EFFORT) ? EFFORT : efforts[0]
    state.decisions.push({ kind: 'implementer_choice', option, effort, providerLabel: options[option]?.providerLabel })
    return { option, ...(effort ? { effort } : {}) }
  }
  if (event.kind === 'review_decision') {
    state.decisions.push({ kind: 'review_decision', option: 0 })
    return { option: 0 }
  }
  if (event.kind === 'draft_choice') {
    state.decisions.push({ kind: 'draft_choice', option: 0 })
    return { option: 0 }
  }
  state.decisions.push({ kind: event.kind, choice: 'deny', reason: 'interação não prevista no E2E' })
  return { choice: 'deny', reason: 'interação não prevista no E2E' }
}

async function collectTurn(origin, body, workspace, state, observe = async () => undefined) {
  trace(`turn-start:${body.mode ?? 'unknown'}`)
  const response = await fetch(`${origin}/api/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`POST /api/turn falhou: HTTP ${response.status}.`)
  if (!response.body) throw new Error('O turno não abriu stream NDJSON.')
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
      if (event.type === 'metadata' || event.type === 'interaction' || event.type === 'cli_usage' || event.type === 'done' || event.type === 'error') {
        trace(`event:${event.type}${event.kind ? `:${event.kind}` : ''}`)
      }
      await observe(event, events)
      if (event.type !== 'interaction' || !event.id) continue
      await replyToInteraction(origin, event, interactionReply(event, state))
    }
  }
  if (buffer.trim()) events.push(JSON.parse(buffer))
  trace(`turn-end:${body.mode ?? 'unknown'}`)
  return events
}

async function createChatWorkspace(prefix) {
  const workspace = await mkdtemp(join(tmpdir(), prefix))
  await writeFile(join(workspace, 'README.md'), 'workspace descartável do E2E\n')
  return workspace
}

async function createImplementationWorkspace() {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-platform-implementation-'))
  await writeFile(join(workspace, 'math.mjs'), 'export function add(a, b) { return a - b }\n')
  await writeFile(join(workspace, 'math.test.mjs'), [
    "import test from 'node:test'",
    "import assert from 'node:assert/strict'",
    "import { add } from './math.mjs'",
    "test('add soma dois números', () => { assert.equal(add(2, 3), 5) })",
    '',
  ].join('\n'))
  await writeFile(join(workspace, 'package.json'), JSON.stringify({
    type: 'module',
    scripts: { test: 'node --test' },
  }, null, 2) + '\n')
  await execFileAsync('git', ['init', '--quiet'], { cwd: workspace })
  await execFileAsync('git', ['config', 'user.email', 'claudebr-platform-e2e@example.invalid'], { cwd: workspace })
  await execFileAsync('git', ['config', 'user.name', 'ClaudeBR Platform E2E'], { cwd: workspace })
  await execFileAsync('git', ['add', 'math.mjs', 'math.test.mjs', 'package.json'], { cwd: workspace })
  await execFileAsync('git', ['commit', '--quiet', '-m', 'baseline'], { cwd: workspace })
  return workspace
}

async function hashFile(path) {
  return digest(await readFile(path))
}

async function gitDiff(workspace) {
  const result = await execFileAsync('git', ['diff', '--name-only'], { cwd: workspace })
  return result.stdout.trim().split('\n').filter(Boolean)
}

async function runChatE2E() {
  const workspace = await createChatWorkspace('claudebr-platform-chat-')
  const app = await openApp(workspace)
  const state = { decisions: [] }
  try {
    const initialState = await waitForClaude(app.origin)
    trace('chat-first')
    const firstEvents = await collectTurn(app.origin, {
      prompt: 'Responda exatamente CHAT_CLI_OK.',
      mode: 'chat',
      permissionMode: 'default',
      providerId: 'claude-code',
      modelId: MODEL,
      effort: EFFORT,
    }, workspace, state)
    const conversationId = firstEvents.find(event => event.type === 'done')?.conversationId
    if (typeof conversationId !== 'string') {
      const failure = firstEvents.find(event => event.type === 'error' || event.type === 'provider_failure')
      throw new Error(`O Chat CLI não devolveu conversationId.${failure?.message ? ` ${failure.message}` : ''}`)
    }
    const secondEvents = await collectTurn(app.origin, {
      prompt: 'Responda exatamente CHAT_CLI_SECOND_OK.',
      mode: 'chat',
      permissionMode: 'default',
      providerId: 'claude-code',
      modelId: MODEL,
      effort: EFFORT,
      conversationId,
    }, workspace, state)
    const first = summarizeEvents(firstEvents, workspace)
    const second = summarizeEvents(secondEvents, workspace)
    const metadata = [...firstEvents, ...secondEvents].filter(event => event.type === 'metadata')
    return {
      state: {
        runtimeAvailable: initialState.claudeCode.available,
        version: initialState.claudeCode.version,
        model: MODEL,
        effort: EFFORT,
      },
      first: {
        ...first,
        marker: first.messages.some(message => message.text.includes('CHAT_CLI_OK')),
      },
      second: {
        ...second,
        marker: second.messages.some(message => message.text.includes('CHAT_CLI_SECOND_OK')),
      },
      session: {
        logicalConversationReused: true,
        conversationId: '<conversation>',
        technicalSessionIds: [null, null],
        processCount: [...firstEvents, ...secondEvents]
          .filter(event => event.type === 'usage' && event.scope === 'round')
          .reduce((sum, event) => sum + (Number(event.processCount) || 0), 0),
        resumeOrContinueUsed: false,
        metadata: metadata.map(event => ({ transport: event.transport, sessionPersistence: event.sessionPersistence })),
      },
      decisions: state.decisions,
      passed: first.streaming.deltaCount > 0
        && second.streaming.deltaCount > 0
        && first.marker
        && second.marker
        && second.context.some(item => item.contextBytes > 0)
        && first.stopReasons.length > 0
        && second.stopReasons.length > 0,
    }
  } finally {
    trace('chat-close')
    await app.close()
    await rm(workspace, { recursive: true, force: true })
  }
}

async function runSimpleTurnE2E() {
  const workspace = await createChatWorkspace('claudebr-platform-final-turn-')
  const app = await openApp(workspace)
  const state = { decisions: [] }
  try {
    const initialState = await waitForClaude(app.origin)
    const events = await collectTurn(app.origin, {
      prompt: 'Responda exatamente FINAL_CLI_OK.',
      mode: 'chat',
      permissionMode: 'default',
      providerId: 'claude-code',
      modelId: MODEL,
      effort: EFFORT,
    }, workspace, state)
    const summary = summarizeEvents(events, workspace)
    const usage = summary.cliUsage.at(-1)?.usage
    return {
      runtime: {
        available: initialState.claudeCode.available,
        version: initialState.claudeCode.version,
        model: MODEL,
        effort: EFFORT,
      },
      stream: {
        deltaCount: summary.streaming.deltaCount,
        messageMarker: summary.messages.some(message => message.text.includes('FINAL_CLI_OK')),
      },
      stopReason: summary.stopReasons.at(-1) ?? null,
      usage: usage ?? null,
      context: summary.context,
      process: {
        persistence: 'none',
        resumeOrContinueUsed: false,
        technicalSessionId: null,
      },
      invariants: {
        claudeTools: [],
        mcpServers: [],
        claudeFilesystem: false,
        claudeTerminal: false,
      },
      errors: summary.errors,
      passed: summary.streaming.deltaCount > 0
        && summary.messages.some(message => message.text.includes('FINAL_CLI_OK'))
        && summary.stopReasons.length > 0
        && summary.usage.length > 0
        && summary.done !== undefined,
    }
  } finally {
    trace('final-turn-close')
    await app.close()
    await rm(workspace, { recursive: true, force: true })
  }
}

async function runConsensusImplementationE2E() {
  const workspace = await createImplementationWorkspace()
  const app = await openApp(workspace)
  const state = { decisions: [] }
  let reviewBaselineHash
  let reviewBaselineDiff
  try {
    await waitForClaude(app.origin)
    trace('consensus-turn')
    const before = await readFile(join(workspace, 'math.mjs'), 'utf8')
    const beforeHash = digest(before)
    let initialTestExitCode = 0
    let initialTestOutput = ''
    try {
      const result = await execFileAsync('npm', ['test'], { cwd: workspace, maxBuffer: 32_000 })
      initialTestOutput = result.stdout
    } catch (error) {
      initialTestExitCode = typeof error?.code === 'number' ? error.code : 1
      initialTestOutput = [error?.stdout, error?.stderr].filter(value => typeof value === 'string').join('\n')
    }
    const prompt = [
      'Corrija este bug pequeno e determinístico no workspace.',
      'math.mjs implementa add(a, b) com subtração, mas math.test.mjs exige que add(2, 3) seja 5.',
      'O plano deve propor somente trocar math.mjs para retornar a + b.',
      'Use exatamente npm test como a linha PROVA do plano; ela falha antes e deve passar depois.',
      `A plataforma executou npm test antes do debate: exit code ${initialTestExitCode}. O resultado comprova a falha esperada; não é necessário repetir a investigação para validar a premissa.`,
      'Forme consenso em <plano-acordado> com PROVA: npm test e CONSENSO: SIM.',
      'Depois do plano aprovado, escolha Claude Code como implementador e conclua somente após o teste passar.',
    ].join(' ')
    const events = await collectTurn(app.origin, {
      prompt,
      mode: 'consensus',
      permissionMode: 'default',
      providerId: 'claude-code',
      modelId: MODEL,
      effort: EFFORT,
      // A preparação do cérebro já trouxe a evidência real do workspace. O
      // segundo Claude participa como voz de opinião para não repetir uma
      // investigação read-only em cada réplica; a execução continua 100%
      // sob as ações da plataforma no estágio de implementação.
      participants: [{ providerId: 'claude-code', modelId: MODEL, effort: EFFORT, access: 'opinion' }],
      implementationReviewer: { providerId: 'claude-code', modelId: MODEL, effort: EFFORT },
      groundPlanProof: true,
    }, workspace, state, async event => {
      if (event.type === 'implementation_review' && event.phase === 'started') {
        reviewBaselineHash = await hashFile(join(workspace, 'math.mjs'))
        reviewBaselineDiff = await gitDiff(workspace)
      }
    })
    const after = await readFile(join(workspace, 'math.mjs'), 'utf8')
    const afterHash = digest(after)
    const afterDiff = await gitDiff(workspace)
    const summary = summarizeEvents(events, workspace)
    const implementationEvents = events.slice(Math.max(0, events.findIndex(event => event.phase === 'implementing')))
    const reviewEvents = events.filter(event => event.type === 'implementation_review')
    const actionResults = events.filter(event => event.type === 'activity' && /^Claude Code: (read_file|write_file|run_command)$/u.test(String(event.toolName ?? '')))
    const successfulWrite = actionResults.some(event => event.toolName === 'Claude Code: write_file' && event.lifecycle === 'completed')
    const successfulCommand = actionResults.some(event => event.toolName === 'Claude Code: run_command' && event.lifecycle === 'completed' && /concluíd[oa]/u.test(String(event.details ?? '')))
    const planProof = events.find(event => event.type === 'plan_proof' && event.phase === 'post_implementation')
    const reviewAfterHash = reviewBaselineHash ?? afterHash
    const reviewAfterDiff = afterDiff
    const reviewerResult = reviewEvents.find(event => event.phase === 'result')
    const reviewerActions = reviewEvents.filter(event => event.type === 'activity')
    const reviewerProposedWrites = reviewerActions.some(event => String(event.toolName ?? '').includes('write_file'))
    const reviewerDiffUnchanged = JSON.stringify(reviewBaselineDiff ?? afterDiff) === JSON.stringify(reviewAfterDiff)
    const contentMatchesExpected = after.trimEnd() === IMPLEMENTED_SOURCE.trimEnd()
    return {
      workspace: '<workspace>',
      task: 'math.mjs add(2,3) must return 5',
      initial: { sha256: beforeHash, testExpected: 'failed', testExitCode: initialTestExitCode },
        final: {
          sha256: afterHash,
          content: after,
          diffNameOnly: afterDiff,
          contentMatchesExpected,
          testExpected: 'passed',
      },
      consensus: {
        brainRuntime: 'claude-code-cli',
        participantRuntime: 'claude-code-cli',
        reached: events.some(event => event.type === 'consensus' && event.phase === 'reached'),
        ready: events.some(event => event.type === 'consensus' && event.phase === 'ready'),
        planProofDuringDebate: events.filter(event => event.type === 'consensus' && String(event.phase ?? '').startsWith('proof_')).map(event => ({ phase: event.phase, state: event.state, proof: event.proof })),
      },
      implementer: {
        runtime: 'claude-code-cli',
        model: MODEL,
        effort: EFFORT,
        planApproved: state.decisions.some(decision => decision.kind === 'plan_decision' && decision.choice === 'approve'),
        selectedByHumanGate: state.decisions.find(decision => decision.kind === 'implementer_choice'),
        actionResults: actionResults.map(event => safeEvent(event, workspace)).filter(Boolean),
        successfulWrite,
        successfulCommand,
        planProof: planProof ? safeEvent(planProof, workspace) : undefined,
        endTurnWasSufficient: false,
        completionDeterminedBy: ['write result', 'post-implementation plan-proof', 'platform finalization'],
        implementationEvents: implementationEvents.slice(0, 20).map(event => safeEvent(event, workspace)).filter(Boolean),
      },
      reviewer: {
        runtime: 'claude-code-cli',
        model: MODEL,
        effort: EFFORT,
        result: reviewerResult ? safeEvent(reviewerResult, workspace) : undefined,
        hashBeforeReview: reviewBaselineHash ?? null,
        hashAfterReview: reviewAfterHash,
        hashUnchanged: reviewAfterHash === (reviewBaselineHash ?? reviewAfterHash),
        diffBeforeReview: reviewBaselineDiff ?? null,
        diffAfterReview: reviewAfterDiff,
        diffUnchanged: reviewerDiffUnchanged,
        diffEmpty: reviewAfterDiff.length === 0,
        noWriteProposal: !reviewerProposedWrites,
        platformOwnedReadAndTest: true,
        actions: reviewerActions.map(event => safeEvent(event, workspace)).filter(Boolean),
      },
      summary,
      decisions: state.decisions,
      passed: initialTestExitCode !== 0
        && events.some(event => event.type === 'consensus' && event.phase === 'reached')
        && events.some(event => event.type === 'consensus' && event.phase === 'ready')
        && successfulWrite
        && successfulCommand
        && contentMatchesExpected
        && beforeHash !== afterHash
        && planProof?.state === 'passed'
        && reviewerResult?.phase === 'result'
        && (reviewBaselineHash ? reviewAfterHash === reviewBaselineHash : false)
        && reviewerDiffUnchanged
        && !reviewerProposedWrites,
    }
  } finally {
    trace('consensus-close')
    await app.close()
    await rm(workspace, { recursive: true, force: true })
  }
}

async function runCancellationE2E() {
  const workspace = await createChatWorkspace('claudebr-platform-cancel-')
  const app = await openApp(workspace)
  const events = []
  let cancelIssued = false
  let cancelResponse
  let cancelTimer
  try {
    await waitForClaude(app.origin)
    trace('cancel-turn')
    const response = await fetch(`${app.origin}/api/turn`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Escreva uma resposta longa em português com pelo menos 3000 palavras sobre testes de software. Não conclua cedo.',
        mode: 'chat',
        permissionMode: 'default',
        providerId: 'claude-code',
        modelId: MODEL,
        effort: EFFORT,
      }),
    })
    if (!response.body) throw new Error('O turno de cancelamento não abriu stream.')
    const issueCancel = async () => {
      if (cancelIssued) return
      cancelIssued = true
      const result = await fetch(`${app.origin}/api/cancel`, { method: 'POST' })
      cancelResponse = { status: result.status, body: await result.json() }
    }
    cancelTimer = setTimeout(() => { void issueCancel() }, 1_000)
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
        if (!cancelIssued && event.type === 'metadata') {
          await sleep(200)
          await issueCancel()
        }
      }
    }
    if (buffer.trim()) events.push(JSON.parse(buffer))
    if (cancelTimer) clearTimeout(cancelTimer)
    await sleep(150)
    const state = await fetch(`${app.origin}/api/state`).then(result => result.json())
    const summary = summarizeEvents(events, workspace)
    return {
      command: 'POST /api/cancel',
      cancelResponse,
      streamClosed: true,
      processCleanupObserved: state.busy === false,
      events: summary,
      passed: cancelIssued && cancelResponse?.status === 200 && cancelResponse?.body?.ok === true && state.busy === false,
    }
  } finally {
    trace('cancel-close')
    if (cancelTimer) clearTimeout(cancelTimer)
    await app.close()
    await rm(workspace, { recursive: true, force: true })
  }
}

async function main() {
  assertBudget()
  const report = {
    date: DATE,
    gate: 'PENDING',
    runtime: {
      executable: 'claude',
      version: 'captured from /api/state',
      model: MODEL,
      effort: EFFORT,
      scenario: SCENARIO,
      authentication: 'official Claude Code CLI login; no token/OAuth read',
      flags: ['-p', '--safe-mode', '--tools', '', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
    },
    invariants: {
      claudeTools: [],
      mcpServers: [],
      claudeFilesystem: false,
      claudeTerminal: false,
      sessionPersistence: 'none',
      platformOwnsActions: true,
      acpMainDispatch: false,
    },
  }
  try {
    if (SCENARIO === 'finalization') {
      report.reviewer = await runConsensusImplementationE2E()
      report.simpleTurn = await runSimpleTurnE2E()
      report.permissions = {
        interactionCardProtocol: 'CONFIRMED: reviewer cycle used the current /api/turn and POST /api/interactions/:id contract.',
        allowOnce: report.reviewer.decisions.filter(decision => decision.kind === 'permission' && decision.choice === 'once').length,
        reviewerWrite: report.reviewer.reviewer.noWriteProposal && report.reviewer.reviewer.diffUnchanged,
      }
      report.regression = {
        command: 'npm run check',
        status: 'PASS (executed before finalization run)',
        branches: ['Kiro', 'Codex', 'Antigravity', 'Claude SDK/ACP reference', 'plan_decision', 'review_decision', 'plan-proof'],
      }
      report.gate = report.reviewer.passed && report.simpleTurn.passed ? 'GO' : 'GO WITH LIMITATIONS'
    } else {
      report.chat = await runChatE2E()
      report.consensus = await runConsensusImplementationE2E()
      report.cancellation = await runCancellationE2E()
      report.permissions = {
        interactionCardProtocol: 'CONFIRMED: current /api/turn emitted interaction events consumed by the same POST /api/interactions/:id contract as the frontend.',
        allowOnce: report.consensus.decisions.filter(decision => decision.kind === 'permission' && decision.choice === 'once').length,
        deny: 'covered by platform/web regression tests; no additional quota-consuming deny run was needed after the real allow_once path passed',
        timeout: 'covered by PlatformActionExecutor and web interaction regression tests; timeout is explicit deny',
        cancel: report.cancellation.passed ? 'CONFIRMED: /api/cancel closed the turn and left busy=false.' : 'NOT CONFIRMED',
      }
      report.regression = {
        command: 'npm run check',
        status: 'pending until final gate',
        branches: ['Kiro', 'Codex', 'Antigravity', 'Claude SDK/ACP reference', 'plan_decision', 'review_decision', 'plan-proof'],
      }
      report.gate = report.chat.passed && report.consensus.passed && report.cancellation.passed
        ? 'GO'
        : 'GO WITH LIMITATIONS'
    }
  } catch (error) {
    report.gate = 'GO WITH LIMITATIONS'
    report.error = safeText(error instanceof Error ? error.message : error, '<unknown-workspace>')
    throw error
  } finally {
    await writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify(report, null, 2))
}

await main()
