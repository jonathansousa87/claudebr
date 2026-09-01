import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AcpClient } from '../../dist/acp/acp-client.js'
import { ClaudeCodeAdapter } from '../../dist/claude-code-adapter.js'
import { discoverClaudeCode } from '../../dist/claude-code-discovery.js'
import { createWebServer } from '../../dist/web-server.js'
import { MemoryUserPreferencesStore } from '../../dist/user-preferences.js'
import { MemoryWorkflowSessionStore } from '../../dist/workflow-sessions.js'

const ACP_COMMAND = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const ACP_ARGS = ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0']
const MODEL = 'sonnet'
const FIRST_EFFORT = 'low'
const SECOND_EFFORT = 'medium'
const REPORT_PATH = join(process.cwd(), 'spikes/claude-code-acp/reports/phase1-e2e-20260830.json')

function progress(message) {
  process.stderr.write(`[phase1-e2e] ${message}\n`)
}

const sessionAliases = new Map()
let nextSessionAlias = 1

function sessionAlias(value) {
  if (typeof value !== 'string' || !value.trim()) return value
  if (!sessionAliases.has(value)) sessionAliases.set(value, `<session-${nextSessionAlias++}>`)
  return sessionAliases.get(value)
}

function summarizeWireMessage(message) {
  if (message && typeof message === 'object' && typeof message.method === 'string') {
    const summary = { direction: 'outgoing', method: message.method }
    const params = message.params && typeof message.params === 'object' ? message.params : undefined
    if (params && typeof params.sessionId === 'string') summary.sessionId = sessionAlias(params.sessionId)
    if (message.method === 'session/set_config_option' && params) {
      summary.configId = params.configId
      summary.value = params.value
    }
    if (message.method === 'session/prompt' && params) {
      summary.promptField = Array.isArray(params.prompt) ? 'prompt' : Array.isArray(params.content) ? 'content' : 'unknown'
    }
    if (message.method === 'session/new' && params?._meta?.claudeCode?.options?.systemPrompt !== undefined) {
      summary.systemPromptOverrideForwarded = true
    }
    return summary
  }
  if (message && typeof message === 'object' && 'id' in message) {
    return { direction: 'incoming-response', id: typeof message.id === 'number' ? message.id : '<id>' }
  }
  return { direction: 'unknown' }
}

function summarizeNotification(message) {
  const params = message?.params && typeof message.params === 'object' ? message.params : {}
  const update = params.update && typeof params.update === 'object'
    ? params.update
    : params.notification && typeof params.notification === 'object'
      ? params.notification
      : params
  return {
    direction: 'incoming-notification',
    method: message?.method,
    sessionId: sessionAlias(params.sessionId),
    updateType: update.sessionUpdate ?? update.type ?? update.updateType ?? update.event,
    textLength: typeof update.text === 'string' ? update.text.length : undefined,
  }
}

function observedAdapter(name, options, records, wrapRuns = false) {
  const record = {
    name,
    requested: {
      model: options.model,
      effort: options.effort,
      systemPromptOverride: options.systemPrompt !== undefined,
      persistedSession: options.sessionId !== undefined,
    },
    wire: [],
    notifications: [],
    runs: [],
  }
  records.push(record)
  const adapter = new ClaudeCodeAdapter({
    ...options,
    onWireMessage: message => record.wire.push(summarizeWireMessage(message)),
    clientFactory: clientOptions => new AcpClient({
      ...clientOptions,
      onNotification: message => record.notifications.push(summarizeNotification(message)),
    }),
  })
  if (wrapRuns) {
    const run = adapter.run.bind(adapter)
    adapter.run = async input => {
      progress(`${name} ACP run start`)
      const events = []
      try {
        const result = await run({
          ...input,
          onEvent: event => {
            events.push({ type: event.type, ...(event.type === 'done' ? { stopReason: event.stopReason } : {}) })
            input.onEvent?.(event)
          },
        })
        record.runs.push({
          label: 'server-turn',
          status: 'success',
          sessionId: sessionAlias(result.sessionId),
          text: result.text,
          stopReason: result.stopReason,
          eventTypes: events.map(event => event.type),
        })
        progress(`${name} ACP run end: ${result.stopReason}; text=${result.text.slice(0, 180).replace(/\s+/g, ' ')}`)
        return result
      } catch (error) {
        record.runs.push({
          label: 'server-turn',
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
          eventTypes: events.map(event => event.type),
        })
        throw error
      }
    }
  }
  return { adapter, record }
}

async function runObserved(adapter, record, label, prompt, signal) {
  const events = []
  try {
    const result = await adapter.run({
      prompt,
      ...(signal ? { signal } : {}),
      onEvent: event => events.push({ type: event.type, ...(event.type === 'done' ? { stopReason: event.stopReason } : {}) }),
    })
    const run = {
      label,
      status: 'success',
      sessionId: sessionAlias(result.sessionId),
      text: result.text,
      stopReason: result.stopReason,
      eventTypes: events.map(event => event.type),
    }
    record.runs.push(run)
    return result
  } catch (error) {
    const run = {
      label,
      status: 'error',
      error: error instanceof Error ? error.message : String(error),
      eventTypes: events.map(event => event.type),
    }
    record.runs.push(run)
    throw error
  }
}

function summarizeRecord(record) {
  return {
    name: record.name,
    requested: record.requested,
    wire: record.wire,
    notifications: record.notifications.map(notification => ({
      method: notification.method,
      sessionId: notification.sessionId,
      updateType: notification.updateType,
      ...(notification.textLength === undefined ? {} : { textLength: notification.textLength }),
    })),
    runs: record.runs,
  }
}

function assistantText(sessionId, text) {
  return {
    type: 'assistant',
    session_id: sessionId,
    parent_tool_use_id: null,
    uuid: `u-${sessionId}-${text.length}`,
    message: { model: 'fixture-sonnet', content: [{ type: 'text', text }], usage: { output_tokens: 8 } },
  }
}

function successResult(sessionId) {
  return {
    type: 'result',
    subtype: 'success',
    session_id: sessionId,
    uuid: `r-${sessionId}`,
    is_error: false,
    result: 'fixture result',
    total_cost_usd: 0,
    usage: { input_tokens: 8, output_tokens: 8 },
  }
}

function scriptedQuery(text) {
  return () => {
    const sessionId = 'fixture-session'
    const iterator = (async function* stream() {
      yield assistantText(sessionId, text)
      yield successResult(sessionId)
    })()
    return Object.assign(iterator, {
      initializationResult: async () => ({
        commands: [],
        models: [{ value: MODEL, displayName: 'Sonnet', description: '' }],
      }),
      supportedCommands: async () => [],
      supportedModels: async () => [],
      setPermissionMode: async () => undefined,
      setModel: async () => undefined,
      streamInput: async () => undefined,
      interrupt: async () => undefined,
      close: () => undefined,
    })
  }
}

function serverConfig(cwd, discovery, records, queryText) {
  const unavailableKiro = {
    status: 'unavailable', available: false, error: 'disabled for phase 1 e2e',
    issue: 'kiro-cli-not-found', models: [],
  }
  const unavailableAntigravity = {
    status: 'unavailable', available: false, authenticated: false,
    error: 'disabled for phase 1 e2e', issue: 'antigravity-cli-not-found', models: [],
  }
  return {
    cwd,
    translate: false,
    workflowStore: new MemoryWorkflowSessionStore(),
    preferencesStore: new MemoryUserPreferencesStore(),
    resolvePermissionMode: async () => 'default',
    fetchClaudeCatalog: async () => ({
      commands: [],
      models: [{ value: MODEL, displayName: 'Sonnet', description: '' }],
    }),
    readImplementerModels: async () => ({ entries: [] }),
    discoverKiro: async () => unavailableKiro,
    discoverAntigravity: async () => unavailableAntigravity,
    discoverClaudeCode: async () => discovery,
    validateProviderProfiles: async () => ({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: false, issue: 'missing-config' },
    }),
    createCodex: () => ({
      probe: async () => ({ available: false, error: 'disabled for phase 1 e2e' }),
      listModels: async () => [],
      startOrResumeThread: async () => 'unused-codex-thread',
      runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
      close: () => undefined,
      startReviewThread: async () => 'unused-review-thread',
      startImplementationThread: async () => 'unused-implementation-thread',
      runImplementationTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    }),
    createQuery: scriptedQuery(queryText),
    createClaudeCodeAdapter: options => observedAdapter(options.name ?? 'claude-code', options, records, true).adapter,
  }
}

async function startServer(config) {
  const server = createWebServer(config)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const origin = `http://127.0.0.1:${address.port}`
  return {
    origin,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

async function waitForCatalog(origin, expectedVersion) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const state = await fetch(`${origin}/api/state`).then(response => response.json())
    const group = state.providerCatalog?.groups?.find(candidate => candidate.providerId === 'claude-code')
    if (group?.ready && group.options?.length && (!expectedVersion || group.issue === undefined)) return group
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('catálogo do Claude Code não ficou disponível no servidor E2E')
}

async function streamTurn(origin, body, answer) {
  const response = await fetch(`${origin}/api/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`POST /api/turn retornou HTTP ${response.status}: ${await response.text()}`)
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
      if (event.type === 'interaction' || event.type === 'consensus' || event.type === 'error' || event.type === 'done') {
        progress(`HTTP event: ${event.type}${event.phase ? `/${event.phase}` : ''}${event.kind ? `/${event.kind}` : ''}`)
      }
      const reply = answer?.(event)
      if (!reply) continue
      const interaction = await fetch(`${origin}/api/interactions/${String(event.id)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(reply),
      })
      if (!interaction.ok) throw new Error(`resposta de interação retornou HTTP ${interaction.status}`)
    }
  }
  return events
}

function summarizeEvents(events) {
  const counts = {}
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1
  return {
    counts,
    done: events.filter(event => event.type === 'done').map(event => ({
      sessionId: sessionAlias(event.sessionId),
      conversationId: event.conversationId ? '<conversation-id>' : undefined,
      providerId: event.providerId,
      modelId: event.modelId,
    })),
    messages: events.filter(event => event.type === 'message').map(event => ({
      text: typeof event.text === 'string' ? event.text.slice(0, 300) : '',
      origin: event.origin,
      speakerRuntime: event.speakerRuntime,
      speakerLabel: event.speakerLabel,
    })),
    consensus: events.filter(event => event.type === 'consensus').map(event => ({ phase: event.phase, round: event.round })),
    interactions: events.filter(event => event.type === 'interaction').map(event => ({ kind: event.kind })),
    errors: events.filter(event => event.type === 'error' || event.type === 'provider_failure').map(event => ({ type: event.type, message: event.message })),
  }
}

function planText() {
  return 'Criar o arquivo .phase1-e2e-marker no workspace temporário com o conteúdo phase1-acp.'
}

function agreedPlan() {
  const plan = planText()
  return `${plan}\n\n<plano-acordado>\n${plan}\nCHECKLIST:\n- [x] Pré-condição registrada no fixture: o marcador ainda não existe.\nPROVA: test -f .phase1-e2e-marker\nEVIDÊNCIA: test -f .phase1-e2e-marker; exit 1 (marcador ausente antes da execução).\n</plano-acordado>`
}

async function runInitializeEvidence(cwd) {
  const client = new AcpClient({
    command: ACP_COMMAND,
    args: ACP_ARGS,
    cwd,
    requestTimeoutMs: 30_000,
    shutdownTimeoutMs: 1_000,
    killTimeoutMs: 500,
  })
  try {
    const initialize = await client.initialize()
    const agentInfo = initialize.agentInfo && typeof initialize.agentInfo === 'object' && !Array.isArray(initialize.agentInfo)
      ? {
          name: initialize.agentInfo.name,
          title: initialize.agentInfo.title,
          version: initialize.agentInfo.version,
        }
      : undefined
    return {
      protocolVersion: initialize.protocolVersion,
      authMethods: Array.isArray(initialize.authMethods) ? initialize.authMethods : 'not-announced',
      ...(agentInfo ? { agentInfo } : {}),
    }
  } finally {
    await client.close().catch(() => undefined)
  }
}

async function runDirectProtocol(cwd, records) {
  progress('direct protocol start')
  const observed = observedAdapter('direct-session', {
    cwd,
    command: ACP_COMMAND,
    args: ACP_ARGS,
    model: MODEL,
    effort: FIRST_EFFORT,
    systemPrompt: 'Responda sempre em português brasileiro e seja breve.',
  }, records)
  const first = await runObserved(observed.adapter, observed.record, 'first-turn', 'Responda apenas PRIMEIRO.', undefined)
  await observed.adapter.setEffort(SECOND_EFFORT)
  const second = await runObserved(observed.adapter, observed.record, 'second-turn', 'Responda apenas SEGUNDO.', undefined)
  assert.equal(first.sessionId, second.sessionId)
  assert.equal(first.stopReason, 'end_turn')
  assert.equal(second.stopReason, 'end_turn')
  assert.ok(observed.record.wire.some(message => message.method === 'session/set_config_option' && message.configId === 'model' && message.value === MODEL))
  assert.ok(observed.record.wire.some(message => message.method === 'session/set_config_option' && message.configId === 'effort' && message.value === FIRST_EFFORT))
  assert.ok(observed.record.wire.some(message => message.method === 'session/set_config_option' && message.configId === 'effort' && message.value === SECOND_EFFORT))
  assert.ok(observed.record.wire.some(message => message.method === 'session/resume'))
  assert.ok(observed.record.notifications.some(message => message.method === 'session/update' && message.updateType === 'agent_message_chunk'))
  await observed.adapter.close()

  const loaded = observedAdapter('loaded-session', {
    cwd,
    command: ACP_COMMAND,
    args: ACP_ARGS,
    model: MODEL,
    effort: FIRST_EFFORT,
    sessionId: first.sessionId,
  }, records)
  const resumed = await runObserved(loaded.adapter, loaded.record, 'loaded-turn', 'Responda apenas RETOMADO.', undefined)
  assert.equal(resumed.sessionId, first.sessionId)
  assert.equal(resumed.stopReason, 'end_turn')
  assert.ok(loaded.record.wire.some(message => message.method === 'session/load'))
  await loaded.adapter.close()

  const cancelled = observedAdapter('cancelled-session', {
    cwd,
    command: ACP_COMMAND,
    args: ACP_ARGS,
    model: MODEL,
    effort: FIRST_EFFORT,
  }, records)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2_000)
  let cancellationMessage = ''
  try {
    await runObserved(cancelled.adapter, cancelled.record, 'cancelled-turn', 'Aguarde 30 segundos antes de responder e depois diga OK.', controller.signal)
  } catch (error) {
    cancellationMessage = error instanceof Error ? error.message : String(error)
  } finally {
    clearTimeout(timer)
    await cancelled.adapter.close()
  }
  assert.match(cancellationMessage, /cancelado/i)
  assert.ok(cancelled.record.wire.some(message => message.method === 'session/cancel'))
  progress('direct protocol complete')

  return {
    sessionReuse: {
      firstSessionId: sessionAlias(first.sessionId),
      secondSessionId: sessionAlias(second.sessionId),
      sameSession: first.sessionId === second.sessionId,
      stopReasons: [first.stopReason, second.stopReason],
    },
    loadResume: { sessionId: sessionAlias(resumed.sessionId), stopReason: resumed.stopReason },
    cancellation: { sessionCancelObserved: true, error: cancellationMessage },
  }
}

async function runChatE2E(cwd, discovery, records) {
  progress('chat server start')
  const recordStart = records.length
  const server = await startServer(serverConfig(cwd, discovery, records, 'fixture'))
  try {
    await waitForCatalog(server.origin, discovery.version)
    const firstEvents = await streamTurn(server.origin, {
      prompt: 'Responda apenas PRIMEIRO.',
      mode: 'chat',
      providerId: 'claude-code',
      modelId: MODEL,
      effort: FIRST_EFFORT,
    })
    progress('chat first complete')
    const conversationId = firstEvents.find(event => event.type === 'done')?.conversationId
    assert.equal(typeof conversationId, 'string')
    const secondEvents = await streamTurn(server.origin, {
      prompt: 'Responda apenas SEGUNDO.',
      mode: 'chat',
      providerId: 'claude-code',
      modelId: MODEL,
      effort: SECOND_EFFORT,
      conversationId,
    })
    progress('chat second complete')
    const chatRecords = records.slice(recordStart)
    assert.equal(chatRecords.length, 1)
    assert.equal(chatRecords[0].runs.length, 2)
    assert.equal(chatRecords[0].runs.every(run => run.stopReason === 'end_turn'), true)
    assert.equal(firstEvents.some(event => event.type === 'claude_delta'), true)
    assert.equal(secondEvents.some(event => event.type === 'message' && event.speakerRuntime === 'claude'), true)
    assert.equal(secondEvents.some(event => event.type === 'done'), true)
    return {
      first: summarizeEvents(firstEvents),
      second: summarizeEvents(secondEvents),
      conversationId: '<conversation-id>',
      sessionReuse: chatRecords[0].runs[0].sessionId === chatRecords[0].runs[1].sessionId,
      stopReasons: chatRecords[0].runs.map(run => run.stopReason),
      model: MODEL,
      efforts: [FIRST_EFFORT, SECOND_EFFORT],
    }
  } finally {
    progress('chat server close')
    await server.close()
    progress('chat server closed')
  }
}

async function runConsensusParticipantE2E(cwd, discovery, records) {
  progress('participant server start')
  const recordStart = records.length
  const server = await startServer(serverConfig(cwd, discovery, records, agreedPlan()))
  try {
    await waitForCatalog(server.origin, discovery.version)
    const events = await streamTurn(server.origin, {
      prompt: 'Validação E2E do participante. O plano já está completo; confirme exatamente com CONSENSO: SIM e não use ferramentas.',
      mode: 'consensus',
      providerId: 'primary',
      modelId: MODEL,
      effort: FIRST_EFFORT,
      participants: [{ providerId: 'claude-code', modelId: MODEL, effort: FIRST_EFFORT, access: 'opinion' }],
    }, event => {
      if (event.type !== 'interaction') return undefined
      if (event.kind === 'plan_decision') return { choice: 'approve' }
      if (event.kind === 'implementer_choice') return { choice: 'deny' }
      return undefined
    })
    const participantRecords = records.slice(recordStart)
    assert.equal(participantRecords.length, 1)
    assert.equal(participantRecords[0].runs.length, 1)
    assert.equal(participantRecords[0].runs[0].stopReason, 'end_turn')
    assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'reached'))
    assert.ok(events.some(event => event.type === 'interaction' && event.kind === 'plan_decision'))
    assert.ok(events.some(event => event.type === 'done'))
    return {
      events: summarizeEvents(events),
      participantSessionId: participantRecords[0].runs[0].sessionId,
      stopReason: participantRecords[0].runs[0].stopReason,
      model: MODEL,
      effort: FIRST_EFFORT,
    }
  } finally {
    progress('participant server close')
    await server.close()
    progress('participant server closed')
  }
}

async function runConsensusBrainE2E(cwd, discovery, records) {
  progress('brain server start')
  const recordStart = records.length
  const server = await startServer(serverConfig(cwd, discovery, records, 'Concordo com a posição e com a prova.\nCONSENSO: SIM'))
  try {
    await waitForCatalog(server.origin, discovery.version)
    const events = await streamTurn(server.origin, {
      prompt: `Validação E2E do cérebro ACP. Não use ferramentas. Copie literalmente esta posição inicial, incluindo o bloco e a linha PROVA:\n\n${agreedPlan()}`,
      mode: 'consensus',
      providerId: 'claude-code',
      modelId: MODEL,
      effort: FIRST_EFFORT,
      participants: [{ providerId: 'primary', modelId: MODEL, effort: FIRST_EFFORT, access: 'opinion' }],
    }, event => {
      if (event.type !== 'interaction') return undefined
      if (event.kind === 'plan_decision') return { choice: 'approve' }
      if (event.kind === 'implementer_choice') return { choice: 'deny' }
      return undefined
    })
    const brainRecords = records.slice(recordStart)
    assert.equal(brainRecords.length, 1)
    assert.equal(brainRecords[0].runs.length, 1)
    assert.equal(brainRecords[0].runs[0].stopReason, 'end_turn')
    assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'reached'))
    assert.ok(events.some(event => event.type === 'interaction' && event.kind === 'plan_decision'))
    assert.ok(events.some(event => event.type === 'done'))
    return {
      events: summarizeEvents(events),
      brainSessionId: brainRecords[0].runs[0].sessionId,
      stopReason: brainRecords[0].runs[0].stopReason,
      model: MODEL,
      effort: FIRST_EFFORT,
    }
  } finally {
    progress('brain server close')
    await server.close()
    progress('brain server closed')
  }
}

async function main() {
  progress('discovery start')
  const root = await mkdtemp(join(tmpdir(), 'claude-code-acp-phase1-'))
  const records = []
  // Probe from the actual project context; the live session runs in the
  // temporary workspace below, which keeps this gate from touching the repo.
  const initialize = await runInitializeEvidence(root)
  const discovery = await discoverClaudeCode({ cwd: process.cwd(), command: ACP_COMMAND, args: ACP_ARGS, timeoutMs: 30_000 })
  if (discovery.status !== 'available') throw new Error(`Claude Code discovery failed: ${JSON.stringify(discovery)}`)
  progress('discovery complete')
  assert.ok(discovery.models.some(model => model.id === MODEL))
  assert.ok(discovery.effortLevels.includes(FIRST_EFFORT))
  assert.ok(discovery.effortLevels.includes(SECOND_EFFORT))

  const direct = await runDirectProtocol(root, records)
  // The server factory assigns names after construction; use the record's
  // deterministic position to make the report readable without changing the
  // production seam or storing the actual system prompt/session IDs.
  const chatRecordsStart = records.length
  const chat = await runChatE2E(root, discovery, records)
  for (const record of records.slice(chatRecordsStart)) if (record.name === 'claude-code') record.name = 'chat-brain'
  const participantRecordsStart = records.length
  const participant = await runConsensusParticipantE2E(root, discovery, records)
  for (const record of records.slice(participantRecordsStart)) if (record.name === 'claude-code') record.name = 'participant-claude-code'
  const brainRecordsStart = records.length
  const brain = await runConsensusBrainE2E(root, discovery, records)
  for (const record of records.slice(brainRecordsStart)) if (record.name === 'claude-code') record.name = 'brain-consensus'

  const report = {
    generatedAt: new Date().toISOString(),
    status: 'success',
    scope: 'Fase 1 — Claude Code ACP Chat/brain/participant only',
    authentication: {
      mechanism: 'official Claude Code login reused by the official ACP adapter',
      initializeAuthMethods: initialize.authMethods,
      credentialsRead: false,
    },
    runtime: {
      command: ACP_COMMAND,
      args: ACP_ARGS,
      package: '@agentclientprotocol/claude-agent-acp@0.70.0',
      version: discovery.version,
      model: MODEL,
      efforts: [FIRST_EFFORT, SECOND_EFFORT],
      workspace: '<temporary-workspace>',
    },
    discovery: {
      status: discovery.status,
      models: discovery.models,
      effortLevels: discovery.effortLevels,
    },
    protocol: {
      initialize,
      direct: direct,
      streaming: 'incoming session/update notifications with agent_message_chunk; adapter emits claude_delta',
      finalization: 'stopReason=end_turn',
      cancellation: 'session/cancel observed in direct real run',
      shutdown: 'EOF after close',
      systemPromptOverride: 'forwarded as session/new params._meta.claudeCode.options.systemPrompt; semantic effect not inferred from one turn',
    },
    e2e: {
      chatClaudeCode: chat,
      chatSecondTurn: chat,
      consensusClaudeCodeParticipant: participant,
      consensusClaudeCodeBrain: brain,
    },
    adapters: records.map(summarizeRecord),
    sanitization: {
      sessionIds: 'aliased',
      conversationIds: 'redacted',
      prompts: 'not persisted in wire evidence',
      credentials: 'not persisted',
    },
  }
  await mkdir(join(REPORT_PATH, '..'), { recursive: true })
  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  progress('report written')
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
}

main().catch(error => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})
