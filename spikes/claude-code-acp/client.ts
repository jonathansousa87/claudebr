import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { isAbsolute, resolve } from 'node:path'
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

export type InitializeResult = JsonObject & {
  protocolVersion?: JsonValue
  agentCapabilities?: JsonValue
  authMethods?: JsonValue
  agentInfo?: JsonValue
}

export type NewSessionResult = JsonObject & {
  sessionId: string
  models?: JsonValue
  configOptions?: JsonValue
}

export type AuthenticateResult = JsonObject

export type NormalizedSessionUpdate = {
  wireMethod: 'session/update' | string
  sessionId: string
  updateType: string
  text?: string
  raw: RpcNotification
}

export type PromptResult = {
  promptField: 'prompt'
  stopReason: string
  text: string
  chunks: string[]
  updates: NormalizedSessionUpdate[]
  response: JsonObject
}

export type AcpDiagnostic = {
  kind: 'invalid-json' | 'invalid-message' | 'unmatched-response' | 'process-error'
  message: string
}

export type AcpMetrics = {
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

export type ClaudeAcpSpikeClientOptions = {
  command?: string
  args?: readonly string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  requestTimeoutMs?: number
  shutdownTimeoutMs?: number
  killTimeoutMs?: number
  spawnProcess?: SpawnAcpProcess
  onNotification?: (message: RpcNotification) => void
  onServerRequest?: (request: RpcRequest) => JsonValue | Promise<JsonValue>
  onWireMessage?: (message: RpcMessage) => void
}

export type ShutdownResult = {
  code: number | null
  signal: string | null
  escalation: 'eof' | 'sigterm' | 'sigkill'
}

export class ClaudeAcpTransportError extends Error {
  readonly reason: 'closed' | 'spawn' | 'timeout' | 'protocol'

  constructor(reason: ClaudeAcpTransportError['reason'], message: string) {
    super(message)
    this.name = 'ClaudeAcpTransportError'
    this.reason = reason
  }
}

export class ClaudeAcpRpcError extends Error {
  readonly method: string
  readonly id: RpcId
  readonly code: number
  readonly rpcMessage: string

  constructor(method: string, id: RpcId, error: RpcError) {
    super(`ACP ${method} failed (${error.code}): ${error.message}`)
    this.name = 'ClaudeAcpRpcError'
    this.method = method
    this.id = id
    this.code = error.code
    this.rpcMessage = error.message
  }
}

export class ClaudeAcpProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClaudeAcpProtocolError'
  }
}

type PendingRequest = {
  method: string
  timer: ReturnType<typeof setTimeout>
  resolve: (result: JsonValue) => void
  reject: (error: unknown) => void
}

type PromptCapture = {
  sessionId: string
  startedAt: number
  firstChunkAt?: number
  chunks: string[]
  updates: NormalizedSessionUpdate[]
}

const DEFAULT_COMMAND = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const DEFAULT_ARGS = ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0']
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000
const DEFAULT_KILL_TIMEOUT_MS = 1_000
const MAX_STDOUT_BUFFER_CHARS = 1_000_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(item => isJsonValue(item))
  return isRecord(value) && Object.values(value).every(item => isJsonValue(item))
}

function isRpcId(value: unknown): value is RpcId {
  return value === null || typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value))
}

function rpcIdKey(id: RpcId): string {
  return `${typeof id}:${String(id)}`
}

function asJsonObject(value: JsonValue, context: string): JsonObject {
  if (!isRecord(value)) throw new ClaudeAcpProtocolError(`${context} result must be a JSON object`)
  return value as JsonObject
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

function normalizeUpdate(message: RpcNotification): NormalizedSessionUpdate | undefined {
  if (message.method !== 'session/update') return undefined
  if (!isRecord(message.params) || typeof message.params.sessionId !== 'string') return undefined
  const update = message.params.update
  if (!isRecord(update) || typeof update.sessionUpdate !== 'string') return undefined
  return {
    wireMethod: 'session/update',
    sessionId: message.params.sessionId,
    updateType: update.sessionUpdate,
    ...(extractText(update.content) === undefined ? {} : { text: extractText(update.content) }),
    raw: message,
  }
}

function roundMilliseconds(value: number): number {
  return Math.round(value * 100) / 100
}

export class ClaudeAcpSpikeClient {
  readonly metrics: AcpMetrics = {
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
  }

  readonly diagnostics: AcpDiagnostic[] = []

  private readonly options: Required<
    Pick<ClaudeAcpSpikeClientOptions, 'requestTimeoutMs' | 'shutdownTimeoutMs' | 'killTimeoutMs'>
  > & ClaudeAcpSpikeClientOptions
  private child?: ChildProcessWithoutNullStreams
  private stdoutBuffer = ''
  private nextRequestId = 1
  private readonly pending = new Map<string, PendingRequest>()
  private activePrompt?: PromptCapture
  private closePromise?: Promise<ShutdownResult>
  private closeResult?: ShutdownResult
  private closeResolve?: () => void
  private closeWait?: Promise<void>
  private closed = false

  constructor(options: ClaudeAcpSpikeClientOptions = {}) {
    this.options = {
      ...options,
      requestTimeoutMs: options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      shutdownTimeoutMs: options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
      killTimeoutMs: options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS,
    }
  }

  async initialize(): Promise<InitializeResult> {
    this.ensureChild()
    const startedAt = performance.now()
    const result = asJsonObject(
      await this.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          auth: { terminal: false },
        },
        clientInfo: { name: 'claudebr-claude-code-acp-spike', version: '0.1.0' },
      }),
      'initialize',
    ) as InitializeResult
    this.metrics.initializeMs = roundMilliseconds(performance.now() - startedAt)
    return result
  }

  async authenticate(methodId: string): Promise<AuthenticateResult> {
    if (!methodId) throw new ClaudeAcpProtocolError('authenticate requires a method id')
    return asJsonObject(await this.request('authenticate', { methodId }), 'authenticate')
  }

  async newSession(cwd: string): Promise<NewSessionResult> {
    if (!isAbsolute(cwd)) throw new ClaudeAcpProtocolError('session/new requires an absolute cwd')
    const startedAt = performance.now()
    const result = asJsonObject(
      await this.request('session/new', { cwd: resolve(cwd), mcpServers: [] }),
      'session/new',
    )
    if (typeof result.sessionId !== 'string' || result.sessionId.length === 0) {
      throw new ClaudeAcpProtocolError('session/new result did not include a sessionId')
    }
    this.metrics.sessionCreateMs = roundMilliseconds(performance.now() - startedAt)
    return result as NewSessionResult
  }

  async prompt(sessionId: string, text: string): Promise<PromptResult> {
    if (!sessionId) throw new ClaudeAcpProtocolError('session/prompt requires a session id')
    if (!text) throw new ClaudeAcpProtocolError('session/prompt requires text')
    if (this.activePrompt) throw new ClaudeAcpProtocolError('only one prompt can be active')

    const capture: PromptCapture = { sessionId, startedAt: performance.now(), chunks: [], updates: [] }
    this.activePrompt = capture
    try {
      const response = asJsonObject(await this.request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text }],
      }), 'session/prompt')
      if (typeof response.stopReason !== 'string') {
        throw new ClaudeAcpProtocolError('session/prompt result did not include stopReason')
      }
      const textResult = capture.chunks.join('')
      this.metrics.ttfbMs = capture.firstChunkAt === undefined
        ? null
        : roundMilliseconds(capture.firstChunkAt - capture.startedAt)
      this.metrics.promptDurationMs = roundMilliseconds(performance.now() - capture.startedAt)
      this.metrics.streamChunkCount = capture.chunks.length
      this.metrics.responseCharacters = textResult.length
      return {
        promptField: 'prompt',
        stopReason: response.stopReason,
        text: textResult,
        chunks: [...capture.chunks],
        updates: [...capture.updates],
        response,
      }
    } finally {
      this.activePrompt = undefined
    }
  }

  async request<T extends JsonValue = JsonValue>(method: string, params?: JsonValue): Promise<T> {
    this.ensureChild()
    const id = this.nextRequestId++
    const message: RpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      ...(params === undefined ? {} : { params }),
    }
    const key = rpcIdKey(id)
    return new Promise<T>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(key)
        rejectPromise(new ClaudeAcpTransportError('timeout', `ACP request timed out: ${method}`))
      }, this.options.requestTimeoutMs)
      timer.unref?.()
      this.pending.set(key, {
        method,
        timer,
        resolve: result => resolvePromise(result as T),
        reject: rejectPromise,
      })
      try {
        this.sendWire(message)
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(key)
        rejectPromise(error)
      }
    })
  }

  async close(): Promise<ShutdownResult> {
    if (!this.child) {
      return { code: null, signal: null, escalation: 'eof' }
    }
    if (this.closePromise) return this.closePromise
    this.closePromise = this.performClose(this.child)
    return this.closePromise
  }

  private ensureChild(): void {
    if (this.child) {
      if (this.closed) throw new ClaudeAcpTransportError('closed', 'ACP child process is closed')
      return
    }
    const command = this.options.command ?? DEFAULT_COMMAND
    const args = this.options.args ?? DEFAULT_ARGS
    try {
      this.child = (this.options.spawnProcess ?? ((file, childArgs, spawnOptions) => spawn(file, childArgs, spawnOptions)))
        (command, args, {
          cwd: this.options.cwd,
          env: this.options.env,
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe'],
        })
    } catch (error) {
      throw new ClaudeAcpTransportError('spawn', error instanceof Error ? error.message : 'failed to spawn ACP child')
    }
    this.closeWait = new Promise(resolvePromise => {
      this.closeResolve = resolvePromise
    })
    this.child.stdout.on('data', chunk => this.consumeStdout(chunk))
    this.child.stderr.on('data', () => undefined)
    this.child.on('error', error => {
      this.diagnostics.push({ kind: 'process-error', message: 'ACP child process emitted an error' })
      this.rejectPending(new ClaudeAcpTransportError('closed', error.message))
    })
    this.child.on('close', (code, signal) => {
      this.closed = true
      this.metrics.exitCode = code
      this.metrics.exitSignal = signal
      this.rejectPending(new ClaudeAcpTransportError('closed', 'ACP child process closed'))
      this.closeResult ??= {
        code,
        signal,
        escalation: this.metrics.shutdownEscalation ?? 'eof',
      }
      this.closeResolve?.()
    })
  }

  private sendWire(message: RpcMessage): void {
    const child = this.child
    if (!child || this.closed || child.stdin.destroyed || !child.stdin.writable) {
      throw new ClaudeAcpTransportError('closed', 'ACP child process is not writable')
    }
    this.options.onWireMessage?.(message)
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private consumeStdout(chunk: unknown): void {
    this.stdoutBuffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    if (this.stdoutBuffer.length > MAX_STDOUT_BUFFER_CHARS) {
      this.diagnostics.push({ kind: 'invalid-message', message: 'ACP stdout exceeded buffer limit' })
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
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      this.diagnostics.push({ kind: 'invalid-json', message: 'ACP stdout contained invalid JSON' })
      return
    }
    if (!isRecord(value) || value.jsonrpc !== '2.0') {
      this.diagnostics.push({ kind: 'invalid-message', message: 'ACP stdout contained a non-JSON-RPC message' })
      return
    }
    if (typeof value.method === 'string') {
      this.options.onWireMessage?.(value as unknown as RpcMessage)
      if (Object.prototype.hasOwnProperty.call(value, 'id')) {
        void this.handleServerRequest(value as unknown as RpcRequest)
      } else {
        this.handleNotification(value as unknown as RpcNotification)
      }
      return
    }
    if (!Object.prototype.hasOwnProperty.call(value, 'id') || !isRpcId(value.id)) {
      this.diagnostics.push({ kind: 'invalid-message', message: 'ACP stdout contained an invalid response' })
      return
    }
    this.options.onWireMessage?.(value as unknown as RpcMessage)
    const pending = this.pending.get(rpcIdKey(value.id))
    if (!pending) {
      this.diagnostics.push({ kind: 'unmatched-response', message: 'ACP response had no pending request' })
      return
    }
    this.pending.delete(rpcIdKey(value.id))
    clearTimeout(pending.timer)
    if (Object.prototype.hasOwnProperty.call(value, 'error')) {
      const error = value.error
      if (!isRecord(error) || typeof error.code !== 'number' || typeof error.message !== 'string') {
        pending.reject(new ClaudeAcpProtocolError(`ACP ${pending.method} returned an invalid error`))
      } else {
        pending.reject(new ClaudeAcpRpcError(pending.method, value.id, error as unknown as RpcError))
      }
      return
    }
    if (!Object.prototype.hasOwnProperty.call(value, 'result') || !isJsonValue(value.result)) {
      pending.reject(new ClaudeAcpProtocolError(`ACP ${pending.method} returned an invalid result`))
      return
    }
    pending.resolve(value.result)
  }

  private handleNotification(message: RpcNotification): void {
    this.options.onNotification?.(message)
    const update = normalizeUpdate(message)
    if (!update || !this.activePrompt || update.sessionId !== this.activePrompt.sessionId) return
    this.activePrompt.updates.push(update)
    if (update.updateType !== 'agent_message_chunk' || update.text === undefined) return
    this.activePrompt.firstChunkAt ??= performance.now()
    this.activePrompt.chunks.push(update.text)
  }

  private async handleServerRequest(request: RpcRequest): Promise<void> {
    try {
      const result = this.options.onServerRequest
        ? await this.options.onServerRequest(request)
        : request.method === 'session/request_permission'
          ? { outcome: { outcome: 'selected', optionId: 'reject_once' } }
          : null
      if (result === null) {
        this.sendWire({
          jsonrpc: '2.0',
          id: request.id,
          error: { code: -32601, message: `Unsupported ACP server request: ${request.method}` },
        })
      } else {
        this.sendWire({ jsonrpc: '2.0', id: request.id, result })
      }
    } catch (error) {
      this.sendWire({
        jsonrpc: '2.0',
        id: request.id,
        error: { code: -32000, message: error instanceof Error ? error.message : 'ACP server request failed' },
      })
    }
  }

  private async performClose(child: ChildProcessWithoutNullStreams): Promise<ShutdownResult> {
    const startedAt = performance.now()
    if (!child.stdin.destroyed && child.stdin.writable) child.stdin.end()
    let escalation: ShutdownResult['escalation'] = 'eof'
    if (!(await this.waitForClose(this.options.shutdownTimeoutMs))) {
      escalation = 'sigterm'
      this.metrics.shutdownEscalation = escalation
      child.kill('SIGTERM')
    }
    if (!(await this.waitForClose(this.options.killTimeoutMs))) {
      escalation = 'sigkill'
      this.metrics.shutdownEscalation = escalation
      child.kill('SIGKILL')
      await this.waitForClose(this.options.killTimeoutMs)
    }
    this.metrics.shutdownEscalation = this.closeResult?.escalation ?? escalation
    this.metrics.shutdownMs = roundMilliseconds(performance.now() - startedAt)
    return this.closeResult ?? {
      code: this.metrics.exitCode,
      signal: this.metrics.exitSignal,
      escalation,
    }
  }

  private waitForClose(timeoutMs: number): Promise<boolean> {
    if (this.closeResult) return Promise.resolve(true)
    if (!this.closeWait) return Promise.resolve(false)
    return new Promise(resolvePromise => {
      const timer = setTimeout(() => resolvePromise(false), timeoutMs)
      timer.unref?.()
      void this.closeWait?.then(() => {
        clearTimeout(timer)
        resolvePromise(true)
      })
    })
  }

  private rejectPending(error: Error): void {
    for (const [key, pending] of this.pending) {
      clearTimeout(pending.timer)
      this.pending.delete(key)
      pending.reject(error)
    }
  }
}
