import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MODEL = 'gpt-5.6-luna'
const EFFORT = 'low'
const REPORT_PATH = 'spikes/codex-adapter/reports/codex-phase1-e2e-20260830.json'
const repository = process.cwd()
const runDirectory = await mkdtemp(join(tmpdir(), 'claudebr-codex-phase1-'))

// Keep the server's translation cache out of the user's cache. Codex itself is
// still started by its normal executable and authenticates through its own
// official installation; this variable is only for the Consenso test cache.
process.env.XDG_CACHE_HOME = join(runDirectory, 'cache')

const {
  CodexAdapter,
} = await import('../dist/codex-adapter.js')
const {
  createWebServer,
  runConsensusDebate,
} = await import('../dist/web-server.js')
const { MemoryTranslationCache } = await import('../dist/translation-cache.js')
const { MemoryWorkflowSessionStore } = await import('../dist/workflow-sessions.js')
const { MemoryUserPreferencesStore } = await import('../dist/user-preferences.js')

const wire = {
  direct: [],
  consensus: [],
  chat: [],
}
const stream = {
  direct: [],
  consensus: [],
  chatFirst: [],
  chatSecond: [],
  chatParticipant: [],
}
const adapters = []
const evidence = {
  phase: 'Fase 1',
  transport: 'Codex App Server oficial via stdio JSONL',
  model: MODEL,
  effort: EFFORT,
  authentication: {
    mechanism: 'account/read do App Server oficial',
    credentialDataCaptured: false,
  },
  direct: {},
  brain: {},
  participant: {},
  chat: {},
  protocol: {},
  shutdown: {},
}
let webServer
let failure

function preview(value, limit = 240) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}

function recordWire(scope, direction, message) {
  const params = message?.params && typeof message.params === 'object' ? message.params : {}
  const entry = {
    direction,
    ...(typeof message?.method === 'string' ? { method: message.method } : {}),
    ...(typeof message?.id === 'number' ? { id: message.id } : {}),
  }
  if (typeof params.threadId === 'string') entry.threadId = params.threadId
  if (typeof params.turnId === 'string') entry.turnId = params.turnId
  if (typeof params.model === 'string') entry.model = params.model
  if (typeof params.effort === 'string') entry.effort = params.effort
  if (typeof params.approvalPolicy === 'string') entry.approvalPolicy = params.approvalPolicy
  if (params.sandboxPolicy && typeof params.sandboxPolicy === 'object') {
    entry.sandboxPolicy = params.sandboxPolicy
  }
  if (typeof params.itemId === 'string') entry.itemId = params.itemId
  if (typeof params.delta === 'string') {
    entry.deltaLength = params.delta.length
    entry.deltaPreview = preview(params.delta, 100)
  }
  if (params.item && typeof params.item === 'object') {
    const item = params.item
    if (typeof item.id === 'string') entry.itemId = item.id
    if (typeof item.type === 'string') entry.itemType = item.type
    if (typeof item.text === 'string') {
      entry.textLength = item.text.length
      entry.textPreview = preview(item.text)
    }
  }
  if (message?.method === 'turn/start' && Array.isArray(params.input)) {
    const text = params.input
      .filter(block => block && typeof block === 'object' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
    entry.promptLength = text.length
    entry.promptPreview = preview(text, 700)
    entry.promptMarkers = {
      originalTask: text.includes('ORIGINAL TASK'),
      planBlock: text.includes('<plano-acordado>'),
      proofMarker: text.includes('PROVA:'),
      phase1Sentinel: text.includes('SENTINELA_PHASE1_LUNA'),
      chatContextSentinel: text.includes('PHASE1_CHAT_CONTEXT_20260830'),
      peerPositions: text.includes('POSIÇÕES DOS COLEGAS NESTA RODADA:'),
    }
  }
  if (message?.method === 'turn/completed') {
    const turn = params.turn && typeof params.turn === 'object' ? params.turn : {}
    if (typeof turn.id === 'string') entry.turnId = turn.id
    if (typeof turn.status === 'string') entry.status = turn.status
  }
  if (message?.result && typeof message.result === 'object') {
    const result = message.result
    if (result.thread && typeof result.thread === 'object' && typeof result.thread.id === 'string') {
      entry.resultThreadId = result.thread.id
    }
    if (result.turn && typeof result.turn === 'object' && typeof result.turn.id === 'string') {
      entry.resultTurnId = result.turn.id
    }
  }
  wire[scope].push(entry)
}

function recordEvent(target, event) {
  const entry = { type: event.type }
  for (const key of [
    'origin', 'speakerRuntime', 'speakerLabel', 'round', 'phase', 'status', 'itemId', 'model',
    'label', 'runtime', 'state', 'access', 'verdict', 'providerId', 'stopReason',
  ]) {
    if (event[key] !== undefined) entry[key] = event[key]
  }
  if (typeof event.delta === 'string') {
    entry.deltaLength = event.delta.length
    entry.deltaPreview = preview(event.delta, 100)
  }
  if (typeof event.text === 'string') {
    entry.textLength = event.text.length
    entry.textPreview = preview(event.text)
  }
  target.push(entry)
}

function makeAdapter(scope) {
  const adapter = new CodexAdapter({
    cwd: repository,
    model: MODEL,
    effort: EFFORT,
    onWireMessage: (direction, message) => {
      recordWire(scope, direction, message)
      if (scope !== 'direct' || !cancelState.enabled || direction !== 'outgoing') return
      if (message.method === 'turn/start') {
        cancelState.turnStarted = true
        cancelState.timer = setTimeout(() => {
          if (cancelState.settled || cancelState.requested) return
          cancelState.requested = true
          cancelState.trigger = 'turn-start-timeout'
          cancelState.controller?.abort()
        }, 1_000)
        cancelState.timer.unref?.()
      } else if (message.method === 'turn/interrupt') {
        cancelState.interruptObserved = true
      }
    },
  })
  adapters.push({ scope, adapter })
  return adapter
}

function ensure(condition, message) {
  if (!condition) throw new Error(message)
}

function methods(scope) {
  return wire[scope].filter(entry => entry.method).map(entry => entry.method)
}

function turnStarts(scope) {
  return wire[scope].filter(entry => entry.method === 'turn/start')
}

function completedTurns(scope) {
  return wire[scope].filter(entry => entry.method === 'turn/completed')
}

function eventTypes(target) {
  return target.map(event => event.type)
}

async function wait(milliseconds) {
  await new Promise(resolve => setTimeout(resolve, milliseconds))
}

async function waitFor(label, check, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await check()
    if (last) return last
    await wait(100)
  }
  throw new Error(`${label} não ficou pronto a tempo: ${preview(JSON.stringify(last), 500)}`)
}

async function getJson(origin, path) {
  const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(30_000) })
  const body = await response.text()
  if (!response.ok) throw new Error(`GET ${path} retornou ${response.status}: ${body}`)
  return JSON.parse(body)
}

async function postNdjson(origin, path, body) {
  const response = await fetch(`${origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  })
  if (!response.ok) {
    throw new Error(`POST ${path} retornou ${response.status}: ${await response.text()}`)
  }
  ensure(response.body, `POST ${path} não retornou um corpo NDJSON.`)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const events = []
  let pending = ''
  let chunks = 0
  while (true) {
    const next = await reader.read()
    if (next.done) break
    chunks += 1
    pending += decoder.decode(next.value, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) {
      if (line.trim()) events.push(JSON.parse(line))
    }
  }
  pending += decoder.decode()
  if (pending.trim()) events.push(JSON.parse(pending))
  return { events, chunks }
}

function lastEvent(events, type) {
  return [...events].reverse().find(event => event.type === type)
}

function streamSummary(events, extra = {}) {
  const deltas = events.filter(event => event.type === 'message_delta' || event.type === 'claude_delta')
  const messages = events.filter(event => event.type === 'message' || event.type === 'codex_message')
  return {
    eventCount: events.length,
    eventTypes: events.map(event => event.type),
    deltaCount: deltas.length,
    deltaLengths: deltas.map(event => event.deltaLength ?? 0),
    finalMessageCount: messages.length,
    completion: lastEvent(events, 'done')?.type === 'done',
    ...extra,
  }
}

const cancelState = {
  enabled: false,
  settled: false,
  requested: false,
  turnStarted: false,
  interruptObserved: false,
  trigger: undefined,
  controller: undefined,
  timer: undefined,
}

async function runDirectLifecycle() {
  const adapter = makeAdapter('direct')
  const models = await adapter.listModels()
  const luna = models.find(model => model.id === MODEL)
  ensure(luna, `O App Server não anunciou ${MODEL}.`)
  ensure(luna.supportedEfforts?.includes(EFFORT), `${MODEL} não anunciou o esforço ${EFFORT}.`)

  const firstEvents = []
  const first = await adapter.run({
    prompt: 'Memorize o identificador PHASE1_DIRECT_CONTEXT_20260830. Responda brevemente contendo DIRECT_MEMORIZED.',
    onEvent: event => recordEvent(firstEvents, event),
  })
  const secondEvents = []
  const second = await adapter.run({
    prompt: 'Qual identificador pedi para memorizar no turno anterior? Responda contendo exatamente PHASE1_DIRECT_CONTEXT_20260830.',
    onEvent: event => recordEvent(secondEvents, event),
  })
  ensure(first.status === 'completed', `Primeiro turno direto terminou com ${first.status}.`)
  ensure(second.status === 'completed', `Segundo turno direto terminou com ${second.status}.`)
  ensure(first.threadId === second.threadId, 'Os dois turnos diretos não usaram a mesma thread.')
  ensure(second.text.includes('PHASE1_DIRECT_CONTEXT_20260830'), 'A segunda resposta não demonstrou continuidade contextual.')
  ensure(firstEvents.some(event => event.type === 'message_delta'), 'O primeiro turno direto não teve delta incremental.')
  ensure(secondEvents.some(event => event.type === 'message_delta'), 'O segundo turno direto não teve delta incremental.')

  cancelState.enabled = true
  cancelState.controller = new AbortController()
  const cancelEvents = []
  const cancelRun = adapter.run({
    prompt: 'Escreva uma resposta deliberadamente longa, com muitos parágrafos, para permitir cancelamento durante a geração. Não use ferramentas.',
    signal: cancelState.controller.signal,
    onEvent: event => {
      recordEvent(cancelEvents, event)
      if (!cancelState.requested && !cancelState.settled && ['message_delta', 'reasoning', 'activity'].includes(event.type)) {
        cancelState.requested = true
        cancelState.trigger = event.type
        cancelState.controller.abort()
      }
    },
  })
  let cancellationError
  try {
    await cancelRun
  } catch (error) {
    cancellationError = error
  } finally {
    cancelState.settled = true
    if (cancelState.timer) clearTimeout(cancelState.timer)
  }
  ensure(cancelState.turnStarted, 'O cancelamento não observou um turn/start real.')
  ensure(cancelState.requested, 'O cancelamento não ocorreu durante um evento/turno real.')
  ensure(cancellationError?.reason === 'aborted', `O cancelamento terminou com erro inesperado: ${cancellationError?.message}`)
  ensure(cancelState.interruptObserved, 'O protocolo não registrou turn/interrupt.')

  const threadAfterCancel = adapter.threadId
  ensure(threadAfterCancel === first.threadId, 'A thread não permaneceu identificável após o cancelamento.')
  const recoveryEvents = []
  const recovery = await adapter.run({
    prompt: 'Continue a sessão após o turno cancelado. Responda exatamente RECOVERY_OK.',
    onEvent: event => recordEvent(recoveryEvents, event),
  })
  ensure(recovery.threadId === threadAfterCancel, 'A recuperação abriu outra thread silenciosamente.')
  ensure(recovery.status === 'completed', `A recuperação terminou com ${recovery.status}.`)
  ensure(recovery.text.includes('RECOVERY_OK'), 'A recuperação não produziu a confirmação esperada.')

  evidence.direct = {
    modelCatalogEntry: luna,
    threadId: first.threadId,
    firstTurn: {
      status: first.status,
      textPreview: preview(first.text),
      streaming: streamSummary(firstEvents),
    },
    secondTurn: {
      status: second.status,
      textPreview: preview(second.text),
      continuityMarker: 'PHASE1_DIRECT_CONTEXT_20260830',
      continuityObserved: true,
      streaming: streamSummary(secondEvents),
    },
    sameThread: true,
    cancellation: {
      requestedAfter: cancelState.trigger,
      turnStarted: cancelState.turnStarted,
      interruptObserved: cancelState.interruptObserved,
      errorReason: cancellationError.reason,
      threadAfterCancel,
      postCancellationState: 'thread id retained; next turn resumed it',
      streamingBeforeCancel: streamSummary(cancelEvents),
      recovery: {
        threadId: recovery.threadId,
        status: recovery.status,
        marker: 'RECOVERY_OK',
        continuityObserved: true,
        streaming: streamSummary(recoveryEvents),
      },
    },
    protocolMethods: methods('direct'),
  }
  await adapter.close()
}

async function runRealBrainDebate() {
  const adapter = makeAdapter('consensus')
  await adapter.probe()
  const events = []
  const cache = new MemoryTranslationCache()
  const result = await runConsensusDebate({
    codex: adapter,
    cache,
    sessionId: 'phase1-consensus-session-20260830',
    prompt:
      'Validação real do protocolo de múltiplas rodadas, sem editar arquivos e sem executar comandos. ' +
      'Inclua literalmente SENTINELA_PHASE1_LUNA na posição. Esta é uma validação de contrato: se a primeira ' +
      'posição não explicar como a sentinela será preservada, registre uma objeção crítica com BLOQUEIO: ' +
      'sentinela não preservada e CONSENSO: NÃO; em uma rodada posterior, revise a posição e reavalie. ' +
      'Não implemente nada.',
    claudePosition: '',
    runClaudeRound: async () => {
      throw new Error('Claude não deve ser acionado no E2E do cérebro Codex.')
    },
    emit: event => {
      recordEvent(events, event)
      recordEvent(stream.consensus, event)
    },
    appendHistory: async () => undefined,
    requestElicitation: async () => ({ choice: 'deny' }),
    brain: {
      runtime: 'codex',
      providerId: 'codex',
      seat: 0,
      modelId: MODEL,
      effort: EFFORT,
      access: 'opinion',
      label: 'Codex cérebro Luna',
    },
    respondents: [{
      runtime: 'codex',
      providerId: 'codex',
      seat: 1,
      modelId: MODEL,
      effort: EFFORT,
      access: 'opinion',
      label: 'Codex participante Luna',
    }],
    maxRounds: 2,
  })
  const phases = events.filter(event => event.type === 'consensus').map(event => event.phase)
  const statuses = events
    .filter(event => event.type === 'participant_status')
    .map(event => ({ label: event.speakerLabel ?? event.label, runtime: event.speakerRuntime ?? event.runtime, round: event.round, state: event.state }))
  ensure(phases.includes('started'), 'O cérebro não publicou o início do debate.')
  ensure(phases.includes('codex'), 'O cérebro não publicou a fase Codex.')
  ensure(statuses.some(status => status.runtime === 'codex' && status.label === 'Codex cérebro Luna'), 'O assento do cérebro Codex não foi observado.')
  ensure(statuses.some(status => status.runtime === 'codex' && status.label === 'Codex participante Luna'), 'O assento participante Codex não foi observado.')
  ensure(turnStarts('consensus').length >= 2, 'O debate real não executou os dois turnos mínimos cérebro/participante.')
  ensure(turnStarts('consensus').every(turn => turn.model === MODEL && turn.effort === EFFORT), 'Algum turno do debate fugiu de Luna/low.')
  ensure(turnStarts('consensus').some(turn => turn.promptMarkers?.originalTask && turn.promptMarkers.phase1Sentinel), 'O contexto/sentinela não chegou ao prompt real do cérebro.')
  ensure(completedTurns('consensus').length >= 2, 'O protocolo não publicou conclusão dos turnos do debate.')

  // A separate one-round exchange proves the participant-to-participant
  // context contract without spending a second real model. The direct
  // debate port accepts two distinct seats backed by the same Luna model;
  // the HTTP boundary still rejects duplicate selections from a browser.
  const participantContextEvents = []
  const participantContextResult = await runConsensusDebate({
    codex: adapter,
    cache: new MemoryTranslationCache(),
    sessionId: 'phase1-consensus-participant-context-20260830',
    prompt:
      'Validação real do contexto entre participantes, sem editar arquivos e sem executar comandos. ' +
      'Inclua literalmente SENTINELA_PHASE1_LUNA. Para manter esta validação em uma rodada, ' +
      'aponte uma objeção concreta e termine com CONSENSO: NÃO. Não implemente nada.',
    claudePosition: 'Posição base preparada para a validação de contexto entre participantes.',
    runClaudeRound: async () => {
      throw new Error('Claude não deve ser acionado na prova real de contexto Codex.')
    },
    emit: event => {
      recordEvent(participantContextEvents, event)
      recordEvent(stream.consensus, event)
    },
    appendHistory: async () => undefined,
    requestElicitation: async () => ({ choice: 'deny' }),
    brain: {
      runtime: 'claude',
      providerId: 'primary',
      seat: 0,
      access: 'opinion',
      label: 'Posição base (sem chamada Claude)',
    },
    respondents: [
      {
        runtime: 'codex',
        providerId: 'codex',
        seat: 1,
        modelId: MODEL,
        effort: EFFORT,
        access: 'opinion',
        label: 'Codex participante Luna A',
      },
      {
        runtime: 'codex',
        providerId: 'codex',
        seat: 2,
        modelId: MODEL,
        effort: EFFORT,
        access: 'opinion',
        label: 'Codex participante Luna B',
      },
    ],
    maxRounds: 1,
  })
  const contextTurnStarts = turnStarts('consensus').slice(-2)
  const contextStatuses = participantContextEvents
    .filter(event => event.type === 'participant_status')
    .map(event => ({ label: event.speakerLabel ?? event.label, runtime: event.speakerRuntime ?? event.runtime, round: event.round, state: event.state }))
  ensure(contextTurnStarts.length === 2, 'A prova de contexto não executou os dois participantes Codex.')
  ensure(contextTurnStarts.every(turn => turn.model === MODEL && turn.effort === EFFORT), 'A prova de contexto fugiu de Luna/low.')
  ensure(contextTurnStarts[1]?.promptMarkers?.peerPositions, 'O segundo participante não recebeu posições do participante anterior no protocolo.')
  ensure(contextTurnStarts[1]?.promptMarkers?.originalTask && contextTurnStarts[1]?.promptMarkers?.phase1Sentinel, 'O segundo participante não recebeu tarefa/sentinela.')
  ensure(contextStatuses.some(status => status.label === 'Codex participante Luna A' && status.runtime === 'codex'), 'O primeiro participante da prova de contexto não foi identificado.')
  ensure(contextStatuses.some(status => status.label === 'Codex participante Luna B' && status.runtime === 'codex'), 'O segundo participante da prova de contexto não foi identificado.')
  ensure(completedTurns('consensus').length >= 4, 'A prova de contexto não publicou as conclusões dos turnos reais.')

  evidence.brain = {
    result,
    threadId: turnStarts('consensus')[0]?.threadId,
    maxRoundsConfigured: 2,
    roundsObserved: [...new Set(statuses.filter(status => status.runtime === 'codex').map(status => status.round).filter(Boolean))],
    multipleRoundsObserved: new Set(statuses.filter(status => status.runtime === 'codex').map(status => status.round)).size > 1,
    sentinel: 'SENTINELA_PHASE1_LUNA',
    sentinelObservedInProtocolInput: true,
    phases,
    statuses,
    streaming: streamSummary(events, { origin: 'debate', runtime: 'codex' }),
    protocolMethods: methods('consensus'),
  }
  evidence.participant = {
    role: 'Codex participante Luna B',
    runtime: 'codex',
    threadId: contextTurnStarts[1]?.threadId,
    opinionIdentified: contextStatuses.some(status => status.label === 'Codex participante Luna B' && status.runtime === 'codex'),
    contextMarkers: {
      originalTask: contextTurnStarts[1]?.promptMarkers?.originalTask === true,
      sentinel: contextTurnStarts[1]?.promptMarkers?.phase1Sentinel === true,
      peerPositions: contextTurnStarts[1]?.promptMarkers?.peerPositions === true,
    },
    previousParticipant: 'Codex participante Luna A',
    previousParticipantContextObserved: true,
    result: participantContextResult,
    streaming: streamSummary(participantContextEvents.filter(event => event.speakerLabel === 'Codex participante Luna B')),
  }
  await adapter.close()
}

function providerProfiles() {
  return {
    primary: {
      id: 'primary',
      role: 'subscription',
      configDir: join(runDirectory, 'claude-primary'),
      label: 'Claude stub (não utilizado)',
    },
    implementer: {
      id: 'implementer',
      role: 'gateway',
      configDir: join(runDirectory, 'claude-implementer'),
      label: 'Implementador stub (não utilizado)',
    },
  }
}

function unavailableKiro() {
  return { status: 'unavailable', available: false, issue: 'kiro-cli-not-found', models: [] }
}

function unavailableAntigravity() {
  return { status: 'unavailable', available: false, authenticated: false, issue: 'antigravity-cli-not-found', models: [] }
}

function unavailableClaudeCode() {
  return { status: 'unavailable', available: false, authenticated: false, issue: 'claude-code-not-found', models: [], effortLevels: [] }
}

async function runRealChat() {
  const adapter = makeAdapter('chat')
  const profiles = providerProfiles()
  webServer = createWebServer({
    cwd: repository,
    translate: false,
    createCodex: () => adapter,
    workflowStore: new MemoryWorkflowSessionStore(),
    preferencesStore: new MemoryUserPreferencesStore(),
    providerProfiles: profiles,
    validateProviderProfiles: async () => ({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: false, issue: 'missing-config' },
    }),
    fetchClaudeCatalog: async () => ({ commands: [], models: [] }),
    probeClaudeProfile: async () => ({ commands: [], models: [] }),
    readImplementerModels: async () => ({ entries: [] }),
    discoverKiro: async () => unavailableKiro(),
    discoverAntigravity: async () => unavailableAntigravity(),
    discoverClaudeCode: async () => unavailableClaudeCode(),
    resolvePermissionMode: async () => 'default',
  })
  await new Promise((resolve, reject) => {
    webServer.once('error', reject)
    webServer.listen(0, '127.0.0.1', resolve)
  })
  const address = webServer.address()
  ensure(address && typeof address === 'object', 'O Chat E2E não obteve uma porta.')
  const origin = `http://127.0.0.1:${address.port}`
  const state = await waitFor('discovery Codex', async () => {
    const current = await getJson(origin, '/api/codex')
    return current.status === 'available' && current.models.some(model => model.id === MODEL) ? current : undefined
  })
  ensure(state.available === true, 'O Chat não publicou o Codex como disponível.')
  const stateWithCatalog = await waitFor('catálogo unificado Codex', async () => {
    const current = await getJson(origin, '/api/state')
    const group = current.providerCatalog?.groups?.find(group => group.providerId === 'codex')
    return group?.ready && group.options?.some(option => option.modelId === MODEL) ? { current, group } : undefined
  })

  const firstResponse = await postNdjson(origin, '/api/turn', {
    mode: 'chat',
    prompt: 'Guarde na memória desta mesma conversa o identificador PHASE1_CHAT_CONTEXT_20260830. Responda contendo CHAT_MEMORIZED.',
    providerId: 'codex',
    modelId: MODEL,
    effort: EFFORT,
    codexEffort: EFFORT,
    translate: false,
    participants: [],
  })
  firstResponse.events.forEach(event => recordEvent(stream.chatFirst, event))
  const firstDone = lastEvent(firstResponse.events, 'done')
  const firstMessage = firstResponse.events.find(event => event.type === 'message' && event.origin === 'brain')
  ensure(firstDone?.conversationId, 'O primeiro Chat não criou conversationId.')
  ensure(firstMessage?.speakerRuntime === 'codex', 'O primeiro Chat caiu em outro runtime.')
  ensure(firstResponse.events.some(event => event.type === 'claude_delta' && event.speakerRuntime === 'codex'), 'O Chat não mostrou streaming incremental do cérebro.')

  const secondResponse = await postNdjson(origin, '/api/turn', {
    mode: 'chat',
    prompt: 'Qual identificador pedi para guardar no turno anterior? Responda contendo exatamente PHASE1_CHAT_CONTEXT_20260830.',
    providerId: 'codex',
    modelId: MODEL,
    effort: EFFORT,
    codexEffort: EFFORT,
    translate: false,
    participants: [],
  })
  secondResponse.events.forEach(event => recordEvent(stream.chatSecond, event))
  const secondDone = lastEvent(secondResponse.events, 'done')
  const secondMessage = secondResponse.events.find(event => event.type === 'message' && event.origin === 'brain')
  ensure(secondDone?.conversationId === firstDone.conversationId, 'Os turnos do Chat não ficaram na mesma conversa lógica.')
  ensure(secondMessage?.speakerRuntime === 'codex', 'O segundo Chat caiu em outro runtime.')
  ensure(secondMessage?.text?.includes('PHASE1_CHAT_CONTEXT_20260830'), 'O segundo Chat não demonstrou continuidade contextual real.')
  ensure(secondResponse.events.some(event => event.type === 'claude_delta' && event.speakerRuntime === 'codex'), 'O segundo Chat não mostrou streaming incremental.')

  const participantResponse = await postNdjson(origin, '/api/turn', {
    mode: 'chat',
    prompt: 'Responda brevemente e inclua exatamente PARTICIPANT_LUNA_OK.',
    providerId: 'codex',
    modelId: MODEL,
    effort: EFFORT,
    codexEffort: EFFORT,
    translate: false,
    participants: [{ providerId: 'codex', modelId: MODEL, effort: EFFORT, access: 'opinion' }],
  })
  participantResponse.events.forEach(event => recordEvent(stream.chatParticipant, event))
  const participantMessage = participantResponse.events.find(event => event.type === 'codex_message' && event.origin === 'participant')
  ensure(participantMessage?.speakerRuntime === 'codex', 'O participante Codex foi despachado para outro runtime.')
  ensure(participantMessage?.text?.includes('PARTICIPANT_LUNA_OK'), 'A resposta do participante Codex não chegou ao Chat.')
  ensure(participantResponse.events.some(event => event.type === 'participant_status' && event.runtime === 'codex' && event.state === 'done'), 'O estado final do participante não foi publicado.')
  ensure(participantResponse.events.some(event => event.type === 'claude_delta' && event.origin === 'participant' && event.speakerRuntime === 'codex'), 'O participante não teve streaming incremental.')
  ensure(!participantResponse.events.some(event => ['claude', 'kiro', 'antigravity'].includes(event.speakerRuntime)), 'O dispatch do Chat usou outro runtime.')

  const chatThreads = turnStarts('chat').map(turn => turn.threadId)
  const chatMethods = methods('chat')
  ensure(chatThreads.length >= 4, 'O Chat E2E não executou cérebro, continuidade e participante.')
  ensure(chatThreads[0] === chatThreads[1], 'Os dois turnos principais do Chat não usaram a mesma thread.')
  ensure(chatThreads[2] === chatThreads[0], 'O cérebro do Chat não reutilizou sua thread principal.')
  ensure(chatThreads[3] && chatThreads[3] !== chatThreads[0], 'O participante não recebeu uma thread própria.')
  ensure(turnStarts('chat').every(turn => turn.model === MODEL && turn.effort === EFFORT), 'Algum turno do Chat fugiu de Luna/low.')

  evidence.chat = {
    discovery: {
      status: state.status,
      available: state.available,
      modelObserved: MODEL,
      officialAuthProbeObserved: methods('chat').includes('account/read'),
      providerCatalog: {
        published: true,
        providerId: stateWithCatalog.group.providerId,
        ready: stateWithCatalog.group.ready,
        roles: stateWithCatalog.group.roles,
        modelIds: stateWithCatalog.group.options.map(option => option.modelId),
      },
    },
    conversationId: firstDone.conversationId,
    firstTurn: {
      threadId: chatThreads[0],
      chunksRead: firstResponse.chunks,
      streaming: streamSummary(stream.chatFirst),
      brainRuntime: 'codex',
    },
    secondTurn: {
      threadId: chatThreads[1],
      sameThread: chatThreads[0] === chatThreads[1],
      continuityMarker: 'PHASE1_CHAT_CONTEXT_20260830',
      continuityObserved: true,
      chunksRead: secondResponse.chunks,
      streaming: streamSummary(stream.chatSecond),
      brainRuntime: 'codex',
    },
    participant: {
      threadId: chatThreads[3],
      runtime: 'codex',
      marker: 'PARTICIPANT_LUNA_OK',
      statusStates: participantResponse.events.filter(event => event.type === 'participant_status').map(event => event.state),
      chunksRead: participantResponse.chunks,
      streaming: streamSummary(stream.chatParticipant),
      responseObserved: true,
    },
    dispatch: {
      selectedProvider: 'codex',
      allChatTurnStartsUseModel: MODEL,
      allChatTurnStartsUseEffort: EFFORT,
      fallbackRuntimeObserved: false,
    },
    protocolMethods: chatMethods,
  }
}

async function closeHttpServer() {
  if (!webServer || !webServer.listening) return
  await webServer.closeGracefully()
  await waitFor('shutdown do Chat', async () => {
    const chat = adapters.find(entry => entry.scope === 'chat')?.adapter
    return chat?.lastShutdown ? true : undefined
  }, 10_000)
}

async function writeReport() {
  evidence.protocol = {
    direction: 'JSONL newline-delimited, sem cabeçalhos JSON-RPC',
    scopes: Object.fromEntries(Object.entries(wire).map(([scope, messages]) => [scope, {
      messageCount: messages.length,
      methods: [...new Set(messages.map(message => message.method).filter(Boolean))],
      messages,
    }])),
    messageDeltaEvents: Object.fromEntries(Object.entries(stream).map(([scope, events]) => [scope, {
      count: events.filter(event => event.type === 'message_delta' || event.type === 'claude_delta').length,
      eventTypes: eventTypes(events),
    }])),
  }
  evidence.shutdown = {
    serverClosed: !webServer || !webServer.listening,
    adapters: adapters.map(entry => ({
      scope: entry.scope,
      shutdown: entry.adapter.lastShutdown,
      cleanEof: entry.adapter.lastShutdown?.escalation === 'eof',
      noOrphanEvidence: entry.adapter.lastShutdown?.code === 0,
    })),
  }
  await mkdir(join(REPORT_PATH, '..'), { recursive: true })
  await writeFile(REPORT_PATH, `${JSON.stringify({ ...evidence, ...(failure ? { failure: failure.message } : { outcome: 'passed' }) }, null, 2)}\n`)
}

try {
  await runDirectLifecycle()
  await runRealBrainDebate()
  await runRealChat()
} catch (error) {
  failure = error instanceof Error ? error : new Error(String(error))
} finally {
  try {
    await closeHttpServer()
  } catch (error) {
    failure ??= error instanceof Error ? error : new Error(String(error))
  }
  for (const entry of adapters) {
    try {
      await entry.adapter.close()
    } catch (error) {
      failure ??= error instanceof Error ? error : new Error(String(error))
    }
  }
  await writeReport()
}

if (failure) {
  console.error(`Codex Fase 1 E2E falhou: ${failure.message}`)
  console.error(`Evidência parcial: ${REPORT_PATH}`)
  process.exitCode = 1
} else {
  console.log(`Codex Fase 1 E2E passou. Evidência: ${REPORT_PATH}`)
}
