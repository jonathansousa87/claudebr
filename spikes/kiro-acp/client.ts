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
  kind: 'invalid-json' | 'invalid-message' | 'unmatched-response' | 'process-error'
  message: string
  code?: number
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
}

export type InitializeResult = JsonObject & {
  protocolVersion?: JsonValue
  agentCapabilities?: JsonValue
  agentInfo?: JsonValue
}

export type NewSessionResult = JsonObject & {
  sessionId: string
}

export type NormalizedSessionUpdate = {
  wireMethod: 'session/update' | 'session/notification'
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

export type PromptOptions = {
  field?: 'prompt' | 'content'
  timeoutMs?: number
  onUpdate?: (update: NormalizedSessionUpdate) => void
}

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

export type AcpServerRequestHandler = (
  request: RpcRequest,
) => JsonValue | Promise<JsonValue>

export type AcpClientOptions = {
  command?: string
  args?: string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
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
  chunks: string[]
  updates: NormalizedSessionUpdate[]
  usage: JsonObject | undefined
  onUpdate?: (update: NormalizedSessionUpdate) => void
}

const DEFAULT_COMMAND = 'kiro-cli'
const DEFAULT_ARGS = ['acp']
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000
const DEFAULT_KILL_TIMEOUT_MS = 1_000
const MAX_STDOUT_BUFFER_CHARS = 1_000_000
const MAX_STDERR_CHARS = 64_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(item => isJsonValue(item))
  if (isRecord(value)) return Object.values(value).every(item => isJsonValue(item))
  return false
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

function roundMilliseconds(milliseconds: number): number {
  return Math.round(milliseconds * 100) / 100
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
  const usage = updateType === 'usage_update' && isJsonValue(payload) ? payload : undefined
  return {
    wireMethod: message.method,
    sessionId,
    updateType,
    ...(text === undefined ? {} : { text }),
    ...(usage === undefined ? {} : { usage }),
    raw: message,
  }
}

function permissionOutcome(request: RpcRequest): { outcome: JsonObject; log: string } {
  const params = isRecord(request.params) ? request.params : undefined
  const options = params && Array.isArray(params.options) ? params.options : []
  const rejectOption = options.find(option => {
    if (!isRecord(option)) return false
    return option.kind === 'reject_once' || option.kind === 'reject_always'
  })

  if (isRecord(rejectOption) && typeof rejectOption.optionId === 'string') {
    return {
      outcome: {
        outcome: 'selected',
        optionId: rejectOption.optionId,
      },
      log: `Permission request denied with ${String(rejectOption.kind)}`,
    }
  }

  return {
    outcome: { outcome: 'cancelled' },
    log: 'Permission request cancelled because no reject option was advertised',
  }
}

/** Small ACP v1 transport used only by the Kiro compatibility spike. */
export class AcpClient {
  private readonly options: Required<
    Pick<AcpClientOptions, 'command' | 'args' | 'requestTimeoutMs' | 'shutdownTimeoutMs' | 'killTimeoutMs'>
  > & AcpClientOptions
  private child: ChildProcessWithoutNullStreams | undefined
  private stdoutBuffer = ''
  private stderrBuffer = ''
  private nextRequestId = 1
  private readonly pending = new Map<string, PendingRequest>()
  private readonly pendingServerRequests = new Map<string, PendingServerRequest>()
  private readonly _diagnostics: AcpDiagnostic[] = []
  private closePromise: Promise<ShutdownResult> | undefined
  private resolveClose: ((result: ShutdownResult) => void) | undefined
  private closeResult: ShutdownResult | undefined
  private closingPromise: Promise<ShutdownResult> | undefined
  private activePrompt: PromptCapture | undefined
  private closed = false
  private processStartedAt: number | undefined
  private shutdownStartedAt: number | undefined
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
  }

  constructor(options: AcpClientOptions = {}) {
    this.options = {
      command: DEFAULT_COMMAND,
      args: [...DEFAULT_ARGS],
      requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
      shutdownTimeoutMs: DEFAULT_SHUTDOWN_TIMEOUT_MS,
      killTimeoutMs: DEFAULT_KILL_TIMEOUT_MS,
      ...options,
    }
  }

  get metrics(): AcpMetrics {
    return { ...this._metrics }
  }

  get diagnostics(): readonly AcpDiagnostic[] {
    return this._diagnostics
  }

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
      throw new AcpTransportError('spawn', error instanceof Error ? error.message : 'failed to spawn ACP child process')
    }

    this.child = child
    this.closed = false
    this.closeResult = undefined
    this.processStartedAt = performance.now()
    this.closePromise = new Promise<ShutdownResult>(resolve => {
      this.resolveClose = resolve
    })
    this._metrics.processStartMs = roundMilliseconds(this.processStartedAt - startedAt)

    child.stdout.on('data', chunk => this.consumeStdout(chunk))
    child.stderr.on('data', chunk => this.consumeStderr(chunk))
    child.on('error', error => {
      this.recordDiagnostic('process-error', 'ACP child process emitted an error')
      this.rejectPending(new AcpTransportError('closed', error instanceof Error ? error.message : 'ACP child process error'))
    })
    child.on('close', (code, signal) => this.markClosed(code, signal))
  }

  async initialize(): Promise<InitializeResult> {
    await this.start()
    const startedAt = performance.now()
    const result = await this.request<JsonValue>('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: {
          readTextFile: false,
          writeTextFile: false,
        },
        terminal: false,
        auth: { terminal: false },
      },
      clientInfo: {
        name: 'claudebr-kiro-acp-spike',
        version: '0.1.0',
      },
    })
    this._metrics.initializeMs = roundMilliseconds(performance.now() - startedAt)
    return asJsonObject(result, 'initialize') as InitializeResult
  }

  async newSession(cwd: string): Promise<NewSessionResult> {
    if (!isAbsolute(cwd)) throw new AcpProtocolError('session/new cwd must be absolute')
    const startedAt = performance.now()
    const result = asJsonObject(await this.request<JsonValue>('session/new', {
      cwd,
      mcpServers: [],
    }), 'session/new')
    const sessionId = result.sessionId
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new AcpProtocolError('session/new response did not contain sessionId')
    }
    this._metrics.sessionCreateMs = roundMilliseconds(performance.now() - startedAt)
    return result as NewSessionResult
  }

  async closeSession(sessionId: string, timeoutMs = this.options.requestTimeoutMs): Promise<JsonObject> {
    return asJsonObject(await this.request<JsonValue>('session/close', { sessionId }, timeoutMs), 'session/close')
  }

  async prompt(sessionId: string, text: string, options: PromptOptions = {}): Promise<PromptResult> {
    if (this.activePrompt) throw new AcpProtocolError('only one prompt can be active in the spike client')

    const field = options.field ?? 'prompt'
    const startedAt = performance.now()
    const capture: PromptCapture = {
      sessionId,
      startedAt,
      chunks: [],
      updates: [],
      usage: undefined,
      onUpdate: options.onUpdate,
    }
    this.activePrompt = capture

    try {
      const params: JsonObject = {
        sessionId,
        [field]: [{ type: 'text', text }],
      }
      const response = asJsonObject(
        await this.request<JsonValue>('session/prompt', params, options.timeoutMs),
        'session/prompt',
      )
      const stopReason = response.stopReason
      if (typeof stopReason !== 'string') {
        throw new AcpProtocolError('session/prompt response did not contain stopReason')
      }

      const responseUsage = response.usage
      const usage = capture.usage ?? (isRecord(responseUsage) && isJsonValue(responseUsage) ? responseUsage : 'unavailable')
      this._metrics.promptDurationMs = roundMilliseconds(performance.now() - startedAt)
      this._metrics.usage = usage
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

  request<T extends JsonValue = JsonValue>(method: string, params?: JsonValue, timeoutMs = this.options.requestTimeoutMs): Promise<T> {
    if (!this.child || this.closed) {
      return Promise.reject(new AcpTransportError('closed', 'ACP child process is not running'))
    }

    const id: RpcId = this.nextRequestId++
    const request: RpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      ...(params === undefined ? {} : { params }),
    }
    const key = rpcIdKey(id)

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(key)
        reject(new AcpTransportError('timeout', `ACP request timed out: ${method}`))
      }, timeoutMs)
      timer.unref?.()
      this.pending.set(key, {
        method,
        timer,
        resolve: value => resolve(value as T),
        reject,
      })

      try {
        this.sendWire(request)
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(key)
        reject(error)
      }
    })
  }

  sendNotification(method: string, params?: JsonValue): void {
    const message: RpcNotification = {
      jsonrpc: '2.0',
      method,
      ...(params === undefined ? {} : { params }),
    }
    this.sendWire(message)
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
      if (entry.request.method === 'session/request_permission') {
        this.respondToServerRequest(entry, { outcome: { outcome: 'cancelled' } })
      }
    }
  }

  async close(): Promise<ShutdownResult> {
    if (!this.child) {
      return {
        code: this._metrics.exitCode,
        signal: this._metrics.exitSignal,
        escalation: 'eof',
      }
    }
    if (this.closeResult) return this.closeResult
    if (this.closingPromise) return this.closingPromise

    this.closingPromise = this.performClose(this.child)
    return this.closingPromise
  }

  private async performClose(child: ChildProcessWithoutNullStreams): Promise<ShutdownResult> {
    this.shutdownStartedAt = performance.now()
    let escalation: ShutdownResult['escalation'] = 'eof'

    if (this.activePrompt) this.cancel(this.activePrompt.sessionId)
    if (!child.stdin.destroyed && child.stdin.writable) {
      try {
        child.stdin.end()
      } catch {
        this.recordDiagnostic('process-error', 'failed to close ACP stdin')
      }
    }

    if (!(await this.waitForClose(this.options.shutdownTimeoutMs))) {
      escalation = 'sigterm'
      this._metrics.shutdownEscalation = escalation
      this.kill(child, 'SIGTERM')
    }
    if (!(await this.waitForClose(this.options.killTimeoutMs))) {
      escalation = 'sigkill'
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
    try {
      child.kill(signal)
    } catch {
      this.recordDiagnostic('process-error', `failed to send ${signal} to ACP child process`)
    }
  }

  private async waitForClose(timeoutMs: number): Promise<boolean> {
    if (this.closeResult) return true
    if (!this.closePromise) return false
    return new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), timeoutMs)
      timer.unref?.()
      void this.closePromise?.then(() => {
        clearTimeout(timer)
        resolve(true)
      })
    })
  }

  private sendWire(message: RpcMessage): void {
    const child = this.child
    if (!child || this.closed || child.stdin.destroyed || !child.stdin.writable) {
      throw new AcpTransportError('closed', 'ACP child process is not writable')
    }
    this.options.onWireMessage?.(message)
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private consumeStdout(chunk: unknown): void {
    this.stdoutBuffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    if (this.stdoutBuffer.length > MAX_STDOUT_BUFFER_CHARS) {
      this.recordDiagnostic('invalid-message', 'stdout line exceeded the spike buffer limit')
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
    let parsed: unknown
    try {
      parsed = JSON.parse(line) as unknown
    } catch {
      this.recordDiagnostic('invalid-json', 'stdout contained a line that was not valid JSON')
      return
    }
    if (!isJsonValue(parsed) || !isRecord(parsed) || parsed.jsonrpc !== '2.0') {
      this.recordDiagnostic('invalid-message', 'stdout contained a non-ACP JSON-RPC message')
      return
    }
    this.dispatchMessage(parsed)
  }

  private dispatchMessage(value: Record<string, unknown>): void {
    const hasMethod = typeof value.method === 'string'
    const hasId = hasOwn(value, 'id') && isRpcId(value.id)
    if (hasMethod && hasId) {
      this.handleServerRequest(value as unknown as RpcRequest)
      return
    }
    if (hasMethod && !hasOwn(value, 'id')) {
      this.handleNotification(value as unknown as RpcNotification)
      return
    }
    if (!hasMethod && hasId && (hasOwn(value, 'result') || hasOwn(value, 'error'))) {
      this.handleResponse(value as unknown as RpcResponse)
      return
    }
    if (!hasMethod && !hasId && hasOwn(value, 'error') && isRecord(value.error)) {
      const code = typeof value.error.code === 'number' ? value.error.code : undefined
      const message = typeof value.error.message === 'string' ? value.error.message : 'unknown RPC error'
      this.recordDiagnostic('invalid-message', `received an error response without an id: ${message}`, code === undefined ? undefined : { code })
      return
    }
    this.recordDiagnostic('invalid-message', 'stdout contained an unclassifiable JSON-RPC message')
  }

  private handleResponse(message: RpcResponse): void {
    const key = rpcIdKey(message.id)
    const pending = this.pending.get(key)
    if (!pending) {
      this.recordDiagnostic('unmatched-response', `received response for unknown request id ${String(message.id)}`)
      return
    }
    this.pending.delete(key)
    clearTimeout(pending.timer)
    if (message.error !== undefined) {
      pending.reject(new AcpRpcError(pending.method, message.id, message.error))
      return
    }
    pending.resolve(message.result)
  }

  private handleNotification(message: RpcNotification): void {
    this.options.onNotification?.(message)
    const update = normalizeSessionUpdate(message)
    if (!update || !this.activePrompt || update.sessionId !== this.activePrompt.sessionId) return

    this.activePrompt.updates.push(update)
    if (update.updateType === 'agent_message_chunk' || update.updateType === 'AgentMessageChunk') {
      if (update.text !== undefined) {
        this.activePrompt.chunks.push(update.text)
        this._metrics.streamChunkCount += 1
        this._metrics.responseCharacters += update.text.length
        if (this._metrics.ttfbMs === null) {
          this._metrics.ttfbMs = roundMilliseconds(performance.now() - this.activePrompt.startedAt)
        }
      }
    }
    if (update.updateType === 'usage_update' && update.usage !== undefined) {
      this.activePrompt.usage = update.usage
    }
    this.activePrompt.onUpdate?.(update)
  }

  private handleServerRequest(request: RpcRequest): void {
    const key = rpcIdKey(request.id)
    const entry: PendingServerRequest = { request, responded: false }
    this.pendingServerRequests.set(key, entry)

    const handler = this.options.onServerRequest
    if (handler) {
      void Promise.resolve()
        .then(() => handler(request))
        .then(
          result => this.respondToServerRequest(entry, result),
          () => this.respondToServerRequestError(entry),
        )
      return
    }

    void Promise.resolve()
      .then(() => this.defaultServerRequest(request))
      .then(
        reply => {
          if ('error' in reply) this.respondToServerRequestError(entry, reply.error)
          else this.respondToServerRequest(entry, reply.result)
        },
        () => this.respondToServerRequestError(entry),
      )
  }

  private defaultServerRequest(request: RpcRequest): ServerRequestReply {
    if (request.method === 'session/request_permission') {
      const decision = permissionOutcome(request)
      this.options.onLog?.(decision.log)
      return { result: decision.outcome }
    }
    this.options.onLog?.(`Ignored unsupported server request: ${request.method}`)
    return { error: { code: -32601, message: 'unsupported ACP server request' } }
  }

  private respondToServerRequest(entry: PendingServerRequest, result: JsonValue): void {
    if (entry.responded) return
    entry.responded = true
    this.pendingServerRequests.delete(rpcIdKey(entry.request.id))
    try {
      this.sendWire({ jsonrpc: '2.0', id: entry.request.id, result })
    } catch {
      this.recordDiagnostic('process-error', `failed to answer server request ${entry.request.method}`)
    }
  }

  private respondToServerRequestError(
    entry: PendingServerRequest,
    error: RpcError = { code: -32603, message: 'server request handler failed' },
  ): void {
    if (entry.responded) return
    entry.responded = true
    this.pendingServerRequests.delete(rpcIdKey(entry.request.id))
    try {
      this.sendWire({
        jsonrpc: '2.0',
        id: entry.request.id,
        error,
      })
    } catch {
      this.recordDiagnostic('process-error', `failed to answer server request ${entry.request.method}`)
    }
  }

  private consumeStderr(chunk: unknown): void {
    const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    this.stderrBuffer = `${this.stderrBuffer}${text}`.slice(-MAX_STDERR_CHARS)
  }

  private markClosed(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.closeResult) return
    this.closed = true
    this._metrics.exitCode = code
    this._metrics.exitSignal = signal
    if (this._metrics.shutdownMs === null && this.shutdownStartedAt !== undefined) {
      this._metrics.shutdownMs = roundMilliseconds(performance.now() - this.shutdownStartedAt)
    }
    const result: ShutdownResult = {
      code,
      signal,
      escalation: this._metrics.shutdownEscalation ?? 'eof',
    }
    for (const entry of this.pendingServerRequests.values()) entry.responded = true
    this.pendingServerRequests.clear()
    this.closeResult = result
    this.rejectPending(new AcpTransportError('closed', `ACP child process closed with code ${String(code)}`))
    this.resolveClose?.(result)
    this.resolveClose = undefined
  }

  private rejectPending(error: Error): void {
    for (const [key, pending] of this.pending) {
      this.pending.delete(key)
      clearTimeout(pending.timer)
      pending.reject(error)
    }
  }

  private recordDiagnostic(kind: AcpDiagnostic['kind'], message: string, details?: { code?: number }): void {
    this._diagnostics.push({ kind, message, ...(details?.code === undefined ? {} : { code: details.code }) })
  }
}

export function supportsSessionClose(initialize: InitializeResult): boolean {
  const capabilities = initialize.agentCapabilities
  if (!isRecord(capabilities)) return false
  const sessionCapabilities = capabilities.sessionCapabilities
  if (!isRecord(sessionCapabilities)) return false
  return isRecord(sessionCapabilities.close) || sessionCapabilities.close === true
}

export function toJsonObject(value: unknown, context: string): JsonObject {
  return asJsonObject(value, context)
}
