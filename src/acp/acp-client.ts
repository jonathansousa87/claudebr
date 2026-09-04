import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { performance } from 'node:perf_hooks'

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }
export type JsonObject = { [key: string]: JsonValue }
export type RpcId = string | number | null

export type RpcError = {
  code: number
  message: string
  data?: JsonValue
}

export type RpcRequest = {
  jsonrpc: '2.0'
  id: RpcId
  method: string
  params?: JsonValue
}

export type RpcNotification = {
  jsonrpc: '2.0'
  method: string
  params?: JsonValue
}

export type RpcResponse = {
  jsonrpc: '2.0'
  id: RpcId
  result?: JsonValue
  error?: RpcError
}

export type RpcMessage = RpcRequest | RpcNotification | RpcResponse

export type AcpDiagnostic = {
  kind: 'invalid-json' | 'invalid-message' | 'unmatched-response' | 'process-error' | 'permission-denied' | 'late-prompt-response' | 'prompt-wait-expired'
  message: string
  code?: number
}

export type AcpTurnMetrics = {
  ttfbMs: number | null
  promptDurationMs: number | null
  streamChunkCount: number
  responseCharacters: number
  usage: JsonObject | 'unavailable'
}

export type AcpMetrics = {
  processStartMs: number | null
  initializeMs: number | null
  sessionCreateMs: number | null
  ttfbMs: number | null
  promptDurationMs: number | null
  shutdownMs: number | null
  streamChunkCount: number
  responseCharacters: number
  exitCode: number | null
  exitSignal: string | null
  shutdownEscalation: 'eof' | 'sigterm' | 'sigkill' | null
  usage: JsonObject | 'unavailable'
  turns: AcpTurnMetrics[]
}

export type InitializeResult = JsonObject & {
  protocolVersion?: JsonValue
  agentCapabilities?: JsonValue
  authMethods?: JsonValue
  agentInfo?: JsonValue
}

export type NewSessionResult = JsonObject & {
  sessionId: string
}

export type AuthenticateResult = JsonObject

export type PromptContentBlock = JsonObject & {
  type: string
}

export type NormalizedSessionUpdate = {
  wireMethod: 'session/update' | 'session/notification' | string
  sessionId: string
  updateType: string
  text?: string
  usage?: JsonObject
  raw: RpcNotification
}

export type PromptResult = {
  promptField: 'prompt' | 'content'
  stopReason: string
  text: string
  chunks: string[]
  updates: NormalizedSessionUpdate[]
  usage: JsonObject | 'unavailable'
  response: JsonObject
}

export type PromptLifecycleOptions = {
  /** Initial wait before declaring WAIT_EXPIRED_RUNTIME_ACTIVE (old behavior: reject here). */
  initialWaitMs: number
  /** Inactivity budget: prompt fails only after this much time with NO update and NO response. */
  inactivityTimeoutMs: number
  /** After session/cancel, how long to keep waiting for the mandated cancelled response. */
  cancelGraceMs: number
  /** Hard ceiling for the whole turn, independent of activity. */
  maxTotalMs: number
  /** Invoked once when the initial wait expires and the runtime is still alive. */
  onWaitExpired?: (info: { afterMs: number }) => void
}

export type PromptOptions = {
  field?: 'prompt' | 'content'
  timeoutMs?: number
  onUpdate?: (update: NormalizedSessionUpdate) => void
  lifecycle?: PromptLifecycleOptions
}

/**
 * Lifecycle of a long-running session/prompt, based on real production evidence
 * (CLIENT_WAIT_EXPIRED_WITH_ACTIVE_RUNTIME): a runtime can legitimately keep
 * working and answer AFTER the initial wait threshold, so a local wait timeout
 * must not end the turn.
 */
export type PromptLifecycleState = 'ACTIVE' | 'WAIT_EXPIRED_RUNTIME_ACTIVE' | 'CANCELLING'

type PromptHold = {
  sessionId: string
  state: PromptLifecycleState
  startedAt: number
  options: PromptLifecycleOptions
  timer: ReturnType<typeof setTimeout>
  ceilingTimer: ReturnType<typeof setTimeout>
  lastActivityAt: number
  key: string
}

export type AcpSessionUpdateEvent = {
  type: 'session_update'
  update: NormalizedSessionUpdate
}

export type AcpPromptEndEvent = {
  type: 'prompt_end'
  sessionId: string
  promptField: 'prompt' | 'content'
  stopReason: string
  response: JsonObject
}

export type AcpEvent = AcpSessionUpdateEvent | AcpPromptEndEvent

export type ShutdownResult = {
  code: number | null
  signal: string | null
  escalation: 'eof' | 'sigterm' | 'sigkill'
}

export type AcpTransportReason = 'closed' | 'spawn' | 'timeout' | 'protocol'

export class AcpTransportError extends Error {
  readonly reason: AcpTransportReason

  constructor(reason: AcpTransportReason, message: string) {
    super(message)
    this.name = 'AcpTransportError'
    this.reason = reason
  }
}

export class AcpRpcError extends Error {
  readonly method: string
  readonly id: RpcId
  readonly code: number
  readonly rpcMessage: string
  readonly data?: JsonValue

  constructor(method: string, id: RpcId, error: RpcError) {
    super(`ACP ${method} failed (${error.code}): ${error.message}`)
    this.name = 'AcpRpcError'
    this.method = method
    this.id = id
    this.code = error.code
    this.rpcMessage = error.message
    this.data = error.data
  }
}

export class AcpProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AcpProtocolError'
  }
}

export type AcpSpawnOptions = {
  cwd?: string
  env?: NodeJS.ProcessEnv
  shell: false
  stdio: ['pipe', 'pipe', 'pipe']
}

export type SpawnAcpProcess = (
  command: string,
  args: readonly string[],
  options: AcpSpawnOptions,
) => ChildProcessWithoutNullStreams

export type AcpServerRequestHandler = (request: RpcRequest) => JsonValue | Promise<JsonValue>

export class AcpServerRequestError extends Error {
  readonly code: number
  readonly data?: JsonValue

  constructor(code: number, message: string, data?: JsonValue) {
    super(message)
    this.name = 'AcpServerRequestError'
    this.code = code
    this.data = data
  }
}

export type SessionLoadOptions = {
  additionalDirectories?: string[]
  mcpServers?: JsonValue[]
}

/** Optional ACP metadata carried by `session/new` without coupling the
 * transport to one agent. Runtime adapters use this for official extensions
 * such as Claude Code's SDK options. */
export type NewSessionOptions = SessionLoadOptions & {
  meta?: JsonObject
}

export type ReadTextFileOptions = {
  line?: number
  limit?: number
}

export type CreateTerminalOptions = {
  args?: string[]
  env?: Array<{ name: string; value: string }>
  cwd?: string | null
  outputByteLimit?: number | null
}

export type AcpClientOptions = {
  command: string
  args?: readonly string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  clientInfo?: JsonObject
  clientCapabilities?: JsonObject
  /** Kiro 2.19.0 uses the flat result; Antigravity uses the nested ACP shape. */
  permissionResponseStyle?: 'flat' | 'nested'
  errorNames?: Partial<{ transport: string; rpc: string; protocol: string }>
  requestTimeoutMs?: number
  shutdownTimeoutMs?: number
  killTimeoutMs?: number
  spawnProcess?: SpawnAcpProcess
  onNotification?: (message: RpcNotification) => void
  onServerRequest?: AcpServerRequestHandler
  onLog?: (message: string) => void
  onWireMessage?: (message: RpcMessage) => void
}

type PendingRequest = {
  method: string
  timer: ReturnType<typeof setTimeout>
  resolve: (result: unknown) => void
  reject: (reason: unknown) => void
  hold?: PromptHold
}

type PendingServerRequest = {
  request: RpcRequest
  responded: boolean
}

type ServerRequestReply =
  | { result: JsonValue }
  | { error: RpcError }

type PromptCapture = {
  sessionId: string
  startedAt: number
  firstChunkAt: number | undefined
  chunks: string[]
  updates: NormalizedSessionUpdate[]
  usage: JsonObject | undefined
  onUpdate?: (update: NormalizedSessionUpdate) => void
}

const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000
const DEFAULT_KILL_TIMEOUT_MS = 1_000
const MAX_STDOUT_BUFFER_CHARS = 1_000_000
const MAX_STDERR_CHARS = 64_000
const MAX_RETIRED_REQUEST_IDS = 256

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(item => isJsonValue(item))
  return isRecord(value) && Object.values(value).every(item => isJsonValue(item))
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function isRpcId(value: unknown): value is RpcId {
  return value === null || typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value))
}

function rpcIdKey(id: RpcId): string {
  return `${typeof id}:${String(id)}`
}

function roundMilliseconds(value: number): number {
  return Math.round(value * 100) / 100
}

function asJsonObject(value: unknown, context: string): JsonObject {
  if (!isRecord(value) || !isJsonValue(value)) {
    throw new AcpProtocolError(`${context} result must be a JSON object`)
  }
  return value
}

function extractText(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (!isRecord(value)) return undefined
  if (typeof value.text === 'string') return value.text
  if (typeof value.delta === 'string') return value.delta
  if (typeof value.content === 'string') return value.content
  if (isRecord(value.content)) return extractText(value.content)
  if (Array.isArray(value.content)) {
    const text = value.content
      .map(item => extractText(item))
      .filter((item): item is string => item !== undefined)
      .join('')
    return text || undefined
  }
  return undefined
}

function normalizeSessionUpdate(message: RpcNotification): NormalizedSessionUpdate | undefined {
  if (message.method !== 'session/update' && message.method !== 'session/notification') return undefined
  if (!isRecord(message.params)) return undefined

  const params = message.params
  const sessionId = params.sessionId
  if (typeof sessionId !== 'string') return undefined
  const payload = isRecord(params.update)
    ? params.update
    : isRecord(params.notification)
      ? params.notification
      : params
  const updateType = [payload.sessionUpdate, payload.type, payload.updateType, payload.event]
    .find((value): value is string => typeof value === 'string')
  if (!updateType) return undefined

  const text = extractText(payload)
  const usagePayload = isRecord(payload.usage)
    ? payload.usage
    : isRecord(payload.content) && payload.content.sessionUpdate === 'usage_update'
      ? payload.content
      : payload
  const usage = (updateType === 'usage_update' || updateType === 'UsageUpdate') && isJsonValue(usagePayload)
    ? usagePayload
    : undefined
  return {
    wireMethod: message.method,
    sessionId,
    updateType,
    ...(text === undefined ? {} : { text }),
    ...(usage === undefined ? {} : { usage }),
    raw: message,
  }
}

function isMessageChunk(updateType: string): boolean {
  return updateType === 'agent_message_chunk' || updateType === 'AgentMessageChunk'
}

function isRpcErrorPayload(value: unknown): value is RpcError {
  return isRecord(value)
    && typeof value.code === 'number'
    && Number.isInteger(value.code)
    && typeof value.message === 'string'
    && (value.data === undefined || isJsonValue(value.data))
}

function permissionOutcome(request: RpcRequest): JsonObject {
  const params = isRecord(request.params) ? request.params : undefined
  const options = params && Array.isArray(params.options) ? params.options : []
  const reject = options.find(option => {
    if (!isRecord(option)) return false
    return option.kind === 'reject_once' || option.kind === 'reject_always'
  })
  if (isRecord(reject) && typeof reject.optionId === 'string') {
    return { outcome: 'selected', optionId: reject.optionId }
  }
  return { outcome: 'cancelled' }
}

function nestedCancelled(): JsonObject {
  return { outcome: { outcome: 'cancelled' } }
}

class AsyncQueue<T> implements AsyncIterable<T>, AsyncIterator<T> {
  private readonly values: T[] = []
  private readonly waiters: Array<(result: IteratorResult<T>) => void> = []
  private ended = false
  private failure: unknown
  private failed = false

  push(value: T): void {
    if (this.ended) return
    const waiter = this.waiters.shift()
    if (waiter) waiter({ done: false, value })
    else this.values.push(value)
  }

  end(): void {
    if (this.ended) return
    this.ended = true
    while (this.waiters.length > 0) this.waiters.shift()?.({ done: true, value: undefined })
  }

  fail(error: unknown): void {
    if (this.ended) return
    this.ended = true
    this.failure = error
    this.failed = true
    while (this.waiters.length > 0) this.waiters.shift()?.({ done: true, value: undefined })
  }

  async next(): Promise<IteratorResult<T>> {
    if (this.values.length > 0) return { done: false, value: this.values.shift() as T }
    if (this.ended) {
      if (this.failed) throw this.failure
      return { done: true, value: undefined }
    }
    return new Promise<IteratorResult<T>>(resolve => this.waiters.push(resolve))
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return this
  }
}

/**
 * Registry of live ACP child processes. The graceful paths (adapter close,
 * server close, SIGINT/SIGTERM) already escalate stdin → SIGTERM → SIGKILL;
 * this registry is the safety net for abrupt parent exits (`uncaughtException`
 * handler calling process.exit, forced shutdown) where nothing awaits the
 * close promises. Node `exit` handlers run synchronously, so a direct SIGKILL
 * here is the only reliable escalation.
 */
const liveAcpChildren = new Set<ChildProcessWithoutNullStreams>()
let exitHookInstalled = false

function ensureAcpChildExitHook(): void {
  if (exitHookInstalled) return
  exitHookInstalled = true
  process.on('exit', () => {
    for (const child of liveAcpChildren) {
      try { child.kill('SIGKILL') } catch { /* child already gone */ }
    }
    liveAcpChildren.clear()
  })
}

/** Number of ACP child processes believed to be alive. Used by regressions. */
export function activeAcpChildCount(): number {
  return liveAcpChildren.size
}

/**
 * Shared ACP v1 transport. Runtime adapters supply the executable, initialize
 * identity and runtime-specific policy; this class owns only JSON-RPC,
 * sessions, streaming, cancellation and defensive EOF shutdown.
 */
export class AcpClient {
  private readonly options: Required<Pick<AcpClientOptions, 'command' | 'args' | 'requestTimeoutMs' | 'shutdownTimeoutMs' | 'killTimeoutMs'>> & AcpClientOptions
  private child: ChildProcessWithoutNullStreams | undefined
  private stdoutBuffer = ''
  private stderrBuffer = ''
  private nextRequestId = 1
  private readonly pending = new Map<string, PendingRequest>()
  /** A timed-out request may still have a response in the child pipe. */
  private readonly retiredRequestIds = new Set<string>()
  private readonly pendingServerRequests = new Map<string, PendingServerRequest>()
  private readonly _diagnostics: AcpDiagnostic[] = []
  private closePromise: Promise<ShutdownResult> | undefined
  private resolveClose: ((result: ShutdownResult) => void) | undefined
  private closeResult: ShutdownResult | undefined
  private closingPromise: Promise<ShutdownResult> | undefined
  private activePrompt: PromptCapture | undefined
  private activePromptHold: PromptHold | undefined
  private closed = false
  private initialized = false
  private shutdownStartedAt: number | undefined
  private closingEscalation: ShutdownResult['escalation'] = 'eof'
  private readonly _metrics: AcpMetrics = {
    processStartMs: null,
    initializeMs: null,
    sessionCreateMs: null,
    ttfbMs: null,
    promptDurationMs: null,
    shutdownMs: null,
    streamChunkCount: 0,
    responseCharacters: 0,
    exitCode: null,
    exitSignal: null,
    shutdownEscalation: null,
    usage: 'unavailable',
    turns: [],
  }

  constructor(options: AcpClientOptions) {
    this.options = {
      args: [],
      requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
      shutdownTimeoutMs: DEFAULT_SHUTDOWN_TIMEOUT_MS,
      killTimeoutMs: DEFAULT_KILL_TIMEOUT_MS,
      ...options,
    }
  }

  get metrics(): AcpMetrics {
    return { ...this._metrics, turns: this._metrics.turns.map(turn => ({ ...turn })) }
  }

  /** PID of the spawned ACP child, when one exists. Used for diagnostics. */
  get childPid(): number | null {
    return this.child?.pid ?? null
  }

  /** True while the child process has not exited and the client is open. */
  get childAlive(): boolean {
    const child = this.child
    if (!child || this.closed) return false
    return child.exitCode === null && child.signalCode === null
  }

  get diagnostics(): readonly AcpDiagnostic[] {
    return [...this._diagnostics]
  }

  /** Stderr is bounded and exposed only for diagnostics, never as a prompt. */
  get stderr(): string {
    return this.stderrBuffer
  }

  async start(): Promise<void> {
    if (this.child && !this.closed) return
    const startedAt = performance.now()
    const spawnProcess = this.options.spawnProcess ?? ((command, args, spawnOptions) => {
      return spawn(command, args, spawnOptions) as unknown as ChildProcessWithoutNullStreams
    })

    let child: ChildProcessWithoutNullStreams
    try {
      child = spawnProcess(this.options.command, this.options.args, {
        ...(this.options.cwd === undefined ? {} : { cwd: this.options.cwd }),
        ...(this.options.env === undefined ? {} : { env: this.options.env }),
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      this.recordDiagnostic('process-error', 'failed to spawn ACP child process')
      throw this.transportError('spawn', error instanceof Error ? error.message : 'failed to spawn ACP child process')
    }

    this.child = child
    ensureAcpChildExitHook()
    liveAcpChildren.add(child)
    this.closed = false
    this.initialized = false
    this.closeResult = undefined
    this.closingPromise = undefined
    this.closingEscalation = 'eof'
    this.closePromise = new Promise<ShutdownResult>(resolve => {
      this.resolveClose = resolve
    })
    this._metrics.processStartMs = roundMilliseconds(performance.now() - startedAt)
    this._metrics.exitCode = null
    this._metrics.exitSignal = null
    this._metrics.shutdownEscalation = null

    child.stdout.on('data', chunk => this.consumeStdout(chunk))
    child.stderr.on('data', chunk => this.consumeStderr(chunk))
    child.on('error', error => {
      this.recordDiagnostic('process-error', 'ACP child process emitted an error')
      this.rejectPending(this.transportError('closed', error instanceof Error ? error.message : 'ACP child process error'))
    })
    child.on('close', (code, signal) => {
      liveAcpChildren.delete(child)
      this.markClosed(code, signal)
    })
  }

  async initialize(): Promise<InitializeResult> {
    await this.start()
    const startedAt = performance.now()
    try {
      const result = await this.request<JsonValue>('initialize', {
        protocolVersion: 1,
        clientCapabilities: this.options.clientCapabilities ?? {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          auth: { terminal: false },
        },
        clientInfo: this.options.clientInfo ?? { name: 'claudebr-acp-client', version: '0.1.0' },
      })
      const initializedResult = asJsonObject(result, 'initialize') as InitializeResult
      this.initialized = true
      this._metrics.initializeMs = roundMilliseconds(performance.now() - startedAt)
      return initializedResult
    } catch (error) {
      this.initialized = false
      throw error
    }
  }

  async newSession(cwd: string, options: NewSessionOptions = {}): Promise<NewSessionResult> {
    this.requireInitialized('session/new')
    if (!isAbsolute(cwd)) throw this.protocolError('session/new cwd must be absolute')
    const startedAt = performance.now()
    const params: JsonObject = { cwd, mcpServers: options.mcpServers ?? [] }
    if (options.additionalDirectories !== undefined) params.additionalDirectories = options.additionalDirectories
    if (options.meta !== undefined) params._meta = options.meta
    const result = asJsonObject(await this.request<JsonValue>('session/new', params), 'session/new')
    const sessionId = result.sessionId
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw this.protocolError('session/new response did not contain sessionId')
    }
    this._metrics.sessionCreateMs = roundMilliseconds(performance.now() - startedAt)
    return result as NewSessionResult
  }

  async loadSession(cwd: string, sessionId: string, options: SessionLoadOptions = {}): Promise<JsonObject> {
    this.requireInitialized('session/load')
    if (!isAbsolute(cwd)) throw this.protocolError('session/load cwd must be absolute')
    if (sessionId.trim().length === 0) throw this.protocolError('session/load sessionId must not be empty')
    const params: JsonObject = { mcpServers: options.mcpServers ?? [], cwd, sessionId }
    if (options.additionalDirectories !== undefined) params.additionalDirectories = options.additionalDirectories
    return asJsonObject(await this.request<JsonValue>('session/load', params), 'session/load')
  }

  async listSessions(cwd?: string, cursor?: string): Promise<JsonObject> {
    this.requireInitialized('session/list')
    if (cwd !== undefined && !isAbsolute(cwd)) throw this.protocolError('session/list cwd must be absolute')
    const params: JsonObject = {}
    if (cwd !== undefined) params.cwd = cwd
    if (cursor !== undefined) params.cursor = cursor
    return asJsonObject(await this.request<JsonValue>('session/list', params), 'session/list')
  }

  async resumeSession(cwd: string, sessionId: string, options: SessionLoadOptions = {}): Promise<JsonObject> {
    this.requireInitialized('session/resume')
    if (!isAbsolute(cwd)) throw this.protocolError('session/resume cwd must be absolute')
    if (sessionId.trim().length === 0) throw this.protocolError('session/resume sessionId must not be empty')
    const params: JsonObject = { sessionId, cwd }
    if (options.additionalDirectories !== undefined) params.additionalDirectories = options.additionalDirectories
    if (options.mcpServers !== undefined) params.mcpServers = options.mcpServers
    return asJsonObject(await this.request<JsonValue>('session/resume', params), 'session/resume')
  }

  async readTextFile(sessionId: string, path: string, options: ReadTextFileOptions = {}): Promise<JsonObject> {
    if (!isAbsolute(path)) throw this.protocolError('fs/read_text_file path must be absolute')
    const params: JsonObject = { sessionId, path }
    if (options.line !== undefined) params.line = options.line
    if (options.limit !== undefined) params.limit = options.limit
    return asJsonObject(await this.request<JsonValue>('fs/read_text_file', params), 'fs/read_text_file')
  }

  async writeTextFile(sessionId: string, path: string, content: string): Promise<JsonObject> {
    if (!isAbsolute(path)) throw this.protocolError('fs/write_text_file path must be absolute')
    return asJsonObject(await this.request<JsonValue>('fs/write_text_file', { sessionId, path, content }), 'fs/write_text_file')
  }

  async createTerminal(sessionId: string, command: string, options: CreateTerminalOptions = {}): Promise<JsonObject> {
    if (command.trim().length === 0) throw this.protocolError('terminal/create command must not be empty')
    if (options.cwd !== undefined && options.cwd !== null && !isAbsolute(options.cwd)) {
      throw this.protocolError('terminal/create cwd must be absolute')
    }
    const params: JsonObject = { sessionId, command }
    if (options.args !== undefined) params.args = options.args
    if (options.env !== undefined) params.env = options.env
    if (options.cwd !== undefined) params.cwd = options.cwd
    if (options.outputByteLimit !== undefined) params.outputByteLimit = options.outputByteLimit
    return asJsonObject(await this.request<JsonValue>('terminal/create', params), 'terminal/create')
  }

  async terminalOutput(sessionId: string, terminalId: string): Promise<JsonObject> {
    return asJsonObject(await this.request<JsonValue>('terminal/output', { sessionId, terminalId }), 'terminal/output')
  }

  async terminalWaitForExit(sessionId: string, terminalId: string): Promise<JsonObject> {
    return asJsonObject(await this.request<JsonValue>('terminal/wait_for_exit', { sessionId, terminalId }), 'terminal/wait_for_exit')
  }

  async terminalKill(sessionId: string, terminalId: string): Promise<JsonObject> {
    return asJsonObject(await this.request<JsonValue>('terminal/kill', { sessionId, terminalId }), 'terminal/kill')
  }

  async terminalRelease(sessionId: string, terminalId: string): Promise<JsonObject> {
    return asJsonObject(await this.request<JsonValue>('terminal/release', { sessionId, terminalId }), 'terminal/release')
  }

  async authenticate(methodId: string): Promise<AuthenticateResult> {
    if (methodId.trim().length === 0) throw this.protocolError('authenticate methodId must not be empty')
    const result = await this.request<JsonValue>('authenticate', { methodId })
    return asJsonObject(result, 'authenticate') as AuthenticateResult
  }

  async prompt(sessionId: string, text: string, options?: PromptOptions): Promise<PromptResult>
  async prompt(sessionId: string, content: readonly PromptContentBlock[], options?: PromptOptions): Promise<PromptResult>
  async prompt(
    sessionId: string,
    input: string | readonly PromptContentBlock[],
    options: PromptOptions = {},
  ): Promise<PromptResult> {
    if (this.activePrompt) throw this.protocolError('only one prompt can be active in the ACP client')
    const capture: PromptCapture = {
      sessionId,
      startedAt: performance.now(),
      firstChunkAt: undefined,
      chunks: [],
      updates: [],
      usage: undefined,
      onUpdate: options.onUpdate,
    }
    this.activePrompt = capture
    const requestedField = options.field ?? 'prompt'
    try {
      const blocks: readonly PromptContentBlock[] = typeof input === 'string'
        ? [{ type: 'text', text: input }]
        : input
      const params = (field: 'prompt' | 'content'): JsonObject => ({
        sessionId,
        [field]: blocks.map(block => block as JsonValue),
      })
      let field = requestedField
      let response: JsonObject
      const lifecycle = options.lifecycle
      const holdOptions = lifecycle
        ? { ...lifecycle, sessionId, ...(options.timeoutMs ? { initialWaitMs: Math.max(options.timeoutMs, 1) } : {}) }
        : undefined
      try {
        response = asJsonObject(await this.request<JsonValue>('session/prompt', params(field), options.timeoutMs, holdOptions), 'session/prompt')
      } catch (error) {
        if (requestedField !== 'prompt' || !(error instanceof AcpRpcError) || error.code !== -32602) throw error
        field = 'content'
        response = asJsonObject(await this.request<JsonValue>('session/prompt', params(field), options.timeoutMs, holdOptions), 'session/prompt')
      }
      const stopReason = response.stopReason
      if (typeof stopReason !== 'string') throw this.protocolError('session/prompt response did not contain stopReason')
      const usage = capture.usage ?? (isRecord(response.usage) && isJsonValue(response.usage) ? response.usage : 'unavailable')
      const promptDurationMs = roundMilliseconds(performance.now() - capture.startedAt)
      const ttfbMs = capture.firstChunkAt === undefined ? null : roundMilliseconds(capture.firstChunkAt - capture.startedAt)
      this._metrics.ttfbMs = ttfbMs
      this._metrics.promptDurationMs = promptDurationMs
      this._metrics.usage = usage
      this._metrics.turns.push({
        ttfbMs,
        promptDurationMs,
        streamChunkCount: capture.chunks.length,
        responseCharacters: capture.chunks.join('').length,
        usage,
      })
      return {
        promptField: field,
        stopReason,
        text: capture.chunks.join(''),
        chunks: [...capture.chunks],
        updates: [...capture.updates],
        usage,
        response,
      }
    } finally {
      this.activePrompt = undefined
    }
  }

  async *promptStream(
    sessionId: string,
    input: string | readonly PromptContentBlock[],
    options: PromptOptions = {},
  ): AsyncIterable<AcpEvent> {
    const queue = new AsyncQueue<AcpEvent>()
    let settled = false
    const operation = this.prompt(sessionId, input as string & readonly PromptContentBlock[], {
      ...options,
      onUpdate: update => {
        options.onUpdate?.(update)
        queue.push({ type: 'session_update', update })
      },
    })
    void operation.then(
      result => {
        settled = true
        queue.push({
          type: 'prompt_end',
          sessionId,
          promptField: result.promptField,
          stopReason: result.stopReason,
          response: result.response,
        })
        queue.end()
      },
      error => {
        settled = true
        queue.fail(error)
      },
    )
    try {
      for await (const event of queue) yield event
    } finally {
      if (!settled) this.cancel(sessionId)
    }
  }

  request<T extends JsonValue = JsonValue>(
    method: string,
    params?: JsonValue,
    timeoutMs = this.options.requestTimeoutMs,
    holdOptions?: PromptLifecycleOptions & { sessionId?: string },
  ): Promise<T> {
    if (!this.child || this.closed) return Promise.reject(this.transportError('closed', 'ACP child process is not running'))
    const id: RpcId = this.nextRequestId++
    const request: RpcRequest = { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }
    const key = rpcIdKey(id)
    return new Promise<T>((resolve, reject) => {
      const settleAsExpired = (reason: string): void => {
        const hold = entry.hold
        if (hold) {
          clearTimeout(hold.timer)
          clearTimeout(hold.ceilingTimer)
          if (this.activePromptHold === hold) this.activePromptHold = undefined
        }
        this.pending.delete(key)
        this.retireRequestId(key)
        reject(this.transportError('timeout', reason))
      }
      const holdInitialWaitMs = holdOptions ? holdOptions.initialWaitMs : timeoutMs
      const timer = setTimeout(() => {
        const hold = entry.hold
        if (!hold) {
          settleAsExpired(`ACP request timed out: ${method}`)
          return
        }
        // Real production evidence (docs/antigravity-wait-expired-probe.json):
        // the runtime keeps working and answers with the SAME requestId after
        // the initial wait, so the turn does NOT fail here.
        if (!this.childAlive) {
          settleAsExpired(`ACP request timed out while the runtime process is not alive: ${method}`)
          return
        }
        hold.state = 'WAIT_EXPIRED_RUNTIME_ACTIVE'
        hold.lastActivityAt = performance.now()
        hold.options.onWaitExpired?.({ afterMs: Math.round(performance.now() - hold.startedAt) })
        this.recordDiagnostic('prompt-wait-expired', `WAIT_EXPIRED_RUNTIME_ACTIVE afterMs=${Math.round(performance.now() - hold.startedAt)}`)
        hold.timer = setTimeout(() => {
          void this.expirePromptHoldByInactivity(hold)
        }, hold.options.inactivityTimeoutMs)
        hold.timer.unref?.()
      }, holdInitialWaitMs)
      const hold: PromptHold | undefined = holdOptions
        ? {
            sessionId: holdOptions.sessionId ?? '',
            state: 'ACTIVE',
            startedAt: performance.now(),
            options: holdOptions,
            timer,
            ceilingTimer: setTimeout(() => {
              void this.expirePromptHoldByInactivity(entry.hold!, 'max-total')
            }, holdOptions.maxTotalMs),
            lastActivityAt: performance.now(),
            key,
          }
        : undefined
      const entry: PendingRequest = { method, timer, resolve: value => resolve(value as T), reject, ...(hold ? { hold } : {}) }
      if (hold) {
        hold.ceilingTimer.unref?.()
        this.activePromptHold = hold
      }
      this.pending.set(key, entry)
      try {
        this.sendWire(request)
      } catch (error) {
        if (hold) {
          clearTimeout(hold.timer)
          clearTimeout(hold.ceilingTimer)
          if (this.activePromptHold === hold) this.activePromptHold = undefined
        }
        clearTimeout(timer)
        this.pending.delete(key)
        this.retireRequestId(key)
        reject(error)
      }
    })
  }

  private async expirePromptHoldByInactivity(hold: PromptHold, cause: 'inactivity' | 'max-total' = 'inactivity'): Promise<void> {
    if (this.activePromptHold !== hold || hold.state === 'CANCELLING') return
    hold.state = 'CANCELLING'
    // ACP requires the original session/prompt to end with stopReason=cancelled
    // after session/cancel: keep the pending request correlated during grace.
    this.recordDiagnostic('prompt-wait-expired', 'CANCELLING cause=' + cause)
    this.cancel(hold.sessionId)
    hold.timer = setTimeout(() => {
      const entry = this.pending.get(hold.key)
      if (this.activePromptHold === hold) this.activePromptHold = undefined
      clearTimeout(hold.ceilingTimer)
      this.pending.delete(hold.key)
      this.retireRequestId(hold.key)
      entry?.reject(this.transportError('timeout', 'ACP_TURN_INCOMPLETE (ACP_INACTIVITY_' + (cause === 'max-total' ? 'MAX_TOTAL' : 'CANCEL_GRACE') + '_EXCEEDED): nenhuma PromptResponse apos inatividade e cancel'))
    }, hold.options.cancelGraceMs)
    hold.timer.unref?.()
  }

  /** Every real session/update for the active prompt renews the inactivity budget. */
  private extendPromptLiveness(sessionId: string): void {
    const hold = this.activePromptHold
    if (!hold || hold.sessionId !== sessionId || hold.state !== 'WAIT_EXPIRED_RUNTIME_ACTIVE') return
    hold.lastActivityAt = performance.now()
    clearTimeout(hold.timer)
    hold.timer = setTimeout(() => {
      void this.expirePromptHoldByInactivity(hold)
    }, hold.options.inactivityTimeoutMs)
    hold.timer.unref?.()
  }

  sendNotification(method: string, params?: JsonValue): void {
    this.sendWire({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
  }

  cancel(sessionId: string): void {
    if (this.closed || !this.child) return
    try {
      this.sendNotification('session/cancel', { sessionId })
    } catch (error) {
      this.recordDiagnostic('process-error', 'failed to send session/cancel')
      if (error instanceof AcpTransportError && error.reason === 'closed') return
    }
    for (const entry of [...this.pendingServerRequests.values()]) {
      const params = isRecord(entry.request.params) ? entry.request.params : undefined
      if (entry.request.method === 'session/request_permission' && params?.sessionId === sessionId) {
        this.respondToServerRequest(entry, { result: nestedCancelled() })
      }
    }
  }

  async close(): Promise<ShutdownResult> {
    if (!this.child) {
      this._metrics.shutdownEscalation ??= 'eof'
      return { code: this._metrics.exitCode, signal: this._metrics.exitSignal, escalation: 'eof' }
    }
    if (this.closeResult) return this.closeResult
    if (this.closingPromise) return this.closingPromise
    this.closingPromise = this.performClose(this.child)
    return this.closingPromise
  }

  private async performClose(child: ChildProcessWithoutNullStreams): Promise<ShutdownResult> {
    this.shutdownStartedAt = performance.now()
    if (this.activePrompt) this.cancel(this.activePrompt.sessionId)
    if (!child.stdin.destroyed && child.stdin.writable) {
      try { child.stdin.end() } catch { this.recordDiagnostic('process-error', 'failed to close ACP stdin') }
    }
    let escalation: ShutdownResult['escalation'] = 'eof'
    if (!(await this.waitForClose(this.options.shutdownTimeoutMs))) {
      escalation = 'sigterm'
      this.closingEscalation = escalation
      this._metrics.shutdownEscalation = escalation
      this.kill(child, 'SIGTERM')
    }
    if (!(await this.waitForClose(this.options.killTimeoutMs))) {
      escalation = 'sigkill'
      this.closingEscalation = escalation
      this._metrics.shutdownEscalation = escalation
      this.kill(child, 'SIGKILL')
      await this.waitForClose(this.options.killTimeoutMs)
    }
    const result = this.closeResult ?? {
      code: this._metrics.exitCode,
      signal: this._metrics.exitSignal,
      escalation,
    }
    this._metrics.shutdownEscalation = result.escalation
    if (this._metrics.shutdownMs === null && this.shutdownStartedAt !== undefined) {
      this._metrics.shutdownMs = roundMilliseconds(performance.now() - this.shutdownStartedAt)
    }
    return result
  }

  private kill(child: ChildProcessWithoutNullStreams, signal: 'SIGTERM' | 'SIGKILL'): void {
    try { child.kill(signal) } catch { this.recordDiagnostic('process-error', `failed to send ${signal} to ACP child process`) }
  }

  private async waitForClose(timeoutMs: number): Promise<boolean> {
    if (this.closeResult) return true
    if (!this.closePromise) return false
    return new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), timeoutMs)
      timer.unref?.()
      void this.closePromise?.then(() => { clearTimeout(timer); resolve(true) })
    })
  }

  private sendWire(message: RpcMessage): void {
    const child = this.child
    if (!child || this.closed || child.stdin.destroyed || !child.stdin.writable) {
      throw this.transportError('closed', 'ACP child process is not writable')
    }
    this.options.onWireMessage?.(message)
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private consumeStdout(chunk: unknown): void {
    this.stdoutBuffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    if (this.stdoutBuffer.length > MAX_STDOUT_BUFFER_CHARS) {
      this.recordDiagnostic('invalid-message', 'ACP stdout line exceeded the buffer limit')
      this.stdoutBuffer = ''
      return
    }
    let newlineIndex = this.stdoutBuffer.indexOf('\n')
    while (newlineIndex >= 0) {
      const line = this.stdoutBuffer.slice(0, newlineIndex).replace(/\r$/, '')
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1)
      if (line.trim()) this.consumeLine(line)
      newlineIndex = this.stdoutBuffer.indexOf('\n')
    }
  }

  private consumeLine(line: string): void {
    // EOF/close can race with the child flushing stdout. There is no caller
    // left to notify after the transport is closed.
    if (this.closed) return
    let value: unknown
    try { value = JSON.parse(line) } catch {
      this.recordDiagnostic('invalid-json', 'ACP stdout contained invalid JSON')
      return
    }
    if (!isRecord(value) || value.jsonrpc !== '2.0') {
      this.recordDiagnostic('invalid-message', 'ACP stdout contained a non-JSON-RPC message')
      return
    }
    if (hasOwn(value, 'method')) {
      if (typeof value.method !== 'string') {
        this.recordDiagnostic('invalid-message', 'ACP request method was not a string')
        return
      }
      if (hasOwn(value, 'id')) {
        if (!isRpcId(value.id)) {
          this.recordDiagnostic('invalid-message', 'ACP request id was invalid')
          return
        }
        const message = value as unknown as RpcRequest
        this.dispatchServerRequest(message)
        return
      }
      const message = value as unknown as RpcNotification
      this.dispatchNotification(message)
      return
    }
    if (!hasOwn(value, 'id') || !isRpcId(value.id) || (!hasOwn(value, 'result') && !hasOwn(value, 'error'))) {
      this.recordDiagnostic('invalid-message', 'ACP stdout contained an invalid response')
      return
    }
    const message = value as unknown as RpcResponse
    const key = rpcIdKey(message.id)
    const pending = this.pending.get(key)
    if (!pending) {
      if (this.retiredRequestIds.delete(key)) return
      this.recordDiagnostic('unmatched-response', 'ACP response did not match a pending request')
      return
    }
    this.pending.delete(key)
    clearTimeout(pending.timer)
    const hold = pending.hold
    if (hold) {
      clearTimeout(hold.timer)
      clearTimeout(hold.ceilingTimer)
      if (this.activePromptHold === hold) this.activePromptHold = undefined
      if (hold.state !== 'ACTIVE') {
        const stopReason = isRecord(message.result) && typeof message.result.stopReason === 'string' ? message.result.stopReason : 'unknown'
        this.recordDiagnostic('late-prompt-response', 'LATE_PROMPT_RESPONSE delayMs=' + Math.round(performance.now() - hold.startedAt) + ' stopReason=' + stopReason)
      }
    }
    // Some ACP runtimes can flush a duplicate/late response after the
    // request was already settled (notably around prompt fallback). Keep a
    // bounded tombstone so that this transport does not turn that race into
    // a false orphan-response diagnostic. Unknown ids remain diagnostics.
    this.retireRequestId(key)
    if (message.error !== undefined) {
      if (!isRpcErrorPayload(message.error)) {
        pending.reject(this.protocolError(`ACP ${pending.method} returned an invalid error object`))
        return
      }
      pending.reject(this.rpcError(pending.method, message.id, message.error))
      return
    }
    pending.resolve(message.result)
  }

  private dispatchNotification(message: RpcNotification): void {
    this.safeInvoke(this.options.onNotification, message)
    const update = normalizeSessionUpdate(message)
    if (!update || !this.activePrompt || update.sessionId !== this.activePrompt.sessionId) return
    this.extendPromptLiveness(update.sessionId)
    this.activePrompt.updates.push(update)
    this.activePrompt.onUpdate?.(update)
    if (update.usage) {
      this.activePrompt.usage = update.usage
      return
    }
    if (!isMessageChunk(update.updateType) || update.text === undefined) return
    if (this.activePrompt.firstChunkAt === undefined) this.activePrompt.firstChunkAt = performance.now()
    this.activePrompt.chunks.push(update.text)
    this._metrics.streamChunkCount += 1
    this._metrics.responseCharacters += update.text.length
  }

  private dispatchServerRequest(request: RpcRequest): void {
    const entry: PendingServerRequest = { request, responded: false }
    this.pendingServerRequests.set(rpcIdKey(request.id), entry)
    void Promise.resolve().then(async () => {
      let reply: ServerRequestReply
      try {
        if (this.options.onServerRequest) {
          reply = { result: await this.options.onServerRequest(request) }
        } else if (request.method === 'session/request_permission') {
          const selected = permissionOutcome(request)
          this.safeInvoke(this.options.onLog, 'ACP permission request denied explicitly')
          const result = this.options.permissionResponseStyle === 'flat'
            ? selected
            : { outcome: selected }
          reply = { result }
        } else {
          reply = { error: { code: -32601, message: `unsupported server request: ${request.method}` } }
        }
      } catch (error) {
        reply = {
          error: {
            code: error instanceof AcpServerRequestError ? error.code : -32603,
            message: error instanceof Error ? error.message : 'server request handler failed',
            ...(error instanceof AcpServerRequestError && error.data !== undefined ? { data: error.data } : {}),
          },
        }
      }
      this.respondToServerRequest(entry, reply)
    })
  }

  private respondToServerRequest(entry: PendingServerRequest, reply: ServerRequestReply): void {
    if (entry.responded) return
    entry.responded = true
    this.pendingServerRequests.delete(rpcIdKey(entry.request.id))
    const message: RpcResponse = {
      jsonrpc: '2.0',
      id: entry.request.id,
      ...('result' in reply ? { result: reply.result } : { error: reply.error }),
    }
    try {
      this.sendWire(message)
    } catch (error) {
      this.recordDiagnostic('process-error', 'failed to answer ACP server request')
      if (!(error instanceof AcpTransportError && error.reason === 'closed')) throw error
    }
  }

  private consumeStderr(chunk: unknown): void {
    if (this.stderrBuffer.length >= MAX_STDERR_CHARS) return
    const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    this.stderrBuffer += text.slice(0, MAX_STDERR_CHARS - this.stderrBuffer.length)
  }

  private markClosed(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.closed && this.closeResult) return
    this.closed = true
    this.initialized = false
    this._metrics.exitCode = code
    this._metrics.exitSignal = signal
    this.closeResult = { code, signal, escalation: this.closingEscalation }
    this.rejectPending(this.transportError('closed', 'ACP child process closed before completing the request'))
    for (const entry of this.pendingServerRequests.values()) entry.responded = true
    this.pendingServerRequests.clear()
    if (this._metrics.shutdownMs === null && this.shutdownStartedAt !== undefined) {
      this._metrics.shutdownMs = roundMilliseconds(performance.now() - this.shutdownStartedAt)
    }
    this.resolveClose?.(this.closeResult)
    this.resolveClose = undefined
  }

  private rejectPending(error: AcpTransportError): void {
    for (const [key, pending] of this.pending.entries()) {
      clearTimeout(pending.timer)
      this.pending.delete(key)
      this.retireRequestId(key)
      pending.reject(error)
    }
  }

  private retireRequestId(key: string): void {
    this.retiredRequestIds.add(key)
    while (this.retiredRequestIds.size > MAX_RETIRED_REQUEST_IDS) {
      const oldest = this.retiredRequestIds.values().next().value
      if (oldest === undefined) break
      this.retiredRequestIds.delete(oldest)
    }
  }

  private requireInitialized(method: string): void {
    if (!this.initialized) throw this.protocolError(`initialize must complete before ${method}`)
  }

  private transportError(reason: AcpTransportReason, message: string): AcpTransportError {
    const error = new AcpTransportError(reason, message)
    if (this.options.errorNames?.transport) error.name = this.options.errorNames.transport
    return error
  }

  private rpcError(method: string, id: RpcId, error: RpcError): AcpRpcError {
    const result = new AcpRpcError(method, id, error)
    if (this.options.errorNames?.rpc) result.name = this.options.errorNames.rpc
    return result
  }

  private protocolError(message: string): AcpProtocolError {
    const error = new AcpProtocolError(message)
    if (this.options.errorNames?.protocol) error.name = this.options.errorNames.protocol
    return error
  }

  private safeInvoke<T extends unknown[]>(callback: ((...args: T) => void) | undefined, ...args: T): void {
    if (!callback) return
    try { callback(...args) } catch { this.recordDiagnostic('process-error', 'ACP client callback failed') }
  }

  private recordDiagnostic(kind: AcpDiagnostic['kind'], message: string, code?: number): void {
    this._diagnostics.push({ kind, message, ...(code === undefined ? {} : { code }) })
    this.safeInvoke(this.options.onLog, message)
  }
}

export function toJsonObject(value: unknown, context: string): JsonObject {
  return asJsonObject(value, context)
}
