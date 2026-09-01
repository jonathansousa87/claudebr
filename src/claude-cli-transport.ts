import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from 'node:child_process'
import { isAbsolute } from 'node:path'

const DEFAULT_COMMAND = process.platform === 'win32' ? 'claude.cmd' : 'claude'
const MAX_PROMPT_CHARS = 1_000_000
const MAX_SCHEMA_CHARS = 64_000
const SHUTDOWN_TIMEOUT_MS = 2_000

type JsonRecord = Record<string, unknown>

export type ClaudeCliJsonObject = JsonRecord

export type ClaudeCliHistoryMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Session ownership is explicit: the spike keeps the stateless default, while
 * the production adapter opts into the official Claude CLI session lifecycle. */
export type ClaudeCliSessionMode = 'stateless' | 'resume'
export type ClaudeCliSessionAction = 'stateless' | 'new' | 'resume' | 'resume_fallback'

export type ClaudeCliTransportOptions = {
  cwd: string
  model: string
  effort: string
  /** Optional official CLI replacement for the runtime system prompt. */
  systemPrompt?: string
  /** Optional official CLI JSON schema for structured model output. */
  outputSchema?: ClaudeCliJsonObject
  command?: string
  env?: NodeJS.ProcessEnv
  shutdownTimeoutMs?: number
  /** `stateless` preserves the spike behavior; production passes `resume`. */
  sessionMode?: ClaudeCliSessionMode
  /** An official session id previously returned by the same logical scope. */
  initialSessionId?: string
  /** Test seam; production uses the official `claude` executable. */
  spawnProcess?: ClaudeCliSpawnProcess
}

export type ClaudeCliRunInput = {
  prompt: string
  /** Context is rendered by this process; it is never a Claude session. */
  history?: readonly ClaudeCliHistoryMessage[]
  signal?: AbortSignal
  onEvent?: (event: ClaudeCliTransportEvent) => void
}

export type ClaudeCliUsage = {
  inputTokens: number | 'NOT EXPOSED'
  outputTokens: number | 'NOT EXPOSED'
  cacheReadTokens: number | 'NOT EXPOSED'
  cacheWriteTokens: number | 'NOT EXPOSED'
  raw: JsonRecord | 'NOT EXPOSED'
}

export type ClaudeCliTransportEvent =
  | { type: 'text_delta'; text: string }
  | {
      type: 'result'
      stopReason: string
      usage: ClaudeCliUsage
      sessionAction?: ClaudeCliSessionAction
      reportedCostUsd?: number
    }

export type ClaudeCliTransportResult = {
  text: string
  stopReason: string
  sessionId?: string
  sessionAction: ClaudeCliSessionAction
  resumeFallbackReason?: string
  reportedCostUsd?: number
  usage: ClaudeCliUsage
  modelTurns: number
  toolCalls: number
  eventCount: number
  eventTypes: Readonly<Record<string, number>>
  structuredOutput?: ClaudeCliJsonObject
  promptChars: number
  promptBytes: number
  /** Bytes of history manually composed by the platform for this process. */
  manualHistoryBytes?: number
  stdoutBytes: number
  stderrBytes: number
  durationMs: number
  exitCode: number | null
  exitSignal: NodeJS.Signals | null
}

export class ClaudeCliTransportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClaudeCliTransportError'
  }
}

export class ClaudeCliTransportCancelledError extends ClaudeCliTransportError {
  constructor() {
    super('Turno do Claude Code CLI cancelado.')
    this.name = 'ClaudeCliTransportCancelledError'
  }
}

export type ClaudeCliSpawnOptions = SpawnOptions & {
  stdio: ['ignore', 'pipe', 'pipe']
}

export type ClaudeCliSpawnProcess = (
  command: string,
  args: string[],
  options: ClaudeCliSpawnOptions,
) => ChildProcessWithoutNullStreams

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function boundedPrompt(prompt: string): string {
  const trimmed = prompt.trim()
  if (!trimmed) throw new ClaudeCliTransportError('O prompt do Claude Code CLI não pode ser vazio.')
  if (trimmed.length > MAX_PROMPT_CHARS) {
    throw new ClaudeCliTransportError('O prompt do Claude Code CLI excede o limite de segurança.')
  }
  return trimmed
}

function historyBytes(history: readonly ClaudeCliHistoryMessage[]): number {
  return history.reduce(
    (sum, message) => sum + Buffer.byteLength(message.role, 'utf8') + Buffer.byteLength(message.content, 'utf8'),
    0,
  )
}

function requiredOption(value: string, name: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new ClaudeCliTransportError(`${name} do Claude Code CLI não pode ser vazio.`)
  return trimmed
}

function serializedSchema(schema: ClaudeCliJsonObject): string {
  let serialized: string | undefined
  try {
    serialized = JSON.stringify(schema)
  } catch {
    throw new ClaudeCliTransportError('O schema JSON do Claude Code CLI é inválido.')
  }
  if (!serialized || serialized.length > MAX_SCHEMA_CHARS) {
    throw new ClaudeCliTransportError('O schema JSON do Claude Code CLI excede o limite de segurança.')
  }
  return serialized
}

/**
 * Renders only context explicitly supplied by the Consenso. This is a prompt
 * envelope, not a Claude Code session; the caller decides whether to use it on
 * the first persistent turn or in stateless mode.
 */
export function composeClaudeCliPrompt(
  prompt: string,
  history: readonly ClaudeCliHistoryMessage[] = [],
): string {
  const current = boundedPrompt(prompt)
  if (history.length === 0) return current
  const blocks = history.map((message, index) => {
    const content = boundedPrompt(message.content)
    return `[${index + 1}] ${message.role.toUpperCase()}\n${content}`
  })
  return boundedPrompt([
    'CONTEXTO EXPLÍCITO DO CONSENSO — não é uma sessão persistida do Claude Code:',
    ...blocks,
    'NOVA MENSAGEM DO USUÁRIO:',
    current,
  ].join('\n\n'))
}

/**
 * Builds the complete argv used by the candidate transport. No shell string is
 * ever constructed, and no Claude Code tool/filesystem/terminal flag is added.
 */
export function buildClaudeCliArgs(
  options: Pick<ClaudeCliTransportOptions, 'model' | 'effort' | 'systemPrompt' | 'outputSchema'> & {
    sessionMode?: ClaudeCliSessionMode
    resumeSessionId?: string
  },
  prompt: string,
): string[] {
  const args = [
    '-p',
  ]
  const sessionMode = options.sessionMode ?? 'stateless'
  if (options.resumeSessionId !== undefined) {
    if (sessionMode !== 'resume') {
      throw new ClaudeCliTransportError('Uma sessão para resume exige o modo de sessão resume.')
    }
    args.push('--resume', requiredOption(options.resumeSessionId, 'A sessão'))
  }
  args.push(
    '--safe-mode',
    '--tools',
    '',
    ...(sessionMode === 'stateless' ? ['--no-session-persistence'] : []),
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
  )
  if (options.systemPrompt !== undefined) {
    args.push('--system-prompt', options.systemPrompt)
  }
  if (options.outputSchema !== undefined) {
    args.push('--json-schema', serializedSchema(options.outputSchema))
  }
  args.push('--model', requiredOption(options.model, 'O modelo'), '--effort', requiredOption(options.effort, 'O esforço'), boundedPrompt(prompt))
  return args
}

function eventTextDelta(event: JsonRecord): string | undefined {
  if (event.type !== 'stream_event' || !isRecord(event.event)) return undefined
  const nested = event.event
  if (nested.type !== 'content_block_delta' || !isRecord(nested.delta)) return undefined
  return nested.delta.type === 'text_delta' ? stringValue(nested.delta.text) : undefined
}

function extractText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!isRecord(value)) return ''
  if (typeof value.text === 'string') return value.text
  if (typeof value.result === 'string') return value.result
  if (typeof value.content === 'string') return value.content
  if (Array.isArray(value.content)) return value.content.map(extractText).join('')
  return ''
}

function countToolCalls(value: unknown): number {
  if (Array.isArray(value)) return value.reduce((sum, child) => sum + countToolCalls(child), 0)
  if (!isRecord(value)) return 0
  const own = value.type === 'tool_use' || value.type === 'tool_call' ? 1 : 0
  let nested = 0
  for (const child of Object.values(value)) nested += countToolCalls(child)
  return own + nested
}

function usageValue(usage: JsonRecord | undefined, keys: string[]): number | 'NOT EXPOSED' {
  if (!usage) return 'NOT EXPOSED'
  for (const key of keys) {
    const value = numberValue(usage[key])
    if (value !== undefined) return value
  }
  return 'NOT EXPOSED'
}

function normalizeUsage(value: unknown): ClaudeCliUsage {
  const raw = isRecord(value) ? value : undefined
  return {
    inputTokens: usageValue(raw, ['input_tokens', 'inputTokens']),
    outputTokens: usageValue(raw, ['output_tokens', 'outputTokens']),
    cacheReadTokens: usageValue(raw, ['cache_read_input_tokens', 'cacheReadInputTokens', 'cachedReadTokens']),
    cacheWriteTokens: usageValue(raw, ['cache_creation_input_tokens', 'cacheWriteInputTokens', 'cachedWriteTokens']),
    raw: raw ?? 'NOT EXPOSED',
  }
}

function eventUsage(event: JsonRecord): ClaudeCliUsage {
  const message = isRecord(event.message) ? event.message : undefined
  const usage = event.usage ?? message?.usage
  return normalizeUsage(usage)
}

function stopReason(event: JsonRecord): string | undefined {
  return stringValue(event.stop_reason)
    ?? stringValue(event.stopReason)
    ?? (isRecord(event.message) ? stringValue(event.message.stop_reason) : undefined)
}

function sessionId(event: JsonRecord): string | undefined {
  return stringValue(event.session_id) ?? stringValue(event.sessionId)
}

function modelTurns(event: JsonRecord): number | undefined {
  return numberValue(event.num_turns) ?? numberValue(event.numTurns)
}

function structuredOutput(event: JsonRecord): JsonRecord | undefined {
  const value = event.structured_output ?? event.structuredOutput
  return isRecord(value) ? value : undefined
}

function increment(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1
}

function resultFailureDetail(event: JsonRecord | undefined): string | undefined {
  if (!event) return undefined
  const parts: string[] = []
  const subtype = stringValue(event.subtype)
  if (subtype && subtype !== 'success') parts.push(`subtype=${subtype}`)
  const errors = event.errors
  if (Array.isArray(errors)) {
    const messages = errors.filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
    if (messages.length) parts.push(messages.join('; '))
  } else if (typeof errors === 'string' && errors.trim()) {
    parts.push(errors)
  }
  const error = event.error
  if (typeof error === 'string' && error.trim()) parts.push(error)
  if (event.is_error === true || event.api_error_status !== undefined) {
    const result = stringValue(event.result)
    if (result) parts.push(result)
  }
  return parts.length ? parts.join(' | ').replace(/\s+/g, ' ').slice(0, 500) : undefined
}

function errorText(
  stderr: string,
  code: number | null,
  signal: NodeJS.Signals | null,
  result?: JsonRecord,
): string {
  const detail = stderr.trim().replace(/\s+/g, ' ').slice(0, 500)
  if (detail) return `Claude Code CLI terminou com erro: ${detail}`
  const resultDetail = resultFailureDetail(result)
  if (resultDetail) return `Claude Code CLI terminou com erro: ${resultDetail}`
  if (signal) return `Claude Code CLI terminou por ${signal}.`
  return `Claude Code CLI terminou com código ${code ?? 'desconhecido'}.`
}

export class ClaudeCliTransport {
  private readonly cwd: string
  private readonly model: string
  private readonly effort: string
  private readonly systemPrompt: string | undefined
  private readonly outputSchema: ClaudeCliJsonObject | undefined
  private readonly command: string
  private readonly env: NodeJS.ProcessEnv | undefined
  private readonly shutdownTimeoutMs: number
  private readonly sessionMode: ClaudeCliSessionMode
  private readonly spawnProcess: ClaudeCliSpawnProcess
  private currentSessionId: string | undefined
  private activeChild: ChildProcessWithoutNullStreams | undefined
  private closed = false

  constructor(options: ClaudeCliTransportOptions) {
    if (!isAbsolute(options.cwd)) throw new ClaudeCliTransportError('O cwd do Claude Code CLI precisa ser absoluto.')
    this.cwd = options.cwd
    this.model = requiredOption(options.model, 'O modelo')
    this.effort = requiredOption(options.effort, 'O esforço')
    this.systemPrompt = options.systemPrompt
    this.outputSchema = options.outputSchema
    this.command = options.command ?? DEFAULT_COMMAND
    this.env = options.env
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? SHUTDOWN_TIMEOUT_MS
    this.sessionMode = options.sessionMode ?? 'stateless'
    if (options.initialSessionId !== undefined && this.sessionMode !== 'resume') {
      throw new ClaudeCliTransportError('Uma sessão inicial exige o modo de sessão resume.')
    }
    this.currentSessionId = options.initialSessionId === undefined
      ? undefined
      : requiredOption(options.initialSessionId, 'A sessão')
    if (!Number.isFinite(this.shutdownTimeoutMs) || this.shutdownTimeoutMs <= 0) {
      throw new ClaudeCliTransportError('O timeout de encerramento do Claude Code CLI é inválido.')
    }
    this.spawnProcess = options.spawnProcess ?? ((command, args, spawnOptions) =>
      spawn(command, args, spawnOptions) as unknown as ChildProcessWithoutNullStreams)
  }

  get sessionId(): string | undefined {
    return this.currentSessionId
  }

  async run(input: ClaudeCliRunInput): Promise<ClaudeCliTransportResult> {
    this.ensureOpen()
    if (input.signal?.aborted) throw new ClaudeCliTransportCancelledError()
    const resumeSessionId = this.sessionMode === 'resume' ? this.currentSessionId : undefined
    const prompt = resumeSessionId
      ? boundedPrompt(input.prompt)
      : composeClaudeCliPrompt(input.prompt, input.history)
    const args = buildClaudeCliArgs({
      model: this.model,
      effort: this.effort,
      systemPrompt: this.systemPrompt,
      outputSchema: this.outputSchema,
      sessionMode: this.sessionMode,
      ...(resumeSessionId ? { resumeSessionId } : {}),
    }, prompt)
    const sessionAction: ClaudeCliSessionAction = this.sessionMode === 'stateless'
      ? 'stateless'
      : resumeSessionId
        ? 'resume'
        : 'new'

    try {
      const result = await this.runProcess(input, prompt, args, sessionAction, resumeSessionId)
      this.commitSession(result)
      return result
    } catch (error) {
      if (!resumeSessionId || error instanceof ClaudeCliTransportCancelledError) throw error

      // A failed resume is never retried as another resume. The caller's
      // explicit history is the controlled reconstruction source for exactly
      // one new persistent session, and the reason remains observable.
      const fallbackReason = error instanceof Error ? error.message : String(error)
      this.currentSessionId = undefined
      const fallbackPrompt = composeClaudeCliPrompt(input.prompt, input.history)
      const fallbackArgs = buildClaudeCliArgs({
        model: this.model,
        effort: this.effort,
        systemPrompt: this.systemPrompt,
        outputSchema: this.outputSchema,
        sessionMode: this.sessionMode,
      }, fallbackPrompt)
      const fallback = await this.runProcess(input, fallbackPrompt, fallbackArgs, 'resume_fallback')
      this.commitSession(fallback)
      return {
        ...fallback,
        sessionAction: 'resume_fallback',
        resumeFallbackReason: fallbackReason,
      }
    }
  }

  private async runProcess(
    input: ClaudeCliRunInput,
    prompt: string,
    args: string[],
    sessionAction: ClaudeCliSessionAction,
    expectedSessionId?: string,
  ): Promise<ClaudeCliTransportResult> {
    const startedAt = Date.now()
    const child = this.spawnProcess(this.command, args, {
      cwd: this.cwd,
      env: this.env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.activeChild = child

    return new Promise((resolve, reject) => {
      let stdout = ''
      let stderr = ''
      let stdoutBytes = 0
      let stderrBytes = 0
      let lineBuffer = ''
      let responseText = ''
      let streamedText = ''
      let assistantText = ''
      let finalEvent: JsonRecord | undefined
      let finalUsage: ClaudeCliUsage | undefined
      let finalSessionId: string | undefined
      let finalStructuredOutput: JsonRecord | undefined
      let observedTurns = 0
      let toolCalls = 0
      let eventCount = 0
      const eventTypes: Record<string, number> = {}
      let settled = false
      let aborting = false
      let processError: Error | undefined
      let killTimer: ReturnType<typeof setTimeout> | undefined

      const cleanup = (): void => {
        if (killTimer !== undefined) clearTimeout(killTimer)
        input.signal?.removeEventListener('abort', onAbort)
        if (this.activeChild === child) this.activeChild = undefined
      }
      const finish = (apply: () => void): void => {
        if (settled) return
        settled = true
        cleanup()
        apply()
      }
      const stopChild = (): void => {
        try { child.kill('SIGTERM') } catch { /* process may already be gone */ }
        killTimer = setTimeout(() => {
          try { child.kill('SIGKILL') } catch { /* process may already be gone */ }
        }, this.shutdownTimeoutMs)
      }
      const onAbort = (): void => {
        if (settled || aborting) return
        aborting = true
        stopChild()
      }
      const parseLine = (line: string): void => {
        if (!line.trim()) return
        let parsed: unknown
        try {
          parsed = JSON.parse(line) as unknown
        } catch {
          // stream-json should be JSONL; preserve malformed output in stderr-like
          // diagnostics rather than treating it as a valid model message.
          stderr += line
          stderrBytes += Buffer.byteLength(line, 'utf8')
          return
        }
        if (!isRecord(parsed) || typeof parsed.type !== 'string') return
        eventCount += 1
        increment(eventTypes, parsed.type)
        toolCalls += countToolCalls(parsed)
        const delta = eventTextDelta(parsed)
        if (delta) {
          streamedText += delta
          input.onEvent?.({ type: 'text_delta', text: delta })
        }
        if (parsed.type === 'assistant') assistantText += extractText(parsed.message ?? parsed)
        if (parsed.type === 'result') {
          finalEvent = parsed
          finalUsage = eventUsage(parsed)
          finalSessionId = sessionId(parsed)
          finalStructuredOutput = structuredOutput(parsed)
          observedTurns = modelTurns(parsed) ?? observedTurns
        }
      }
      const collectStdout = (chunk: unknown): void => {
        const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
        stdout += text
        stdoutBytes += Buffer.byteLength(text, 'utf8')
        lineBuffer += text
        const lines = lineBuffer.split(/\r?\n/)
        lineBuffer = lines.pop() ?? ''
        for (const line of lines) parseLine(line)
      }
      const collectStderr = (chunk: unknown): void => {
        const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
        stderr += text
        stderrBytes += Buffer.byteLength(text, 'utf8')
      }
      const onError = (error: Error): void => {
        processError = error
      }
      const onClose = (code: number | null, signal: NodeJS.Signals | null): void => {
        if (lineBuffer.trim()) parseLine(lineBuffer)
        finish(() => {
          if (aborting || input.signal?.aborted) {
            reject(new ClaudeCliTransportCancelledError())
            return
          }
          if (processError) {
            reject(new ClaudeCliTransportError(processError.message))
            return
          }
          if (code !== 0) {
            reject(new ClaudeCliTransportError(errorText(stderr, code, signal, finalEvent)))
            return
          }
          const finalStopReason = finalEvent ? stopReason(finalEvent) : undefined
          if (!finalEvent || !finalStopReason) {
            reject(new ClaudeCliTransportError('Claude Code CLI terminou sem mensagem result/stop_reason.'))
            return
          }
          if (expectedSessionId && finalSessionId && finalSessionId !== expectedSessionId) {
            reject(new ClaudeCliTransportError('Claude Code CLI retornou uma sessão diferente da sessão retomada.'))
            return
          }
          if (this.sessionMode === 'resume' && !finalSessionId && !expectedSessionId) {
            reject(new ClaudeCliTransportError('Claude Code CLI terminou sem session_id para a sessão persistente.'))
            return
          }
          responseText = typeof finalEvent.result === 'string'
            ? finalEvent.result
            : streamedText || assistantText
          observedTurns = observedTurns || (eventTypes.assistant ?? 0)
          const usage = finalUsage ?? normalizeUsage(undefined)
          const reportedCostUsd = numberValue(finalEvent.total_cost_usd) ?? numberValue(finalEvent.totalCostUsd)
          input.onEvent?.({
            type: 'result',
            stopReason: finalStopReason,
            usage,
            sessionAction,
            ...(reportedCostUsd === undefined ? {} : { reportedCostUsd }),
          })
          resolve({
            text: responseText,
            stopReason: finalStopReason,
            ...(finalSessionId || expectedSessionId ? { sessionId: finalSessionId ?? expectedSessionId } : {}),
            sessionAction,
            ...(reportedCostUsd === undefined ? {} : { reportedCostUsd }),
            usage,
            modelTurns: observedTurns,
            toolCalls,
            eventCount,
            eventTypes,
            ...(finalStructuredOutput ? { structuredOutput: finalStructuredOutput } : {}),
            promptChars: prompt.length,
            promptBytes: Buffer.byteLength(prompt, 'utf8'),
            manualHistoryBytes: sessionAction === 'resume' ? 0 : historyBytes(input.history ?? []),
            stdoutBytes,
            stderrBytes,
            durationMs: Math.max(0, Date.now() - startedAt),
            exitCode: code,
            exitSignal: signal,
          })
        })
      }

      child.stdout.on('data', collectStdout)
      child.stderr.on('data', collectStderr)
      child.once('error', onError)
      child.once('close', onClose)
      input.signal?.addEventListener('abort', onAbort, { once: true })
      if (input.signal?.aborted) onAbort()
    })
  }

  private commitSession(result: ClaudeCliTransportResult): void {
    if (this.sessionMode === 'resume' && result.sessionId) this.currentSessionId = result.sessionId
  }

  async close(): Promise<void> {
    this.closed = true
    const child = this.activeChild
    if (!child) return
    try { child.kill('SIGTERM') } catch { /* process may already be gone */ }
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL') } catch { /* process may already be gone */ }
        resolve()
      }, this.shutdownTimeoutMs)
      child.once('close', () => {
        clearTimeout(timer)
        resolve()
      })
    })
    if (this.activeChild === child) this.activeChild = undefined
  }

  private ensureOpen(): void {
    if (this.closed) throw new ClaudeCliTransportError('O transporte Claude Code CLI já foi encerrado.')
  }
}
