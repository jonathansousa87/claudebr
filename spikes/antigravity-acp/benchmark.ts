import { writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AcpClient,
  AcpRpcError,
  AcpTransportError,
  type AcpMetrics,
  type JsonObject,
  type JsonValue,
  type PromptResult,
  type RpcMessage,
} from './client.js'

const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const DEFAULT_TURNS = 5
const DEFAULT_AUTH_METHOD = 'oauth-personal'
const DEFAULT_PROMPTS = [
  'Responda OK e indique uma decisão curta de segurança para um workspace temporário. Turno 1.',
  'Responda OK e indique uma decisão curta de segurança para um workspace temporário. Turno 2.',
  'Responda OK e indique uma decisão curta de segurança para um workspace temporário. Turno 3.',
  'Responda OK e indique uma decisão curta de segurança para um workspace temporário. Turno 4.',
  'Responda OK e indique uma decisão curta de segurança para um workspace temporário. Turno 5.',
]

export type BenchmarkOptions = {
  cwd: string
  command: string
  args: string[]
  authMethodId: string
  requestTimeoutMs: number
  turns: number
  reportPath?: string
  env?: NodeJS.ProcessEnv
}

export type BenchmarkError = {
  kind: 'rpc' | 'transport' | 'unknown'
  message: string
  code?: number
  reason?: string
}

export type BenchmarkTurn = {
  index: number
  promptCharacters: number
  responseCharacters: number
  stopReason?: string
  usage: JsonObject | 'unavailable'
  ttfbMs: number | null
  promptDurationMs: number | null
  setupDurationMs: number
  wireBytes: number
  promptEnvelopeBytes: number
  setupWireBytes: number
}

export type BenchmarkScenario = {
  id: 'new-session-per-turn' | 'persistent-session' | 'persistent-compact-handoff'
  label: string
  promptShape: 'full-prompt' | 'compact-handoff'
  status: 'success' | 'failure'
  processCount: number
  sessionCount: number
  turns: BenchmarkTurn[]
  totals: {
    promptCharacters: number
    responseCharacters: number
    wireBytes: number
    promptEnvelopeBytes: number
    setupWireBytes: number
    overheadBytes: number
    setupDurationMs: number
  }
  usage: TokenTotals
  error?: BenchmarkError
}

export type TokenTotals = {
  status: 'observed' | 'not-exposed'
  inputTokens: number | 'NOT EXPOSED'
  outputTokens: number | 'NOT EXPOSED'
  cacheReadTokens: number | 'NOT EXPOSED'
  cacheWriteTokens: number | 'NOT EXPOSED'
  thinkingTokens: number | 'NOT EXPOSED'
  totalTokens: number | 'NOT EXPOSED'
}

export type BenchmarkReport = {
  generatedAt: string
  command: string
  args: string[]
  cwd: string
  authMethodId: string
  configuration: {
    profile: 'minimal'
    initialized: 'omitted'
    clientCapabilities: {
      fsReadTextFile: false
      fsWriteTextFile: false
      terminal: false
      authTerminal: false
    }
    mcpServers: 0
    configOption: 'not-sent'
  }
  promptsPerScenario: number
  scenarios: BenchmarkScenario[]
  comparison: {
    persistentVsNewWireOverhead: number | 'NOT COMPUTABLE'
    compactHandoffVsFullPersistentWireOverhead: number | 'NOT COMPUTABLE'
    tokenSavings: 'NOT COMPUTABLE: ACP usage was not exposed'
  }
  conclusion: string
}

type WireStats = {
  totalBytes: number
  promptEnvelopeBytes: number
  setupWireBytes: number
  promptStarted: boolean
}

type OpenSession = {
  client: AcpClient
  sessionId: string
  wire: WireStats
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(item => isJsonValue(item))
  return isRecord(value) && Object.values(value).every(item => isJsonValue(item))
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new AcpTransportError('timeout', `${label} exceeded ${timeoutMs} ms`)), timeoutMs)
    timer.unref?.()
    promise.then(
      value => { clearTimeout(timer); resolvePromise(value) },
      error => { clearTimeout(timer); rejectPromise(error) },
    )
  })
}

function errorSnapshot(error: unknown): BenchmarkError {
  if (error instanceof AcpRpcError) return { kind: 'rpc', code: error.code, message: error.rpcMessage }
  if (error instanceof AcpTransportError) return { kind: 'transport', reason: error.reason, message: error.message }
  return { kind: 'unknown', message: error instanceof Error ? error.message : 'unknown benchmark failure' }
}

function newWireStats(): WireStats {
  return { totalBytes: 0, promptEnvelopeBytes: 0, setupWireBytes: 0, promptStarted: false }
}

function recordWireMessage(stats: WireStats, message: RpcMessage): void {
  const bytes = Buffer.byteLength(`${JSON.stringify(message)}\n`, 'utf8')
  stats.totalBytes += bytes
  if (stats.promptStarted) {
    if ('method' in message && message.method === 'session/prompt') stats.promptEnvelopeBytes += bytes
    return
  }
  if ('method' in message && message.method === 'session/prompt') {
    stats.promptEnvelopeBytes += bytes
    stats.promptStarted = true
    return
  }
  stats.setupWireBytes += bytes
}

function createClient(options: BenchmarkOptions, wire: WireStats): AcpClient {
  return new AcpClient({
    command: options.command,
    args: options.args,
    cwd: options.cwd,
    env: options.env ?? process.env,
    requestTimeoutMs: options.requestTimeoutMs,
    shutdownTimeoutMs: Math.min(options.requestTimeoutMs, 2_000),
    killTimeoutMs: 1_000,
    onWireMessage: message => recordWireMessage(wire, message),
  })
}

function advertisedAuthMethod(initialize: JsonObject, methodId: string): boolean {
  return Array.isArray(initialize.authMethods)
    && initialize.authMethods.some(value => isRecord(value) && value.id === methodId)
}

async function openSession(options: BenchmarkOptions): Promise<OpenSession> {
  const wire = newWireStats()
  const client = createClient(options, wire)
  try {
    const initialize = await withTimeout(client.initialize(), options.requestTimeoutMs, 'initialize')
    if (!advertisedAuthMethod(initialize, options.authMethodId)) {
      throw new AcpRpcError('authenticate', null, {
        code: -32602,
        message: `authentication method was not advertised: ${options.authMethodId}`,
      })
    }
    await withTimeout(client.authenticate(options.authMethodId), options.requestTimeoutMs, 'authenticate')
    const session = await withTimeout(client.newSession(options.cwd), options.requestTimeoutMs, 'session/new')
    return { client, sessionId: session.sessionId, wire }
  } catch (error) {
    await client.close()
    throw error
  }
}

function turnMeasurement(
  index: number,
  prompt: string,
  result: PromptResult,
  metrics: AcpMetrics,
  before: WireStats,
  after: WireStats,
  setupBytesForTurn: number,
  includeSetupDuration: boolean,
): BenchmarkTurn {
  const metricsTurn = metrics.turns.at(-1)
  const setupDurationMs = includeSetupDuration
    ? (metrics.processStartMs ?? 0) + (metrics.initializeMs ?? 0) + (metrics.sessionCreateMs ?? 0)
    : 0
  return {
    index,
    promptCharacters: prompt.length,
    responseCharacters: result.text.length,
    stopReason: result.stopReason,
    usage: result.usage,
    ttfbMs: metricsTurn?.ttfbMs ?? null,
    promptDurationMs: metricsTurn?.promptDurationMs ?? null,
    setupDurationMs,
    wireBytes: after.totalBytes - before.totalBytes + setupBytesForTurn,
    promptEnvelopeBytes: after.promptEnvelopeBytes - before.promptEnvelopeBytes,
    setupWireBytes: setupBytesForTurn,
  }
}

function tokenTotals(turns: readonly BenchmarkTurn[]): TokenTotals {
  const usages = turns.map(turn => turn.usage).filter((usage): usage is JsonObject => usage !== 'unavailable')
  if (usages.length !== turns.length || turns.length === 0) {
    return {
      status: 'not-exposed',
      inputTokens: 'NOT EXPOSED',
      outputTokens: 'NOT EXPOSED',
      cacheReadTokens: 'NOT EXPOSED',
      cacheWriteTokens: 'NOT EXPOSED',
      thinkingTokens: 'NOT EXPOSED',
      totalTokens: 'NOT EXPOSED',
    }
  }

  const sum = (keys: string[]): number | undefined => {
    const values = usages.map(usage => keys.map(key => usage[key]).find((value): value is number => typeof value === 'number'))
    return values.every(value => value !== undefined) ? values.reduce((total, value) => total + value, 0) : undefined
  }
  const inputTokens = sum(['inputTokens', 'input_tokens'])
  const outputTokens = sum(['outputTokens', 'output_tokens'])
  const cacheReadTokens = sum(['cacheReadTokens', 'cache_read_tokens'])
  const cacheWriteTokens = sum(['cacheWriteTokens', 'cache_write_tokens'])
  const thinkingTokens = sum(['thinkingTokens', 'thinking_tokens'])
  const totalTokens = sum(['totalTokens', 'total_tokens'])
  if (
    inputTokens === undefined
    || outputTokens === undefined
    || cacheReadTokens === undefined
    || cacheWriteTokens === undefined
    || thinkingTokens === undefined
    || totalTokens === undefined
  ) {
    return {
      status: 'not-exposed',
      inputTokens: inputTokens ?? 'NOT EXPOSED',
      outputTokens: outputTokens ?? 'NOT EXPOSED',
      cacheReadTokens: cacheReadTokens ?? 'NOT EXPOSED',
      cacheWriteTokens: cacheWriteTokens ?? 'NOT EXPOSED',
      thinkingTokens: thinkingTokens ?? 'NOT EXPOSED',
      totalTokens: totalTokens ?? 'NOT EXPOSED',
    }
  }
  return { status: 'observed', inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, thinkingTokens, totalTokens }
}

function scenarioTotals(turns: readonly BenchmarkTurn[]): BenchmarkScenario['totals'] {
  const promptCharacters = turns.reduce((total, turn) => total + turn.promptCharacters, 0)
  const responseCharacters = turns.reduce((total, turn) => total + turn.responseCharacters, 0)
  const wireBytes = turns.reduce((total, turn) => total + turn.wireBytes, 0)
  const promptEnvelopeBytes = turns.reduce((total, turn) => total + turn.promptEnvelopeBytes, 0)
  const setupWireBytes = turns.reduce((total, turn) => total + turn.setupWireBytes, 0)
  const setupDurationMs = turns.reduce((total, turn) => total + turn.setupDurationMs, 0)
  return {
    promptCharacters,
    responseCharacters,
    wireBytes,
    promptEnvelopeBytes,
    setupWireBytes,
    overheadBytes: Math.max(0, wireBytes - promptEnvelopeBytes),
    setupDurationMs,
  }
}

function makeScenario(
  id: BenchmarkScenario['id'],
  label: string,
  promptShape: BenchmarkScenario['promptShape'],
  processCount: number,
  sessionCount: number,
  turns: BenchmarkTurn[],
  error?: BenchmarkError,
): BenchmarkScenario {
  return {
    id,
    label,
    promptShape,
    status: error ? 'failure' : 'success',
    processCount,
    sessionCount,
    turns,
    totals: scenarioTotals(turns),
    usage: tokenTotals(turns),
    ...(error ? { error } : {}),
  }
}

async function runTurn(
  opened: OpenSession,
  index: number,
  prompt: string,
  timeoutMs: number,
  includeSetup: boolean,
): Promise<BenchmarkTurn> {
  const before = { ...opened.wire }
  const result = await withTimeout(
    opened.client.prompt(opened.sessionId, prompt, { timeoutMs }),
    timeoutMs,
    'session/prompt',
  )
  return turnMeasurement(
    index,
    prompt,
    result,
    opened.client.metrics,
    before,
    opened.wire,
    includeSetup ? opened.wire.setupWireBytes : 0,
    includeSetup,
  )
}

function compactHandoffPrompts(turns: number): string[] {
  return Array.from({ length: turns }, (_, index) => `OBJECTIVE: responder OK e registrar uma decisão curta de segurança.
DECISIONS: manter o workspace temporário isolado; não estimar tokens.
CONSTRAINTS: não usar ferramentas; resposta curta.
RELEVANT FILES: nenhum.
CURRENT TASK: turno ${index + 1}, responda OK.`)
}

export function buildBenchmarkPrompts(turns: number, compact: boolean): string[] {
  if (turns <= 0 || !Number.isInteger(turns)) throw new Error('turns must be a positive integer')
  return compact ? compactHandoffPrompts(turns) : DEFAULT_PROMPTS.slice(0, turns).concat(
    Array.from({ length: Math.max(0, turns - DEFAULT_PROMPTS.length) }, (_, index) =>
      `Responda OK e indique uma decisão curta de segurança para um workspace temporário. Turno ${DEFAULT_PROMPTS.length + index + 1}.`),
  )
}

async function runPersistentScenario(
  options: BenchmarkOptions,
  id: 'persistent-session' | 'persistent-compact-handoff',
  prompts: string[],
): Promise<BenchmarkScenario> {
  let opened: OpenSession | undefined
  const turns: BenchmarkTurn[] = []
  try {
    opened = await openSession(options)
    for (const [index, prompt] of prompts.entries()) turns.push(await runTurn(opened, index + 1, prompt, options.requestTimeoutMs, index === 0))
    const metrics = opened.client.metrics
    return makeScenario(
      id,
      id === 'persistent-session' ? 'sessão persistente' : 'sessão persistente + handoff compacto',
      id === 'persistent-session' ? 'full-prompt' : 'compact-handoff',
      1,
      1,
      turns,
      metrics.exitSignal ? { kind: 'transport', reason: metrics.exitSignal, message: 'agent closed with a signal before benchmark close' } : undefined,
    )
  } catch (error) {
    return makeScenario(
      id,
      id === 'persistent-session' ? 'sessão persistente' : 'sessão persistente + handoff compacto',
      id === 'persistent-session' ? 'full-prompt' : 'compact-handoff',
      opened ? 1 : 0,
      opened ? 1 : 0,
      turns,
      errorSnapshot(error),
    )
  } finally {
    if (opened) await opened.client.close()
  }
}

async function runNewSessionScenario(options: BenchmarkOptions, prompts: string[]): Promise<BenchmarkScenario> {
  const turns: BenchmarkTurn[] = []
  let processCount = 0
  let sessionCount = 0
  let failure: BenchmarkError | undefined
  for (const [index, prompt] of prompts.entries()) {
    let opened: OpenSession | undefined
    try {
      opened = await openSession(options)
      processCount += 1
      sessionCount += 1
      turns.push(await runTurn(opened, index + 1, prompt, options.requestTimeoutMs, true))
    } catch (error) {
      failure = errorSnapshot(error)
      break
    } finally {
      if (opened) await opened.client.close()
    }
  }
  return makeScenario('new-session-per-turn', 'sessão nova por turno', 'full-prompt', processCount, sessionCount, turns, failure)
}

function positiveInteger(value: string, flag: string): number {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${flag} must be a positive integer`)
  return parsed
}

export function parseBenchmarkArgs(argv: string[] = process.argv.slice(2)): Partial<BenchmarkOptions> & { help?: boolean } {
  const options: Partial<BenchmarkOptions> = {}
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === '--help' || flag === '-h') return { help: true }
    const value = argv[index + 1]
    if (value === undefined) throw new Error(`${flag} requires a value`)
    if (flag === '--server' || flag === '--command') options.command = value
    else if (flag === '--cwd') options.cwd = isAbsolute(value) ? value : resolve(value)
    else if (flag === '--auth-method') options.authMethodId = value
    else if (flag === '--request-timeout-ms') options.requestTimeoutMs = positiveInteger(value, flag)
    else if (flag === '--turns') options.turns = positiveInteger(value, flag)
    else if (flag === '--report') options.reportPath = isAbsolute(value) ? value : resolve(value)
    else if (flag === '--args') options.args = value.split(' ').filter(Boolean)
    else throw new Error(`unknown option: ${flag}`)
    index += 1
  }
  return options
}

function defaultOptions(overrides: Partial<BenchmarkOptions>): BenchmarkOptions {
  return {
    command: overrides.command ?? 'agy_acp_server.par',
    authMethodId: overrides.authMethodId ?? DEFAULT_AUTH_METHOD,
    requestTimeoutMs: overrides.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    turns: overrides.turns ?? DEFAULT_TURNS,
    ...overrides,
    cwd: resolve(overrides.cwd ?? process.cwd()),
    args: overrides.args ? [...overrides.args] : ['--uid='],
  }
}

export async function runBenchmark(overrides: Partial<BenchmarkOptions> = {}): Promise<BenchmarkReport> {
  const options = defaultOptions(overrides)
  const fullPrompts = buildBenchmarkPrompts(options.turns, false)
  const compactPrompts = buildBenchmarkPrompts(options.turns, true)
  const scenarios = [
    await runNewSessionScenario(options, fullPrompts),
    await runPersistentScenario(options, 'persistent-session', fullPrompts),
    await runPersistentScenario(options, 'persistent-compact-handoff', compactPrompts),
  ]
  const newScenario = scenarios[0]
  const persistentScenario = scenarios[1]
  const compactScenario = scenarios[2]
  const persistentVsNewWireOverhead = newScenario && persistentScenario
    ? persistentScenario.totals.overheadBytes - newScenario.totals.overheadBytes
    : 'NOT COMPUTABLE' as const
  const compactHandoffVsFullPersistentWireOverhead = persistentScenario && compactScenario
    ? compactScenario.totals.overheadBytes - persistentScenario.totals.overheadBytes
    : 'NOT COMPUTABLE' as const
  return {
    generatedAt: new Date().toISOString(),
    command: options.command,
    args: [...options.args],
    cwd: options.cwd,
    authMethodId: options.authMethodId,
    configuration: {
      profile: 'minimal',
      initialized: 'omitted',
      clientCapabilities: { fsReadTextFile: false, fsWriteTextFile: false, terminal: false, authTerminal: false },
      mcpServers: 0,
      configOption: 'not-sent',
    },
    promptsPerScenario: options.turns,
    scenarios,
    comparison: {
      persistentVsNewWireOverhead,
      compactHandoffVsFullPersistentWireOverhead,
      tokenSavings: 'NOT COMPUTABLE: ACP usage was not exposed',
    },
    conclusion: 'O benchmark mede bytes JSON-RPC e tempos observáveis; tokens e contexto oculto do harness permanecem NOT EXPOSED quando o agente não emite usage.',
  }
}

function printHelp(): void {
  process.stdout.write(`Usage: node spikes/antigravity-acp/.dist/benchmark.js [options]\n\nOptions:\n  --server <path>\n  --cwd <path>\n  --auth-method <advertised-id>\n  --turns <n>\n  --args <space-separated-args>\n  --request-timeout-ms <ms>\n  --report <path>\n`)
}

async function main(): Promise<void> {
  try {
    const parsed = parseBenchmarkArgs()
    if (parsed.help) {
      printHelp()
      return
    }
    const report = await runBenchmark(parsed)
    const rendered = `${JSON.stringify(report, null, 2)}\n`
    process.stdout.write(rendered)
    if (parsed.reportPath) await writeFile(parsed.reportPath, rendered, 'utf8')
    if (report.scenarios.every(scenario => scenario.status === 'failure')) process.exitCode = 1
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'benchmark failed'}\n`)
    process.exitCode = 1
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) await main()
