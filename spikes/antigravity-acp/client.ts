import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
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
  kind: 'invalid-json' | 'invalid-message' | 'unmatched-response' | 'process-error' | 'permission-denied'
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

export type AcpClientOptions = {
  command?: string
  args?: string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  clientCapabilities?: JsonObject
  requestTimeoutMs?: number
  shutdownTimeoutMs?: number
  killTimeoutMs?: number
  spawnProcess?: SpawnAcpProcess
  onNotification?: (message: RpcNotification) => void
  onServerRequest?: AcpServerRequestHandler
  onPermissionRequest?: (request: NormalizedPermissionRequest) => void | Promise<void>
  onPermissionRequestObserved?: (
    request: NormalizedPermissionRequest,
    assessment: PermissionPathAssessment | null,
  ) => void | Promise<void>
  permissionWorkspaceRoot?: string
  onLog?: (message: string) => void
  onWireMessage?: (message: RpcMessage) => void
}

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

export type PermissionKind = 'read' | 'write' | 'delete' | 'execute' | 'unknown'

export type NormalizedPermissionRequest = {
  kind: PermissionKind
  command: string | string[] | null
  paths: string[]
  workingDirectory: string | null
  toolName: string | null
  rawPayload: JsonObject
}

export type PermissionFileSystem = {
  realpath: (path: string) => Promise<string>
}

export type PermissionPathAssessment = {
  allowed: boolean
  canonicalPaths: string[]
  reason?: string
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
  firstChunkAt: number | undefined
  chunks: string[]
  updates: NormalizedSessionUpdate[]
  usage: JsonObject | undefined
  onUpdate?: (update: NormalizedSessionUpdate) => void
}

const DEFAULT_COMMAND = 'agy_acp_server.par'
const DEFAULT_ARGS = ['--uid=']
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000
const DEFAULT_KILL_TIMEOUT_MS = 1_000
const MAX_STDOUT_BUFFER_CHARS = 1_000_000
const MAX_STDERR_CHARS = 64_000
const MAX_EMBEDDED_INPUT_CHARS = 1_000_000

const PATH_KEYS = new Set([
  'path', 'paths', 'file', 'files', 'filePath', 'file_path', 'filePaths', 'file_paths',
  'directory', 'directoryPath', 'directory_path', 'dir', 'root', 'basePath', 'base_path',
  'cwd', 'workingDirectory', 'working_directory', 'imagePath', 'image_paths',
  'targetFile', 'TargetFile', 'target_file', 'AbsolutePath', 'absolutePath', 'absolute_path',
])
const TRUST_PATH_KEYS = new Set(['patterns', 'pattern'])
const COMMAND_KEYS = new Set(['command', 'cmd', 'shellCommand', 'shell_command', 'commandLine', 'CommandLine'])
const WORKING_DIRECTORY_KEYS = new Set(['cwd', 'Cwd', 'workingDirectory', 'working_directory'])
const NAME_KEYS = new Set(['toolName', 'name', 'title', 'kind', 'operation'])
const NESTED_INPUT_KEYS = new Set([
  'rawInput', 'input', 'arguments', 'toolCall', 'target', 'resource', '_meta', 'meta', 'metadata',
  'trustOptions', 'trust_options', 'operations', 'operation', 'details', 'options', 'content', 'locations',
])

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
  const usage = updateType === 'usage_update' && isJsonValue(usagePayload) ? usagePayload : undefined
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

function parseEmbeddedJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_EMBEDDED_INPUT_CHARS) return value
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return value
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return value
  }
}

function stringValues(value: unknown): string[] {
  const parsed = parseEmbeddedJson(value)
  if (typeof parsed === 'string') return parsed.trim() ? [parsed.trim()] : []
  if (Array.isArray(parsed)) {
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map(item => item.trim())
  }
  return []
}

function normalizedName(value: string): string {
  return value.trim().toLowerCase().replace(/[\s./:-]+/g, '_')
}

function hasOperationToken(values: string[], tokens: readonly string[]): boolean {
  return values.some(value => value.split('_').some(token => tokens.includes(token)))
}

function permissionKind(names: string[], command: string | string[] | null): PermissionKind {
  const values = names.map(normalizedName)
  if (hasOperationToken(values, ['delete', 'remove', 'erase', 'unlink', 'destroy'])) return 'delete'
  if (hasOperationToken(values, ['write', 'create', 'edit', 'update', 'modify', 'overwrite', 'patch'])) return 'write'
  if (hasOperationToken(values, ['execute', 'command', 'terminal', 'shell', 'run', 'bash', 'script'])) return 'execute'
  if (hasOperationToken(values, ['read', 'view', 'list', 'search', 'glob', 'grep', 'find'])) return 'read'
  if (command !== null) return 'execute'
  return 'unknown'
}

type PermissionParts = {
  names: string[]
  commands: Array<string | string[]>
  paths: string[]
  workingDirectories: string[]
}

function collectPermissionParts(value: unknown, parts: PermissionParts, depth = 0, inTrustOptions = false): void {
  if (depth > 6) return
  const parsed = parseEmbeddedJson(value)
  if (Array.isArray(parsed)) {
    for (const child of parsed) collectPermissionParts(child, parts, depth, inTrustOptions)
    return
  }
  if (!isRecord(parsed)) return
  for (const [key, child] of Object.entries(parsed)) {
    if (NAME_KEYS.has(key)) parts.names.push(...stringValues(child))
    if (COMMAND_KEYS.has(key)) {
      const values = stringValues(child)
      if (values.length === 1 && typeof child === 'string') parts.commands.push(values[0]!)
      else if (values.length > 0) parts.commands.push(values)
    }
    if (PATH_KEYS.has(key) || (inTrustOptions && TRUST_PATH_KEYS.has(key))) {
      parts.paths.push(...stringValues(child))
    }
    if (WORKING_DIRECTORY_KEYS.has(key)) parts.workingDirectories.push(...stringValues(child))
    if (NESTED_INPUT_KEYS.has(key)) {
      collectPermissionParts(child, parts, depth + 1, inTrustOptions || key === 'trustOptions' || key === 'trust_options')
    }
  }
}

export function normalizePermissionRequest(payload: JsonValue): NormalizedPermissionRequest {
  const rawPayload = isRecord(payload) && isJsonValue(payload) ? payload : {}
  const parts: PermissionParts = { names: [], commands: [], paths: [], workingDirectories: [] }
  collectPermissionParts(rawPayload, parts)
  const command = parts.commands[0] ?? null
  const toolName = parts.names[0] ?? null
  return {
    kind: permissionKind(parts.names, command),
    command,
    paths: [...new Set(parts.paths)],
    workingDirectory: parts.workingDirectories[0] ?? null,
    toolName,
    rawPayload,
  }
}

function isWithinWorkspace(root: string, candidate: string): boolean {
  const distance = relative(root, candidate)
  return distance === '' || (distance !== '..' && !distance.startsWith(`..${sep}`) && !isAbsolute(distance))
}

function globBase(value: string): string {
  const marker = /[*?\[\]{}]/.exec(value)?.index
  if (marker === undefined) return value
  const prefix = value.slice(0, marker)
  const slash = Math.max(prefix.lastIndexOf('/'), prefix.lastIndexOf('\\'))
  return slash < 0 ? '.' : prefix.slice(0, slash) || '.'
}

async function canonicalPath(
  candidate: string,
  fileSystem: PermissionFileSystem,
  allowMissingLeaf: boolean,
): Promise<string | undefined> {
  let current = resolve(candidate)
  const suffix: string[] = []
  while (true) {
    try {
      const existing = await fileSystem.realpath(current)
      return suffix.reduceRight((parent, child) => join(parent, child), existing)
    } catch (error) {
      if (!allowMissingLeaf || !(error instanceof Error && 'code' in error && error.code === 'ENOENT')) return undefined
      const parent = dirname(current)
      if (parent === current) return undefined
      suffix.push(basename(current))
      current = parent
    }
  }
}

export async function assessPermissionPaths(
  request: NormalizedPermissionRequest,
  workspaceRoot: string,
  options: { allowMissingLeaf?: boolean; fileSystem?: PermissionFileSystem } = {},
): Promise<PermissionPathAssessment> {
  const fileSystem = options.fileSystem ?? { realpath }
  const allowMissingLeaf = options.allowMissingLeaf ?? true
  const root = await canonicalPath(workspaceRoot, fileSystem, false)
  if (!root) return { allowed: false, canonicalPaths: [], reason: 'workspace root is invalid' }

  const base = request.workingDirectory
    ? resolve(root, request.workingDirectory)
    : root
  if (request.workingDirectory) {
    const canonicalWorkingDirectory = await canonicalPath(base, fileSystem, false)
    if (!canonicalWorkingDirectory || !isWithinWorkspace(root, canonicalWorkingDirectory)) {
      return { allowed: false, canonicalPaths: [], reason: 'working directory is outside the workspace' }
    }
  }

  if (request.paths.length === 0) {
    if (request.kind === 'execute' && (!request.workingDirectory || base === root)) {
      return { allowed: true, canonicalPaths: [] }
    }
    return { allowed: false, canonicalPaths: [], reason: 'permission request did not contain a path' }
  }

  const canonicalPaths: string[] = []
  for (const rawPath of request.paths) {
    const trimmed = globBase(rawPath.trim())
    if (!trimmed || trimmed.includes('\0')) {
      return { allowed: false, canonicalPaths: [], reason: 'permission request contained an invalid path' }
    }
    const candidate = isAbsolute(trimmed) ? trimmed : resolve(base, trimmed)
    const canonical = await canonicalPath(candidate, fileSystem, allowMissingLeaf)
    if (!canonical || !isWithinWorkspace(root, canonical)) {
      return { allowed: false, canonicalPaths: [], reason: 'permission path is outside the workspace' }
    }
    canonicalPaths.push(canonical)
  }
  return { allowed: true, canonicalPaths: [...new Set(canonicalPaths)] }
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
  /** Spike instrumentation: JSON-RPC responses that arrived with no pending request (e.g. after client timeout). */
  readonly lateResponses: Array<{ at: number; id: unknown; result: unknown; error: unknown }> = []
  private closePromise: Promise<ShutdownResult> | undefined
  private resolveClose: ((result: ShutdownResult) => void) | undefined
  private closeResult: ShutdownResult | undefined
  private closingPromise: Promise<ShutdownResult> | undefined
  private activePrompt: PromptCapture | undefined
  private closed = false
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
    return { ...this._metrics, turns: this._metrics.turns.map(turn => ({ ...turn })) }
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
    this.closingPromise = undefined
    this.closingEscalation = 'eof'
    this.closePromise = new Promise<ShutdownResult>(resolve => {
      this.resolveClose = resolve
    })
    this._metrics.processStartMs = roundMilliseconds(performance.now() - startedAt)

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
      clientCapabilities: this.options.clientCapabilities ?? {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        auth: { terminal: false },
      },
      clientInfo: { name: 'claudebr-antigravity-acp-spike', version: '0.1.0' },
    })
    this._metrics.initializeMs = roundMilliseconds(performance.now() - startedAt)
    return asJsonObject(result, 'initialize') as InitializeResult
  }

  async newSession(cwd: string): Promise<NewSessionResult> {
    if (!isAbsolute(cwd)) throw new AcpProtocolError('session/new cwd must be absolute')
    const startedAt = performance.now()
    const result = asJsonObject(await this.request<JsonValue>('session/new', { cwd, mcpServers: [] }), 'session/new')
    const sessionId = result.sessionId
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new AcpProtocolError('session/new response did not contain sessionId')
    }
    this._metrics.sessionCreateMs = roundMilliseconds(performance.now() - startedAt)
    return result as NewSessionResult
  }

  async loadSession(cwd: string, sessionId: string, options: SessionLoadOptions = {}): Promise<JsonObject> {
    if (!isAbsolute(cwd)) throw new AcpProtocolError('session/load cwd must be absolute')
    if (sessionId.trim().length === 0) throw new AcpProtocolError('session/load sessionId must not be empty')
    const params: JsonObject = {
      mcpServers: options.mcpServers ?? [],
      cwd,
      sessionId,
    }
    if (options.additionalDirectories !== undefined) params.additionalDirectories = options.additionalDirectories
    return asJsonObject(await this.request<JsonValue>('session/load', params), 'session/load')
  }

  async listSessions(cwd?: string, cursor?: string): Promise<JsonObject> {
    if (cwd !== undefined && !isAbsolute(cwd)) throw new AcpProtocolError('session/list cwd must be absolute')
    const params: JsonObject = {}
    if (cwd !== undefined) params.cwd = cwd
    if (cursor !== undefined) params.cursor = cursor
    return asJsonObject(await this.request<JsonValue>('session/list', params), 'session/list')
  }

  async resumeSession(cwd: string, sessionId: string, options: SessionLoadOptions = {}): Promise<JsonObject> {
    if (!isAbsolute(cwd)) throw new AcpProtocolError('session/resume cwd must be absolute')
    if (sessionId.trim().length === 0) throw new AcpProtocolError('session/resume sessionId must not be empty')
    const params: JsonObject = { sessionId, cwd }
    if (options.additionalDirectories !== undefined) params.additionalDirectories = options.additionalDirectories
    if (options.mcpServers !== undefined) params.mcpServers = options.mcpServers
    return asJsonObject(await this.request<JsonValue>('session/resume', params), 'session/resume')
  }

  async readTextFile(sessionId: string, path: string, options: ReadTextFileOptions = {}): Promise<JsonObject> {
    if (!isAbsolute(path)) throw new AcpProtocolError('fs/read_text_file path must be absolute')
    const params: JsonObject = { sessionId, path }
    if (options.line !== undefined) params.line = options.line
    if (options.limit !== undefined) params.limit = options.limit
    return asJsonObject(await this.request<JsonValue>('fs/read_text_file', params), 'fs/read_text_file')
  }

  async writeTextFile(sessionId: string, path: string, content: string): Promise<JsonObject> {
    if (!isAbsolute(path)) throw new AcpProtocolError('fs/write_text_file path must be absolute')
    return asJsonObject(await this.request<JsonValue>('fs/write_text_file', { sessionId, path, content }), 'fs/write_text_file')
  }

  async createTerminal(sessionId: string, command: string, options: CreateTerminalOptions = {}): Promise<JsonObject> {
    if (command.trim().length === 0) throw new AcpProtocolError('terminal/create command must not be empty')
    if (options.cwd !== undefined && options.cwd !== null && !isAbsolute(options.cwd)) {
      throw new AcpProtocolError('terminal/create cwd must be absolute')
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
    if (methodId.trim().length === 0) throw new AcpProtocolError('authenticate methodId must not be empty')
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
    if (this.activePrompt) throw new AcpProtocolError('only one prompt can be active in the spike client')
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
      try {
        response = asJsonObject(await this.request<JsonValue>('session/prompt', params(field), options.timeoutMs), 'session/prompt')
      } catch (error) {
        if (requestedField !== 'prompt' || !(error instanceof AcpRpcError) || error.code !== -32602) throw error
        field = 'content'
        response = asJsonObject(await this.request<JsonValue>('session/prompt', params(field), options.timeoutMs), 'session/prompt')
      }
      const stopReason = response.stopReason
      if (typeof stopReason !== 'string') throw new AcpProtocolError('session/prompt response did not contain stopReason')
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

  request<T extends JsonValue = JsonValue>(method: string, params?: JsonValue, timeoutMs = this.options.requestTimeoutMs): Promise<T> {
    if (!this.child || this.closed) return Promise.reject(new AcpTransportError('closed', 'ACP child process is not running'))
    const id: RpcId = this.nextRequestId++
    const request: RpcRequest = { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }
    const key = rpcIdKey(id)
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(key)
        reject(new AcpTransportError('timeout', `ACP request timed out: ${method}`))
      }, timeoutMs)
      timer.unref?.()
      this.pending.set(key, { method, timer, resolve: value => resolve(value as T), reject })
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
      if (entry.request.method === 'session/request_permission') {
        this.respondToServerRequest(entry, { result: { outcome: { outcome: 'cancelled' } } })
      }
    }
  }

  async close(): Promise<ShutdownResult> {
    if (!this.child) return { code: this._metrics.exitCode, signal: this._metrics.exitSignal, escalation: 'eof' }
    if (this.closeResult) return this.closeResult
    if (this.closingPromise) return this.closingPromise
    this.closingPromise = this.performClose(this.child)
    return this.closingPromise
  }

  get childPid(): number | null {
    return this.child?.pid ?? null
  }

  get childAlive(): boolean {
    const child = this.child
    return child !== undefined && !this.closed && child.exitCode === null && child.signalCode === null
  }

  private async performClose(child: ChildProcessWithoutNullStreams): Promise<ShutdownResult> {
    this.shutdownStartedAt = performance.now()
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
        this.options.onWireMessage?.(message)
        this.dispatchServerRequest(message)
        return
      }
      const message = value as unknown as RpcNotification
      this.options.onWireMessage?.(message)
      this.dispatchNotification(message)
      return
    }
    if (!hasOwn(value, 'id') || !isRpcId(value.id) || (!hasOwn(value, 'result') && !hasOwn(value, 'error'))) {
      this.recordDiagnostic('invalid-message', 'ACP stdout contained an invalid response')
      return
    }
    const message = value as unknown as RpcResponse
    this.options.onWireMessage?.(message)
    const key = rpcIdKey(message.id)
    const pending = this.pending.get(key)
    if (!pending) {
      this.recordDiagnostic('unmatched-response', 'ACP response did not match a pending request')
      this.lateResponses.push({ at: performance.now(), id: message.id, result: message.result ?? null, error: message.error ?? null })
      return
    }
    this.pending.delete(key)
    clearTimeout(pending.timer)
    if (message.error) pending.reject(new AcpRpcError(pending.method, message.id, message.error))
    else pending.resolve(message.result)
  }

  private dispatchNotification(message: RpcNotification): void {
    this.options.onNotification?.(message)
    const update = normalizeSessionUpdate(message)
    if (!update || !this.activePrompt || update.sessionId !== this.activePrompt.sessionId) return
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
    const key = rpcIdKey(request.id)
    this.pendingServerRequests.set(key, entry)
    void Promise.resolve().then(async () => {
      let reply: ServerRequestReply
      try {
        if (this.options.onServerRequest) {
          reply = { result: await this.options.onServerRequest(request) }
        } else if (request.method === 'session/request_permission') {
          const normalized = normalizePermissionRequest(isJsonValue(request.params) ? request.params : {})
          let assessment: PermissionPathAssessment | null = null
          if (this.options.permissionWorkspaceRoot) {
            assessment = await assessPermissionPaths(normalized, this.options.permissionWorkspaceRoot)
            await this.options.onPermissionRequestObserved?.(normalized, assessment)
            if (!assessment.allowed) {
              this.recordDiagnostic('permission-denied', assessment.reason ?? 'permission path rejected')
            } else {
              await this.options.onPermissionRequest?.(normalized)
            }
          } else {
            await this.options.onPermissionRequestObserved?.(normalized, assessment)
            await this.options.onPermissionRequest?.(normalized)
          }
          reply = { result: { outcome: permissionOutcome(request) } }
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
    this._metrics.exitCode = code
    this._metrics.exitSignal = signal
    this.closeResult = { code, signal, escalation: this.closingEscalation }
    this.rejectPending(new AcpTransportError('closed', 'ACP child process closed before completing the request'))
    if (this._metrics.shutdownMs === null && this.shutdownStartedAt !== undefined) {
      this._metrics.shutdownMs = roundMilliseconds(performance.now() - this.shutdownStartedAt)
    }
    this.resolveClose?.(this.closeResult)
  }

  private rejectPending(error: AcpTransportError): void {
    for (const [key, pending] of this.pending.entries()) {
      clearTimeout(pending.timer)
      this.pending.delete(key)
      pending.reject(error)
    }
  }

  private recordDiagnostic(kind: AcpDiagnostic['kind'], message: string, code?: number): void {
    this._diagnostics.push({ kind, message, ...(code === undefined ? {} : { code }) })
    this.options.onLog?.(message)
  }
}
