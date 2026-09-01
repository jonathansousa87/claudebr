import { isAbsolute } from 'node:path'

import {
  ClaudeCliTransport,
  type ClaudeCliHistoryMessage,
  type ClaudeCliJsonObject,
  type ClaudeCliRunInput,
  type ClaudeCliSessionAction,
  type ClaudeCliSessionMode,
  type ClaudeCliTransportEvent,
  type ClaudeCliTransportOptions,
  type ClaudeCliTransportResult,
  type ClaudeCliUsage,
} from './claude-cli-transport.js'
import {
  type PlatformAction,
  type PlatformActionExecutor,
  type PlatformActionResult,
  type PlatformActionSummary,
} from './platform-actions.js'
import { parseCommandArguments } from './acp/permission-policy.js'

const MAX_HISTORY_MESSAGES = 24
const MAX_HISTORY_MESSAGE_CHARS = 12_000
const MAX_HISTORY_CHARS = 80_000
const MAX_ACTION_RESULT_CHARS = 32_000
const DEFAULT_MAX_ACTION_TURNS = 12

/** The schema is the only action vocabulary exposed to the Claude model. */
export const CLAUDE_PLATFORM_ACTION_SCHEMA: ClaudeCliJsonObject = {
  type: 'object',
  properties: {
    type: { enum: ['action', 'final'] },
    summary: { type: 'string' },
    action: {
      type: 'object',
      properties: {
        kind: { enum: ['read_file', 'write_file', 'run_command'] },
        path: { type: 'string', minLength: 1 },
        content: { type: 'string' },
        command: {
          type: 'string',
          minLength: 1,
          description: 'nome do executável, sem shell; argumentos devem ficar em args',
        },
        args: { type: 'array', items: { type: 'string' }, description: 'argumentos argv, sem shell' },
        cwd: { type: 'string' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
  },
  required: ['type'],
  additionalProperties: false,
}

const CONTROLLED_CHAT_SYSTEM_PROMPT = [
  'Você é o modelo de raciocínio do Consenso.',
  'Você não possui tools, filesystem ou terminal próprios e não pode afirmar que executou uma ação.',
  'Responda diretamente à mensagem recebida, sem inventar operações que não foram executadas pela plataforma.',
].join(' ')

const CONTROLLED_ACTION_SYSTEM_PROMPT = [
  'Você é o modelo de raciocínio do Consenso.',
  'Você não possui tools, filesystem ou terminal próprios e não pode afirmar que executou uma ação.',
  'Quando precisar de evidência ou de uma operação, retorne uma proposta action no schema; a plataforma decidirá e executará.',
  'Quando o pedido exigir marcadores ou blocos de protocolo (por exemplo <plano-acordado>, PROVA: ou CONSENSO:), preserve-os literalmente dentro de summary; não os substitua por um resumo nem os omita.',
  'Retorne sempre exatamente um objeto final ou uma proposta action conforme o schema fornecido.',
].join(' ')

export type ClaudeCodeCliAdapterMode = 'chat' | 'implementer' | 'reviewer'

export type ClaudeCliTransportLike = Pick<ClaudeCliTransport, 'run' | 'close'>
export type PlatformActionExecutorLike = Pick<PlatformActionExecutor, 'execute'>

export type ClaudeCodeCliAdapterEvent =
  | { type: 'claude_delta'; delta: string }
  | { type: 'action_proposed'; action: PlatformActionSummary }
  | { type: 'action_result'; action: PlatformActionSummary; ok: boolean; summary: string }
  | { type: 'context'; turn: number; promptBytes: number; contextBytes: number }
  | { type: 'done'; stopReason: string; usage: ClaudeCliUsage }

export type ClaudeCodeCliAdapterRunInput = {
  prompt: string
  history?: readonly ClaudeCliHistoryMessage[]
  signal?: AbortSignal
  onEvent?: (event: ClaudeCodeCliAdapterEvent) => void
}

export type ClaudeCodeCliAdapterRunResult = {
  text: string
  stopReason: string
  sessionId?: string
  usage: ClaudeCliUsage
  usageByTurn: ClaudeCliUsage[]
  modelTurns: number
  toolCalls: number
  actionCount: number
  processCount: number
  promptBytesByTurn: number[]
  contextBytesByTurn: number[]
  stdoutBytes: number
  stderrBytes: number
  durationMs: number
  sessionActions: ClaudeCliSessionAction[]
  newSessions: number
  resumes: number
  resumeFallbacks: number
  resumeFallbackReason?: string
  reportedCostUsd?: number
}

export type ClaudeCodeCliAdapterOptions = {
  cwd: string
  model: string
  effort: string
  systemPrompt?: string
  command?: string
  env?: NodeJS.ProcessEnv
  mode?: ClaudeCodeCliAdapterMode
  /** Production uses the official persistent session lifecycle. */
  sessionMode?: ClaudeCliSessionMode
  /** Session id previously captured for this logical role scope. */
  initialSessionId?: string
  actionExecutor?: PlatformActionExecutorLike
  maxActionTurns?: number
  transportFactory?: (options: ClaudeCliTransportOptions) => ClaudeCliTransportLike
}

export class ClaudeCodeCliAdapterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ClaudeCodeCliAdapterError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function bounded(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit)}…` : value
}

function required(value: string, label: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new ClaudeCodeCliAdapterError(`${label} não pode ser vazio.`)
  return trimmed
}

function numberSum(values: readonly (number | 'NOT EXPOSED')[]): number | 'NOT EXPOSED' {
  if (values.some(value => value === 'NOT EXPOSED')) return 'NOT EXPOSED'
  return (values as readonly number[]).reduce((sum, value) => sum + value, 0)
}

function aggregateUsage(values: readonly ClaudeCliUsage[]): ClaudeCliUsage {
  if (!values.length) {
    return {
      inputTokens: 'NOT EXPOSED',
      outputTokens: 'NOT EXPOSED',
      cacheReadTokens: 'NOT EXPOSED',
      cacheWriteTokens: 'NOT EXPOSED',
      raw: 'NOT EXPOSED',
    }
  }
  return {
    inputTokens: numberSum(values.map(value => value.inputTokens)),
    outputTokens: numberSum(values.map(value => value.outputTokens)),
    cacheReadTokens: numberSum(values.map(value => value.cacheReadTokens)),
    cacheWriteTokens: numberSum(values.map(value => value.cacheWriteTokens)),
    raw: 'NOT EXPOSED',
  }
}

function boundedHistory(history: readonly ClaudeCliHistoryMessage[]): ClaudeCliHistoryMessage[] {
  const selected: ClaudeCliHistoryMessage[] = []
  let total = 0
  for (const message of [...history].reverse()) {
    if (!message.content.trim()) continue
    const content = bounded(message.content, MAX_HISTORY_MESSAGE_CHARS)
    const next = content.length + message.role.length + 8
    if (selected.length >= MAX_HISTORY_MESSAGES || total + next > MAX_HISTORY_CHARS) break
    selected.unshift({ role: message.role, content })
    total += next
  }
  return selected
}

function historyBytes(history: readonly ClaudeCliHistoryMessage[]): number {
  return history.reduce(
    (sum, message) => sum + Buffer.byteLength(message.role, 'utf8') + Buffer.byteLength(message.content, 'utf8'),
    0,
  )
}

function summaryOfAction(action: PlatformAction): PlatformActionSummary {
  if (action.kind === 'read_file') return { kind: action.kind, path: action.path }
  if (action.kind === 'write_file') {
    return {
      kind: action.kind,
      path: action.path,
      contentBytes: Buffer.byteLength(action.content, 'utf8'),
    }
  }
  return {
    kind: action.kind,
    command: action.command,
    ...(action.args ? { args: [...action.args] } : {}),
    ...(action.cwd ? { cwd: action.cwd } : {}),
  }
}

function decodeAction(value: unknown): PlatformAction | undefined {
  if (!isRecord(value) || typeof value.kind !== 'string') return undefined
  if (value.kind === 'read_file' && typeof value.path === 'string') return { kind: 'read_file', path: value.path }
  if (value.kind === 'write_file' && typeof value.path === 'string' && typeof value.content === 'string') {
    return { kind: 'write_file', path: value.path, content: value.content }
  }
  if (value.kind === 'run_command' && typeof value.command === 'string') {
    if (value.args !== undefined && (!Array.isArray(value.args) || value.args.some(item => typeof item !== 'string'))) return undefined
    if (value.cwd !== undefined && typeof value.cwd !== 'string') return undefined
    const commandParts = parseCommandArguments(value.command)
    if (!commandParts?.length) return undefined
    const suppliedArgs = value.args as string[] | undefined
    // Models occasionally emit the complete argv as `command: "npm test"`.
    // Accept that unambiguous form without ever invoking a shell; when args
    // are also present, keep the contract strict and require an executable
    // name in command plus the remaining argv in args.
    if (commandParts.length > 1 && suppliedArgs && suppliedArgs.length > 0) return undefined
    return {
      kind: 'run_command',
      command: commandParts[0]!,
      ...((commandParts.length > 1 || suppliedArgs?.length)
        ? { args: [...commandParts.slice(1), ...(suppliedArgs ?? [])] }
        : {}),
      ...(value.cwd ? { cwd: value.cwd } : {}),
    }
  }
  return undefined
}

type ClaudeDecision =
  | { type: 'action'; action: PlatformAction }
  | { type: 'final'; summary: string }

function decodeDecision(value: unknown): ClaudeDecision | undefined {
  if (!isRecord(value) || typeof value.type !== 'string') return undefined
  if (value.type === 'final' && typeof value.summary === 'string') return { type: 'final', summary: value.summary }
  if (value.type === 'action') {
    const action = decodeAction(value.action)
    if (action) return { type: 'action', action }
  }
  return undefined
}

function resultForModel(result: PlatformActionResult): string {
  if (!result.ok) {
    if (result.executed) {
      return [
        'status=failed',
        `kind=${result.kind}`,
        `exitCode=${result.exitCode ?? 'unknown'}`,
        `reason=${bounded(result.reason, 2_000)}`,
        `stdout=${bounded(result.stdout ?? '', MAX_ACTION_RESULT_CHARS)}`,
        `stderr=${bounded(result.stderr ?? '', MAX_ACTION_RESULT_CHARS)}`,
      ].join('\n')
    }
    return `status=denied\nreason=${bounded(result.reason, 2_000)}`
  }
  if (result.kind === 'read_file') {
    return `status=ok\nkind=read_file\npath=${result.canonicalPath}\ncontent:\n${bounded(result.content, MAX_ACTION_RESULT_CHARS)}`
  }
  if (result.kind === 'write_file') return `status=ok\nkind=write_file\nbytes=${result.bytesWritten}\npath=${result.canonicalPath}`
  return [
    'status=ok',
    `kind=run_command`,
    `exitCode=${result.exitCode}`,
    `stdout=${bounded(result.stdout, MAX_ACTION_RESULT_CHARS)}`,
    `stderr=${bounded(result.stderr, MAX_ACTION_RESULT_CHARS)}`,
  ].join('\n')
}

function resultSummary(result: PlatformActionResult): string {
  if (!result.ok) return result.executed
    ? `comando falhou (exitCode=${result.exitCode ?? 'unknown'})`
    : `negada: ${bounded(result.reason, 2_000)}`
  if (result.kind === 'read_file') return `leitura concluída (${Buffer.byteLength(result.content, 'utf8')} bytes)`
  if (result.kind === 'write_file') return `escrita concluída (${result.bytesWritten} bytes)`
  return `comando concluído (exitCode=${result.exitCode}, stdout=${Buffer.byteLength(result.stdout, 'utf8')} bytes)`
}

function appendActionContext(
  history: readonly ClaudeCliHistoryMessage[],
  action: PlatformAction,
  result: PlatformActionResult,
): ClaudeCliHistoryMessage[] {
  const summary = summaryOfAction(action)
  const actionDescription = JSON.stringify(summary)
  return boundedHistory([
    ...history,
    { role: 'assistant', content: `PROPOSTA DE AÇÃO DA CLAUDE (a plataforma controla a execução): ${actionDescription}` },
    { role: 'user', content: `RESULTADO DA PLATAFORMA:\n${resultForModel(result)}` },
  ])
}

function actionContinuationPrompt(result: PlatformActionResult): string {
  return [
    'RESULTADO DA AÇÃO DA PLATAFORMA PARA A PROPOSTA ANTERIOR:',
    resultForModel(result),
    '',
    'Continue o raciocínio e retorne a próxima ação ou o objeto final.',
  ].join('\n')
}

function transportRunInput(
  prompt: string,
  history: readonly ClaudeCliHistoryMessage[],
  signal: AbortSignal | undefined,
  onEvent: (event: ClaudeCliTransportEvent) => void,
): ClaudeCliRunInput {
  return { prompt, history, ...(signal ? { signal } : {}), onEvent }
}

export class ClaudeCodeCliAdapter {
  private readonly cwd: string
  private model: string
  private effort: string
  private readonly systemPrompt: string
  private readonly command: string | undefined
  private readonly env: NodeJS.ProcessEnv | undefined
  private readonly mode: ClaudeCodeCliAdapterMode
  private readonly sessionMode: ClaudeCliSessionMode
  private readonly actionExecutor: PlatformActionExecutorLike | undefined
  private readonly maxActionTurns: number
  private readonly transportFactory: (options: ClaudeCliTransportOptions) => ClaudeCliTransportLike
  private transport: ClaudeCliTransportLike | undefined
  private currentSessionId: string | undefined
  private closed = false
  private running = false

  constructor(options: ClaudeCodeCliAdapterOptions) {
    if (!isAbsolute(options.cwd)) throw new ClaudeCodeCliAdapterError('O cwd do Claude Code CLI precisa ser absoluto.')
    this.cwd = options.cwd
    this.model = required(options.model, 'O modelo')
    this.effort = required(options.effort, 'O esforço')
    this.command = options.command
    this.env = options.env
    this.mode = options.mode ?? 'chat'
    this.sessionMode = options.sessionMode ?? 'resume'
    this.currentSessionId = options.initialSessionId
    this.actionExecutor = options.actionExecutor
    this.systemPrompt = [
      this.actionExecutor ? CONTROLLED_ACTION_SYSTEM_PROMPT : CONTROLLED_CHAT_SYSTEM_PROMPT,
      options.systemPrompt?.trim(),
    ].filter(Boolean).join('\n\n')
    this.maxActionTurns = options.maxActionTurns ?? DEFAULT_MAX_ACTION_TURNS
    if (!Number.isInteger(this.maxActionTurns) || this.maxActionTurns < 0) {
      throw new ClaudeCodeCliAdapterError('O limite de ações do Claude Code CLI é inválido.')
    }
    this.transportFactory = options.transportFactory ?? (transportOptions => new ClaudeCliTransport(transportOptions))
  }

  get sessionId(): string | undefined {
    return this.currentSessionId
  }

  async setModel(model: string): Promise<void> {
    this.model = required(model, 'O modelo')
    await this.resetTransport()
  }

  async setEffort(effort: string): Promise<void> {
    this.effort = required(effort, 'O esforço')
    await this.resetTransport()
  }

  async start(): Promise<void> {
    this.ensureOpen()
    this.ensureTransport()
  }

  async run(input: ClaudeCodeCliAdapterRunInput): Promise<ClaudeCodeCliAdapterRunResult> {
    this.ensureOpen()
    if (!input.prompt.trim()) throw new ClaudeCodeCliAdapterError('O prompt do Claude Code CLI não pode ser vazio.')
    if (input.signal?.aborted) throw new ClaudeCodeCliAdapterError('Turno do Claude Code CLI cancelado.')
    if (this.running) throw new ClaudeCodeCliAdapterError('O adapter do Claude Code CLI já está executando um turno.')
    this.running = true
    try {
      const transport = this.ensureTransport()
      let history = boundedHistory(input.history ?? [])
      let prompt = input.prompt
      const usageByTurn: ClaudeCliUsage[] = []
      const promptBytesByTurn: number[] = []
      const contextBytesByTurn: number[] = []
      let modelTurns = 0
      let toolCalls = 0
      let actionCount = 0
      let processCount = 0
      let stdoutBytes = 0
      let stderrBytes = 0
      let durationMs = 0
      const sessionActions: ClaudeCliSessionAction[] = []
      let newSessions = 0
      let resumes = 0
      let resumeFallbacks = 0
      let resumeFallbackReason: string | undefined
      let reportedCostUsd = 0
      let reportedCostSeen = false
      for (let turn = 0; turn <= this.maxActionTurns; turn += 1) {
        if (input.signal?.aborted) throw new ClaudeCodeCliAdapterError('Turno do Claude Code CLI cancelado.')
        const contextBytes = this.sessionMode === 'resume' && this.currentSessionId
          ? 0
          : historyBytes(history)
        const result = await transport.run(transportRunInput(
          prompt,
          history,
          input.signal,
          event => {
            if (event.type === 'text_delta') input.onEvent?.({ type: 'claude_delta', delta: event.text })
          },
        ))
        processCount += 1
        usageByTurn.push(result.usage)
        promptBytesByTurn.push(result.promptBytes)
        const sentContextBytes = result.manualHistoryBytes ?? contextBytes
        contextBytesByTurn.push(sentContextBytes)
        modelTurns += result.modelTurns
        toolCalls += result.toolCalls
        stdoutBytes += result.stdoutBytes
        stderrBytes += result.stderrBytes
        durationMs += result.durationMs ?? 0
        const sessionAction = result.sessionAction ?? (this.sessionMode === 'resume' ? 'new' : 'stateless')
        sessionActions.push(sessionAction)
        if (sessionAction === 'new') newSessions += 1
        if (sessionAction === 'resume') resumes += 1
        if (sessionAction === 'resume_fallback') resumeFallbacks += 1
        if (result.resumeFallbackReason) resumeFallbackReason = result.resumeFallbackReason
        if (result.reportedCostUsd !== undefined) {
          reportedCostUsd += result.reportedCostUsd
          reportedCostSeen = true
        }
        if (result.sessionId) this.currentSessionId = result.sessionId
        input.onEvent?.({ type: 'context', turn: turn + 1, promptBytes: result.promptBytes, contextBytes: sentContextBytes })

        const decision = decodeDecision(result.structuredOutput)
        if (!decision) return this.finish(result, result.text, usageByTurn, modelTurns, toolCalls, actionCount, processCount, promptBytesByTurn, contextBytesByTurn, stdoutBytes, stderrBytes, input, durationMs, sessionActions, newSessions, resumes, resumeFallbacks, resumeFallbackReason, reportedCostSeen ? reportedCostUsd : undefined)
        if (decision.type === 'final') {
          return this.finish(result, decision.summary || result.text, usageByTurn, modelTurns, toolCalls, actionCount, processCount, promptBytesByTurn, contextBytesByTurn, stdoutBytes, stderrBytes, input, durationMs, sessionActions, newSessions, resumes, resumeFallbacks, resumeFallbackReason, reportedCostSeen ? reportedCostUsd : undefined)
        }
        if (actionCount >= this.maxActionTurns) {
          throw new ClaudeCodeCliAdapterError('O loop de ações do Claude Code CLI atingiu o limite antes de uma decisão final.')
        }

        const summary = summaryOfAction(decision.action)
        input.onEvent?.({ type: 'action_proposed', action: summary })
        const actionResult: PlatformActionResult = this.actionExecutor
          ? await this.actionExecutor.execute(decision.action, { signal: input.signal })
          : { ok: false, kind: decision.action.kind, reason: `ações indisponíveis no modo ${this.mode}`, canonicalPaths: [] }
        actionCount += 1
        input.onEvent?.({ type: 'action_result', action: summary, ok: actionResult.ok, summary: resultSummary(actionResult) })
        history = appendActionContext(history, decision.action, actionResult)
        prompt = this.sessionMode === 'resume' && this.currentSessionId
          ? actionContinuationPrompt(actionResult)
          : 'A plataforma processou a proposta acima. Continue o raciocínio e retorne a próxima ação ou o objeto final.'
      }

      throw new ClaudeCodeCliAdapterError('O loop de ações do Claude Code CLI terminou sem decisão final.')
    } finally {
      this.running = false
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    await this.transport?.close()
    this.transport = undefined
  }

  private finish(
    result: ClaudeCliTransportResult,
    text: string,
    usageByTurn: ClaudeCliUsage[],
    modelTurns: number,
    toolCalls: number,
    actionCount: number,
    processCount: number,
    promptBytesByTurn: number[],
    contextBytesByTurn: number[],
    stdoutBytes: number,
    stderrBytes: number,
    input: ClaudeCodeCliAdapterRunInput,
    durationMs: number,
    sessionActions: ClaudeCliSessionAction[],
    newSessions: number,
    resumes: number,
    resumeFallbacks: number,
    resumeFallbackReason: string | undefined,
    reportedCostUsd: number | undefined,
  ): ClaudeCodeCliAdapterRunResult {
    const usage = aggregateUsage(usageByTurn)
    input.onEvent?.({ type: 'done', stopReason: result.stopReason, usage })
    return {
      text,
      stopReason: result.stopReason,
      ...(this.currentSessionId ? { sessionId: this.currentSessionId } : {}),
      usage,
      usageByTurn: [...usageByTurn],
      modelTurns,
      toolCalls,
      actionCount,
      processCount,
      promptBytesByTurn: [...promptBytesByTurn],
      contextBytesByTurn: [...contextBytesByTurn],
      stdoutBytes,
      stderrBytes,
      durationMs,
      sessionActions: [...sessionActions],
      newSessions,
      resumes,
      resumeFallbacks,
      ...(resumeFallbackReason ? { resumeFallbackReason } : {}),
      ...(reportedCostUsd === undefined ? {} : { reportedCostUsd }),
    }
  }

  private ensureTransport(): ClaudeCliTransportLike {
    if (this.transport) return this.transport
    this.ensureOpen()
    const options: ClaudeCliTransportOptions = {
      cwd: this.cwd,
      model: this.model,
      effort: this.effort,
      systemPrompt: this.systemPrompt,
      sessionMode: this.sessionMode,
      ...(this.currentSessionId ? { initialSessionId: this.currentSessionId } : {}),
      ...(this.actionExecutor ? { outputSchema: CLAUDE_PLATFORM_ACTION_SCHEMA } : {}),
      ...(this.command === undefined ? {} : { command: this.command }),
      ...(this.env === undefined ? {} : { env: this.env }),
    }
    this.transport = this.transportFactory(options)
    return this.transport
  }

  private async resetTransport(): Promise<void> {
    await this.transport?.close()
    this.transport = undefined
    this.currentSessionId = undefined
  }

  private ensureOpen(): void {
    if (this.closed) throw new ClaudeCodeCliAdapterError('O adapter do Claude Code CLI já foi encerrado.')
  }
}
