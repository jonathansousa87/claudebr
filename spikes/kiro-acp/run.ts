import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AcpClient,
  AcpRpcError,
  AcpTransportError,
  type AcpClientOptions,
  type AcpDiagnostic,
  type AcpMetrics,
  type InitializeResult,
  type JsonObject,
  type PromptResult,
  supportsSessionClose,
} from './client.js'

const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const DEFAULT_GLOBAL_TIMEOUT_MS = 90_000
const DEFAULT_PROMPT = 'Responda em uma frase curta, sem usar ferramentas.'

export type SpikeOptions = {
  cwd: string
  agent?: string
  model?: string
  effort?: string
  agentEngine: 'v1' | 'v2' | 'v3'
  prompt: string
  requestTimeoutMs: number
  globalTimeoutMs: number
  diagnostic: boolean
  command?: string
  args?: string[]
  env?: NodeJS.ProcessEnv
}

export type SpikeError = {
  kind: 'rpc' | 'transport' | 'protocol' | 'unknown'
  message: string
  code?: number
  reason?: string
}

export type SpikeAttempt = {
  initializedNotification: boolean
  status: 'success' | 'failure'
  failurePhase?: 'start' | 'initialize' | 'session/new' | 'session/prompt' | 'session/close' | 'shutdown'
  protocolVersion?: JsonObject['protocolVersion']
  capabilities: {
    loadSession: boolean
    promptImage: boolean
    sessionClose: boolean
  }
  sessionId?: string
  promptField?: 'prompt' | 'content'
  streamingMethod?: 'session/update' | 'session/notification'
  stopReason?: string
  usage: JsonObject | 'unavailable'
  metrics: AcpMetrics
  diagnostics: readonly AcpDiagnostic[]
  stderrCaptured: boolean
  logs: string[]
  closeSessionAttempted: boolean
  error?: SpikeError
}

export type SpikeReport = {
  generatedAt: string
  command: string
  args: string[]
  cwd: string
  initializedBehavior: 'not-sent-was-sufficient' | 'sent-required' | 'undetermined'
  promptField: 'prompt' | 'content' | 'undetermined'
  streamingMethod: 'session/update' | 'session/notification' | 'undetermined'
  modelSelection: {
    mechanism: 'spawn-flag' | 'default-spawn-model'
    requestedModel: string | null
    protocolModelMethod: 'not-attempted'
  }
  attempts: SpikeAttempt[]
  recommendation: string
}

type PhaseResult = {
  phase: NonNullable<SpikeAttempt['failurePhase']>
  error: unknown
  initialize?: InitializeResult
  sessionId?: string
}

type ProtocolPhase = Extract<PhaseResult['phase'], 'initialize' | 'session/new' | 'session/prompt'>

function defaultOptions(overrides: Partial<SpikeOptions> = {}): SpikeOptions {
  return {
    cwd: process.cwd(),
    agentEngine: 'v2',
    prompt: DEFAULT_PROMPT,
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    globalTimeoutMs: DEFAULT_GLOBAL_TIMEOUT_MS,
    diagnostic: false,
    ...overrides,
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      rejectPromise(new AcpTransportError('timeout', `${label} exceeded ${timeoutMs} ms`))
    }, timeoutMs)
    timer.unref?.()
    promise.then(
      value => {
        clearTimeout(timer)
        resolvePromise(value)
      },
      error => {
        clearTimeout(timer)
        rejectPromise(error)
      },
    )
  })
}

function buildArgs(options: SpikeOptions): string[] {
  const args = options.args ? [...options.args] : ['acp']
  if (options.args) return args
  if (options.diagnostic) args.push('--verbose')
  if (options.agent !== undefined) args.push('--agent', options.agent)
  if (options.model !== undefined) args.push('--model', options.model)
  if (options.effort !== undefined) args.push('--effort', options.effort)
  args.push('--agent-engine', options.agentEngine)
  return args
}

function buildEnvironment(options: SpikeOptions): NodeJS.ProcessEnv | undefined {
  if (!options.diagnostic && options.env === undefined) return undefined
  const env = { ...process.env, ...options.env }
  delete env.NODE_TEST_CONTEXT
  if (options.diagnostic) {
    env.KIRO_LOG_LEVEL ??= 'debug'
    env.KIRO_CHAT_LOG_FILE ??= '/tmp/kiro-acp-debug.log'
    env.KIRO_ACP_RECORD_PATH ??= '/tmp/kiro-acp-wire.jsonl'
  }
  return env
}

function clientOptions(options: SpikeOptions, onLog: (message: string) => void): AcpClientOptions {
  return {
    command: options.command ?? 'kiro-cli',
    args: buildArgs(options),
    cwd: options.cwd,
    env: buildEnvironment(options),
    requestTimeoutMs: options.requestTimeoutMs,
    shutdownTimeoutMs: Math.min(2_000, options.globalTimeoutMs),
    killTimeoutMs: 1_000,
    onLog,
  }
}

function asBoolean(value: unknown): boolean {
  return value === true
}

function capabilitySnapshot(initialize: InitializeResult | undefined): SpikeAttempt['capabilities'] {
  const agentCapabilities = initialize?.agentCapabilities
  if (!agentCapabilities || typeof agentCapabilities !== 'object' || Array.isArray(agentCapabilities)) {
    return { loadSession: false, promptImage: false, sessionClose: false }
  }
  const capabilities = agentCapabilities as Record<string, unknown>
  const promptCapabilities = capabilities.promptCapabilities
  const sessionCapabilities = capabilities.sessionCapabilities
  return {
    loadSession: asBoolean(capabilities.loadSession),
    promptImage:
      typeof promptCapabilities === 'object' && promptCapabilities !== null && !Array.isArray(promptCapabilities)
        ? asBoolean((promptCapabilities as Record<string, unknown>).image)
        : false,
    sessionClose: supportsSessionClose(initialize),
  }
}

function errorSnapshot(error: unknown): SpikeError {
  if (error instanceof AcpRpcError) {
    return { kind: 'rpc', code: error.code, message: error.rpcMessage }
  }
  if (error instanceof AcpTransportError) {
    return { kind: 'transport', reason: error.reason, message: error.message }
  }
  if (error instanceof Error) {
    return {
      kind: error.name === 'AcpProtocolError' ? 'protocol' : 'unknown',
      message: error.message,
    }
  }
  return { kind: 'unknown', message: 'unknown spike failure' }
}

function phaseFailure(
  phase: PhaseResult['phase'],
  error: unknown,
  context: Pick<PhaseResult, 'initialize' | 'sessionId'> = {},
): PhaseResult {
  return { phase, error, ...context }
}

async function runProtocol(
  client: AcpClient,
  options: SpikeOptions,
  sendInitialized: boolean,
  onPhase: (phase: ProtocolPhase) => void,
): Promise<{
  initialize: InitializeResult
  sessionId: string
  prompt: PromptResult
}> {
  let initialize: InitializeResult
  onPhase('initialize')
  try {
    initialize = await withTimeout(client.initialize(), options.requestTimeoutMs, 'initialize')
  } catch (error) {
    throw phaseFailure('initialize', error)
  }

  let sessionId: string
  onPhase('session/new')
  if (sendInitialized) client.sendNotification('initialized')
  try {
    const session = await withTimeout(client.newSession(options.cwd), options.requestTimeoutMs, 'session/new')
    sessionId = session.sessionId
  } catch (error) {
    throw phaseFailure('session/new', error, { initialize })
  }

  let prompt: PromptResult
  onPhase('session/prompt')
  try {
    try {
      prompt = await withTimeout(
        client.prompt(sessionId, options.prompt, { field: 'prompt', timeoutMs: options.requestTimeoutMs }),
        options.requestTimeoutMs,
        'session/prompt with prompt',
      )
    } catch (error) {
      if (!(error instanceof AcpRpcError) || error.code !== -32602) throw error
      prompt = await withTimeout(
        client.prompt(sessionId, options.prompt, { field: 'content', timeoutMs: options.requestTimeoutMs }),
        options.requestTimeoutMs,
        'session/prompt with content',
      )
    }
  } catch (error) {
    throw phaseFailure('session/prompt', error, { initialize, sessionId })
  }

  return { initialize, sessionId, prompt }
}

async function runAttempt(options: SpikeOptions, sendInitialized: boolean): Promise<SpikeAttempt> {
  const logs: string[] = []
  const client = new AcpClient(clientOptions(options, message => logs.push(message)))
  let initialize: InitializeResult | undefined
  let sessionId: string | undefined
  let protocolResult: { initialize: InitializeResult; sessionId: string; prompt: PromptResult } | undefined
  let failure: PhaseResult | undefined
  let closeSessionAttempted = false
  let currentPhase: ProtocolPhase = 'initialize'

  try {
    try {
      await client.start()
    } catch (error) {
      failure = phaseFailure('start', error)
    }

    if (!failure) {
      try {
        const result = await withTimeout(
          runProtocol(client, options, sendInitialized, phase => {
            currentPhase = phase
          }),
          options.globalTimeoutMs,
          'spike global timeout',
        )
        protocolResult = result
        initialize = result.initialize
        sessionId = result.sessionId
      } catch (error) {
        if (error && typeof error === 'object' && 'phase' in error && 'error' in error) {
          const phaseError = error as PhaseResult
          initialize = phaseError.initialize
          sessionId = phaseError.sessionId
          failure = phaseFailure(phaseError.phase, phaseError.error, {
            initialize: phaseError.initialize,
            sessionId: phaseError.sessionId,
          })
        } else {
          failure = phaseFailure(currentPhase, error)
        }
      }
    }

    if (sessionId && initialize && supportsSessionClose(initialize)) {
      closeSessionAttempted = true
      try {
        await withTimeout(client.closeSession(sessionId, options.requestTimeoutMs), options.requestTimeoutMs, 'session/close')
      } catch (error) {
        if (!failure) failure = phaseFailure('session/close', error)
      }
    }
  } finally {
    try {
      await withTimeout(client.close(), Math.min(options.globalTimeoutMs, 5_000), 'shutdown')
    } catch (error) {
      if (!failure) failure = phaseFailure('shutdown', error)
    }
  }

  const metrics = client.metrics
  const attempt: SpikeAttempt = {
    initializedNotification: sendInitialized,
    status: failure ? 'failure' : 'success',
    ...(failure ? { failurePhase: failure.phase, error: errorSnapshot(failure.error) } : {}),
    ...(initialize?.protocolVersion === undefined ? {} : { protocolVersion: initialize.protocolVersion }),
    capabilities: capabilitySnapshot(initialize),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(protocolResult === undefined
      ? {}
      : {
          promptField: protocolResult.prompt.promptField,
          streamingMethod: protocolResult.prompt.updates.find(
            update => update.updateType === 'agent_message_chunk' || update.updateType === 'AgentMessageChunk',
          )?.wireMethod,
          stopReason: protocolResult.prompt.stopReason,
        }),
    usage: metrics.usage,
    metrics,
    diagnostics: client.diagnostics,
    stderrCaptured: client.stderr.length > 0,
    logs,
    closeSessionAttempted,
  }

  return attempt
}

export async function runSpike(overrides: Partial<SpikeOptions> = {}): Promise<SpikeReport> {
  const options = defaultOptions({ ...overrides, cwd: resolve(overrides.cwd ?? process.cwd()) })
  const command = options.command ?? 'kiro-cli'
  const args = buildArgs(options)
  const attempts: SpikeAttempt[] = []

  const first = await runAttempt(options, false)
  attempts.push(first)

  if (first.status !== 'success' && first.failurePhase === 'session/new') {
    attempts.push(await runAttempt(options, true))
  }

  const successful = attempts.find(attempt => attempt.status === 'success')
  const initializedBehavior = successful
    ? successful.initializedNotification
      ? 'sent-required'
      : 'not-sent-was-sufficient'
    : attempts.some(attempt => attempt.initializedNotification)
      ? 'undetermined'
      : 'undetermined'
  const promptField = successful?.promptField ?? 'undetermined'
  const streamingMethod = successful?.streamingMethod ?? 'undetermined'

  const recommendation = successful
    ? 'Extrair o cliente somente após fixar a variante de streaming e a política de encerramento observadas neste runtime.'
    : 'Não integrar ainda: repetir o diagnóstico com --diagnostic e resolver o primeiro ponto de falha do lifecycle.'

  return {
    generatedAt: new Date().toISOString(),
    command,
    args,
    cwd: options.cwd,
    initializedBehavior,
    promptField,
    streamingMethod,
    modelSelection: {
      mechanism: options.model === undefined ? 'default-spawn-model' : 'spawn-flag',
      requestedModel: options.model ?? null,
      protocolModelMethod: 'not-attempted',
    },
    attempts,
    recommendation,
  }
}

function parsePositiveInteger(value: string, flag: string): number {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${flag} must be a positive integer`)
  return parsed
}

export function parseArgs(argv: string[] = process.argv.slice(2)): Partial<SpikeOptions> & { help?: boolean } {
  const options: Partial<SpikeOptions> = {}
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === '--help' || flag === '-h') return { help: true }
    const value = argv[index + 1]
    if (flag === '--diagnostic') {
      options.diagnostic = true
      continue
    }
    if (value === undefined) throw new Error(`${flag} requires a value`)
    if (flag === '--cwd') options.cwd = isAbsolute(value) ? value : resolve(value)
    else if (flag === '--agent') options.agent = value
    else if (flag === '--model') options.model = value
    else if (flag === '--effort') options.effort = value
    else if (flag === '--agent-engine') {
      if (value !== 'v1' && value !== 'v2' && value !== 'v3') throw new Error('--agent-engine must be v1, v2 or v3')
      options.agentEngine = value
    } else if (flag === '--prompt') options.prompt = value
    else if (flag === '--request-timeout-ms') options.requestTimeoutMs = parsePositiveInteger(value, flag)
    else if (flag === '--global-timeout-ms') options.globalTimeoutMs = parsePositiveInteger(value, flag)
    else throw new Error(`unknown option: ${flag}`)
    index += 1
  }
  return options
}

function printHelp(): void {
  process.stdout.write(`Usage: node spikes/kiro-acp/.dist/run.js [options]\n\nOptions:\n  --cwd <path>\n  --agent <name>\n  --model <id>\n  --effort <level>\n  --agent-engine <v1|v2|v3>\n  --prompt <text>\n  --request-timeout-ms <ms>\n  --global-timeout-ms <ms>\n  --diagnostic\n`)
}

async function main(): Promise<void> {
  try {
    const parsed = parseArgs()
    if (parsed.help) {
      printHelp()
      return
    }
    const report = await runSpike(parsed)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (report.attempts.every(attempt => attempt.status === 'failure')) process.exitCode = 1
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'spike failed'}\n`)
    process.exitCode = 1
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) void main()
