import { isAbsolute } from 'node:path'

import type {
  AcpClient,
  AcpClientOptions,
  AcpPromptEndEvent,
  RpcMessage,
  RpcRequest,
  JsonObject,
  NewSessionOptions,
} from './acp/acp-client.js'
import {
  AcpClient as RealAcpClient,
  AcpProtocolError,
  AcpServerRequestError,
} from './acp/acp-client.js'
import {
  assessClaudeCodePermission,
  type ClaudeCodePermissionContext,
  type ClaudeCodePermissionDecision,
  type ClaudeCodePermissionMode,
} from './claude-code-permissions.js'

const CLAUDE_CODE_ACP_COMMAND = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const CLAUDE_CODE_ACP_ARGS = ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0']
const CLAUDE_CODE_AUTHENTICATION = 'oauth-personal'
const TEXT_UPDATE_TYPES = new Set(['agent_message_chunk', 'AgentMessageChunk'])

/** The production adapter exposes only behavior observed in ACP v1. */
export type ClaudeCodeAgentEvent =
  | { type: 'claude_delta'; delta: string }
  | { type: 'done'; stopReason: string; usage?: JsonObject }

export type ClaudeCodeAdapterRunInput = {
  prompt: string
  signal?: AbortSignal
  onEvent?: (event: ClaudeCodeAgentEvent) => void
}

export type ClaudeCodeAdapterRunResult = {
  text: string
  stopReason: string
  sessionId: string
  usage?: JsonObject
}

export type ClaudeCodeAdapterClient = Pick<
  AcpClient,
  'initialize' | 'newSession' | 'loadSession' | 'resumeSession' | 'promptStream' | 'request' | 'cancel' | 'close'
>

export type ClaudeCodeAdapterOptions = {
  cwd: string
  command?: string
  args?: readonly string[]
  env?: NodeJS.ProcessEnv
  model?: string
  effort?: string
  sessionId?: string
  /** Passed through the official Claude ACP `_meta.claudeCode.options` hook. */
  systemPrompt?: string
  /** Platform permission mode; the Claude runtime is always configured to `default`. */
  permissionMode?: ClaudeCodePermissionMode
  /** Called only after the adapter's path/command policy accepts the request. */
  onPermissionRequest?: (
    permission: ClaudeCodePermissionContext,
    signal?: AbortSignal,
  ) => ClaudeCodePermissionDecision | PermissionDecisionResult | Promise<ClaudeCodePermissionDecision | PermissionDecisionResult>
  /** Receives every policy/user denial without raw tool input or file contents. */
  onPermissionDenied?: (request: RpcRequest, reason: string) => void | Promise<void>
  clientFactory?: (options: AcpClientOptions) => ClaudeCodeAdapterClient
  onLog?: (message: string) => void
  /** Optional diagnostics seam; production behavior remains unchanged. */
  onWireMessage?: (message: RpcMessage) => void
}

export type PermissionDecisionResult = {
  decision: ClaudeCodePermissionDecision
  reason?: string
}

export class ClaudeCodeAdapterCancelledError extends Error {
  constructor() {
    super('Turno do Claude Code cancelado.')
    this.name = 'ClaudeCodeAdapterCancelledError'
  }
}

function cancellationError(): ClaudeCodeAdapterCancelledError {
  return new ClaudeCodeAdapterCancelledError()
}

function responseUsage(value: unknown): JsonObject | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const usage = (value as { usage?: unknown }).usage
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return undefined
  return usage as JsonObject
}

function sessionMeta(systemPrompt: string | undefined): NewSessionOptions['meta'] | undefined {
  if (systemPrompt === undefined) return undefined
  return {
    claudeCode: {
      options: {
        systemPrompt,
      },
    },
  }
}

/** Thin domain adapter over the shared, official ACP v1 transport. */
export class ClaudeCodeAdapter {
  private readonly cwd: string
  private model: string | undefined
  private effort: string | undefined
  private readonly systemPrompt: string | undefined
  private readonly permissionMode: ClaudeCodePermissionMode | undefined
  private readonly onPermissionRequest: ClaudeCodeAdapterOptions['onPermissionRequest']
  private readonly onPermissionDenied: ClaudeCodeAdapterOptions['onPermissionDenied']
  private readonly command: string
  private readonly args: readonly string[]
  private readonly env: NodeJS.ProcessEnv | undefined
  private readonly clientFactory: ClaudeCodeAdapterOptions['clientFactory']
  private readonly onLog: ((message: string) => void) | undefined
  private readonly onWireMessage: ClaudeCodeAdapterOptions['onWireMessage']
  private client: ClaudeCodeAdapterClient | undefined
  private currentSessionId: string | undefined
  private sessionReady = false
  private prompted = false
  private modelConfigured = false
  private effortConfigured = false
  private modeConfigured = false
  private activePermissionSignal: AbortSignal | undefined
  private startPromise: Promise<void> | undefined
  private closePromise: Promise<void> | undefined
  private closed = false

  constructor(options: ClaudeCodeAdapterOptions) {
    if (!isAbsolute(options.cwd)) throw new AcpProtocolError('O cwd do Claude Code precisa ser absoluto.')
    this.cwd = options.cwd
    this.model = options.model?.trim() || undefined
    this.effort = options.effort?.trim() || undefined
    this.systemPrompt = options.systemPrompt
    this.permissionMode = options.permissionMode
    this.onPermissionRequest = options.onPermissionRequest
    this.onPermissionDenied = options.onPermissionDenied
    this.command = options.command ?? CLAUDE_CODE_ACP_COMMAND
    this.args = options.args ?? CLAUDE_CODE_ACP_ARGS
    this.env = options.env
    this.clientFactory = options.clientFactory
    this.onLog = options.onLog
    this.onWireMessage = options.onWireMessage
    this.currentSessionId = options.sessionId?.trim() || undefined
  }

  get sessionId(): string | undefined {
    return this.currentSessionId
  }

  /** The official adapter authenticates through Claude Code's existing login. */
  static get authenticationMethod(): string {
    return CLAUDE_CODE_AUTHENTICATION
  }

  async setModel(model: string): Promise<void> {
    const next = model.trim()
    if (!next) throw new AcpProtocolError('O modelo do Claude Code não pode ser vazio.')
    if (next === this.model && this.modelConfigured) return
    this.model = next
    this.modelConfigured = false
    if (this.currentSessionId && this.sessionReady) await this.configure()
  }

  async setEffort(effort: string): Promise<void> {
    const next = effort.trim()
    if (!next) throw new AcpProtocolError('O esforço do Claude Code não pode ser vazio.')
    if (next === this.effort && this.effortConfigured) return
    this.effort = next
    this.effortConfigured = false
    if (this.currentSessionId && this.sessionReady) await this.configure()
  }

  async start(): Promise<void> {
    if (this.closed) throw new AcpProtocolError('O adapter do Claude Code já foi encerrado.')
    if (this.startPromise) return this.startPromise
    const started = this.openRuntime()
    this.startPromise = started
    try {
      await started
    } catch (error) {
      if (this.startPromise === started) this.startPromise = undefined
      await this.client?.close().catch(() => undefined)
      throw error
    }
  }

  async run(input: ClaudeCodeAdapterRunInput): Promise<ClaudeCodeAdapterRunResult> {
    if (!input.prompt.trim()) throw new AcpProtocolError('O prompt do Claude Code não pode ser vazio.')
    if (input.signal?.aborted) throw cancellationError()
    await this.start()
    if (input.signal?.aborted) throw cancellationError()

    const sessionId = await this.ensureSession()
    if (input.signal?.aborted) throw cancellationError()
    let text = ''
    let usage: JsonObject | undefined
    let final: AcpPromptEndEvent | undefined
    let cancelled = false
    const cancel = (): void => {
      cancelled = true
      this.client?.cancel(sessionId)
    }
    input.signal?.addEventListener('abort', cancel, { once: true })
    this.activePermissionSignal = input.signal

    try {
      for await (const event of this.requireClient().promptStream(sessionId, input.prompt)) {
        if (event.type === 'session_update') {
          usage = event.update.usage ?? usage
          if (!TEXT_UPDATE_TYPES.has(event.update.updateType) || event.update.text === undefined) continue
          text += event.update.text
          input.onEvent?.({ type: 'claude_delta', delta: event.update.text })
          continue
        }
        final = event
        usage = responseUsage(event.response) ?? usage
        break
      }
    } finally {
      input.signal?.removeEventListener('abort', cancel)
      if (this.activePermissionSignal === input.signal) this.activePermissionSignal = undefined
    }

    if (cancelled || input.signal?.aborted) throw cancellationError()
    if (!final) throw new AcpProtocolError('O prompt do Claude Code terminou sem stopReason.')
    this.prompted = true
    input.onEvent?.({
      type: 'done',
      stopReason: final.stopReason,
      ...(usage === undefined ? {} : { usage }),
    })
    return {
      text,
      stopReason: final.stopReason,
      sessionId,
      ...(usage === undefined ? {} : { usage }),
    }
  }

  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.closed = true
    this.closePromise = (this.client ? this.client.close() : Promise.resolve()).then(() => undefined)
    return this.closePromise
  }

  private async openRuntime(): Promise<void> {
    await (await this.ensureClient()).initialize()
  }

  private async ensureSession(): Promise<string> {
    if (!this.currentSessionId) {
      const meta = sessionMeta(this.systemPrompt)
      const session = await this.requireClient().newSession(this.cwd, meta ? { meta } : {})
      this.currentSessionId = session.sessionId
      this.sessionReady = true
    } else if (!this.sessionReady) {
      await this.requireClient().loadSession(this.cwd, this.currentSessionId)
      this.sessionReady = true
    } else if (this.prompted) {
      await this.requireClient().resumeSession(this.cwd, this.currentSessionId)
    }
    if (!this.currentSessionId) throw new AcpProtocolError('O adapter do Claude Code não tem uma sessão.')
    await this.configure()
    return this.currentSessionId
  }

  private async configure(): Promise<void> {
    const sessionId = this.currentSessionId
    if (!sessionId) return
    if (this.model !== undefined && !this.modelConfigured) {
      await this.requireClient().request<JsonObject>('session/set_config_option', {
        sessionId,
        configId: 'model',
        value: this.model,
      })
      this.modelConfigured = true
    }
    if (this.effort !== undefined && !this.effortConfigured) {
      await this.requireClient().request<JsonObject>('session/set_config_option', {
        sessionId,
        configId: 'effort',
        value: this.effort,
      })
      this.effortConfigured = true
    }
    if (this.permissionMode !== undefined && !this.modeConfigured) {
      // Claude's internal permission modes are not a platform authorization
      // boundary. Keep the runtime in its official asking mode and let the
      // Consenso policy/callback decide every request.
      await this.requireClient().request<JsonObject>('session/set_config_option', {
        sessionId,
        configId: 'mode',
        value: 'default',
      })
      this.modeConfigured = true
    }
  }

  private async ensureClient(): Promise<ClaudeCodeAdapterClient> {
    if (this.client) return this.client
    if (this.closed) throw new AcpProtocolError('O adapter do Claude Code já foi encerrado.')
    const clientOptions: AcpClientOptions = {
      command: this.command,
      args: this.args,
      cwd: this.cwd,
      ...(this.env === undefined ? {} : { env: this.env }),
      ...(this.onLog === undefined ? {} : { onLog: this.onLog }),
      ...(this.onWireMessage === undefined ? {} : { onWireMessage: this.onWireMessage }),
      ...(this.permissionMode === undefined ? {} : { onServerRequest: request => this.handleServerRequest(request) }),
    }
    this.client = this.clientFactory?.(clientOptions) ?? new RealAcpClient(clientOptions)
    return this.client
  }

  private requireClient(): ClaudeCodeAdapterClient {
    if (!this.client) throw new AcpProtocolError('O cliente ACP do Claude Code não foi inicializado.')
    return this.client
  }

  private async reportPermissionDenied(request: RpcRequest, reason: string): Promise<void> {
    await this.onPermissionDenied?.(request, reason)
  }

  private permissionOptionId(request: RpcRequest, allowed: boolean): string | undefined {
    const params = request.params
    if (!params || typeof params !== 'object' || Array.isArray(params)) return undefined
    const options = (params as { options?: unknown }).options
    if (!Array.isArray(options)) return undefined
    const expected = allowed ? 'allow_once' : 'reject_once'
    for (const option of options) {
      if (!option || typeof option !== 'object' || Array.isArray(option)) continue
      const candidate = option as { kind?: unknown; optionId?: unknown }
      if (candidate.kind === expected && typeof candidate.optionId === 'string' && candidate.optionId.trim()) {
        return candidate.optionId
      }
    }
    return undefined
  }

  private permissionResponse(request: RpcRequest, allowed: boolean): JsonObject {
    const optionId = this.permissionOptionId(request, allowed)
    if (!optionId) return { outcome: { outcome: 'cancelled' } }
    return { outcome: { outcome: 'selected', optionId } }
  }

  private async handleServerRequest(request: RpcRequest): Promise<JsonObject> {
    if (request.method !== 'session/request_permission') {
      throw new AcpServerRequestError(-32601, `unsupported Claude ACP server request: ${request.method}`)
    }

    const evaluation = await assessClaudeCodePermission(request, this.cwd)
    if (!evaluation.allowed) {
      await this.reportPermissionDenied(request, evaluation.reason)
      return this.permissionResponse(request, false)
    }

    if (this.permissionMode === 'auto' && evaluation.automaticAllowed) {
      return this.permissionResponse(request, true)
    }

    if (!this.onPermissionRequest) {
      const reason = 'o Consenso não configurou uma ponte humana para esta permissão'
      await this.reportPermissionDenied(request, reason)
      return this.permissionResponse(request, false)
    }

    let decision: ClaudeCodePermissionDecision | PermissionDecisionResult
    try {
      decision = await this.onPermissionRequest(evaluation, this.activePermissionSignal)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'a decisão de permissão falhou'
      await this.reportPermissionDenied(request, `a decisão de permissão falhou: ${reason}`)
      return this.permissionResponse(request, false)
    }
    const normalized = typeof decision === 'string'
      ? { decision }
      : decision
    if (normalized.decision !== 'allow') {
      await this.reportPermissionDenied(
        request,
        normalized.reason ?? 'a permissão foi negada pelo Consenso',
      )
      return this.permissionResponse(request, false)
    }

    // Even if a caller uses a generic `session`/`always` UI choice, the ACP
    // bridge only selects the one-shot option exposed by this request.
    return this.permissionResponse(request, true)
  }
}

export const CLAUDE_CODE_ACP_PACKAGE = '@agentclientprotocol/claude-agent-acp@0.70.0'
