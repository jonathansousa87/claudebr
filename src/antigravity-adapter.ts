import { isAbsolute } from 'node:path'
import type {
  AcpClientOptions,
  AcpPromptEndEvent,
  AcpSessionUpdateEvent,
  AcpClient,
  JsonObject,
  JsonValue,
  PromptContentBlock,
  RpcRequest,
} from './acp/acp-client.js'
import {
  AcpClient as RealAcpClient,
  AcpServerRequestError,
  AcpRpcError,
  AcpProtocolError,
} from './acp/acp-client.js'
import { AcpAgentManager, ANTIGRAVITY_AGENT_ID, type AcpResolvedExecutable } from './acp/agent-manager.js'
import {
  assessAntigravityPermission,
  type AntigravityPermissionContext,
  type AntigravityPermissionDecision,
  type AntigravityPermissionMode,
} from './antigravity-permissions.js'
import type { FileAttachment } from './web-protocol.js'
import { PORTUGUESE_RESPONSE_INSTRUCTIONS } from './translator.js'

const ANTIGRAVITY_COMMAND = 'agy_acp_server.par'
const ANTIGRAVITY_AUTH_METHOD = 'oauth-personal'
const MAX_ACTIVITY_DETAILS = 4_000
const TEXT_UPDATE_TYPES = new Set(['agent_message_chunk', 'AgentMessageChunk'])
const TURN_END_TYPES = new Set(['TurnEnd', 'turn_end', 'turnEnd'])
const IMAGE_MEDIA_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

function activityLifecycle(update: AcpSessionUpdateEvent['update']): 'started' | 'completed' {
  const params = isRecord(update.raw.params) ? update.raw.params : {}
  const nested = isRecord(params.update) ? params.update : params
  const status = nested.status
  if (typeof status === 'string' && /^(?:pending|queued|in_progress|running)$/i.test(status)) {
    return 'started'
  }
  const state = nested.state
  if (typeof state === 'string' && /^(?:state_active|active|pending|queued|in_progress|running)$/i.test(state)) {
    return 'started'
  }
  return 'completed'
}

export type AntigravityAgentEvent =
  | { type: 'claude_delta'; delta: string }
  | { type: 'activity'; toolName: string; details?: string; itemId?: string; lifecycle?: 'started' | 'completed' }
  | {
      type: 'permission'
      decision: 'allow'
      operation: AntigravityPermissionContext['normalized']['kind']
      toolName: string | null
      paths: string[]
      canonicalPaths: string[]
      command: string | string[] | null
      requestId: string
      executionStatus: 'pending'
    }
  | { type: 'done'; stopReason: string; usage?: JsonObject }

/** ACP content forms proven by the Antigravity spike. */
export type AntigravityContentBlock =
  | { type: 'resource_link'; name: string; uri: string; mimeType?: string }
  | { type: 'resource'; resource: { uri: string; mimeType?: string; text?: string; blob?: string } }
  | { type: 'audio'; data: string; mimeType: 'audio/wav' }

export type AntigravityAdapterRunInput = {
  prompt: string
  attachments?: FileAttachment[]
  /** Optional ACP-native blocks for callers that already hold the proven forms. */
  contentBlocks?: readonly AntigravityContentBlock[]
  signal?: AbortSignal
  onEvent?: (event: AntigravityAgentEvent) => void
}

export type AntigravityAdapterRunResult = {
  text: string
  stopReason: string
  usage?: JsonObject
  sessionId: string
}

export type AntigravityAdapterClient = Pick<
  AcpClient,
  'initialize' | 'authenticate' | 'newSession' | 'loadSession' | 'resumeSession' | 'promptStream' | 'request' | 'cancel' | 'close' | 'childPid' | 'childAlive'
>

/**
 * Prompt lifecycle tuning, centralized here so no magic numbers spread through
 * the code. Defaults come from real production evidence:
 * - INITIAL_WAIT 120s: the former DEFAULT_REQUEST_TIMEOUT_MS; expiring it no
 *   longer fails the turn (see docs/antigravity-wait-expired-probe.json: the
 *   runtime answered end_turn 53s after our client had given up).
 * - INACTIVITY 120s: healthy real turns never showed update gaps near this.
 * - CANCEL_GRACE 30s: bounded window for the spec-mandated cancelled response.
 * - MAX_TOTAL 30min: hard ceiling, independent of activity.
 */
export type AntigravityPromptLifecycleConfig = {
  initialWaitMs: number
  inactivityTimeoutMs: number
  cancelGraceMs: number
  maxTotalMs: number
}

const DEFAULT_PROMPT_LIFECYCLE: AntigravityPromptLifecycleConfig = {
  initialWaitMs: 120_000,
  inactivityTimeoutMs: 120_000,
  cancelGraceMs: 30_000,
  maxTotalMs: 30 * 60_000,
}

function positiveEnvNumber(name: string): number | undefined {
  const raw = process.env[name]
  if (!raw) return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

export function antigravityPromptLifecycleConfig(env: NodeJS.ProcessEnv = process.env): AntigravityPromptLifecycleConfig {
  return {
    initialWaitMs: positiveEnvNumber('ANTIGRAVITY_PROMPT_INITIAL_WAIT_MS') ?? DEFAULT_PROMPT_LIFECYCLE.initialWaitMs,
    inactivityTimeoutMs: positiveEnvNumber('ANTIGRAVITY_PROMPT_INACTIVITY_TIMEOUT_MS') ?? DEFAULT_PROMPT_LIFECYCLE.inactivityTimeoutMs,
    cancelGraceMs: positiveEnvNumber('ANTIGRAVITY_PROMPT_CANCEL_GRACE_MS') ?? DEFAULT_PROMPT_LIFECYCLE.cancelGraceMs,
    maxTotalMs: positiveEnvNumber('ANTIGRAVITY_PROMPT_MAX_TOTAL_MS') ?? DEFAULT_PROMPT_LIFECYCLE.maxTotalMs,
  }
}

export type AntigravityAdapterOptions = {
  cwd: string
  command?: string
  args?: readonly string[]
  agentManager?: Pick<AcpAgentManager, 'resolveExecutable'>
  env?: NodeJS.ProcessEnv
  model?: string
  authMethodId?: string
  sessionId?: string
  /** Defaults to manual: every safe, classified request needs the UI resolver. */
  permissionMode?: AntigravityPermissionMode
  clientFactory?: (options: AcpClientOptions) => AntigravityAdapterClient
  onLog?: (message: string) => void
  onPermissionDenied?: (request: RpcRequest, reason: string) => void
  onPermissionRequest?: (
    permission: AntigravityPermissionContext,
  ) => AntigravityPermissionDecision | Promise<AntigravityPermissionDecision>
}

export type AntigravityErrorCode = 'unauthenticated' | 'quota' | 'model'

export class AntigravityAdapterError extends Error {
  readonly code: AntigravityErrorCode

  constructor(code: AntigravityErrorCode, message: string) {
    super(message)
    this.name = 'AntigravityAdapterError'
    this.code = code
  }
}

export class AntigravityAuthError extends AntigravityAdapterError {
  constructor(message: string) {
    super('unauthenticated', message)
    this.name = 'AntigravityAuthError'
  }
}

export class AntigravityQuotaError extends AntigravityAdapterError {
  constructor(message: string) {
    super('quota', message)
    this.name = 'AntigravityQuotaError'
  }
}

export class AntigravityModelError extends AntigravityAdapterError {
  constructor(message: string) {
    super('model', message)
    this.name = 'AntigravityModelError'
  }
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

function responseUsage(response: JsonObject): JsonObject | undefined {
  return isRecord(response.usage) && isJsonValue(response.usage) ? response.usage : undefined
}

function hasAdvertisedAuthMethod(initialize: JsonObject, methodId: string): boolean {
  return Array.isArray(initialize.authMethods) && initialize.authMethods.some(method => {
    return isRecord(method) && method.id === methodId
  })
}

function authErrorMessage(error: unknown): string | undefined {
  const text = error instanceof Error ? error.message : String(error)
  if (/(?:auth|login|unauthenticated|credential|oauth|sign.?in)/i.test(text)) return text
  return undefined
}

function quotaErrorMessage(error: unknown): string | undefined {
  const text = error instanceof Error ? error.message : String(error)
  if (/(?:quota|rate.?limit|resource.?exhausted|too many requests|\b429\b)/i.test(text)) return text
  return undefined
}

function permissionOption(request: RpcRequest, kind: 'allow_once' | 'reject_once'): string | undefined {
  const params = isRecord(request.params) ? request.params : undefined
  const options = params && Array.isArray(params.options) ? params.options : []
  const option = options.find(candidate => isRecord(candidate) && candidate.kind === kind)
  return isRecord(option) && typeof option.optionId === 'string' ? option.optionId : undefined
}

function permissionResponse(request: RpcRequest, decision: AntigravityPermissionDecision): JsonObject {
  const optionId = permissionOption(request, decision === 'allow' ? 'allow_once' : 'reject_once')
  return optionId
    ? { outcome: { outcome: 'selected', optionId } }
    : { outcome: { outcome: 'cancelled' } }
}

function permissionRequestId(request: RpcRequest): string {
  return typeof request.id === 'string' || typeof request.id === 'number'
    ? String(request.id)
    : 'null'
}

function activityDetails(update: AcpSessionUpdateEvent['update']): string {
  const payload = isRecord(update.raw.params) ? update.raw.params : {}
  const serialized = JSON.stringify(payload) ?? update.updateType
  return serialized.length > MAX_ACTIVITY_DETAILS
    ? `${serialized.slice(0, MAX_ACTIVITY_DETAILS)}\n…`
    : serialized
}

function resourceUri(attachment: FileAttachment): string {
  return `data:${attachment.mediaType};base64,${attachment.data}`
}

function validateContentBlock(block: AntigravityContentBlock): PromptContentBlock {
  if (block.type === 'resource_link') {
    if (!block.name.trim() || !block.uri.trim()) {
      throw new AcpProtocolError('O bloco resource_link do Antigravity precisa de name e uri.')
    }
    return block
  }
  if (block.type === 'resource') {
    if (!block.resource.uri.trim() || (block.resource.text === undefined && block.resource.blob === undefined)) {
      throw new AcpProtocolError('O bloco resource do Antigravity precisa de uri e text ou blob.')
    }
    return block
  }
  if (block.type !== 'audio') {
    const unsupportedType = String((block as unknown as { type?: unknown }).type ?? 'desconhecido')
    throw new AcpProtocolError(`Formato de bloco ACP não suportado pelo Antigravity: ${unsupportedType}.`)
  }
  if (!block.data || block.mimeType !== 'audio/wav') {
    throw new AcpProtocolError('O bloco de áudio do Antigravity precisa ser um WAV não vazio.')
  }
  return block
}

function promptBlocks(input: AntigravityAdapterRunInput): string | PromptContentBlock[] {
  const attachments = input.attachments ?? []
  const contentBlocks = (input.contentBlocks ?? []).map(validateContentBlock)
  if (!attachments.length && !contentBlocks.length) return `${PORTUGUESE_RESPONSE_INSTRUCTIONS}\n\n${input.prompt}`

  const blocks: PromptContentBlock[] = [...contentBlocks]
  for (const attachment of attachments) {
    if (IMAGE_MEDIA_TYPES.has(attachment.mediaType)) {
      blocks.push({ type: 'image', data: attachment.data, mimeType: attachment.mediaType })
      continue
    }
    if (attachment.mediaType === 'text/plain') {
      blocks.push({
        type: 'resource',
        resource: {
          uri: resourceUri(attachment),
          mimeType: attachment.mediaType,
          text: Buffer.from(attachment.data, 'base64').toString('utf8'),
        },
      })
      continue
    }
    if (attachment.mediaType === 'application/pdf') {
      blocks.push({
        type: 'resource',
        resource: { uri: resourceUri(attachment), mimeType: attachment.mediaType, blob: attachment.data },
      })
      continue
    }
    throw new AcpProtocolError(`Formato de anexo não suportado pelo Antigravity: ${attachment.mediaType}.`)
  }
  blocks.push({ type: 'text', text: `${PORTUGUESE_RESPONSE_INSTRUCTIONS}\n\n${input.prompt}` })
  return blocks
}

function cancellationError(): Error {
  return new Error('Turno do Antigravity cancelado.')
}

function mapUpdate(update: AcpSessionUpdateEvent['update']): AntigravityAgentEvent | undefined {
  if (TEXT_UPDATE_TYPES.has(update.updateType)) {
    return update.text === undefined ? undefined : { type: 'claude_delta', delta: update.text }
  }
  if (update.usage || TURN_END_TYPES.has(update.updateType)) return undefined
  return {
    type: 'activity',
    toolName: `Antigravity: ${update.updateType}`,
    details: activityDetails(update),
    lifecycle: activityLifecycle(update),
  }
}

/** Thin domain adapter over the shared ACP v1 transport. */
export class AntigravityAdapter {
  private readonly cwd: string
  private model: string | undefined
  private readonly authMethodId: string
  private readonly permissionMode: AntigravityPermissionMode
  private readonly onLogCallback: ((message: string) => void) | undefined
  private readonly onPermissionDenied: ((request: RpcRequest, reason: string) => void) | undefined
  private readonly onPermissionRequest: AntigravityAdapterOptions['onPermissionRequest']
  private readonly command: string | undefined
  private readonly args: readonly string[] | undefined
  private readonly env: NodeJS.ProcessEnv | undefined
  private readonly agentManager: Pick<AcpAgentManager, 'resolveExecutable'> | undefined
  private readonly clientFactory: AntigravityAdapterOptions['clientFactory']
  private client: AntigravityAdapterClient | undefined
  private currentSessionId: string | undefined
  private sessionReady = false
  private modelConfigured = false
  private startPromise: Promise<void> | undefined
  private closePromise: Promise<void> | undefined
  private activeEventSink: ((event: AntigravityAgentEvent) => void) | undefined
  private closed = false

  constructor(options: AntigravityAdapterOptions) {
    if (!isAbsolute(options.cwd)) throw new AcpProtocolError('O cwd do Antigravity precisa ser absoluto.')
    this.cwd = options.cwd
    this.model = options.model?.trim() || undefined
    this.authMethodId = options.authMethodId ?? ANTIGRAVITY_AUTH_METHOD
    this.permissionMode = options.permissionMode ?? 'manual'
    this.onLogCallback = options.onLog
    this.onPermissionDenied = options.onPermissionDenied
    this.onPermissionRequest = options.onPermissionRequest
    this.command = options.command
    this.args = options.args
    this.env = options.env
    this.agentManager = options.agentManager
      ?? (!options.command && !options.args && !options.clientFactory ? new AcpAgentManager() : undefined)
    this.clientFactory = options.clientFactory
    this.currentSessionId = options.sessionId?.trim() || undefined
  }

  get sessionId(): string | undefined {
    return this.currentSessionId
  }

  /** PID of the spawned ACP child, when one exists (diagnostics only). */
  get childPid(): number | null {
    return this.client?.childPid ?? null
  }

  /** True while the runtime child has not exited (diagnostics only). */
  get childAlive(): boolean {
    return this.client?.childAlive ?? false
  }

  /** Bounded runtime stderr tail for the opt-in incomplete-session capture. */
  get stderrTail(): string | undefined {
    const client = this.client as { stderr?: unknown } | undefined
    const stderr = typeof client?.stderr === 'string' ? client.stderr : ''
    return stderr ? stderr.slice(-400) : undefined
  }

  /**
   * Reconfigures the current ACP session without replacing it. The caller is
   * responsible for passing an ID already announced by `session/new`; this
   * method only uses the config option proven by the Antigravity runtime.
   */
  async setModel(model: string): Promise<void> {
    if (this.closed) throw new AcpProtocolError('O adapter do Antigravity já foi encerrado.')
    const nextModel = model.trim()
    if (!nextModel) throw new AcpProtocolError('O modelo do Antigravity não pode ser vazio.')
    if (nextModel === this.model && this.modelConfigured) return
    this.model = nextModel
    this.modelConfigured = false
    if (this.currentSessionId && this.sessionReady) {
      try {
        await this.configureModel()
      } catch (error) {
        throw this.mapRuntimeError(error)
      }
    }
  }

  async start(): Promise<void> {
    if (this.closed) throw new AcpProtocolError('O adapter do Antigravity já foi encerrado.')
    if (this.startPromise) return this.startPromise
    const started = this.openRuntime()
    this.startPromise = started
    try {
      await started
    } catch (error) {
      if (this.startPromise === started) this.startPromise = undefined
      await this.client?.close().catch(() => undefined)
      throw this.mapRuntimeError(error)
    }
  }

  async run(input: AntigravityAdapterRunInput): Promise<AntigravityAdapterRunResult> {
    if (input.signal?.aborted) throw cancellationError()
    await this.start()
    if (input.signal?.aborted) throw cancellationError()
    let sessionId: string
    try {
      sessionId = await this.ensureSession()
    } catch (error) {
      throw this.mapRuntimeError(error)
    }
    if (input.signal?.aborted) throw cancellationError()

    let text = ''
    let usage: JsonObject | undefined
    let final: AcpPromptEndEvent | undefined
    let lastUpdateType: string | undefined
    let lastToolCallSummary = 'none'
    let settled = false
    const previousEventSink = this.activeEventSink
    this.activeEventSink = input.onEvent
    const cancel = (): void => {
      if (settled) return
      this.client?.cancel(sessionId)
    }
    input.signal?.addEventListener('abort', cancel, { once: true })

    try {
      const client = this.requireClient()
      let waitExpiredNotified = false
      const lifecycleConfig = antigravityPromptLifecycleConfig(this.env)
      for await (const event of client.promptStream(sessionId, promptBlocks(input), {
        lifecycle: {
          ...lifecycleConfig,
          onWaitExpired: ({ afterMs }) => {
            // WAIT_EXPIRED_RUNTIME_ACTIVE: the runtime is still executing the
            // same request; never report a failure here.
            if (waitExpiredNotified) return
            waitExpiredNotified = true
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: wait_expired',
              details: `WAIT_EXPIRED_RUNTIME_ACTIVE: o runtime continua executando o mesmo request (ativo ha ${Math.round(afterMs / 1000)}s).`,
              lifecycle: 'started',
            })
          },
        },
      })) {
        if (event.type === 'session_update') {
          lastUpdateType = event.update.updateType
          if (/^tool_call/.test(event.update.updateType)) {
            const raw = isRecord(event.update.raw.params)
              ? (isRecord(event.update.raw.params.update) ? event.update.raw.params.update : event.update.raw.params)
              : {}
            const toolCallId = typeof raw.toolCallId === 'string' ? raw.toolCallId : 'unknown'
            const status = typeof raw.status === 'string' ? raw.status : 'unknown'
            const kind = typeof raw.kind === 'string' ? raw.kind : 'unknown'
            lastToolCallSummary = `${toolCallId.slice(0, 24)} kind=${kind} status=${status}`
          }
          usage = event.update.usage ?? usage
          const mapped = mapUpdate(event.update)
          if (!mapped) continue
          if (mapped.type === 'claude_delta') text += mapped.delta
          input.onEvent?.(mapped)
          continue
        }
        final = event
        usage = responseUsage(event.response) ?? usage
        settled = true
        break
      }
    } catch (error) {
      throw this.mapRuntimeError(error)
    } finally {
      input.signal?.removeEventListener('abort', cancel)
      if (this.activeEventSink === input.onEvent) this.activeEventSink = previousEventSink
    }

    if (!final) {
      // Structured sub-classification of an incomplete ACP turn. The platform
      // keeps ACP_TURN_INCOMPLETE as the parent category; the detail explains
      // what the runtime did last, without logging any prompt content.
      const alive = this.client?.childAlive ?? false
      const pid = this.client?.childPid ?? null
      const subClass = !alive
        ? 'ACP_PROCESS_EXITED'
        : lastUpdateType === 'tool_call'
          ? 'ACP_TOOL_STALLED'
          : 'ACP_RESPONSE_MISSING'
      throw new AcpProtocolError(
        `ACP_TURN_INCOMPLETE (${subClass}): ` +
        `O prompt do Antigravity terminou sem resposta ACP de session/prompt com stopReason` +
        ` (último update: ${lastUpdateType ?? 'none'}; sessionId=${sessionId}; pid=${pid ?? 'unknown'}; ` +
        `tool=${lastToolCallSummary}; childAlive=${alive})`,
      )
    }
    const done: AntigravityAgentEvent = {
      type: 'done',
      stopReason: final.stopReason,
      ...(usage === undefined ? {} : { usage }),
    }
    input.onEvent?.(done)
    return {
      text,
      stopReason: final.stopReason,
      ...(usage === undefined ? {} : { usage }),
      sessionId,
    }
  }

  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.closed = true
    this.closePromise = (this.client ? this.client.close() : Promise.resolve()).then(() => undefined)
    return this.closePromise
  }

  private async openRuntime(): Promise<void> {
    const client = await this.ensureClient()
    const initialize = await client.initialize()
    if (!hasAdvertisedAuthMethod(initialize, this.authMethodId)) {
      throw new AntigravityAuthError(
        `O Antigravity não anunciou o método de autenticação ${this.authMethodId}. Faça login pelo CLI oficial.`,
      )
    }
    await client.authenticate(this.authMethodId)
    if (this.closed) throw new AcpProtocolError('O adapter do Antigravity foi encerrado durante a inicialização.')
  }

  private async ensureSession(): Promise<string> {
    if (!this.currentSessionId) {
      const session = await this.requireClient().newSession(this.cwd)
      this.currentSessionId = session.sessionId
      this.sessionReady = true
    } else if (!this.sessionReady) {
      await this.requireClient().loadSession(this.cwd, this.currentSessionId)
      this.sessionReady = true
    }

    if (!this.currentSessionId) throw new AcpProtocolError('O adapter do Antigravity não tem uma sessão.')
    await this.configureModel()
    return this.currentSessionId
  }

  private async configureModel(): Promise<void> {
    if (!this.model || !this.currentSessionId || this.modelConfigured) return
    await this.requireClient().request<JsonObject>('session/set_config_option', {
      sessionId: this.currentSessionId,
      configId: 'model',
      value: this.model,
    })
    this.modelConfigured = true
  }

  private async handleServerRequest(request: RpcRequest): Promise<JsonValue> {
    if (request.method === 'session/request_permission') {
      const evaluation = await assessAntigravityPermission(request, this.cwd)
      if (!evaluation.allowed) {
        // Automatic mode may escalate only a bounded sequence whose individual
        // clauses already pass the command allowlist. This is a human override
        // for a safe strategy mismatch, never an automatic grant or a shell
        // bypass. Paths were canonicalized before the escalation was marked.
        if (
          this.permissionMode === 'auto'
          && evaluation.escalation === 'allowlisted-command-sequence'
        ) {
          if (!this.onPermissionRequest) {
            return this.denyPermission(
              request,
              evaluation.normalized,
              `${evaluation.reason}; confirmação humana não está configurada`,
            )
          }
          let decision: AntigravityPermissionDecision = 'deny'
          try {
            decision = await this.onPermissionRequest({
              request: evaluation.request,
              normalized: evaluation.normalized,
              pathAssessment: evaluation.pathAssessment,
              details: evaluation.details,
            })
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error)
            return this.denyPermission(
              request,
              evaluation.normalized,
              `a decisão de permissão falhou: ${detail}`,
            )
          }
          if (decision !== 'allow') {
            return this.denyPermission(request, evaluation.normalized, 'a permissão foi negada pelo usuário')
          }
          if (!permissionOption(request, 'allow_once')) {
            return this.denyPermission(
              request,
              evaluation.normalized,
              'o Antigravity não ofereceu uma opção de permissão única',
            )
          }
          this.emitPermissionAuthorized({
            request: evaluation.request,
            normalized: evaluation.normalized,
            pathAssessment: evaluation.pathAssessment,
            details: evaluation.details,
          })
          return permissionResponse(request, 'allow')
        }
        return this.denyPermission(request, evaluation.normalized, evaluation.reason)
      }

      if (this.permissionMode === 'auto') {
        if (!evaluation.automaticAllowed) {
          return this.denyPermission(
            request,
            evaluation.normalized,
            'a operação não está na allowlist automática do Antigravity',
          )
        }
        if (!permissionOption(request, 'allow_once')) {
          return this.denyPermission(
            request,
            evaluation.normalized,
            'o Antigravity não ofereceu uma opção de permissão única',
          )
        }
        this.emitPermissionAuthorized(evaluation)
        return permissionResponse(request, 'allow')
      }

      if (!this.onPermissionRequest) {
        return this.denyPermission(
          request,
          evaluation.normalized,
          'a ponte de autorização humana não está configurada',
        )
      }

      let decision: AntigravityPermissionDecision = 'deny'
      try {
        decision = await this.onPermissionRequest(evaluation)
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        return this.denyPermission(
          request,
          evaluation.normalized,
          `a decisão de permissão falhou: ${detail}`,
        )
      }
      if (decision !== 'allow') {
        return this.denyPermission(request, evaluation.normalized, 'a permissão foi negada pelo usuário')
      }
      if (!permissionOption(request, 'allow_once')) {
        return this.denyPermission(
          request,
          evaluation.normalized,
          'o Antigravity não ofereceu uma opção de permissão única',
        )
      }
      this.emitPermissionAuthorized(evaluation)
      return permissionResponse(request, 'allow')
    }
    const error = new AcpServerRequestError(
      -32601,
      `unsupported server request: ${request.method}`,
    )
    throw error
  }

  private emitPermissionAuthorized(evaluation: AntigravityPermissionContext): void {
    this.activeEventSink?.({
      type: 'permission',
      decision: 'allow',
      operation: evaluation.normalized.kind,
      toolName: evaluation.normalized.toolName,
      paths: [...evaluation.normalized.paths],
      canonicalPaths: [...evaluation.pathAssessment.canonicalPaths],
      command: evaluation.normalized.command,
      requestId: permissionRequestId(evaluation.request),
      executionStatus: 'pending',
    })
  }

  private async ensureClient(): Promise<AntigravityAdapterClient> {
    if (this.client) return this.client
    let resolved: AcpResolvedExecutable | undefined
    if (this.command === undefined && this.args === undefined && this.agentManager) {
      resolved = await this.agentManager.resolveExecutable(ANTIGRAVITY_AGENT_ID)
      if (!resolved) {
        throw new AcpProtocolError(
          'Antigravity não está instalado no cache gerenciado nem disponível no PATH. Use “Instalar Antigravity”.',
        )
      }
    }
    if (this.closed) throw new AcpProtocolError('O adapter do Antigravity já foi encerrado.')
    const clientOptions: AcpClientOptions = {
      command: this.command ?? resolved?.command ?? ANTIGRAVITY_COMMAND,
      args: this.args ?? resolved?.args ?? ['--uid='],
      cwd: this.cwd,
      ...(this.env === undefined ? {} : { env: this.env }),
      clientInfo: { name: 'claudebr-antigravity-acp-client', version: '0.1.0' },
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        auth: { terminal: false },
      },
      onServerRequest: request => this.handleServerRequest(request),
      onLog: message => this.log(message),
    }
    const client = this.clientFactory?.(clientOptions) ?? new RealAcpClient(clientOptions)
    if (this.closed) {
      await client.close().catch(() => undefined)
      throw new AcpProtocolError('O adapter do Antigravity foi encerrado durante a resolução do executável.')
    }
    this.client = client
    return client
  }

  private requireClient(): AntigravityAdapterClient {
    if (!this.client) throw new AcpProtocolError('O cliente ACP do Antigravity ainda não foi inicializado.')
    return this.client
  }

  private denyPermission(
    request: RpcRequest,
    normalized: AntigravityPermissionContext['normalized'],
    reason: string,
  ): JsonObject {
    const tool = normalized.toolName ?? normalized.kind
    const serializedDetails = JSON.stringify({
      command: normalized.command,
      paths: normalized.paths,
    })
    const details = serializedDetails.length > MAX_ACTIVITY_DETAILS
      ? `${serializedDetails.slice(0, MAX_ACTIVITY_DETAILS)}\n…`
      : serializedDetails
    const message = `Permissão Antigravity negada: ${reason} (${tool}).`
    this.log(`${message} ${details}`)
    this.onPermissionDenied?.(request, message)
    if (this.activeEventSink) {
      this.activeEventSink({
        type: 'activity',
        toolName: 'Antigravity: permissão negada',
        details: `${message} ${details}`,
        lifecycle: 'completed',
      })
    }
    return permissionResponse(request, 'deny')
  }

  private mapRuntimeError(error: unknown): Error {
    if (error instanceof AntigravityAdapterError || error instanceof AcpProtocolError) return error
    if (error instanceof AcpRpcError) {
      if (error.method === 'session/set_config_option' && error.code === -32602) {
        return new AntigravityModelError(error.message)
      }
      const quota = quotaErrorMessage(error)
      if (quota) return new AntigravityQuotaError(quota)
      const auth = authErrorMessage(error)
      if (auth) return new AntigravityAuthError(`${auth} Faça login pelo CLI oficial do Antigravity.`)
    }
    return error instanceof Error ? error : new Error(String(error))
  }

  private log(message: string): void {
    try {
      this.onLogCallback?.(message)
    } catch {
      // A falha de logging não pode interromper o deny de uma permissão.
    }
  }
}
