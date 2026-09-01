import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface, type Interface } from 'node:readline'
import { performance } from 'node:perf_hooks'

export const CODEX_TEST_MODEL = 'gpt-5.6-luna'
export const CODEX_TEST_EFFORT = 'low'

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }
export type JsonObject = { [key: string]: JsonValue }
export type RpcId = string | number
export type WireDirection = 'outgoing' | 'incoming'

export type WireMessage = JsonObject

export type CodexServerRequest = {
  id: RpcId
  method: string
  params: JsonObject
}

export type CodexServerRequestHandler = (
  request: CodexServerRequest,
) => JsonObject | Promise<JsonObject>

export type CodexNotificationHandler = (message: JsonObject) => void

export type SpawnCodexProcess = (
  command: string,
  args: readonly string[],
  options: {
    cwd: string
    shell: false
    stdio: ['pipe', 'pipe', 'pipe']
  },
) => ChildProcessWithoutNullStreams

export type CodexSpikeClientOptions = {
  cwd: string
  command?: string
  args?: readonly string[]
  requestTimeoutMs?: number
  shutdownTimeoutMs?: number
  killTimeoutMs?: number
  spawnProcess?: SpawnCodexProcess
  onWire?: (direction: WireDirection, message: WireMessage) => void
  onNotification?: CodexNotificationHandler
  onServerRequest?: CodexServerRequestHandler
  onStderr?: (text: string) => void
}

export type CodexModel = {
  id: string
  displayName: string
  isDefault: boolean
  supportedEfforts: string[]
  defaultEffort?: string
}

export type CodexTurnResult = {
  threadId: string
  turnId: string
  status: string
  text: string
  reasoning: string
  updateMethods: string[]
  updates: JsonObject[]
  usage: JsonObject | 'unavailable'
  rawCompletion: JsonObject
}

export type CodexShutdownResult = {
  code: number | null
  signal: NodeJS.Signals | null
  escalation: 'eof' | 'sigterm' | 'sigkill'
  durationMs: number
}

type PendingRequest = {
  method: string
  timer: ReturnType<typeof setTimeout>
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

type ActiveTurn = {
  threadId: string
  turnId?: string
  text: string
  reasoning: string
  updateMethods: string[]
  updates: JsonObject[]
  usage: JsonObject | undefined
  streamedMessageIds: Set<string>
  onUpdate?: (message: JsonObject) => void
  resolve: (value: CodexTurnResult) => void
  reject: (error: Error) => void
}

const DEFAULT_COMMAND = process.platform === 'win32' ? 'codex.cmd' : 'codex'
const DEFAULT_ARGS = ['app-server']
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000
const DEFAULT_KILL_TIMEOUT_MS = 1_000

export class CodexRpcError extends Error {
  readonly method: string
  readonly id: RpcId
  readonly code: number
  readonly rpcMessage: string
  readonly data: JsonValue | undefined

  constructor(method: string, id: RpcId, error: JsonObject) {
    const code = typeof error.code === 'number' ? error.code : -32000
    const message = typeof error.message === 'string' ? error.message : 'Codex returned an RPC error.'
    super(`Codex ${method} failed (${code}): ${message}`)
    this.name = 'CodexRpcError'
    this.method = method
    this.id = id
    this.code = code
    this.rpcMessage = message
    this.data = isJsonValue(error.data) ? error.data : undefined
  }
}

export type CodexTransportReason = 'closed' | 'timeout' | 'aborted' | 'spawn'

export class CodexTransportError extends Error {
  readonly reason: CodexTransportReason

  constructor(reason: CodexTransportReason, message: string) {
    super(message)
    this.name = 'CodexTransportError'
    this.reason = reason
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isJsonValue)
  return isRecord(value) && Object.values(value).every(isJsonValue)
}

function idKey(id: RpcId): string {
  return `${typeof id}:${String(id)}`
}

function textFromItem(item: Record<string, unknown>): string | undefined {
  if (typeof item.text === 'string') return item.text
  if (typeof item.delta === 'string') return item.delta
  return undefined
}

function declinedServerRequest(method: string): JsonObject {
  if (
    method === 'item/commandExecution/requestApproval' ||
    method === 'execCommandApproval' ||
    method === 'item/fileChange/requestApproval' ||
    method === 'applyPatchApproval'
  ) return { decision: 'decline' }
  if (method === 'item/tool/requestUserInput') return { answers: {} }
  if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' }
  if (method === 'mcpServer/elicitation/request') return { action: 'decline', content: null }
  return {}
}

function abortError(): CodexTransportError {
  return new CodexTransportError('aborted', 'Codex spike operation was aborted.')
}

/**
 * Minimal, intentionally independent App Server client used only by the
 * Phase 0 spike. It speaks the current newline-delimited JSON-RPC dialect
 * emitted by codex-cli and never reads or writes credential files.
 */
export class CodexSpikeClient {
  private readonly command: string
  private readonly args: readonly string[]
  private readonly requestTimeoutMs: number
  private readonly shutdownTimeoutMs: number
  private readonly killTimeoutMs: number
  private readonly spawnProcess: SpawnCodexProcess
  private readonly onWire?: CodexSpikeClientOptions['onWire']
  private readonly onNotification?: CodexNotificationHandler
  private readonly onServerRequest?: CodexServerRequestHandler
  private readonly onStderr?: (text: string) => void
  private child?: ChildProcessWithoutNullStreams
  private lines?: Interface
  private exitPromise?: Promise<{ code: number | null; signal: NodeJS.Signals | null }>
  private exitResolve?: (value: { code: number | null; signal: NodeJS.Signals | null }) => void
  private nextId = 1
  private readonly pending = new Map<string, PendingRequest>()
  private activeTurn?: ActiveTurn
  private closing = false
  private initialization?: JsonObject

  constructor(private readonly cwd: string, options: Omit<CodexSpikeClientOptions, 'cwd'> = {}) {
    this.command = options.command ?? DEFAULT_COMMAND
    this.args = options.args ?? DEFAULT_ARGS
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS
    this.killTimeoutMs = options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS
    this.spawnProcess = options.spawnProcess ?? ((command, args, spawnOptions) =>
      spawn(command, args, spawnOptions) as unknown as ChildProcessWithoutNullStreams)
    this.onWire = options.onWire
    this.onNotification = options.onNotification
    this.onServerRequest = options.onServerRequest
    this.onStderr = options.onStderr
  }

  async start(): Promise<JsonObject> {
    if (this.child) return this.initialization ?? {}
    this.closing = false
    let child: ChildProcessWithoutNullStreams
    try {
      child = this.spawnProcess(this.command, this.args, {
        cwd: this.cwd,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      throw new CodexTransportError('spawn', error instanceof Error ? error.message : String(error))
    }

    this.child = child
    this.exitPromise = new Promise(resolve => { this.exitResolve = resolve })
    this.lines = createInterface({ input: child.stdout })
    this.lines.on('line', line => this.handleLine(child, line))
    child.stderr.on('data', data => this.onStderr?.(String(data).trim()))
    child.on('error', error => this.failGeneration(child, new CodexTransportError('spawn', error.message)))
    child.on('exit', (code, signal) => {
      this.exitResolve?.({ code, signal })
      this.exitResolve = undefined
      if (this.child === child && !this.closing) {
        this.failGeneration(
          child,
          new CodexTransportError('closed', `Codex app-server exited with code ${code ?? 'unknown'}.`),
        )
      }
    })

    try {
      this.initialization = await this.request<JsonObject>('initialize', {
        clientInfo: { name: 'consenso-codex-phase-0-spike', title: 'Consenso', version: '0.1.0' },
      })
      this.notify('initialized', {})
      return this.initialization
    } catch (error) {
      this.failGeneration(child, error instanceof Error ? error : new Error(String(error)))
      throw error
    }
  }

  async accountRead(): Promise<JsonObject> {
    await this.start()
    return this.request<JsonObject>('account/read', { refreshToken: false })
  }

  async listModels(): Promise<CodexModel[]> {
    await this.start()
    const result = await this.request<JsonObject>('model/list', { limit: 100, includeHidden: false })
    const data = result.data
    if (!Array.isArray(data)) return []
    return data.flatMap(value => {
      if (!isRecord(value)) return []
      const id = typeof value.id === 'string' ? value.id : typeof value.model === 'string' ? value.model : ''
      if (!id) return []
      const supportedEfforts = Array.isArray(value.supportedReasoningEfforts)
        ? value.supportedReasoningEfforts.flatMap(entry => {
            if (!isRecord(entry) || typeof entry.reasoningEffort !== 'string') return []
            return [entry.reasoningEffort]
          })
        : []
      return [{
        id,
        displayName: typeof value.displayName === 'string' ? value.displayName : id,
        isDefault: value.isDefault === true,
        supportedEfforts,
        ...(typeof value.defaultReasoningEffort === 'string'
          ? { defaultEffort: value.defaultReasoningEffort }
          : {}),
      }]
    })
  }

  async startThread(instructions: string): Promise<string> {
    await this.start()
    const result = await this.request<JsonObject>('thread/start', {
      cwd: this.cwd,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      developerInstructions: instructions,
    })
    const thread = isRecord(result.thread) ? result.thread : undefined
    if (!thread || typeof thread.id !== 'string' || !thread.id) {
      throw new Error('Codex did not return a thread id.')
    }
    return thread.id
  }

  async resumeThread(threadId: string, instructions: string): Promise<string> {
    await this.start()
    const result = await this.request<JsonObject>('thread/resume', {
      threadId,
      cwd: this.cwd,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      developerInstructions: instructions,
    })
    const thread = isRecord(result.thread) ? result.thread : undefined
    if (!thread || typeof thread.id !== 'string' || !thread.id) {
      throw new Error('Codex did not return a resumed thread id.')
    }
    return thread.id
  }

  async runTurn(
    threadId: string,
    prompt: string,
    options: {
      model: string
      effort: string
      signal?: AbortSignal
      onUpdate?: (message: JsonObject) => void
    },
  ): Promise<CodexTurnResult> {
    if (options.signal?.aborted) throw abortError()
    await this.start()
    if (this.activeTurn) throw new Error('Only one Codex turn can be active in the spike client.')

    let active!: ActiveTurn
    const completed = new Promise<CodexTurnResult>((resolve, reject) => {
      active = {
        threadId,
        text: '',
        reasoning: '',
        updateMethods: [],
        updates: [],
        usage: undefined,
        streamedMessageIds: new Set(),
        onUpdate: options.onUpdate,
        resolve,
        reject,
      }
    })
    void completed.catch(() => undefined)
    this.activeTurn = active

    const onAbort = () => {
      const turnId = active.turnId
      if (this.activeTurn === active) this.activeTurn = undefined
      active.reject(abortError())
      if (turnId) void this.interrupt(threadId, turnId).catch(() => undefined)
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const result = await this.request<JsonObject>('turn/start', {
        threadId,
        input: [{ type: 'text', text: prompt }],
        cwd: this.cwd,
        approvalPolicy: 'never',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
        summary: 'detailed',
        model: options.model,
        effort: options.effort,
      })
      const turn = isRecord(result.turn) ? result.turn : undefined
      if (!turn || typeof turn.id !== 'string' || !turn.id) throw new Error('Codex did not return a turn id.')
      active.turnId = turn.id
      if (options.signal?.aborted) onAbort()
      return await completed
    } catch (error) {
      if (this.activeTurn === active) this.activeTurn = undefined
      throw error
    } finally {
      options.signal?.removeEventListener('abort', onAbort)
    }
  }

  async interrupt(threadId: string, turnId: string): Promise<JsonObject> {
    await this.start()
    return this.request<JsonObject>('turn/interrupt', { threadId, turnId })
  }

  async close(): Promise<CodexShutdownResult> {
    const child = this.child
    if (!child) {
      return { code: null, signal: null, escalation: 'eof', durationMs: 0 }
    }
    const startedAt = performance.now()
    this.closing = true
    this.lines?.close()
    this.lines = undefined
    child.stdin.end()
    const eof = await this.waitForExit(this.shutdownTimeoutMs)
    if (eof) {
      this.clearGeneration(child)
      return { ...eof, escalation: 'eof', durationMs: elapsed(startedAt) }
    }

    child.kill('SIGTERM')
    const terminated = await this.waitForExit(this.killTimeoutMs)
    if (terminated) {
      this.clearGeneration(child)
      return { ...terminated, escalation: 'sigterm', durationMs: elapsed(startedAt) }
    }

    child.kill('SIGKILL')
    const killed = await this.waitForExit(this.killTimeoutMs)
    this.clearGeneration(child)
    return {
      ...(killed ?? { code: null, signal: 'SIGKILL' as NodeJS.Signals }),
      escalation: 'sigkill',
      durationMs: elapsed(startedAt),
    }
  }

  private waitForExit(timeoutMs: number): Promise<{ code: number | null; signal: NodeJS.Signals | null } | null> {
    if (!this.exitPromise) return Promise.resolve(null)
    return Promise.race([
      this.exitPromise,
      new Promise<null>(resolve => {
        const timer = setTimeout(() => resolve(null), timeoutMs)
        timer.unref?.()
      }),
    ])
  }

  private request<T>(method: string, params: JsonObject): Promise<T> {
    const child = this.child
    if (!child?.stdin.writable) return Promise.reject(new CodexTransportError('closed', 'Codex is not running.'))
    const id = this.nextId++
    const key = idKey(id)
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(key)
        reject(new CodexTransportError('timeout', `Codex did not answer ${method} in time.`))
      }, this.requestTimeoutMs)
      this.pending.set(key, {
        method,
        timer,
        resolve: value => resolve(value as T),
        reject,
      })
      this.write(child, { id, method, params })
    })
  }

  private notify(method: string, params: JsonObject): void {
    const child = this.child
    if (!child?.stdin.writable) throw new CodexTransportError('closed', 'Codex is not running.')
    this.write(child, { method, params })
  }

  private write(child: ChildProcessWithoutNullStreams, message: JsonObject): void {
    this.onWire?.('outgoing', message)
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private handleLine(child: ChildProcessWithoutNullStreams, line: string): void {
    if (this.child !== child || !line.trim()) return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return
    }
    if (!isRecord(parsed) || !isJsonValue(parsed)) return
    const message = parsed as JsonObject
    this.onWire?.('incoming', message)

    const id = typeof message.id === 'number' || typeof message.id === 'string' ? message.id : undefined
    if (id !== undefined && ('result' in message || 'error' in message)) {
      const pending = this.pending.get(idKey(id))
      if (!pending) return
      this.pending.delete(idKey(id))
      clearTimeout(pending.timer)
      if (isRecord(message.error)) pending.reject(new CodexRpcError(pending.method, id, message.error as JsonObject))
      else pending.resolve(message.result)
      return
    }

    if (id !== undefined && typeof message.method === 'string') {
      void this.handleServerRequest(child, id, message.method, isRecord(message.params) ? message.params as JsonObject : {})
      return
    }
    if (typeof message.method !== 'string') return
    this.onNotification?.(message)
    this.handleTurnNotification(message)
  }

  private async handleServerRequest(
    child: ChildProcessWithoutNullStreams,
    id: RpcId,
    method: string,
    params: JsonObject,
  ): Promise<void> {
    const request = { id, method, params }
    let result: JsonObject
    try {
      result = this.onServerRequest
        ? await this.onServerRequest(request)
        : declinedServerRequest(method)
    } catch {
      result = declinedServerRequest(method)
    }
    if (this.child !== child || !child.stdin.writable) return
    this.write(child, { id, result })
  }

  private handleTurnNotification(message: JsonObject): void {
    const active = this.activeTurn
    if (!active) return
    const params = isRecord(message.params) ? message.params as JsonObject : {}
    if (typeof params.threadId === 'string' && params.threadId !== active.threadId) return
    active.updateMethods.push(message.method as string)
    active.updates.push(message)
    active.onUpdate?.(message)
    if (message.method === 'thread/tokenUsage/updated' && isRecord(params.tokenUsage)) {
      active.usage = params.tokenUsage as JsonObject
      return
    }
    if (message.method === 'item/reasoning/summaryTextDelta' || message.method === 'item/reasoning/textDelta') {
      if (typeof params.delta === 'string') active.reasoning += params.delta
      return
    }
    if (message.method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
      if (typeof params.itemId === 'string') active.streamedMessageIds.add(params.itemId)
      active.text += params.delta
      return
    }
    if ((message.method === 'item/started' || message.method === 'item/completed') && isRecord(params.item)) {
      const item = params.item as Record<string, unknown>
      if (item.type === 'agentMessage' && message.method === 'item/completed') {
        const text = textFromItem(item)
        const itemId = typeof item.id === 'string' ? item.id : undefined
        if (text && (!itemId || !active.streamedMessageIds.has(itemId))) {
          active.text += `${active.text ? '\n' : ''}${text}`
        }
      }
      return
    }
    if (message.method === 'turn/completed') {
      const turn = isRecord(params.turn) ? params.turn as JsonObject : {}
      const status = typeof turn.status === 'string' ? turn.status : 'completed'
      const usage = isRecord(turn.usage) ? turn.usage as JsonObject : active.usage ?? 'unavailable'
      this.activeTurn = undefined
      active.resolve({
        threadId: active.threadId,
        turnId: typeof turn.id === 'string' ? turn.id : active.turnId ?? 'unknown',
        status,
        text: active.text.trim(),
        reasoning: active.reasoning.trim(),
        updateMethods: [...active.updateMethods],
        updates: [...active.updates],
        usage,
        rawCompletion: message,
      })
      return
    }
    if (message.method === 'error') {
      this.activeTurn = undefined
      const error = isRecord(params.error) ? params.error : params
      active.reject(new Error(typeof error.message === 'string' ? error.message : 'Codex turn failed.'))
    }
  }

  private failGeneration(child: ChildProcessWithoutNullStreams, error: Error): void {
    if (this.child !== child) return
    this.clearGeneration(child)
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
    const active = this.activeTurn
    this.activeTurn = undefined
    active?.reject(error)
  }

  private clearGeneration(child: ChildProcessWithoutNullStreams): void {
    if (this.child !== child) return
    this.child = undefined
    this.lines?.close()
    this.lines = undefined
    this.exitPromise = undefined
    this.exitResolve = undefined
    this.initialization = undefined
  }
}

function elapsed(startedAt: number): number {
  return Math.round((performance.now() - startedAt) * 100) / 100
}
