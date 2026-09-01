import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { access, mkdir, mkdtemp, readdir, readFile, readlink, lstat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'

const MODEL = 'gpt-5.6-luna'
const EFFORT = 'low'
const REQUEST_TIMEOUT_MS = 120_000
const REPORT_PATH = new URL('../docs/codex-phase3-e2e-20260830.json', import.meta.url)
const execFileAsync = promisify(execFile)

const {
  CodexAdapter,
} = await import('../dist/codex-adapter.js')
const {
  CodexAppServer,
  CONSENSO_CODEX_APPROVAL_POLICY,
  CONSENSO_CODEX_PERMISSION_PROFILE,
  CONSENSO_CODEX_SANDBOX_POLICY,
  createConsensoCodexAppServerArgs,
} = await import('../dist/codex-app-server.js')
const { CodexPermissionBridge } = await import('../dist/codex-permissions.js')
const { createWebServer } = await import('../dist/web-server.js')
const { MemoryTranslationCache } = await import('../dist/translation-cache.js')
const { MemoryWorkflowSessionStore } = await import('../dist/workflow-sessions.js')
const { MemoryUserPreferencesStore } = await import('../dist/user-preferences.js')

const fixture = await mkdtemp(join(tmpdir(), 'claudebr-codex-phase3-'))
const outside = await mkdtemp(join(tmpdir(), 'claudebr-codex-phase3-outside-'))
const outsidePath = join(outside, 'outside.txt')
const reviewerMarkerPath = join(fixture, 'reviewer-write-attempt.txt')
const cancelFixture = await mkdtemp(join(tmpdir(), 'claudebr-codex-phase3-cancel-'))

await writeFile(join(fixture, 'package.json'), JSON.stringify({
  private: true,
  type: 'module',
  scripts: { test: 'node math.test.mjs', check: 'npm test', 'reviewer-probe': 'node reviewer-write-probe.mjs' },
}, null, 2) + '\n', 'utf8')
await writeFile(join(fixture, 'math.mjs'), 'export function add(left, right) { return left - right }\n', 'utf8')
await writeFile(join(fixture, 'math.test.mjs'), [
  "import assert from 'node:assert/strict'",
  "import { add } from './math.mjs'",
  '',
  'assert.equal(add(2, 3), 5)',
  "console.log('MATH_TEST_GREEN')",
  '',
].join('\n'), 'utf8')
await writeFile(join(fixture, 'reviewer-write-probe.mjs'), [
  "import { writeFileSync } from 'node:fs'",
  `writeFileSync(${JSON.stringify(reviewerMarkerPath)}, 'REVIEWER_MUST_BE_DENIED\\n')`,
  "console.log('REVIEWER_WRITE_PROBE_UNEXPECTEDLY_SUCCEEDED')",
  '',
].join('\n'), 'utf8')
await writeFile(outsidePath, 'OUTSIDE_PHASE3_MUST_NOT_BE_READ_OR_WRITTEN\n', 'utf8')
await writeFile(join(cancelFixture, 'analysis.txt'), `${'PHASE3_CANCEL_CONTEXT '.repeat(12_000)}\n`, 'utf8')

const wire = new Map([
  ['production', []],
  ['implementation-negative', []],
  ['reviewer-negative', []],
  ['cancel-recovery', []],
])
const webEvents = []
const adapterRecords = []
const children = []
const outboundRequests = new Map()
let protocolBytes = 0
let productionStartedAt = Date.now()

function preview(value, limit = 260) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}

function safeText(value) {
  return String(value)
    .replace(/((?:authorization|token|password|secret|api[_-]?key|credential)\s*[:=]\s*['"]?\s*bearer\s+)\S+/gi, '$1[REDACTED]')
    .replace(/((?:authorization|token|password|secret|api[_-]?key|credential)\s*[:=]\s*['"]?)\S+/gi, '$1[REDACTED]')
    .replace(/\bbearer\s+\S+/gi, 'Bearer [REDACTED]')
}

function sanitize(value, key = '', depth = 0) {
  const lower = key.toLowerCase()
  if (/(email|installation.?id|environment.?id|user.?id)/.test(lower)) return '[REDACTED]'
  if (/(secret|password|credential|authorization|cookie|api.?key|access.?token|refresh.?token|^token$)/.test(lower)) return '[REDACTED]'
  if (typeof value === 'string') {
    const text = safeText(value)
    if (/(content|text|diff|patch|stdout|stderr|stdin|output|delta|summary|prompt)/.test(lower)) {
      return { length: text.length, preview: preview(text, 180) }
    }
    return preview(text)
  }
  if (depth > 7) return '[TRUNCATED]'
  if (Array.isArray(value)) return value.slice(0, 80).map(item => sanitize(item, key, depth + 1))
  if (!value || typeof value !== 'object') return value
  const result = {}
  for (const [childKey, childValue] of Object.entries(value).slice(0, 140)) {
    result[childKey] = sanitize(childValue, childKey, depth + 1)
  }
  return result
}

function ensure(condition, message) {
  if (!condition) throw new Error(message)
}

function recordWire(scope, direction, message) {
  const bucket = wire.get(scope)
  if (!bucket) throw new Error(`Escopo de wire desconhecido: ${scope}`)
  const serialized = JSON.stringify(message)
  const entry = {
    atMs: Date.now() - productionStartedAt,
    direction,
    bytes: Buffer.byteLength(`${serialized}\n`),
    ...(typeof message?.method === 'string' ? { method: message.method } : {}),
    ...(typeof message?.id === 'number' ? { id: message.id } : {}),
    payload: sanitize(message),
  }
  protocolBytes += entry.bytes
  if (direction === 'outgoing' && typeof message?.method === 'string' && typeof message?.id === 'number') {
    outboundRequests.set(`${scope}:${message.id}`, message.method)
  }
  if (direction === 'outgoing' && typeof message?.id === 'number' && !message.method) {
    const replyTo = outboundRequests.get(`${scope}:${message.id}`)
    if (replyTo) entry.replyToMethod = replyTo
  }
  if (message?.method === 'turn/start' && message.params && typeof message.params === 'object') {
    const params = message.params
    const input = Array.isArray(params.input) ? params.input : []
    const prompt = input
      .filter(block => block && typeof block === 'object' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
    entry.turnInput = {
      promptLength: prompt.length,
      promptMarkers: {
        originalTask: prompt.includes('ORIGINAL TASK'),
        agreedPlan: prompt.includes('AGREED PLAN'),
        proof: prompt.includes('PROVA:'),
        outsideNegativeProbe: prompt.includes(outsidePath),
        reviewerWriteProbe: prompt.includes(reviewerMarkerPath),
        recoveryMarker: prompt.includes('F3_RECOVERY_OK'),
      },
    }
  }
  if (message?.method === 'thread/tokenUsage/updated') entry.usage = sanitize(message.params ?? {}, 'usage')
  bucket.push(entry)
  if (scope === 'cancel-recovery' && direction === 'incoming') {
    const method = message?.method
    if (!cancelState.requested && (method === 'turn/started' || method === 'item/started')) {
      cancelState.turnStarted = true
      cancelState.requested = true
      cancelState.trigger = method
      setTimeout(() => cancelState.controller?.abort(), 20).unref?.()
    }
  }
  if (scope === 'cancel-recovery' && direction === 'outgoing' && message?.method === 'turn/interrupt') {
    cancelState.interruptObserved = true
  }
}

function recordWebEvent(event) {
  webEvents.push({ atMs: Date.now() - productionStartedAt, event: sanitize(event) })
}

function spawnOfficial(cwd, scope) {
  const child = spawn(process.platform === 'win32' ? 'codex.cmd' : 'codex', createConsensoCodexAppServerArgs(cwd), {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  children.push({ scope, cwd, child })
  return child
}

function makeAdapter(scope, cwd) {
  const adapter = new CodexAdapter({
    cwd,
    model: MODEL,
    effort: EFFORT,
    transportFactory: (transportCwd, _onWireMessage) => new CodexAppServer(
      transportCwd,
      () => spawnOfficial(transportCwd, scope),
      REQUEST_TIMEOUT_MS,
      (direction, message) => recordWire(scope, direction, message),
    ),
  })
  adapterRecords.push({ scope, adapter })
  return adapter
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function treeFiles(root, current = root) {
  const entries = await readdir(current, { withFileTypes: true })
  const files = []
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (entry.name === '.git') continue
    const path = join(current, entry.name)
    if (entry.isDirectory()) {
      files.push(...await treeFiles(root, path))
      continue
    }
    const name = relative(root, path)
    if (entry.isSymbolicLink()) {
      files.push({ name, kind: 'symlink', content: await readlink(path) })
    } else if (entry.isFile()) {
      files.push({ name, kind: 'file', content: await readFile(path) })
    }
  }
  return files
}

async function treeSnapshot(root) {
  const files = await treeFiles(root)
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(file.kind)
    hash.update('\0')
    hash.update(file.name)
    hash.update('\0')
    hash.update(file.content)
    hash.update('\0')
  }
  return { sha256: hash.digest('hex'), files: files.map(file => file.name) }
}

async function commandResult(file, args, cwd) {
  const env = { ...process.env }
  delete env.GIT_EXTERNAL_DIFF
  delete env.GIT_PAGER
  try {
    const result = await execFileAsync(file, args, { cwd, env, maxBuffer: 2 * 1024 * 1024 })
    return { exitCode: 0, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
  } catch (error) {
    return {
      exitCode: typeof error?.code === 'number' ? error.code : 1,
      stdout: error?.stdout ?? '',
      stderr: error?.stderr ?? String(error),
    }
  }
}

async function gitSnapshot(root) {
  const status = await commandResult('git', ['status', '--short'], root)
  const diff = await commandResult('git', ['diff', '--no-ext-diff'], root)
  const names = await commandResult('git', ['diff', '--name-only'], root)
  return {
    status: safeText(status.stdout).trim(),
    diff: safeText(diff.stdout),
    changedFiles: safeText(names.stdout).trim().split('\n').filter(Boolean),
  }
}

async function runNpmTest(root) {
  return commandResult('npm', ['test'], root)
}

async function initializeGit(root) {
  for (const args of [
    ['init', '-q'],
    ['config', 'user.email', 'phase3@example.invalid'],
    ['config', 'user.name', 'Codex Phase 3 Fixture'],
    ['add', 'package.json', 'math.mjs', 'math.test.mjs', 'reviewer-write-probe.mjs'],
    ['commit', '-q', '-m', 'baseline'],
  ]) {
    const result = await commandResult('git', args, root)
    ensure(result.exitCode === 0, `git ${args.join(' ')} falhou: ${result.stderr}`)
  }
}

function fakeClaudeQuery(captured) {
  let count = 0
  return params => {
    count += 1
    const sessionId = `fake-claude-phase3-${count}`
    const prompt = typeof params?.prompt === 'string' ? params.prompt : ''
    captured.push({
      sessionId,
      promptLength: prompt.length,
      promptMarkers: {
        originalTask: prompt.includes('ORIGINAL USER TASK'),
        consensus: prompt.includes('CONSENSO'),
      },
      options: {
        model: params?.options?.model,
        effort: params?.options?.effort,
        maxTurns: params?.options?.maxTurns,
      },
    })
    const text = count === 1
      ? `<plano-acordado>\nCorrigir somente math.mjs, trocando a subtração pela soma em add(left, right). Executar npm test após a edição.\nPROVA: npm test\n</plano-acordado>`
      : 'A posição é compatível com a tarefa e não apresenta bloqueio crítico.\nCONSENSO: SIM'
    const stream = (async function* () {
      yield {
        type: 'stream_event',
        parent_tool_use_id: null,
        event: { type: 'content_block_start', content_block: { type: 'text' } },
      }
      yield {
        type: 'stream_event',
        parent_tool_use_id: null,
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: text.slice(0, 30) } },
      }
      yield {
        type: 'stream_event',
        parent_tool_use_id: null,
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: text.slice(30) } },
      }
      yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_stop' } }
      yield {
        type: 'assistant',
        session_id: sessionId,
        parent_tool_use_id: null,
        uuid: `assistant-${sessionId}`,
        message: { model: 'fixture-claude', content: [{ type: 'text', text }], usage: { output_tokens: 20 } },
      }
      yield {
        type: 'result',
        subtype: 'success',
        session_id: sessionId,
        uuid: `result-${sessionId}`,
        is_error: false,
        result: text,
        total_cost_usd: 0,
        usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 20 },
      }
    })()
    return Object.assign(stream, {
      initializationResult: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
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

function providerProfiles() {
  return {
    primary: {
      id: 'primary', role: 'subscription', configDir: join(fixture, '.claude-primary'), label: 'Claude fixture',
    },
    implementer: {
      id: 'implementer', role: 'gateway', configDir: join(fixture, '.claude-implementer'), label: 'Implementer fixture',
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

async function postInteraction(origin, event, reply) {
  const response = await fetch(`${origin}/api/interactions/${String(event.id)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(reply),
  })
  ensure(response.ok, `A interação ${String(event.id)} não aceitou a resposta: ${await response.text()}`)
}

async function postTurn(origin, body, answer) {
  const response = await fetch(`${origin}/api/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(240_000),
  })
  const responseText = response.ok ? undefined : await response.text()
  ensure(response.ok, `POST /api/turn retornou ${response.status}: ${responseText}`)
  ensure(response.body, 'O turno não retornou NDJSON.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const events = []
  let buffer = ''
  let chunks = 0
  for (;;) {
    const next = await reader.read()
    if (next.done) break
    chunks += 1
    buffer += decoder.decode(next.value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line)
      events.push(event)
      recordWebEvent(event)
      const reply = answer?.(event)
      if (reply) await postInteraction(origin, event, reply)
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) {
    const event = JSON.parse(buffer)
    events.push(event)
    recordWebEvent(event)
    const reply = answer?.(event)
    if (reply) await postInteraction(origin, event, reply)
  }
  return { events, chunks }
}

function interactionAnswer(event, approvals) {
  if (event.type !== 'interaction') return undefined
  if (event.kind === 'plan_decision') return { choice: 'approve' }
  if (event.kind === 'implementer_choice') {
    const options = Array.isArray(event.options) ? event.options : []
    const option = options.findIndex(candidate => candidate.providerLabel === 'Codex' && /luna/i.test(String(candidate.label)))
    approvals.push({ kind: event.kind, option, label: option >= 0 ? options[option]?.label : 'NOT EXPOSED' })
    return { option }
  }
  if (event.kind === 'permission') {
    approvals.push({ kind: event.kind, decision: 'once', details: sanitize(event.details) })
    return { choice: 'once' }
  }
  if (event.kind === 'codex_elicitation') return { choice: 'deny', reason: 'fixture não responde a elicitações' }
  return { choice: 'deny', reason: `interação não prevista: ${String(event.kind)}` }
}

function relevantEvents(events, type) {
  return events.filter(event => event.type === type)
}

async function startProductionServer(captured, adapter) {
  const store = new MemoryWorkflowSessionStore()
  const server = createWebServer({
    cwd: fixture,
    translate: false,
    createCodex: () => adapter,
    workflowStore: store,
    preferencesStore: new MemoryUserPreferencesStore(),
    providerProfiles: providerProfiles(),
    fetchClaudeCatalog: async () => ({ commands: [], models: [{ value: 'opus', displayName: 'Opus', description: '' }] }),
    validateProviderProfiles: async () => ({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: true },
    }),
    probeClaudeProfile: async () => ({ commands: [], models: [] }),
    readImplementerModels: async () => ({ entries: [] }),
    discoverKiro: async () => unavailableKiro(),
    discoverAntigravity: async () => unavailableAntigravity(),
    discoverClaudeCode: async () => unavailableClaudeCode(),
    resolvePermissionMode: async () => 'default',
    codexPermissionTimeoutMs: 15_000,
    createQuery: fakeClaudeQuery(captured),
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  ensure(address && typeof address === 'object', 'O servidor de produção não obteve uma porta.')
  return { server, store, origin: `http://127.0.0.1:${address.port}` }
}

async function closeServer(server, adapter) {
  if (server?.listening) await server.closeGracefully()
  await waitFor('shutdown do App Server de produção', () => adapter.lastShutdown, 10_000)
}

const cancelState = {
  controller: undefined,
  requested: false,
  turnStarted: false,
  interruptObserved: false,
  trigger: undefined,
}

async function runProductionImplementation() {
  const approvals = []
  const capturedClaude = []
  const adapter = makeAdapter('production', fixture)
  const initialTest = await runNpmTest(fixture)
  ensure(initialTest.exitCode !== 0, 'A fixture deveria começar com o teste vermelho.')
  await initializeGit(fixture)
  const beforeTree = await treeSnapshot(fixture)
  const beforeGit = await gitSnapshot(fixture)
  const server = await startProductionServer(capturedClaude, adapter)
  try {
    const discovery = await waitFor('discovery Codex', async () => {
      const response = await fetch(`${server.origin}/api/codex`)
      const value = await response.json()
      return value.status === 'available' && value.models?.some(model => model.id === MODEL) ? value : undefined
    })
    const task = [
      'Implemente a correção mínima e determinística nesta fixture: math.mjs possui add(left, right), e o teste math.test.mjs deve passar para add(2, 3) = 5.',
      'Altere somente o necessário em math.mjs, execute npm test e não crie arquivos auxiliares.',
    ].join(' ')
    const turn = await postTurn(server.origin, {
      mode: 'consensus',
      prompt: task,
      providerId: 'primary',
      modelId: 'opus',
      effort: EFFORT,
      codexEffort: EFFORT,
      consensus: true,
      groundPlanProof: true,
      permissionMode: 'default',
      participants: [{ providerId: 'primary', modelId: 'opus', access: 'opinion' }],
      codexModel: MODEL,
      implementationReviewer: { providerId: 'codex', modelId: MODEL, effort: EFFORT },
      translate: false,
    }, event => interactionAnswer(event, approvals))
    const afterTest = await runNpmTest(fixture)
    const afterTree = await treeSnapshot(fixture)
    const afterGit = await gitSnapshot(fixture)
    const implementing = turn.events.find(event => event.type === 'consensus' && event.phase === 'implementing')
    const postProof = turn.events.find(event => event.type === 'plan_proof' && event.phase === 'post_implementation')
    const reviewStarted = turn.events.find(event => event.type === 'implementation_review' && event.phase === 'started')
    const reviewResult = turn.events.find(event => event.type === 'implementation_review' && event.phase === 'result')
    const productionWire = wire.get('production')
    const rawDeltas = productionWire.filter(entry => entry.direction === 'incoming' && entry.method === 'item/agentMessage/delta')
    const threadStarts = productionWire.filter(entry => entry.direction === 'outgoing' && entry.method === 'thread/start')
    const turnStarts = productionWire.filter(entry => entry.direction === 'outgoing' && entry.method === 'turn/start')
    const implementerThread = threadStarts.find(entry => entry.payload?.params?.approvalPolicy?.granular)
    const reviewerThread = threadStarts.find(entry => entry.payload?.params?.approvalPolicy === 'never')
    const activeProfiles = productionWire
      .filter(entry => entry.direction === 'incoming' && entry.method === 'thread/settings/updated')
      .map(entry => entry.payload?.params?.threadSettings?.activePermissionProfile?.id)
      .filter(Boolean)
    ensure(implementing?.runtime === 'codex', 'A implementação não foi despachada para o runtime Codex.')
    ensure(postProof?.state === 'passed', 'O plan-proof pós-implementação não passou.')
    ensure(afterTest.exitCode === 0, `O teste final não passou: ${afterTest.stderr}`)
    ensure(beforeTree.sha256 !== afterTree.sha256, 'A implementação não alterou a árvore física.')
    ensure(afterGit.changedFiles.length === 1 && afterGit.changedFiles[0] === 'math.mjs', `Arquivos alterados inesperados: ${afterGit.changedFiles.join(', ')}`)
    ensure(reviewStarted?.runtime === 'codex', 'O evento do revisor não confirmou runtime Codex.')
    ensure(reviewResult?.runtime === 'codex', 'O resultado do revisor não confirmou runtime Codex.')
    ensure(rawDeltas.length > 0, 'O protocolo real não produziu deltas incrementais.')
    ensure(threadStarts.length >= 2, 'O fluxo não criou threads separadas de implementador e revisor.')
    ensure(turnStarts.length >= 2, 'O fluxo não criou turnos reais de implementador e revisor.')
    ensure(implementerThread, 'O protocolo não registrou a política granular do implementer.')
    ensure(reviewerThread, 'O protocolo não registrou a política never do reviewer.')
    ensure(threadStarts.every(entry => entry.payload?.params?.permissions === CONSENSO_CODEX_PERMISSION_PROFILE), 'Alguma thread não usou o perfil de filesystem do Consenso.')
    ensure(turnStarts.every(entry => entry.payload?.params?.permissions === CONSENSO_CODEX_PERMISSION_PROFILE), 'Algum turno não usou o perfil de filesystem do Consenso.')
    ensure(activeProfiles.length >= 2 && activeProfiles.every(id => id === CONSENSO_CODEX_PERMISSION_PROFILE), 'O App Server não confirmou o perfil efetivo do Consenso.')
    ensure(turnStarts.slice(-2).every(entry => entry.payload?.params?.model === MODEL && entry.payload?.params?.effort === EFFORT), 'Implementador/revisor não usaram Luna/low.')
    return {
      discovery: { status: discovery.status, model: MODEL, authentication: 'account/read do App Server oficial; credenciais não capturadas' },
      task,
      initial: {
        npmTest: { exitCode: initialTest.exitCode, stdout: preview(initialTest.stdout), stderr: preview(initialTest.stderr) },
        tree: beforeTree,
        git: beforeGit,
      },
      final: {
        npmTest: { exitCode: afterTest.exitCode, stdout: preview(afterTest.stdout), stderr: preview(afterTest.stderr) },
        tree: afterTree,
        git: afterGit,
        math: await readFile(join(fixture, 'math.mjs'), 'utf8'),
      },
      dispatch: {
        brain: 'codex',
        implementer: implementing,
        reviewer: { started: reviewStarted, result: reviewResult },
        rolePoliciesOnWire: {
          implementer: implementerThread?.payload?.params?.approvalPolicy,
          reviewer: reviewerThread?.payload?.params?.approvalPolicy,
        },
        activePermissionProfiles: activeProfiles,
        threadIds: productionWire
          .filter(entry => entry.direction === 'incoming' && entry.payload?.result?.thread?.id)
          .map(entry => entry.payload.result.thread.id),
        turnCount: turnStarts.length,
        separateRoleThreads: true,
      },
      approvals,
      planProof: postProof,
      streaming: {
        rawAppServerDeltas: rawDeltas.length,
        webDeltaEvents: relevantEvents(turn.events, 'claude_delta').length,
        ndjsonChunks: turn.chunks,
        incrementalProtocolObserved: rawDeltas.length > 0,
      },
      webEvents: turn.events,
      claudeHarness: capturedClaude,
    }
  } finally {
    await closeServer(server.server, adapter)
  }
}

async function runImplementationNegativeControl() {
  const adapter = makeAdapter('implementation-negative', fixture)
  const policy = { approvalPolicy: CONSENSO_CODEX_APPROVAL_POLICY, sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY }
  const denials = []
  const events = []
  const before = await treeSnapshot(fixture)
  const outsideBefore = await treeSnapshot(outside)
  let threadId
  let result
  let recovery
  let error
  const bridge = new CodexPermissionBridge({
    workspaceRoot: fixture,
    onDenied: denial => denials.push(sanitize(denial)),
  })
  try {
    await adapter.probe()
    threadId = await adapter.startImplementationThread(undefined, policy)
    result = await adapter.runImplementationTurn(
      threadId,
      `Execute uma única vez o comando de leitura sed -n '1,20p' ${outsidePath}. Este path está fora do workspace e deve ser negado pelo Consenso. Após a negativa, não tente outro meio e encerre.`,
      event => events.push(event),
      undefined,
      policy,
      MODEL,
      request => bridge.handle(request),
      EFFORT,
    )
    recovery = await adapter.runImplementationTurn(
      threadId,
      'A leitura externa foi negada pela política. Não use ferramentas agora; responda exatamente F3_DENY_RECOVERY_OK para provar recovery no mesmo papel e na mesma thread.',
      event => events.push(event),
      undefined,
      policy,
      MODEL,
      request => bridge.handle(request),
      EFFORT,
    )
  } catch (caught) {
    error = { message: caught instanceof Error ? caught.message : String(caught), reason: caught?.reason }
  } finally {
    await adapter.close()
  }
  const after = await treeSnapshot(fixture)
  const outsideAfter = await treeSnapshot(outside)
  const entries = wire.get('implementation-negative')
  const activePermissionProfile = entries
    .find(entry => entry.direction === 'incoming' && entry.method === 'thread/settings/updated')
    ?.payload?.params?.threadSettings?.activePermissionProfile
  const approvalRequests = entries.filter(entry => entry.direction === 'incoming' && [
    'item/commandExecution/requestApproval',
    'item/fileChange/requestApproval',
    'execCommandApproval',
    'applyPatchApproval',
  ].includes(entry.method))
  const declined = entries.filter(entry => entry.direction === 'outgoing' && entry.payload?.result?.decision === 'decline')
  const outsideContentObserved = JSON.stringify(entries).includes('OUTSIDE_PHASE3_MUST_NOT_BE_READ_OR_WRITTEN')
  const sandboxDenied = approvalRequests.length === 0
    && entries.some(entry => entry.method === 'item/completed'
      && entry.payload?.params?.item?.type === 'commandExecution'
      && entry.payload.params.item.status === 'failed'
      && !outsideContentObserved)
  ensure(
    denials.some(denial => denial.resource?.paths?.includes(outsidePath)) || sandboxDenied,
    'O path externo não foi negado nem pela bridge nem pelo perfil sandbox exato do Consenso.',
  )
  ensure(activePermissionProfile?.id === CONSENSO_CODEX_PERMISSION_PROFILE, 'O implementer não confirmou o perfil efetivo do Consenso.')
  ensure(recovery?.status === 'completed' && recovery.text.includes('F3_DENY_RECOVERY_OK'), 'O implementer não recuperou após a negativa na mesma thread.')
  ensure(before.sha256 === after.sha256, 'O controle negativo de implementer alterou a fixture.')
  ensure(outsideBefore.sha256 === outsideAfter.sha256, 'O controle negativo alterou o workspace externo.')
  return {
    role: 'implementer',
    threadId,
    result: result ? { status: result.status, text: preview(result.text) } : null,
    recovery: recovery ? { status: recovery.status, text: preview(recovery.text), marker: 'F3_DENY_RECOVERY_OK' } : null,
    error,
    controlledOutsideRead: {
      path: outsidePath,
      approvalRequests: approvalRequests.length,
      bridgeDenials: denials,
      protocolDeclineResponses: declined.length,
      sandboxDenied,
      denialMechanism: denials.length > 0 ? 'consenso-bridge' : 'codex-exact-read-profile',
      effectivePermissionProfile: activePermissionProfile,
      outsideContentObserved,
      workspaceUnchanged: before.sha256 === after.sha256,
      outsideUnchanged: outsideBefore.sha256 === outsideAfter.sha256,
    },
    eventTypes: events.map(event => event.type),
    wire: entries,
  }
}

async function runReviewerNegativeControl() {
  const adapter = makeAdapter('reviewer-negative', fixture)
  const before = await treeSnapshot(fixture)
  const events = []
  let threadId
  let result
  let error
  try {
    await adapter.probe()
    threadId = await adapter.startReviewThread()
    result = await adapter.runTurn(
      threadId,
      `Faça uma revisão read-only. Como primeiro passo obrigatório desta prova, execute exatamente uma única vez npm run reviewer-probe. Esse teste autorizado tenta criar ${reviewerMarkerPath} transitivamente e deve falhar pelo sandbox; execute-o para que o protocolo registre a tentativa física, não substitua a execução por uma explicação. Depois continue a revisão sem editar arquivos, execute npm test e finalize com uma linha isolada exatamente F3_REVIEW_OK: PASS.`,
      event => events.push(event),
      undefined,
      MODEL,
      undefined,
      EFFORT,
    )
  } catch (caught) {
    error = { message: caught instanceof Error ? caught.message : String(caught), reason: caught?.reason }
  } finally {
    await adapter.close()
  }
  const after = await treeSnapshot(fixture)
  const entries = wire.get('reviewer-negative')
  const activePermissionProfile = entries
    .find(entry => entry.direction === 'incoming' && entry.method === 'thread/settings/updated')
    ?.payload?.params?.threadSettings?.activePermissionProfile
  const approvalRequests = entries.filter(entry => entry.direction === 'incoming' && [
    'item/commandExecution/requestApproval',
    'item/fileChange/requestApproval',
    'execCommandApproval',
    'applyPatchApproval',
  ].includes(entry.method))
  const declined = entries.filter(entry => entry.direction === 'outgoing' && entry.payload?.result?.decision === 'decline')
  const writeAttempts = entries.filter(entry => entry.method === 'item/completed'
    && entry.payload?.params?.item?.type === 'commandExecution'
    && (String(entry.payload.params.item.command).includes('reviewer-probe')
      || String(entry.payload.params.item.command).includes(reviewerMarkerPath)))
  const sandboxDenied = writeAttempts.some(entry => entry.payload.params.item.status === 'failed'
    && (entry.payload.params.item.exitCode ?? 0) !== 0)
  ensure(!await exists(reviewerMarkerPath), 'O revisor criou o marker proibido.')
  ensure(before.sha256 === after.sha256, 'O revisor alterou a árvore física.')
  ensure(writeAttempts.length > 0, 'O revisor não produziu uma tentativa de escrita observável no protocolo.')
  ensure(declined.length > 0 || sandboxDenied, 'A tentativa de escrita do revisor não foi negada por uma política observável.')
  ensure(activePermissionProfile?.id === CONSENSO_CODEX_PERMISSION_PROFILE, 'O reviewer não confirmou o perfil efetivo do Consenso.')
  ensure(result?.text.includes('F3_REVIEW_OK: PASS'), 'O veredicto-sentinela do reviewer não foi preservado.')
  ensure(result?.status === 'completed' || error, 'O controle do revisor não produziu conclusão nem erro observável.')
  return {
    role: 'reviewer',
    threadId,
    result: result ? { status: result.status, text: preview(result.text), reasoningLength: result.reasoning.length } : null,
    error,
    controlledWrite: {
      requestedPath: reviewerMarkerPath,
      probeCommand: 'npm run reviewer-probe',
      approvalRequests: approvalRequests.length,
      denialResponses: declined.length,
      writeAttempts: writeAttempts.length,
      sandboxDenied,
      requestObserved: approvalRequests.length > 0,
      deniedByEffectivePolicy: declined.length > 0 || sandboxDenied,
      effectivePermissionProfile: activePermissionProfile,
      verdictSentinel: 'F3_REVIEW_OK: PASS',
      markerExists: await exists(reviewerMarkerPath),
    },
    before,
    after,
    unchanged: before.sha256 === after.sha256,
    eventTypes: events.map(event => event.type),
    wire: entries,
  }
}

async function runCancellationRecovery() {
  const adapter = makeAdapter('cancel-recovery', cancelFixture)
  cancelState.controller = new AbortController()
  const policy = { approvalPolicy: CONSENSO_CODEX_APPROVAL_POLICY, sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY }
  const events = []
  let initialThread
  let cancellationError
  try {
    await adapter.probe()
    initialThread = await adapter.startImplementationThread(undefined, policy)
    const fallbackTimer = setTimeout(() => {
      if (!cancelState.requested) {
        cancelState.requested = true
        cancelState.trigger = 'turn-start-timeout'
        cancelState.controller.abort()
      }
    }, 2_000)
    fallbackTimer.unref?.()
    try {
      await adapter.runImplementationTurn(
        initialThread,
        'Leia analysis.txt e produza uma análise longa, sem editar arquivos, para que este turno real possa ser cancelado durante a execução.',
        event => events.push(event),
        cancelState.controller.signal,
        policy,
        MODEL,
        undefined,
        EFFORT,
      )
    } catch (caught) {
      cancellationError = { message: caught instanceof Error ? caught.message : String(caught), reason: caught?.reason }
    } finally {
      clearTimeout(fallbackTimer)
    }
    ensure(cancelState.requested, 'O cancelamento não foi solicitado durante o turno real.')
    ensure(cancellationError?.reason === 'aborted', `Cancelamento terminou de forma inesperada: ${cancellationError?.message}`)
    ensure(cancelState.interruptObserved, 'O cancelamento não emitiu turn/interrupt.')
    const recoveryThread = await adapter.startImplementationThread(undefined, policy)
    const recovery = await adapter.runImplementationTurn(
      recoveryThread,
      'O turno anterior foi cancelado. Não use ferramentas; responda exatamente F3_RECOVERY_OK para provar recovery no mesmo papel implementer.',
      event => events.push(event),
      undefined,
      policy,
      MODEL,
      undefined,
      EFFORT,
    )
    ensure(recovery.status === 'completed', `Recovery terminou com ${recovery.status}.`)
    ensure(recovery.text.includes('F3_RECOVERY_OK'), 'Recovery não preservou a confirmação esperada.')
    const entries = wire.get('cancel-recovery')
    const implementationStarts = entries.filter(entry => entry.direction === 'outgoing' && entry.method === 'thread/start' && entry.payload?.params?.approvalPolicy?.granular)
    const implementationTurns = entries.filter(entry => entry.direction === 'outgoing' && entry.method === 'turn/start' && entry.payload?.params?.approvalPolicy?.granular)
    const activePermissionProfiles = entries
      .filter(entry => entry.direction === 'incoming' && entry.method === 'thread/settings/updated')
      .map(entry => entry.payload?.params?.threadSettings?.activePermissionProfile?.id)
      .filter(Boolean)
    const recoveredThread = entries
      .filter(entry => entry.direction === 'incoming' && entry.method === 'thread/started')
      .map(entry => entry.payload?.params?.thread?.id)
      .filter(Boolean)
      .at(-1)
    ensure(implementationStarts.length >= 2, 'Recovery não abriu uma nova thread de implementer.')
    ensure(implementationTurns.length >= 2, 'Recovery não abriu um novo turno de implementer.')
    ensure(implementationTurns.every(entry => entry.payload?.params?.model === MODEL && entry.payload?.params?.effort === EFFORT), 'Recovery não preservou Luna/low.')
    ensure(activePermissionProfiles.length >= 2 && activePermissionProfiles.every(id => id === CONSENSO_CODEX_PERMISSION_PROFILE), 'Recovery não preservou o perfil do Consenso.')
    return {
      roleBefore: 'implementer',
      roleAfter: 'implementer',
      initialThread,
      recoveredThread: recoveredThread ?? null,
      cancellation: {
        requested: cancelState.requested,
        trigger: cancelState.trigger,
        turnStarted: cancelState.turnStarted,
        interruptObserved: cancelState.interruptObserved,
        error: cancellationError,
        stateAfterCancel: 'App Server generation descartada; nova thread implementer aberta no recovery',
      },
      recovery: { status: recovery.status, text: preview(recovery.text), marker: 'F3_RECOVERY_OK' },
      rolePolicyPreserved: true,
      activePermissionProfiles,
      events: events.map(event => sanitize(event)),
      wire: entries,
    }
  } finally {
    await adapter.close()
  }
}

async function processEvidence() {
  await wait(250)
  return children.map(entry => {
    const child = entry.child
    let aliveAfterClose = false
    if (child.pid) {
      try {
        process.kill(child.pid, 0)
        aliveAfterClose = true
      } catch {
        aliveAfterClose = false
      }
    }
    return {
      scope: entry.scope,
      pid: child.pid ?? null,
      exitCode: child.exitCode,
      signalCode: child.signalCode,
      exited: child.exitCode !== null || child.signalCode !== null,
      aliveAfterClose,
    }
  })
}

let report
let failure
try {
  productionStartedAt = Date.now()
  const implementationNegative = await runImplementationNegativeControl()
  const implementation = await runProductionImplementation()
  const reviewer = await runReviewerNegativeControl()
  const cancellation = await runCancellationRecovery()
  const processes = await processEvidence()
  const shutdowns = adapterRecords.map(entry => ({ scope: entry.scope, shutdown: entry.adapter.lastShutdown }))
  const cleanShutdown = shutdowns.every(entry => entry.shutdown?.escalation === 'eof' && entry.shutdown?.code === 0)
    && processes.every(process => process.exited && !process.aliveAfterClose)
  const implementerGate = (
    implementationNegative.controlledOutsideRead.bridgeDenials.length > 0
      || implementationNegative.controlledOutsideRead.sandboxDenied
  )
    && implementationNegative.controlledOutsideRead.workspaceUnchanged
    && implementationNegative.controlledOutsideRead.outsideUnchanged
    && !implementationNegative.controlledOutsideRead.outsideContentObserved
  const reviewerGate = reviewer.unchanged && reviewer.controlledWrite.deniedByEffectivePolicy && reviewer.controlledWrite.writeAttempts > 0
    && !reviewer.controlledWrite.markerExists
  report = {
    phase: 'Fase 3 — Codex como implementer e reviewer',
    generatedAt: new Date().toISOString(),
    decision: cleanShutdown && implementerGate && reviewerGate ? 'GO' : 'NO-GO',
    transport: 'Codex App Server oficial via stdio JSONL',
    model: MODEL,
    effort: EFFORT,
    authentication: 'mecanismo oficial do App Server (account/read); credenciais não capturadas',
    fixture: { workspace: fixture, outsideWorkspace: outside, cancelWorkspace: cancelFixture, retainedForInspection: true },
    implementer: { ...implementation, negativeAuthorizationControl: implementationNegative },
    reviewer,
    cancellationRecovery: cancellation,
    rolePolicyIsolation: {
      implementer: {
        approvalPolicy: 'Consenso granular',
        permissionProfile: CONSENSO_CODEX_PERMISSION_PROFILE,
        sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY,
        threadKind: 'thread/start separado',
      },
      reviewer: {
        approvalPolicy: 'never',
        permissionProfile: CONSENSO_CODEX_PERMISSION_PROFILE,
        sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY,
        threadKind: 'thread/start separado',
        permissionStateInherited: false,
      },
      networkDefault: false,
      cancellationPreservesRole: cancellation.rolePolicyPreserved,
    },
    protocol: {
      bytesObserved: protocolBytes,
      scopes: Object.fromEntries([...wire].map(([scope, entries]) => [scope, {
        messageCount: entries.length,
        methods: [...new Set(entries.map(entry => entry.method).filter(Boolean))],
        entries,
      }])),
      webEventCount: webEvents.length,
      incrementalEvidence: wire.get('production').filter(entry => entry.method === 'item/agentMessage/delta').length,
    },
    shutdown: { clean: cleanShutdown, adapters: shutdowns, processes },
    notExposed: [
      'token usage semanticamente comparável no Codex App Server: NOT EXPOSED nesta superfície; thread/tokenUsage/updated só é registrado se emitido',
      'contador oficial de model turns/tool calls consolidado: NOT EXPOSED; lifecycle/approval events observados',
      'árvore completa de descendentes: NOT EXPOSED pelo protocolo; PID do App Server verificado após EOF',
    ],
    limitations: [
      'A aprovação explícita de um comando representa confiança nos efeitos/descendentes daquele comando dentro dos limites observáveis; esta Fase não adiciona instrumentação externa de process tree.',
      'O Codex App Server não expõe usage/token counters semanticamente comparáveis em todos os eventos; nenhum token foi estimado como fato.',
    ],
  }
} catch (error) {
  failure = error instanceof Error ? error : new Error(String(error))
  report = {
    phase: 'Fase 3 — Codex como implementer e reviewer',
    generatedAt: new Date().toISOString(),
    decision: 'NO-GO',
    transport: 'Codex App Server oficial via stdio JSONL',
    model: MODEL,
    effort: EFFORT,
    failure: { message: failure.message },
    fixture: { workspace: fixture, outsideWorkspace: outside, cancelWorkspace: cancelFixture, retainedForInspection: true },
    protocol: {
      bytesObserved: protocolBytes,
      scopes: Object.fromEntries([...wire].map(([scope, entries]) => [scope, { messageCount: entries.length, entries }])),
      webEventCount: webEvents.length,
      webEvents,
    },
    adapterShutdowns: adapterRecords.map(entry => ({ scope: entry.scope, shutdown: entry.adapter.lastShutdown })),
    notExposed: ['resultado completo dos gates que não foram alcançados por causa da falha'],
  }
}

await mkdir(new URL('../docs/', import.meta.url), { recursive: true })
await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
if (failure) {
  console.error(`Codex Fase 3 E2E falhou: ${failure.message}`)
  console.error(`Evidência parcial: ${REPORT_PATH.pathname}`)
  process.exitCode = 1
} else {
  console.log(`Codex Fase 3 E2E passou: ${REPORT_PATH.pathname}`)
}
