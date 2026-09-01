import { isAbsolute } from 'node:path'

import {
  CodexAppServer,
  CodexTransportError,
  DEFAULT_CODEX_CHAT_INSTRUCTIONS,
  type CodexAttachment,
  type CodexImplementationPolicy,
  type CodexModelInfo,
  type CodexServerRequestHandler,
  type CodexShutdownResult,
  type CodexStreamEvent,
  type CodexTurnResult,
  type CodexWireMessageObserver,
} from './codex-app-server.js'

/** The existing Consenso transport port, with no ACP-shaped compatibility layer. */
export type CodexAdapterTransport = {
  probe(signal?: AbortSignal): Promise<{ available: boolean; error?: string }>
  listModels(signal?: AbortSignal): Promise<CodexModelInfo[]>
  startOrResumeThread(threadId?: string, signal?: AbortSignal, instructions?: string): Promise<string>
  runTurn(
    threadId: string,
    prompt: string,
    onEvent: (event: CodexStreamEvent) => void,
    signal?: AbortSignal,
    model?: string,
    onRequest?: CodexServerRequestHandler,
    effort?: string,
    attachments?: CodexAttachment[],
  ): Promise<CodexTurnResult>
  startImplementationThread(signal?: AbortSignal, policy?: CodexImplementationPolicy): Promise<string>
  startReviewThread(signal?: AbortSignal): Promise<string>
  runImplementationTurn(
    threadId: string,
    prompt: string,
    onEvent: (event: CodexStreamEvent) => void,
    signal?: AbortSignal,
    policy?: CodexImplementationPolicy,
    model?: string,
    onRequest?: CodexServerRequestHandler,
    effort?: string,
  ): Promise<CodexTurnResult>
  close(): void | Promise<void>
  closeGracefully?(): Promise<CodexShutdownResult>
}

export type CodexAdapterTransportFactory = (
  cwd: string,
  onWireMessage?: CodexWireMessageObserver,
) => CodexAdapterTransport

export type CodexAdapterOptions = {
  cwd: string
  model?: string
  effort?: string
  threadId?: string
  instructions?: string
  transportFactory?: CodexAdapterTransportFactory
  /** Optional diagnostics seam; production does not observe protocol messages. */
  onWireMessage?: CodexWireMessageObserver
}

export type CodexAdapterRunInput = {
  prompt: string
  model?: string
  effort?: string
  instructions?: string
  attachments?: CodexAttachment[]
  signal?: AbortSignal
  onEvent?: (event: CodexStreamEvent) => void
}

export type CodexAdapterRunResult = CodexTurnResult & {
  threadId: string
}

export class CodexAdapterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CodexAdapterError'
  }
}

/**
 * Thin domain adapter over the official Codex App Server stdio transport.
 *
 * The web/debate ports continue to receive explicit thread ids from Consenso's
 * cache. The convenience `run` surface owns one thread id for one adapter
 * instance, which is useful for a role/participant session and for proving
 * continuation without creating a second session registry.
 */
export class CodexAdapter implements CodexAdapterTransport {
  private readonly cwd: string
  private readonly instructions: string
  private readonly transport: CodexAdapterTransport
  private model: string | undefined
  private effort: string | undefined
  private currentThreadId: string | undefined
  private started = false
  private closePromise: Promise<void> | undefined
  private shutdownResult: CodexShutdownResult | undefined
  private closed = false

  constructor(options: CodexAdapterOptions) {
    if (!isAbsolute(options.cwd)) {
      throw new CodexAdapterError('O cwd do Codex precisa ser absoluto.')
    }
    this.cwd = options.cwd
    this.model = options.model?.trim() || undefined
    this.effort = options.effort?.trim() || undefined
    this.instructions = options.instructions ?? DEFAULT_CODEX_CHAT_INSTRUCTIONS
    this.currentThreadId = options.threadId?.trim() || undefined
    const factory = options.transportFactory ?? ((cwd: string, onWireMessage?: CodexWireMessageObserver) =>
      new CodexAppServer(cwd, undefined, undefined, onWireMessage))
    this.transport = factory(this.cwd, options.onWireMessage)
  }

  get threadId(): string | undefined {
    return this.currentThreadId
  }

  /** Alias for consumers that use the generic session terminology. */
  get sessionId(): string | undefined {
    return this.currentThreadId
  }

  /** Evidence returned by the official stdio process shutdown, when closed. */
  get lastShutdown(): CodexShutdownResult | undefined {
    return this.shutdownResult
  }

  setModel(model: string): void {
    const next = model.trim()
    if (!next) throw new CodexAdapterError('O modelo do Codex não pode ser vazio.')
    this.model = next
  }

  setEffort(effort: string): void {
    const next = effort.trim()
    if (!next) throw new CodexAdapterError('O esforço do Codex não pode ser vazio.')
    this.effort = next
  }

  async start(signal?: AbortSignal): Promise<void> {
    this.ensureOpen()
    if (this.started) return
    const status = await this.transport.probe(signal)
    if (!status.available) {
      throw new CodexTransportError('closed', status.error ?? 'Codex não está disponível.')
    }
    this.started = true
  }

  async probe(signal?: AbortSignal): Promise<{ available: boolean; error?: string }> {
    this.ensureOpen()
    const status = await this.transport.probe(signal)
    if (status.available) this.started = true
    return status
  }

  async listModels(signal?: AbortSignal): Promise<CodexModelInfo[]> {
    this.ensureOpen()
    return this.transport.listModels(signal)
  }

  async startOrResumeThread(
    threadId?: string,
    signal?: AbortSignal,
    instructions?: string,
  ): Promise<string> {
    this.ensureOpen()
    return this.transport.startOrResumeThread(threadId, signal, instructions)
  }

  async runTurn(
    threadId: string,
    prompt: string,
    onEvent: (event: CodexStreamEvent) => void,
    signal?: AbortSignal,
    model?: string,
    onRequest?: CodexServerRequestHandler,
    effort?: string,
    attachments?: CodexAttachment[],
  ): Promise<CodexTurnResult> {
    this.ensureOpen()
    return this.transport.runTurn(
      threadId,
      prompt,
      onEvent,
      signal,
      model ?? this.model,
      onRequest,
      effort ?? this.effort,
      attachments,
    )
  }

  async run(input: CodexAdapterRunInput): Promise<CodexAdapterRunResult> {
    if (!input.prompt.trim()) throw new CodexAdapterError('O prompt do Codex não pode ser vazio.')
    if (input.signal?.aborted) throw new CodexTransportError('aborted', 'Turno do Codex cancelado.')
    await this.start(input.signal)
    if (input.signal?.aborted) throw new CodexTransportError('aborted', 'Turno do Codex cancelado.')

    const threadId = await this.transport.startOrResumeThread(
      this.currentThreadId,
      input.signal,
      input.instructions ?? this.instructions,
    )
    this.currentThreadId = threadId
    const result = await this.transport.runTurn(
      threadId,
      input.prompt,
      event => input.onEvent?.(event),
      input.signal,
      input.model ?? this.model,
      undefined,
      input.effort ?? this.effort,
      input.attachments,
    )
    return { ...result, threadId }
  }

  async startImplementationThread(signal?: AbortSignal, policy?: CodexImplementationPolicy): Promise<string> {
    this.ensureOpen()
    return this.transport.startImplementationThread(signal, policy)
  }

  async startReviewThread(signal?: AbortSignal): Promise<string> {
    this.ensureOpen()
    return this.transport.startReviewThread(signal)
  }

  async runImplementationTurn(
    threadId: string,
    prompt: string,
    onEvent: (event: CodexStreamEvent) => void,
    signal?: AbortSignal,
    policy?: CodexImplementationPolicy,
    model?: string,
    onRequest?: CodexServerRequestHandler,
    effort?: string,
  ): Promise<CodexTurnResult> {
    this.ensureOpen()
    return this.transport.runImplementationTurn(
      threadId,
      prompt,
      onEvent,
      signal,
      policy,
      model ?? this.model,
      onRequest,
      effort ?? this.effort,
    )
  }

  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.closed = true
    const gracefulClose = this.transport.closeGracefully
    this.closePromise = gracefulClose
      ? gracefulClose.call(this.transport).then(result => {
          this.shutdownResult = result
        })
      : Promise.resolve(this.transport.close()).then(() => undefined)
    return this.closePromise
  }

  private ensureOpen(): void {
    if (this.closed) throw new CodexAdapterError('O adapter do Codex já foi encerrado.')
  }
}
