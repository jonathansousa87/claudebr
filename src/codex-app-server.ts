import { accessSync, constants as fsConstants, realpathSync } from 'node:fs'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface, type Interface } from 'node:readline'
import { delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'

export type JsonObject = Record<string, unknown>

export type CodexServerRequest = {
  method: string
  params: JsonObject
  /** Item snapshot observed before an approval request; never sent on wire. */
  item?: JsonObject
}

export type CodexServerRequestHandler = (request: CodexServerRequest) => Promise<JsonObject>

export type CodexStreamEvent =
  | { type: 'reasoning'; delta: string; raw: boolean }
  /** Incremental text from the official `item/agentMessage/delta` notification. */
  | { type: 'message_delta'; delta: string; itemId: string }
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
export type CodexApprovalPolicy =
  | 'never'
  | 'on-request'
  | 'on-failure'
  | {
      granular: {
        mcp_elicitations: boolean
        rules: boolean
        sandbox_approval: boolean
        request_permissions?: boolean
        skill_approval?: boolean
      }
    }

export type CodexImplementationPolicy = {
  /** Platform intent; the App Server is constrained to the Consenso profile. */
  approvalPolicy: CodexApprovalPolicy
  /** Kept explicit in the platform contract; the adapter intersects it with readOnly. */
  sandboxPolicy: { type: 'readOnly' | 'workspaceWrite'; networkAccess: boolean }
  /** A platform mode may auto-accept a path-validated workspace file change. */
  automaticWorkspaceWrites?: boolean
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
  itemById: Map<string, JsonObject>
  messageTextByItem: Map<string, string>
  messageOrder: string[]
  completedMessageItems: Set<string>
  reasoning: string
  rawReasoning: string
}

export type SpawnCodex = () => ChildProcessWithoutNullStreams

export type CodexWireDirection = 'outgoing' | 'incoming'

/** Optional diagnostics seam; no wire data is observed unless a caller opts in. */
export type CodexWireMessageObserver = (
  direction: CodexWireDirection,
  message: JsonObject,
) => void

export type CodexShutdownResult = {
  code: number | null
  signal: NodeJS.Signals | null
  escalation: 'eof' | 'sigterm' | 'sigkill'
}

export type ExtractedConsensus = {
  text: string
  agreed?: boolean
  improvements?: string[]
  blocker?: string
}

const CONSENSUS_PATTERN =
  /(?:^|\n)\s*(?:>\s*|[-*+]\s+|\d+\.\s+)?\s*[*_`~]*\s*CONSENSO\s*[*_`~]*\s*:\s*(?:[*_`~]|\s)*(SIM|NÃO|NAO)(?![A-Za-zÀ-ÿ0-9])\s*[*_`~]*(?:\s*$|\s*\n)/i
const IMPROVEMENT_LINE_PATTERN = /^\s*MELHORIA:\s*(.+)$/i
const BLOCKER_LINE_PATTERN = /^\s*BLOQUEIO:\s*(.+)$/i
const TERMINAL_CONTROL_SEQUENCE = /\u001B\[[0-?]*[ -/]*[@-~]/g
const REQUEST_TIMEOUT_MS = 30_000
// The App Server may flush a completed debate after stdin reaches EOF. Keep
// graceful shutdown generous enough for that flush; signals remain a bounded
// fallback for a genuinely stuck child.
const SHUTDOWN_TIMEOUT_MS = 10_000
const KILL_TIMEOUT_MS = 5_000

/** The platform owns this profile; Codex config cannot replace it. */
export const CONSENSO_CODEX_APPROVAL_POLICY: CodexApprovalPolicy = {
  granular: {
    mcp_elicitations: true,
    request_permissions: true,
    rules: true,
    sandbox_approval: true,
    skill_approval: false,
  },
}

export const CONSENSO_CODEX_SANDBOX_POLICY = {
  type: 'readOnly' as const,
  networkAccess: false,
}

/**
 * A named App Server profile generated by Consenso for every child process.
 * The legacy `read-only` shorthand permits reads outside the workspace. This
 * profile makes the effective filesystem boundary explicit and denies those
 * reads at the Codex sandbox layer before a command can run.
 */
export const CONSENSO_CODEX_PERMISSION_PROFILE = 'consenso-platform-read-root'

function tomlString(value: string): string {
  // JSON strings use the same escapes as TOML basic strings for the path
  // characters that can occur in a filesystem path.
  return JSON.stringify(value)
}

function codexReleaseRoot(): string | undefined {
  const executables = process.platform === 'win32' ? ['codex.exe', 'codex.cmd'] : ['codex']
  for (const pathEntry of (process.env.PATH ?? '').split(delimiter)) {
    if (!pathEntry) continue
    for (const executable of executables) {
      const candidate = join(pathEntry, executable)
      try {
        accessSync(candidate, fsConstants.X_OK)
        const resolved = realpathSync.native(candidate)
        return dirname(dirname(resolved))
      } catch {
        // An unavailable or non-canonical PATH entry is not a reason to widen
        // the profile. The command will fail closed if no executable is found.
      }
    }
  }

  // Some embedded launchers omit the executable from PATH while still using
  // the standard standalone release layout. This fallback is read-only and
  // points only at the package directory, never at the user's whole home.
  const configuredHome = process.env.CODEX_HOME?.trim() || join(homedir(), '.codex')
  const packageRoot = join(configuredHome, 'packages')
  try {
    accessSync(packageRoot, fsConstants.R_OK)
    return realpathSync.native(packageRoot)
  } catch {
    return undefined
  }
}

/** Official `codex app-server` argv with the platform-owned exact-read profile. */
export function createConsensoCodexAppServerArgs(cwd: string): string[] {
  let workspaceRoot = cwd
  try {
    workspaceRoot = realpathSync.native(cwd)
  } catch {
    // The App Server will reject an invalid cwd; retaining the original path
    // here cannot widen a profile because it is still read-only and exact.
  }
  const filesystemEntries = [
    `${tomlString(':root')}="deny"`,
    `${tomlString(':minimal')}="read"`,
    `${tomlString(workspaceRoot)}="read"`,
  ]
  const releaseRoot = codexReleaseRoot()
  if (releaseRoot) filesystemEntries.push(`${tomlString(releaseRoot)}="read"`)
  const profile =
    `permissions.${CONSENSO_CODEX_PERMISSION_PROFILE}={` +
    `extends=":read-only",` +
    `filesystem={${filesystemEntries.join(',')}},` +
    'network={enabled=false}' +
    '}'
  return [
    'app-server',
    '-c',
    `default_permissions=${tomlString(CONSENSO_CODEX_PERMISSION_PROFILE)}`,
    '-c',
    profile,
  ]
}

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
  'You take part in a technical debate with Claude Code. Responda sempre em português do Brasil. ' +
  'Analyse independently, confront premises, present evidence and look for a common solution. ' +
  'You are read-only: do not edit files. End every position with the isolated line ' +
  'CONSENSO: SIM only if you fully agree with the current solution; otherwise use CONSENSO: NÃO.'

export const DEFAULT_CODEX_CHAT_INSTRUCTIONS =
  'You are answering in a direct chat session. Responda sempre em português do Brasil. ' +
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
  private gracefulClosePromise?: Promise<CodexShutdownResult>

  constructor(
    private readonly cwd: string,
    private readonly spawnCodex: SpawnCodex = () =>
      spawn(process.platform === 'win32' ? 'codex.cmd' : 'codex', createConsensoCodexAppServerArgs(cwd), {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }),
    private readonly requestTimeoutMs = REQUEST_TIMEOUT_MS,
    private readonly onWireMessage?: CodexWireMessageObserver,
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
      permissions: CONSENSO_CODEX_PERMISSION_PROFILE,
      approvalsReviewer: 'user',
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
      implementation: false,
      model,
      onRequest,
      effort,
      attachments,
    })
  }

  /**
   * A fresh implementation-session thread. It is intentionally created
   * read-only: a file change can become effective only after the Consenso
   * bridge validates the App Server request and answers it explicitly.
   */
  async startImplementationThread(
    signal?: AbortSignal,
    policy: CodexImplementationPolicy = {
      approvalPolicy: CONSENSO_CODEX_APPROVAL_POLICY,
      sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY,
    },
  ): Promise<string> {
    await this.ensureInitialized(signal)
    const common = {
      cwd: this.cwd,
      // The caller's requested profile is platform intent only. The Codex
      // configuration can never replace the Consenso-owned approval policy.
      approvalPolicy: CONSENSO_CODEX_APPROVAL_POLICY,
      // The exact-read profile is generated by Consenso and selected on the
      // wire; no legacy sandbox shorthand can widen it.
      permissions: CONSENSO_CODEX_PERMISSION_PROFILE,
      approvalsReviewer: 'user',
      developerInstructions:
        'You are a senior software engineer implementing the agreed plan. Responda sempre em português do Brasil. ' +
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
   * Deliberately not the implementation session: it is read-only, and a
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
      permissions: CONSENSO_CODEX_PERMISSION_PROFILE,
      approvalsReviewer: 'user',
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
      approvalPolicy: policy?.approvalPolicy ?? CONSENSO_CODEX_APPROVAL_POLICY,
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
    approvalPolicy: CodexApprovalPolicy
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
    const { threadId, prompt, onEvent, signal, approvalPolicy, implementation, model, onRequest, effort, attachments } = input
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
        itemById: new Map(),
        messageTextByItem: new Map(),
        messageOrder: [],
        completedMessageItems: new Set(),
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
        // The exact-read profile is the App Server's filesystem lower bound.
        // The Consenso bridge remains the authority for each requested write
        // or command approval and never receives a broader Codex profile.
        approvalPolicy: implementation ? CONSENSO_CODEX_APPROVAL_POLICY : approvalPolicy,
        approvalsReviewer: 'user',
        permissions: CONSENSO_CODEX_PERMISSION_PROFILE,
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
    if (this.gracefulClosePromise) return
    const child = this.child
    if (child) this.teardown(child)
    else {
      this.lines?.close()
      this.lines = undefined
      this.initialized = undefined
    }
    this.failAll(new CodexTransportError('closed', 'Codex app-server foi encerrado.'))
  }

  /**
   * Closes the official stdio server by ending stdin (EOF), then escalates only
   * if the child does not exit. The App Server protocol has no shutdown RPC;
   * EOF is the transport-level graceful shutdown defined by this client.
   */
  closeGracefully(): Promise<CodexShutdownResult> {
    if (this.gracefulClosePromise) return this.gracefulClosePromise
    const closing = this.shutdownGeneration()
    this.gracefulClosePromise = closing
    return closing
  }

  private async shutdownGeneration(): Promise<CodexShutdownResult> {
    const child = this.child
    const closed = new CodexTransportError('closed', 'Codex app-server foi encerrado.')
    this.failAll(closed)
    if (!child) {
      this.lines?.close()
      this.lines = undefined
      this.initialized = undefined
      return { code: null, signal: null, escalation: 'eof' }
    }

    this.child = undefined
    this.initialized = undefined
    this.startupStderr = ''
    this.lines?.close()
    this.lines = undefined
    child.stdout.removeAllListeners()
    child.stderr.removeAllListeners()
    child.removeAllListeners()

    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => {
      let settled = false
      const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
        if (settled) return
        settled = true
        resolve({ code, signal })
      }
      child.once('exit', (code, signal) => finish(code, signal))
      child.once('error', () => finish(child.exitCode, child.signalCode))
      // A process can have exited between the generation teardown above and
      // the listeners being attached. ChildProcess exposes the terminal state
      // in that case, so do not wait for an event that already happened.
      if (typeof child.exitCode === 'number' || typeof child.signalCode === 'string') {
        finish(child.exitCode, child.signalCode)
      }
    })
    if (child.stdin.writable) child.stdin.end()

    const waitForExit = async (milliseconds: number): Promise<{ code: number | null; signal: NodeJS.Signals | null } | undefined> => {
      let timer: NodeJS.Timeout | undefined
      const timeout = new Promise<undefined>(resolve => {
        timer = setTimeout(() => resolve(undefined), milliseconds)
        timer.unref?.()
      })
      const result = await Promise.race([exited, timeout])
      if (timer) clearTimeout(timer)
      return result
    }

    const afterEof = await waitForExit(SHUTDOWN_TIMEOUT_MS)
    if (afterEof) return { ...afterEof, escalation: 'eof' }

    child.kill('SIGTERM')
    const afterTerm = await waitForExit(KILL_TIMEOUT_MS)
    if (afterTerm) return { ...afterTerm, escalation: 'sigterm' }

    child.kill('SIGKILL')
    const afterKill = await waitForExit(KILL_TIMEOUT_MS)
    return {
      ...(afterKill ?? { code: child.exitCode, signal: 'SIGKILL' as NodeJS.Signals }),
      escalation: 'sigkill',
    }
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
        // Granular approval profiles are an experimental App Server API. The
        // capability must be negotiated before the server accepts
        // `askForApproval.granular` on thread/turn requests.
        capabilities: { experimentalApi: true },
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
      const message = { method, id, params }
      this.observeWire('outgoing', message)
      child.stdin.write(`${JSON.stringify(message)}\n`)
    })
  }

  private notify(child: ChildProcessWithoutNullStreams, method: string, params: JsonObject): void {
    if (this.child !== child || !child.stdin.writable) return
    const message = { method, params }
    this.observeWire('outgoing', message)
    child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private handleLine(child: ChildProcessWithoutNullStreams, line: string): void {
    let message: JsonObject
    try {
      message = JSON.parse(line) as JsonObject
    } catch {
      return
    }
    this.observeWire('incoming', message)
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
        const itemId = typeof params.itemId === 'string' ? params.itemId : undefined
        result = await onRequest({
          method,
          params,
          ...(itemId && active?.itemById.get(itemId) ? { item: active.itemById.get(itemId) } : {}),
        })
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
    const response = { id, result }
    this.observeWire('outgoing', response)
    child.stdin.write(`${JSON.stringify(response)}\n`)
  }

  private observeWire(direction: CodexWireDirection, message: JsonObject): void {
    try {
      this.onWireMessage?.(direction, message)
    } catch {
      // Diagnostics must never change the transport's behavior.
    }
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
    } else if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
      const itemId = typeof params.itemId === 'string'
        ? params.itemId
        : params.item && typeof params.item === 'object' && typeof (params.item as JsonObject).id === 'string'
          ? String((params.item as JsonObject).id)
          : ''
      const key = itemId || '__codex-agent-message__'
      if (!active.messageTextByItem.has(key)) {
        active.messageTextByItem.set(key, '')
        active.messageOrder.push(key)
      }
      active.messageTextByItem.set(key, `${active.messageTextByItem.get(key) ?? ''}${params.delta}`)
      active.text = active.messageOrder
        .map(messageKey => active.messageTextByItem.get(messageKey) ?? '')
        .filter(Boolean)
        .join('\n')
      active.onEvent({ type: 'message_delta', delta: params.delta, itemId })
    } else if ((method === 'item/started' || method === 'item/completed') && params.item && typeof params.item === 'object') {
      const item = params.item as JsonObject
      const itemId = typeof item.id === 'string' ? item.id : ''
      const lifecycle = method === 'item/completed' ? 'completed' : 'started'
      if (itemId) {
        const previous = active.itemById.get(itemId)
        active.itemById.set(itemId, previous ? { ...previous, ...item } : item)
      }
      if (item.type === 'agentMessage' && lifecycle === 'completed' && typeof item.text === 'string') {
        const key = itemId || '__codex-agent-message__'
        if (active.completedMessageItems.has(key)) return
        active.completedMessageItems.add(key)
        if (!active.messageTextByItem.has(key)) active.messageOrder.push(key)
        active.messageTextByItem.set(key, item.text)
        active.text = active.messageOrder
          .map(messageKey => active.messageTextByItem.get(messageKey) ?? '')
          .filter(Boolean)
          .join('\n')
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
