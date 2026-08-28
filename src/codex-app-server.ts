import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface, type Interface } from 'node:readline'

type JsonObject = Record<string, unknown>

export type CodexServerRequest = {
  method: string
  params: JsonObject
}

export type CodexServerRequestHandler = (request: CodexServerRequest) => Promise<JsonObject>

export type CodexStreamEvent =
  | { type: 'reasoning'; delta: string; raw: boolean }
  // `itemId` is the app-server's own `item.id`, stable across the started and
  // completed phases of the same item — the identity a durable log dedupes on.
  // `phase` is the app-server's own field on an agent message and has nothing
  // to do with the lifecycle, so the lifecycle gets its own name.
  | { type: 'message'; text: string; itemId: string; phase?: string }
  | {
      type: 'activity'
      name: string
      itemId: string
      lifecycle: 'started' | 'completed'
      details: JsonObject
    }
  | { type: 'diff'; diff: string }
  | { type: 'plan'; plan: unknown }
  | { type: 'warning'; message: string }

export type CodexTurnResult = {
  text: string
  reasoning: string
  rawReasoning: string
  status: string
}

export type CodexAttachment = {
  name: string
  mediaType: string
  data: string
}

export type CodexModelInfo = {
  id: string
  displayName: string
  isDefault: boolean
  /**
   * The levels this model declares, in its own vocabulary — which includes
   * `ultra`, absent from the Claude SDK. Empty when the model declares none,
   * and a selector must then offer nothing rather than guess.
   */
  supportedEfforts?: string[]
  /** What the model runs at when no effort is sent. `low` on gpt-5.6-sol. */
  defaultEffort?: string
}

/**
 * The sandbox/approval combination an implementation turn runs under. It is
 * mapped explicitly from the user's existing permission mode; the debate
 * thread never uses it.
 */
export type CodexImplementationPolicy = {
  approvalPolicy: 'never' | 'on-request' | 'on-failure'
  sandboxPolicy: { type: 'workspace-write'; networkAccess: boolean }
}

type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

type ActiveTurn = {
  threadId: string
  turnId?: string
  resolve: (value: CodexTurnResult) => void
  reject: (error: Error) => void
  onEvent: (event: CodexStreamEvent) => void
  onRequest?: CodexServerRequestHandler
  /** Implementation turns route every server request to `onRequest`; analysis turns only elicitation. */
  implementation: boolean
  text: string
  reasoning: string
  rawReasoning: string
}

export type SpawnCodex = () => ChildProcessWithoutNullStreams

export type ExtractedConsensus = {
  text: string
  agreed?: boolean
  improvements?: string[]
  blocker?: string
}

const CONSENSUS_PATTERN = /(?:^|\n)\s*CONSENSO:\s*(SIM|NÃO|NAO)(?:\s*$|\s*\n)/i
const IMPROVEMENT_LINE_PATTERN = /^\s*MELHORIA:\s*(.+)$/i
const BLOCKER_LINE_PATTERN = /^\s*BLOQUEIO:\s*(.+)$/i
const TERMINAL_CONTROL_SEQUENCE = /\u001B\[[0-?]*[ -/]*[@-~]/g
const REQUEST_TIMEOUT_MS = 30_000

/** Why the stdio transport failed, as opposed to Codex answering with an error. */
export type CodexTransportReason = 'timeout' | 'aborted' | 'closed'

export class CodexTransportError extends Error {
  constructor(
    readonly reason: CodexTransportReason,
    message: string,
  ) {
    super(message)
    this.name = 'CodexTransportError'
  }
}

export function stripTerminalControlSequences(text: string): string {
  return text.replace(TERMINAL_CONTROL_SEQUENCE, '')
}

export function extractConsensus(text: string): ExtractedConsensus {
  const match = CONSENSUS_PATTERN.exec(text)
  if (!match) return { text: text.trim() }
  const agreed = match[1]?.toUpperCase() === 'SIM'
  const beforeMarker = text.slice(0, match.index).trim()
  const lines = beforeMarker.split('\n')
  const improvements: string[] = []
  let blocker: string | undefined

  for (const line of lines) {
    const impMatch = IMPROVEMENT_LINE_PATTERN.exec(line)
    if (impMatch && impMatch[1]?.trim()) {
      improvements.push(impMatch[1].trim())
    }
    if (!agreed && !blocker) {
      const blkMatch = BLOCKER_LINE_PATTERN.exec(line)
      if (blkMatch && blkMatch[1]?.trim()) {
        blocker = blkMatch[1].trim()
      }
    }
  }

  return {
    text: beforeMarker,
    agreed,
    ...(improvements.length > 0 ? { improvements } : {}),
    ...(blocker ? { blocker } : {}),
  }
}

export function declinedCodexServerRequest(method: string): JsonObject {
  if (
    method === 'item/commandExecution/requestApproval' ||
    method === 'execCommandApproval' ||
    method === 'item/fileChange/requestApproval' ||
    method === 'applyPatchApproval'
  ) {
    return { decision: 'decline' }
  }
  if (method === 'item/tool/requestUserInput') return { answers: {} }
  if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' }
  if (method === 'mcpServer/elicitation/request') return { action: 'decline', content: null }
  return {}
}

export const DEFAULT_CODEX_DEBATE_INSTRUCTIONS =
  'You take part in a technical debate with Claude Code. Always answer in English. ' +
  'Analyse independently, confront premises, present evidence and look for a common solution. ' +
  'You are read-only: do not edit files. End every position with the isolated line ' +
  'CONSENSO: SIM only if you fully agree with the current solution; otherwise use CONSENSO: NÃO.'

export const DEFAULT_CODEX_CHAT_INSTRUCTIONS =
  'You are answering in a direct chat session. ' +
  'Analyse independently, provide direct and clear answers. ' +
  'You are read-only: do not edit files.'

export class CodexAppServer {
  private child?: ChildProcessWithoutNullStreams
  private lines?: Interface
  // Monotonic across process generations on purpose: a late reply from a torn
  // down child can never collide with a request id of the current one.
  private nextId = 1
  private readonly pending = new Map<number, PendingRequest>()
  private activeTurn?: ActiveTurn
  private initialized?: Promise<void>
  private startupStderr = ''

  constructor(
    private readonly cwd: string,
    private readonly spawnCodex: SpawnCodex = () =>
      spawn(process.platform === 'win32' ? 'codex.cmd' : 'codex', ['app-server'], {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }),
    private readonly requestTimeoutMs = REQUEST_TIMEOUT_MS,
  ) {}

  async probe(signal?: AbortSignal): Promise<{ available: boolean; error?: string }> {
    try {
      await this.ensureInitialized(signal)
      const result = (await this.request('account/read', { refreshToken: false }, signal)) as JsonObject
      if (result.requiresOpenaiAuth === true && !result.account) {
        return { available: false, error: 'Codex instalado, mas não autenticado. Execute codex login.' }
      }
      return { available: true }
    } catch (error) {
      // A cancellation is not an answer about availability, so it propagates.
      if (error instanceof CodexTransportError && error.reason === 'aborted') throw error
      return { available: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async listModels(signal?: AbortSignal): Promise<CodexModelInfo[]> {
    await this.ensureInitialized(signal)
    const result = (await this.request('model/list', {
      limit: 100,
      includeHidden: false,
    }, signal)) as { data?: unknown }
    if (!Array.isArray(result.data)) return []
    return result.data.flatMap(value => {
      if (!value || typeof value !== 'object') return []
      const model = value as Record<string, unknown>
      const id = typeof model.id === 'string' ? model.id : typeof model.model === 'string' ? model.model : ''
      if (!id) return []
      const efforts = Array.isArray(model.supportedReasoningEfforts)
        ? model.supportedReasoningEfforts.flatMap(entry => {
            const level = (entry as { reasoningEffort?: unknown } | null)?.reasoningEffort
            return typeof level === 'string' && level ? [level] : []
          })
        : []
      const fallback = model.defaultReasoningEffort
      return [{
        id,
        displayName: typeof model.displayName === 'string' ? model.displayName : id,
        isDefault: model.isDefault === true,
        supportedEfforts: efforts,
        ...(typeof fallback === 'string' && fallback ? { defaultEffort: fallback } : {}),
      }]
    })
  }

  async startOrResumeThread(
    threadId?: string,
    signal?: AbortSignal,
    instructions?: string,
  ): Promise<string> {
    await this.ensureInitialized(signal)
    const common = {
      cwd: this.cwd,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      developerInstructions: instructions ?? DEFAULT_CODEX_DEBATE_INSTRUCTIONS,
    }
    try {
      const result = (await this.request(
        threadId ? 'thread/resume' : 'thread/start',
        threadId ? { threadId, ...common } : common,
        signal,
      )) as { thread?: { id?: unknown } }
      const resolved = result.thread?.id
      if (typeof resolved !== 'string' || !resolved) throw new Error('Codex não retornou uma thread válida.')
      return resolved
    } catch (error) {
      // Only a protocol failure (expired or unknown thread) justifies a new
      // thread. Retrying after a transport failure would just wait twice.
      if (!threadId || error instanceof CodexTransportError) throw error
      const result = (await this.request('thread/start', common, signal)) as { thread?: { id?: unknown } }
      const replacement = result.thread?.id
      if (typeof replacement !== 'string' || !replacement) throw error
      return replacement
    }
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
    return this.startTurn({
      threadId,
      prompt,
      onEvent,
      signal,
      approvalPolicy: 'never',
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
      implementation: false,
      model,
      onRequest,
      effort,
      attachments,
    })
  }

  /**
   * A fresh, writable thread for implementing an agreed plan. Created only
   * after the user picks the Codex as implementer — the debate thread is never
   * promoted to writable.
   */
  async startImplementationThread(signal?: AbortSignal): Promise<string> {
    await this.ensureInitialized(signal)
    const common = {
      cwd: this.cwd,
      approvalPolicy: 'on-request',
      sandbox: 'workspace-write',
      developerInstructions:
        'You are a senior software engineer implementing the agreed plan. Always answer in English. ' +
        'Do only what the plan asks, inspect the real state before writing, preserve unrelated behaviour ' +
        'and run the tests and npm run check before concluding.',
    }
    const result = (await this.request('thread/start', common, signal)) as { thread?: { id?: unknown } }
    const resolved = result.thread?.id
    if (typeof resolved !== 'string' || !resolved) {
      throw new Error('Codex não retornou uma thread de implementação válida.')
    }
    return resolved
  }

  /**
   * A read-only thread for judging an implementation that already happened.
   *
   * Deliberately not the implementation thread: that one is writable, and a
   * reviewer that can edit is no longer a reviewer — it would quietly fix what
   * it was asked to report. It is not the debate thread either, whose
   * instructions are about reaching consensus on a plan that no longer exists
   * as a question. Read-only still allows inspecting the working tree, which
   * is the whole point: `git diff` is the evidence.
   */
  async startReviewThread(signal?: AbortSignal): Promise<string> {
    await this.ensureInitialized(signal)
    const common = {
      cwd: this.cwd,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      developerInstructions:
        'Você é um engenheiro de software sênior revisando uma implementação que outro modelo ' +
        'acabou de fazer neste repositório. Responda sempre em português do Brasil. Você está em ' +
        'modo somente leitura: inspecione o que mudou e o código ao redor, não altere nada e não ' +
        'reescreva a implementação. Seu parecer é consultivo: diga o que está errado, o que ficou ' +
        'faltando e o que não foi verificado.',
    }
    const result = (await this.request('thread/start', common, signal)) as { thread?: { id?: unknown } }
    const resolved = result.thread?.id
    if (typeof resolved !== 'string' || !resolved) {
      throw new Error('Codex não retornou uma thread de revisão válida.')
    }
    return resolved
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
    return this.startTurn({
      threadId,
      prompt,
      onEvent,
      signal,
      approvalPolicy: policy?.approvalPolicy ?? 'on-request',
      sandboxPolicy: policy?.sandboxPolicy ?? { type: 'workspace-write', networkAccess: true },
      implementation: true,
      model,
      onRequest,
      effort,
    })
  }

  private async startTurn(input: {
    threadId: string
    prompt: string
    onEvent: (event: CodexStreamEvent) => void
    signal?: AbortSignal
    approvalPolicy: string
    sandboxPolicy: { type: string; networkAccess: boolean }
    implementation: boolean
    model?: string
    onRequest?: CodexServerRequestHandler
    /**
     * The app-server's own vocabulary, not ours: it accepts `ultra` on top of
     * the five levels the Claude SDK knows. Kept as a plain string so this
     * client never has to import the debate's type and invert the dependency.
     */
    effort?: string
    /** Anexos binários que o modelo nativo suporta (imagens, PDF, etc). */
    attachments?: CodexAttachment[]
  }): Promise<CodexTurnResult> {
    const { threadId, prompt, onEvent, signal, approvalPolicy, sandboxPolicy, implementation, model, onRequest, effort, attachments } = input
    if (signal?.aborted) throw abortedError()
    await this.ensureInitialized(signal)
    if (this.activeTurn) throw new Error('Codex já está processando outro turno.')

    let active!: ActiveTurn
    const completed = new Promise<CodexTurnResult>((resolve, reject) => {
      active = {
        threadId,
        resolve,
        reject,
        onEvent,
        onRequest,
        implementation,
        text: '',
        reasoning: '',
        rawReasoning: '',
      }
      this.activeTurn = active
    })
    // The turn can be rejected while `turn/start` is still in flight, before
    // anyone awaits it. Claim it now so that never becomes an unhandled
    // rejection; `await completed` still observes the error.
    void completed.catch(() => undefined)

    const abort = () => {
      const child = this.child
      const turnId = active.turnId
      const error = abortedError('Turno do Codex cancelado.')
      if (this.activeTurn === active) this.activeTurn = undefined
      active.reject(error)
      if (turnId) void this.request('turn/interrupt', { threadId, turnId }).catch(() => undefined)
      // Notifications of the cancelled turn would otherwise bleed into the next
      // one, which is filtered by thread and not by turn. Dropping the process
      // ends the remote turn as well.
      this.failGeneration(child, error)
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
      // Formato VERDADEIRO do protocolo do Codex app-server (gerado pelo
      // `codex app-server generate-json-schema` v0.150.1):
      // Imagem: { type: 'image', url: 'data:...', detail?: 'auto'|'low'|'high'|'original' }
      // Texto:  { type: 'text', text: '...' }
      const contentBlocks = attachments?.length
        ? [
            ...attachments.map(att => {
              if (IMAGE_TYPES.has(att.mediaType)) {
                return { type: 'image' as const, url: `data:${att.mediaType};base64,${att.data}`, detail: 'auto' as const }
              }
              if (att.mediaType === 'application/pdf') {
                return { type: 'text' as const, text: `[PDF: ${att.name}]` }
              }
              return { type: 'text' as const, text: Buffer.from(att.data, 'base64').toString('utf8') }
            }),
            { type: 'text' as const, text: prompt },
          ]
        : [{ type: 'text' as const, text: prompt }]
      const started = (await this.request('turn/start', {
        threadId,
        input: contentBlocks,
        cwd: this.cwd,
        approvalPolicy,
        sandboxPolicy,
        summary: 'detailed',
        ...(model ? { model } : {}),
        // Omitted, never defaulted: each Codex model declares its own
        // `defaultReasoningEffort`, and gpt-5.6-sol's is `low`.
        ...(effort ? { effort } : {}),
      }, signal)) as { turn?: { id?: unknown } }
      const turnId = started.turn?.id
      if (typeof turnId === 'string') active.turnId = turnId
      if (signal?.aborted) abort()
      return await completed
    } catch (error) {
      if (this.activeTurn === active) this.activeTurn = undefined
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }

  close(): void {
    const child = this.child
    if (child) this.teardown(child)
    else {
      this.lines?.close()
      this.lines = undefined
      this.initialized = undefined
    }
    this.failAll(new CodexTransportError('closed', 'Codex app-server foi encerrado.'))
  }

  private ensureInitialized(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(abortedError())
    if (!this.initialized) {
      const started = this.spawnGeneration()
      this.initialized = started
      started.catch(() => {
        if (this.initialized === started) this.initialized = undefined
      })
    }
    return this.cancellable(this.initialized, signal)
  }

  private spawnGeneration(): Promise<void> {
    let child: ChildProcessWithoutNullStreams | undefined
    const started = (async () => {
      const spawned = this.spawnCodex()
      child = spawned
      this.child = spawned
      this.startupStderr = ''
      const lines = createInterface({ input: spawned.stdout })
      this.lines = lines
      // Every callback is bound to the generation that created it, so a child
      // that is torn down can never touch the state of its replacement.
      lines.on('line', line => {
        if (this.child === spawned) this.handleLine(spawned, line)
      })
      spawned.stderr.on('data', data => {
        if (this.child !== spawned) return
        const message = stripTerminalControlSequences(String(data)).trim()
        if (!message) return
        this.startupStderr = `${this.startupStderr}\n${message}`.trim().slice(-4_000)
        this.activeTurn?.onEvent({ type: 'warning', message })
      })
      spawned.on('error', error => this.failGeneration(spawned, error))
      spawned.on('exit', code => {
        const detail = this.startupStderr ? ` ${this.startupStderr}` : ''
        this.failGeneration(
          spawned,
          new CodexTransportError(
            'closed',
            `Codex app-server encerrou com código ${code ?? 'desconhecido'}.${detail}`,
          ),
        )
      })
      await this.request('initialize', {
        clientInfo: { name: 'claudebr', title: 'ClaudeBR', version: '0.1.0' },
      })
      this.notify(spawned, 'initialized', {})
    })()
    return started.catch(error => {
      if (child) this.failGeneration(child, error instanceof Error ? error : new Error(String(error)))
      throw error
    })
  }

  /** Awaits `promise`, but gives up — and drops the transport — once aborted. */
  private cancellable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return promise
    if (signal.aborted) return Promise.reject(abortedError())
    return new Promise<T>((resolve, reject) => {
      let settled = false
      const finish = (apply: () => void) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        apply()
      }
      const onAbort = () => {
        const error = abortedError()
        finish(() => reject(error))
        this.failGeneration(this.child, error)
      }
      signal.addEventListener('abort', onAbort, { once: true })
      promise.then(
        value => finish(() => resolve(value)),
        error => finish(() => reject(error)),
      )
    })
  }

  private request(method: string, params: JsonObject, signal?: AbortSignal): Promise<unknown> {
    const child = this.child
    if (!child?.stdin.writable) {
      return Promise.reject(new CodexTransportError('closed', 'Codex não está disponível.'))
    }
    if (signal?.aborted) return Promise.reject(abortedError())
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      let settled = false
      const settle = (apply: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        this.pending.delete(id)
        apply()
      }
      const fail = (error: Error) => {
        settle(() => reject(error))
        // A request that never came back leaves the stdio stream in an unknown
        // state, so the whole generation goes with it.
        this.failGeneration(child, error)
      }
      const onAbort = () => fail(abortedError())
      const timer = setTimeout(() => {
        fail(
          new CodexTransportError(
            'timeout',
            `Codex não respondeu a ${method} em ${Math.round(this.requestTimeoutMs / 1000)}s.`,
          ),
        )
      }, this.requestTimeoutMs)
      this.pending.set(id, {
        resolve: value => settle(() => resolve(value)),
        reject: error => settle(() => reject(error)),
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      child.stdin.write(`${JSON.stringify({ method, id, params })}\n`)
    })
  }

  private notify(child: ChildProcessWithoutNullStreams, method: string, params: JsonObject): void {
    if (this.child !== child || !child.stdin.writable) return
    child.stdin.write(`${JSON.stringify({ method, params })}\n`)
  }

  private handleLine(child: ChildProcessWithoutNullStreams, line: string): void {
    let message: JsonObject
    try {
      message = JSON.parse(line) as JsonObject
    } catch {
      return
    }
    if (typeof message.id === 'number' && ('result' in message || 'error' in message)) {
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error && typeof message.error === 'object') {
        const detail = message.error as { message?: unknown }
        pending.reject(new Error(typeof detail.message === 'string' ? detail.message : 'Erro do Codex app-server.'))
      } else pending.resolve(message.result)
      return
    }
    if (typeof message.id === 'number' && typeof message.method === 'string') {
      const params = message.params && typeof message.params === 'object' ? message.params as JsonObject : {}
      void this.resolveServerRequest(child, message.id, message.method, params)
      return
    }
    if (typeof message.method !== 'string' || !message.params || typeof message.params !== 'object') return
    this.handleNotification(message.method, message.params as JsonObject)
  }

  private async resolveServerRequest(
    child: ChildProcessWithoutNullStreams,
    id: number,
    method: string,
    params: JsonObject,
  ): Promise<void> {
    // Analysis turns only surface MCP elicitation; implementation turns route
    // every server request (approvals included) to the interactive handler, so
    // the user's permission mode decides instead of a blanket decline.
    const active = this.activeTurn
    const onRequest = active?.onRequest
    const interactive =
      onRequest && (active.implementation || method === 'mcpServer/elicitation/request')
    let result: JsonObject
    if (interactive) {
      try {
        result = await onRequest({ method, params })
      } catch {
        result = declinedCodexServerRequest(method)
      }
    } else {
      result = declinedCodexServerRequest(method)
      this.activeTurn?.onEvent({
        type: 'warning',
        message: `Solicitação ${method} negada porque o Codex está no papel de análise somente leitura.`,
      })
    }
    // Answering a browser prompt can take minutes. By now the child that asked
    // may be gone and a new one may hold the stdin, so revalidate the
    // generation before writing an id that only the old process knows.
    if (this.child !== child || !child.stdin.writable) return
    child.stdin.write(`${JSON.stringify({ id, result })}\n`)
  }

  private handleNotification(method: string, params: JsonObject): void {
    const active = this.activeTurn
    if (!active) return
    const threadId = typeof params.threadId === 'string' ? params.threadId : undefined
    if (threadId && threadId !== active.threadId) return
    if (method === 'item/reasoning/summaryTextDelta' && typeof params.delta === 'string') {
      active.reasoning += params.delta
      active.onEvent({ type: 'reasoning', delta: params.delta, raw: false })
    } else if (method === 'item/reasoning/textDelta' && typeof params.delta === 'string') {
      active.rawReasoning += params.delta
      active.onEvent({ type: 'reasoning', delta: params.delta, raw: true })
    } else if (method === 'turn/diff/updated' && typeof params.diff === 'string') {
      active.onEvent({ type: 'diff', diff: params.diff })
    } else if (method === 'turn/plan/updated') {
      active.onEvent({ type: 'plan', plan: params.plan })
    } else if (method === 'warning' && typeof params.message === 'string') {
      active.onEvent({ type: 'warning', message: params.message })
    } else if ((method === 'item/started' || method === 'item/completed') && params.item && typeof params.item === 'object') {
      const item = params.item as JsonObject
      const itemId = typeof item.id === 'string' ? item.id : ''
      const lifecycle = method === 'item/completed' ? 'completed' : 'started'
      if (item.type === 'agentMessage' && lifecycle === 'completed' && typeof item.text === 'string') {
        active.text += `${active.text ? '\n' : ''}${item.text}`
        active.onEvent({
          type: 'message',
          text: item.text,
          itemId,
          phase: typeof item.phase === 'string' ? item.phase : undefined,
        })
      } else if (item.type !== 'reasoning' && item.type !== 'userMessage') {
        active.onEvent({
          type: 'activity',
          name: String(item.type ?? 'atividade'),
          itemId,
          lifecycle,
          details: item,
        })
      }
    } else if (method === 'turn/completed') {
      const turn = params.turn && typeof params.turn === 'object' ? (params.turn as JsonObject) : {}
      const status = typeof turn.status === 'string' ? turn.status : 'completed'
      this.activeTurn = undefined
      active.resolve({
        text: active.text.trim(),
        reasoning: active.reasoning.trim(),
        rawReasoning: active.rawReasoning.trim(),
        status,
      })
    } else if (method === 'error') {
      const error = params.error && typeof params.error === 'object' ? (params.error as JsonObject) : params
      const message = typeof error.message === 'string' ? error.message : 'Turno do Codex falhou.'
      this.activeTurn = undefined
      active.reject(new Error(message))
    }
  }

  /** Drops `child` and everything waiting on it, but only if it is still current. */
  private failGeneration(child: ChildProcessWithoutNullStreams | undefined, error: Error): void {
    if (!child || this.child !== child) return
    this.teardown(child)
    this.failAll(error)
  }

  private teardown(child: ChildProcessWithoutNullStreams): void {
    if (this.child !== child) return
    this.child = undefined
    this.initialized = undefined
    this.startupStderr = ''
    this.lines?.close()
    this.lines = undefined
    child.stdout.removeAllListeners()
    child.stderr.removeAllListeners()
    child.removeAllListeners()
    // Keep an inert handler: an 'error' event without listeners would throw.
    child.on('error', () => undefined)
    child.kill()
  }

  private failAll(error: Error): void {
    const waiting = [...this.pending.values()]
    this.pending.clear()
    for (const pending of waiting) pending.reject(error)
    const active = this.activeTurn
    if (!active) return
    this.activeTurn = undefined
    active.reject(error)
  }
}

function abortedError(message = 'Operação com o Codex cancelada.'): CodexTransportError {
  return new CodexTransportError('aborted', message)
}
