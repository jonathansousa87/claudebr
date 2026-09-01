import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ProviderId } from './role-models.js'

export const CONVERSATION_VERSION = 1
const DEFAULT_HANDOFF_BUDGET = 24_000
const MIN_DELTA_BUDGET = 500
const MAX_CHANGED_FILES = 40
const MAX_TOOL_RESULT_CHARS = 1_800
/** The same room the implementer's own prompt gives a plan. */
const MAX_SETTLED_PLAN_CHARS = 8_000
const SETTLED_PLAN_TYPES = new Set(['consensus_plan', 'consensus_draft'])
const OMISSION_MARKER = '[…trecho anterior omitido por limite de tamanho]'

export type TechnicalLeg = {
  providerId: ProviderId
  modelId?: string
  resolvedModel?: string
  sessionId?: string
  createdAt: number
  lastUsedAt: number
  syncedThroughSeq: number
}

export type ConversationRecord = {
  version: number
  conversationId: string
  /** Canonical project root explicitly associated with this conversation. */
  projectRoot?: string
  activeProviderId?: ProviderId
  activeModelId?: string
  codexThreadId?: string
  createdAt: number
  updatedAt: number
}

export type WorkflowEventInput = {
  payload: Record<string, unknown>
  /** Internal events feed the handoff only; visible ones also feed the browser. */
  visible?: boolean
  /** Plain text kept beside the rendered HTML, so a handoff never has to un-render. */
  text?: string
}

export type WorkflowEvent = {
  seq: number
  visible: boolean
  payload: Record<string, unknown>
  text?: string
  createdAt: number
}

export const CONTEXT_ENTRY_CHARS = 300
export const MAX_LIVE_CONTEXT_ENTRIES = 40
export const CONTEXT_ENTRY_KINDS = [
  'invariant',
  'decision',
  'refuted',
  'next-step',
  'frozen',
] as const

export type ContextEntryKind = (typeof CONTEXT_ENTRY_KINDS)[number]

export type ContextEntry = {
  id: string
  conversationId: string
  kind: ContextEntryKind
  text: string
  createdAt: number
  fromSeq: number
  throughSeq: number
  supersededBy?: string
}

export type ContextEntryInput = {
  /** Stable across retries; omitted inputs receive a deterministic id. */
  id?: string
  kind: ContextEntryKind
  text: string
  createdAt?: number
  fromSeq: number
  throughSeq: number
  /** Retire this entry when the new one is written. */
  supersedesId?: string
}

export type ContextEntryDraft = Pick<ContextEntryInput, 'kind' | 'text'>

export const TASK_TELEMETRY_MODES = ['chat', 'consensus'] as const
export type TaskTelemetryMode = (typeof TASK_TELEMETRY_MODES)[number]

export const TASK_TELEMETRY_OUTCOMES = [
  'reached',
  'impasse',
  'chat',
  'planned',
  'failure',
  'cancelled',
] as const
export type TaskTelemetryOutcome = (typeof TASK_TELEMETRY_OUTCOMES)[number]

/** One accepted user turn, including terminal turns with no priced rounds. */
export type TaskTelemetry = {
  turnId: string
  conversationId: string
  mode: TaskTelemetryMode
  estimatedCostUsd: number | null
  unpricedRounds: number
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  wallMs: number
  rounds: number
  outcome: TaskTelemetryOutcome
}

export type ConversationState = {
  record: ConversationRecord
  legs: TechnicalLeg[]
  events: WorkflowEvent[]
}

export type ConversationSummary = {
  conversationId: string
  projectRoot?: string
  activeProviderId?: ProviderId
  activeModelId?: string
  updatedAt: number
  createdAt: number
  primarySessionId?: string
  title?: string
}

export type TransferCommit = {
  conversationId: string
  leg: TechnicalLeg
  activeProviderId: ProviderId
  activeModelId?: string
  events: WorkflowEventInput[]
}

export type WorkflowSessionStore = {
  loadConversation(conversationId: string): Promise<ConversationState | undefined>
  saveConversation(record: ConversationRecord): Promise<void>
  saveLeg(conversationId: string, leg: TechnicalLeg): Promise<void>
  appendEvents(conversationId: string, events: WorkflowEventInput[]): Promise<WorkflowEvent[]>
  appendContextEntries(conversationId: string, entries: ContextEntryInput[]): Promise<ContextEntry[]>
  listContextEntries(conversationId: string): Promise<ContextEntry[]>
  /** Returns true only when this turn id was written for the first time. */
  saveTaskTelemetry(entry: TaskTelemetry): Promise<boolean>
  listTaskTelemetry(conversationId: string): Promise<TaskTelemetry[]>
  findConversationBySessionId(sessionId: string): Promise<string | undefined>
  listConversations(limit: number): Promise<ConversationSummary[]>
  /** Associates an existing conversation with a project after confirmation. */
  setProjectRoot(conversationId: string, projectRoot: string): Promise<void>
  commitTransfer(commit: TransferCommit): Promise<void>
  /** Removes the conversation and everything hanging off it. A no-op when absent. */
  deleteConversation(conversationId: string): Promise<void>
  importConversation(state: ConversationState): Promise<void>
  close(): void
}

export function newConversationRecord(
  conversationId: string,
  now: number,
  projectRoot?: string,
): ConversationRecord {
  return {
    version: CONVERSATION_VERSION,
    conversationId,
    ...(projectRoot ? { projectRoot } : {}),
    createdAt: now,
    updatedAt: now,
  }
}

// ---------------------------------------------------------------------------
// Acceptance marker
// ---------------------------------------------------------------------------

/**
 * A round only proves it absorbed the handoff when it both concluded and
 * generated something. Two conditions, and nothing else counts.
 *
 * *Concluded* means a terminal result whose ending the server itself planned:
 * a success, or a round stopped by the very limits this server set. A policy
 * cap is a planned ending — the model consumed the context and its text is
 * kept, so resending the same span would only spend the quota twice. Every
 * other ending (cancellation, abort, transport, authentication, executor
 * failure) arrives as a result nobody asked for and must not move the cursor.
 *
 * *Generated* means output tokens. A streaming assistant message is explicitly
 * not enough: a round that produced tokens and was then aborted would settle a
 * span that nothing ever received in full. Losing a handoff is permanent;
 * resending one merely duplicates context.
 */
const PLANNED_ENDINGS = new Set(['success', 'error_max_turns', 'error_max_budget_usd'])

export function acceptedHandoff(message: SDKMessage): boolean {
  if (message.type !== 'result' || !PLANNED_ENDINGS.has(message.subtype)) return false
  return message.usage.output_tokens > 0
}

// ---------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------

const SECRET_ASSIGNMENT =
  /\b([A-Za-z_][A-Za-z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD|AUTH|CREDENTIAL)[A-Za-z0-9_]*)\s*[:=]\s*"?([^\s"',]{6,})"?/gi
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi
const API_KEY_SHAPE = /\bsk-[A-Za-z0-9_-]{8,}/g
const URL_SHAPE = /\bhttps?:\/\/[^\s)'"`]+/gi
const SENSITIVE_PATH =
  /(^|[\\/])\.env(\.|$)|\.credentials\.json$|(^|[\\/])\.claude(br)?([\\/].*)?[\\/]settings(\.local)?\.json$|(^|[\\/])credentials?([\\/]|$)|id_rsa|\.pem$/i

/**
 * A handoff discloses content to a provider that did not originate it, so this
 * runs before persisting and before rendering. Suppressing sensitive reads is
 * the structural defence; this is defence in depth.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(SECRET_ASSIGNMENT, (_match, name: string) => `${name}=[credencial removida]`)
    .replace(BEARER, 'Bearer [credencial removida]')
    .replace(API_KEY_SHAPE, '[credencial removida]')
    .replace(URL_SHAPE, '[endpoint privado removido]')
}

export function isSensitivePath(path: string): boolean {
  return SENSITIVE_PATH.test(path)
}

function toolInputPath(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const record = input as Record<string, unknown>
  for (const key of ['file_path', 'path', 'notebook_path', 'filePath']) {
    const value = record[key]
    if (typeof value === 'string' && value) return value
  }
  const command = record.command
  return typeof command === 'string' ? command : undefined
}

/** Bounded, redacted, and fully suppressed when the tool touched a secret file. */
export function toolResultSummary(input: {
  toolName: string
  input: unknown
  result: string
}): string {
  const path = toolInputPath(input.input)
  if (path && isSensitivePath(path)) {
    return `${input.toolName}: resultado suprimido por envolver um arquivo sensível.`
  }
  const body = clampText(redactSecrets(input.result.trim()), MAX_TOOL_RESULT_CHARS)
  return `${input.toolName}: ${body}`
}

// ---------------------------------------------------------------------------
// Clamping
// ---------------------------------------------------------------------------

/** Cuts on a line boundary, never leaving a fenced block open. */
export function clampText(text: string, max: number): string {
  if (text.length <= max) return text
  const lines = text.split('\n')
  const kept: string[] = []
  let size = 0
  for (const line of lines) {
    const next = size + line.length + (kept.length ? 1 : 0)
    if (next > max) break
    kept.push(line)
    size = next
  }
  if (!kept.length) kept.push(text.slice(0, Math.max(max, 0)))
  const openFences = kept.filter(line => line.trimStart().startsWith('```')).length
  if (openFences % 2 === 1) kept.push('```')
  kept.push(OMISSION_MARKER)
  return kept.join('\n')
}

function contextText(text: string): string {
  const sanitized = redactSecrets(text.trim())
  if (!sanitized) throw new Error('Uma entrada de contexto precisa de texto.')
  if (sanitized.length <= CONTEXT_ENTRY_CHARS) return sanitized
  const marker = ' […]'
  return `${sanitized.slice(0, CONTEXT_ENTRY_CHARS - marker.length).trimEnd()}${marker}`
}

function contextId(
  conversationId: string,
  input: { kind: ContextEntryKind; text: string; fromSeq: number; throughSeq: number; supersedesId?: string },
): string {
  const digest = createHash('sha256')
    .update(JSON.stringify({ conversationId, ...input }))
    .digest('hex')
  return `context-${digest.slice(0, 32)}`
}

function normalizeContextEntry(conversationId: string, input: ContextEntryInput): ContextEntry {
  if (!(CONTEXT_ENTRY_KINDS as readonly string[]).includes(input.kind)) {
    throw new Error('Tipo de entrada de contexto inválido.')
  }
  const text = contextText(input.text)
  const fromSeq = input.fromSeq
  const throughSeq = input.throughSeq
  if (!Number.isInteger(fromSeq) || fromSeq < 0 || !Number.isInteger(throughSeq) || throughSeq < fromSeq) {
    throw new Error('A cobertura da entrada de contexto precisa ser uma sequência válida.')
  }
  const createdAt = input.createdAt ?? Date.now()
  if (!Number.isFinite(createdAt) || createdAt < 0) {
    throw new Error('A data da entrada de contexto precisa ser válida.')
  }
  const id = input.id?.trim() || contextId(conversationId, {
    kind: input.kind,
    text,
    fromSeq,
    throughSeq,
    ...(input.supersedesId ? { supersedesId: input.supersedesId } : {}),
  })
  return {
    id,
    conversationId,
    kind: input.kind,
    text,
    createdAt,
    fromSeq,
    throughSeq,
  }
}

function telemetryNumber(value: number | null, label: string): number | null {
  if (value === null) return null
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label} precisa ser um número não negativo.`)
  return value
}

function normalizeTaskTelemetry(entry: TaskTelemetry): TaskTelemetry {
  if (!entry.turnId.trim()) throw new Error('A telemetria precisa de um id de turno.')
  if (!entry.conversationId.trim()) throw new Error('A telemetria precisa de uma conversa.')
  // `planning` é o modo removido: sessões antigas gravaram esse valor antes de
  // o Consenso absorver o Planejamento, e o histórico continua legível.
  const mode = entry.mode === ('planning' as TaskTelemetryMode) ? 'consensus' : entry.mode
  if (!(TASK_TELEMETRY_MODES as readonly string[]).includes(mode)) {
    throw new Error('Modo de telemetria inválido.')
  }
  if (!(TASK_TELEMETRY_OUTCOMES as readonly string[]).includes(entry.outcome)) {
    throw new Error('Desfecho de telemetria inválido.')
  }
  if (!Number.isInteger(entry.unpricedRounds) || entry.unpricedRounds < 0) {
    throw new Error('Rodadas sem preço precisam ser um inteiro não negativo.')
  }
  if (!Number.isInteger(entry.rounds) || entry.rounds < 0) {
    throw new Error('Rodadas precisam ser um inteiro não negativo.')
  }
  if (!Number.isInteger(entry.wallMs) || entry.wallMs < 0) {
    throw new Error('A duração da telemetria precisa ser um inteiro não negativo.')
  }
  return {
    ...entry,
    mode,
    estimatedCostUsd: telemetryNumber(entry.estimatedCostUsd, 'O custo estimado'),
    inputTokens: telemetryNumber(entry.inputTokens, 'Os tokens de entrada'),
    outputTokens: telemetryNumber(entry.outputTokens, 'Os tokens de saída'),
    cacheReadTokens: telemetryNumber(entry.cacheReadTokens, 'Os tokens de cache'),
  }
}

function retireContextEntries(
  entries: ContextEntry[],
  current: ContextEntry,
  supersedesId?: string,
): string[] {
  const changed = new Set<string>()
  const retire = (entry: ContextEntry): void => {
    if (entry.id === current.id || entry.supersededBy) return
    entry.supersededBy = current.id
    changed.add(entry.id)
  }

  if (supersedesId) {
    const explicit = entries.find(entry => entry.id === supersedesId)
    if (explicit) retire(explicit)
  }
  // A new decision replaces the previous live decision. Other kinds may
  // coexist because they describe different dimensions of the project state.
  if (current.kind === 'decision') {
    for (const entry of entries) {
      if (entry.kind === 'decision') retire(entry)
    }
  }

  while (entries.filter(entry => !entry.supersededBy).length > MAX_LIVE_CONTEXT_ENTRIES) {
    const oldest = entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => !entry.supersededBy && entry.id !== current.id)
      .sort((left, right) => left.entry.createdAt - right.entry.createdAt || left.index - right.index)[0]
      ?.entry
    if (!oldest) break
    retire(oldest)
  }
  return [...changed]
}

// ---------------------------------------------------------------------------
// Handoff
// ---------------------------------------------------------------------------

export type HandoffParticipant = {
  providerLabel: string
  modelLabel: string
}

export type HandoffInput = {
  /** Every event of the conversation, ordered by seq. */
  events: WorkflowEvent[]
  /** Curated entries may replace the raw delta when their ranges cover it. */
  contextEntries?: ContextEntry[]
  /** The target leg's cursor. */
  sinceSeq: number
  /** Last seq to transfer, inclusive. Callers pass `currentUserSeq - 1`. */
  throughSeq: number
  from: HandoffParticipant
  to: HandoffParticipant
  budget?: number
}

function coveredContextEntries(input: HandoffInput): ContextEntry[] {
  const firstSeq = input.sinceSeq + 1
  if (firstSeq > input.throughSeq) return []
  const candidates = (input.contextEntries ?? [])
    .filter(entry =>
      !entry.supersededBy &&
      entry.fromSeq <= input.throughSeq &&
      entry.throughSeq >= firstSeq &&
      entry.throughSeq <= input.throughSeq,
    )
    .sort((left, right) => left.fromSeq - right.fromSeq || left.createdAt - right.createdAt)
  let nextSeq = firstSeq
  for (const entry of candidates) {
    if (entry.fromSeq > nextSeq) continue
    nextSeq = Math.max(nextSeq, entry.throughSeq + 1)
    if (nextSeq > input.throughSeq) break
  }
  return nextSeq > input.throughSeq ? candidates : []
}

function eventText(event: WorkflowEvent): string {
  if (typeof event.text === 'string' && event.text.trim()) return event.text.trim()
  const payload = event.payload
  const text = payload.text
  if (typeof text === 'string' && text.trim()) return text.trim()
  // The agreed plan keeps its text in `plan`, so it read as empty here and was
  // dropped from every handoff in silence — the one artefact the debate exists
  // to produce, crossing only by accident inside whichever assistant message
  // happened to quote the block.
  const plan = payload.plan
  if (typeof plan === 'string' && plan.trim()) return plan.trim()
  const html = payload.html
  if (typeof html === 'string') return htmlToText(html)
  return ''
}

function eventRole(event: WorkflowEvent): string {
  const type = event.payload.type
  if (type === 'user') return 'Usuário'
  if (type === 'assistant') return 'Assistente'
  if (type === 'codex_message') return 'Codex'
  if (type === 'activity') return 'Ferramenta'
  if (type === 'tool_result') return 'Resultado'
  if (type === 'consensus_plan') return 'Plano acordado'
  if (type === 'consensus_draft') return 'Rascunho sem consenso'
  return typeof type === 'string' ? type : 'Evento'
}

/** The unique index this store owns, and the only violation it may swallow. */
const DUPLICATE_ITEM = /UNIQUE constraint failed:.*workflow_events_item/i

/**
 * The identity an executor gave an event, when it gave one. Today that is the
 * Codex app-server's `item.id`, stable across the started and completed phases
 * of the same item — the only thing a redelivery can be recognised by.
 */
function itemIdentity(payload: Record<string, unknown>): string | undefined {
  const itemId = payload.itemId
  return typeof itemId === 'string' && itemId ? itemId : undefined
}

/**
 * Kept in the durable log, never handed to another session.
 *
 * A chain of thought is how a model reached a position, not the position. It is
 * also the bulkiest thing the log holds, and — being written last in every
 * round — it won the newest-first budget and pushed the conclusions it was
 * reasoning towards out of the transfer. The reader of a handoff needs what was
 * decided; the reasoning stays where it belongs, in the history the user reads.
 */
const NEVER_TRANSFERRED = new Set(['codex_reasoning'])

function transferable(event: WorkflowEvent): boolean {
  const type = event.payload.type
  return typeof type !== 'string' || !NEVER_TRANSFERRED.has(type)
}

function changedFiles(events: WorkflowEvent[]): string[] {
  const paths = new Set<string>()
  for (const event of events) {
    // A Codex file change carries every path of the item at once, so it cannot
    // borrow the single-path `diff` shape a Claude edit uses.
    for (const path of Array.isArray(event.payload.paths) ? event.payload.paths : []) {
      if (typeof path === 'string' && path) paths.add(path)
    }
    const diff = event.payload.diff
    if (!diff || typeof diff !== 'object') continue
    const path = (diff as { path?: unknown }).path
    if (typeof path === 'string' && path) paths.add(path)
  }
  return [...paths].slice(0, MAX_CHANGED_FILES)
}

function unavailableAttachments(events: WorkflowEvent[]): string[] {
  const names = new Set<string>()
  for (const event of events) {
    const attachments = event.payload.attachments
    if (!Array.isArray(attachments)) continue
    for (const attachment of attachments) {
      const name = (attachment as { name?: unknown } | null)?.name
      if (typeof name === 'string' && name) names.add(name)
    }
  }
  return [...names]
}

export function buildHandoff(input: HandoffInput): string {
  const budget = input.budget ?? DEFAULT_HANDOFF_BUDGET
  const upToNow = input.events.filter(event => event.seq <= input.throughSeq)
  const originalTask = upToNow.find(event => event.payload.type === 'user')
  // What the debate settled on, kept out of the delta and given reserved room.
  // The delta keeps the newest events, and a plan is among the oldest by
  // construction — agreed before any of the work it describes. Measured on two
  // real debates here: 87 of 147 events fell outside the budget, and 221 of
  // 281 across two chained tasks, the plan among them every time.
  const settled = upToNow.findLast(event => SETTLED_PLAN_TYPES.has(String(event.payload.type)))
  const delta = upToNow.filter(
    event => event.seq > input.sinceSeq && transferable(event) && event !== settled,
  )

  const head = [
    '=== CONTEXTO TRANSFERIDO DA CONVERSA ===',
    `Execução transferida: ${input.from.providerLabel} / ${input.from.modelLabel} → ` +
      `${input.to.providerLabel} / ${input.to.modelLabel}.`,
    'Esta é a mesma conversa lógica, continuada em outra sessão técnica. As permissões ' +
      'temporárias da sessão anterior não acompanham a transferência; valem as regras que o ' +
      'Claude Code restaurar para esta sessão.',
    '',
    '## Tarefa original',
    originalTask ? clampText(redactSecrets(eventText(originalTask)), 2_000) : '(não registrada)',
    '',
    ...(settled
      ? [
          `## ${eventRole(settled)}`,
          clampText(redactSecrets(eventText(settled)), MAX_SETTLED_PLAN_CHARS),
          '',
        ]
      : []),
  ].join('\n')

  const files = changedFiles(upToNow)
  const attachments = unavailableAttachments(upToNow)
  const tail = [
    '',
    '## Arquivos alterados até aqui',
    files.length ? files.map(path => `- ${path}`).join('\n') : '- (nenhum registrado)',
    ...(attachments.length
      ? [
          '',
          '## Anexos indisponíveis',
          `Estes anexos ficaram na sessão anterior e não podem ser lidos aqui: ` +
            `${attachments.join(', ')}. Peça ao usuário para reanexe-los se precisar deles.`,
        ]
      : []),
    '',
    '## Antes de continuar',
    'Reinspecione o estado real: rode `git diff`, releia o plano e os arquivos citados acima. ' +
      'Não confie apenas neste resumo; ele é parcial por construção.',
    '=== FIM DO CONTEXTO TRANSFERIDO ===',
  ].join('\n')

  const deltaBudget = Math.max(budget - head.length - tail.length, MIN_DELTA_BUDGET)
  const rendered: string[] = []
  let used = 0
  let omitted = 0
  // Newest first so the most relevant context survives the budget, then restored
  // to chronological order for the reader.
  for (let index = delta.length - 1; index >= 0; index -= 1) {
    const event = delta[index]
    if (!event) continue
    const text = eventText(event)
    if (!text) continue
    const block = `### ${eventRole(event)}\n${clampText(redactSecrets(text), 4_000)}`
    if (used + block.length > deltaBudget) {
      omitted = index + 1
      break
    }
    rendered.push(block)
    used += block.length + 2
  }
  rendered.reverse()

  const curated = coveredContextEntries(input)
  const body = curated.length
    ? [
        '## Contexto curado da conversa',
        ...curated.map(entry => `- [${entry.kind}] ${clampText(redactSecrets(entry.text), CONTEXT_ENTRY_CHARS)}`),
      ].join('\n')
    : [
        '## Mensagens e resultados desde a última sincronização',
        ...(omitted ? [`${OMISSION_MARKER} (${omitted} evento(s) mais antigo(s))`] : []),
        ...(rendered.length ? rendered : ['(nenhum evento novo)']),
      ].join('\n\n')

  const assembled = `${head}${body}${tail}`
  return assembled.length > budget ? `${clampText(assembled, budget - tail.length)}${tail}` : assembled
}

export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|pre|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// ---------------------------------------------------------------------------
// Legacy migration
// ---------------------------------------------------------------------------

export function migrateLegacyConversation(input: {
  sessionId: string
  history: Array<Record<string, unknown>>
  codexThreadId?: string
  now: number
}): ConversationState {
  const events: WorkflowEvent[] = input.history.map((payload, index) => {
    const text =
      typeof payload.text === 'string'
        ? payload.text
        : typeof payload.html === 'string'
          ? htmlToText(payload.html)
          : ''
    return {
      seq: index + 1,
      visible: true,
      payload,
      ...(text ? { text } : {}),
      createdAt: input.now,
    }
  })
  return {
    // The legacy sessionId becomes the conversationId: the migration stays
    // idempotent and never has to rename anything the user already saw.
    record: {
      version: CONVERSATION_VERSION,
      conversationId: input.sessionId,
      activeProviderId: 'primary',
      ...(input.codexThreadId ? { codexThreadId: input.codexThreadId } : {}),
      createdAt: input.now,
      updatedAt: input.now,
    },
    // No modelId is invented: `default` is not necessarily the model that ran.
    legs: [
      {
        providerId: 'primary',
        sessionId: input.sessionId,
        createdAt: input.now,
        lastUsedAt: input.now,
        syncedThroughSeq: events.length,
      },
    ],
    events,
  }
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

function summarize(state: ConversationState): ConversationSummary {
  const primary = state.legs.find(leg => leg.providerId === 'primary')
  const firstUser = state.events.find(event => event.payload.type === 'user')
  const title = firstUser ? (eventText(firstUser).split('\n')[0] ?? '').slice(0, 120) : undefined
  return {
    conversationId: state.record.conversationId,
    ...(state.record.projectRoot ? { projectRoot: state.record.projectRoot } : {}),
    ...(state.record.activeProviderId ? { activeProviderId: state.record.activeProviderId } : {}),
    ...(state.record.activeModelId ? { activeModelId: state.record.activeModelId } : {}),
    updatedAt: state.record.updatedAt,
    createdAt: state.record.createdAt,
    ...(primary?.sessionId ? { primarySessionId: primary.sessionId } : {}),
    ...(title ? { title } : {}),
  }
}

export class MemoryWorkflowSessionStore implements WorkflowSessionStore {
  private readonly conversations = new Map<string, ConversationState>()
  private readonly contextEntries = new Map<string, ContextEntry[]>()
  private readonly taskTelemetry = new Map<string, TaskTelemetry>()

  private state(conversationId: string): ConversationState {
    const existing = this.conversations.get(conversationId)
    if (existing) return existing
    const created: ConversationState = {
      record: newConversationRecord(conversationId, Date.now()),
      legs: [],
      events: [],
    }
    this.conversations.set(conversationId, created)
    return created
  }

  async loadConversation(conversationId: string): Promise<ConversationState | undefined> {
    const found = this.conversations.get(conversationId)
    return found ? structuredClone(found) : undefined
  }

  async saveConversation(record: ConversationRecord): Promise<void> {
    const state = this.state(record.conversationId)
    state.record = { ...record }
  }

  async saveLeg(conversationId: string, leg: TechnicalLeg): Promise<void> {
    const state = this.state(conversationId)
    const index = state.legs.findIndex(entry => entry.providerId === leg.providerId)
    if (index >= 0) state.legs[index] = { ...leg }
    else state.legs.push({ ...leg })
  }

  async appendEvents(
    conversationId: string,
    events: WorkflowEventInput[],
  ): Promise<WorkflowEvent[]> {
    const state = this.state(conversationId)
    const now = Date.now()
    const written = new Set(
      state.events.flatMap(entry => (itemIdentity(entry.payload) ? [itemIdentity(entry.payload)!] : [])),
    )
    const appended: WorkflowEvent[] = []
    let seq = state.events.at(-1)?.seq ?? 0
    for (const input of events) {
      const itemId = itemIdentity(input.payload)
      if (itemId && written.has(itemId)) continue
      if (itemId) written.add(itemId)
      seq += 1
      appended.push({
        seq,
        visible: input.visible ?? true,
        payload: input.payload,
        ...(input.text ? { text: input.text } : {}),
        createdAt: now,
      })
    }
    state.events.push(...appended)
    return appended
  }

  async appendContextEntries(
    conversationId: string,
    inputs: ContextEntryInput[],
  ): Promise<ContextEntry[]> {
    const entries = this.contextEntries.get(conversationId) ?? []
    const appended: ContextEntry[] = []
    for (const input of inputs) {
      const entry = normalizeContextEntry(conversationId, input)
      if (entries.some(existing => existing.id === entry.id)) continue
      entries.push(entry)
      retireContextEntries(entries, entry, input.supersedesId)
      appended.push(entry)
    }
    this.contextEntries.set(conversationId, entries)
    return structuredClone(appended)
  }

  async listContextEntries(conversationId: string): Promise<ContextEntry[]> {
    return structuredClone(this.contextEntries.get(conversationId) ?? [])
  }

  async saveTaskTelemetry(entry: TaskTelemetry): Promise<boolean> {
    const normalized = normalizeTaskTelemetry(entry)
    if (this.taskTelemetry.has(normalized.turnId)) return false
    this.taskTelemetry.set(normalized.turnId, structuredClone(normalized))
    return true
  }

  async listTaskTelemetry(conversationId: string): Promise<TaskTelemetry[]> {
    return structuredClone(
      [...this.taskTelemetry.values()].filter(entry => entry.conversationId === conversationId),
    )
  }

  async findConversationBySessionId(sessionId: string): Promise<string | undefined> {
    for (const state of this.conversations.values()) {
      if (state.legs.some(leg => leg.sessionId === sessionId)) return state.record.conversationId
    }
    return undefined
  }

  async listConversations(limit: number): Promise<ConversationSummary[]> {
    return [...this.conversations.values()]
      .sort((left, right) => right.record.updatedAt - left.record.updatedAt)
      .slice(0, limit)
      .map(summarize)
  }

  async setProjectRoot(conversationId: string, projectRoot: string): Promise<void> {
    const state = this.conversations.get(conversationId)
    if (!state) return
    state.record = { ...state.record, projectRoot, updatedAt: Date.now() }
  }

  async commitTransfer(commit: TransferCommit): Promise<void> {
    const state = this.state(commit.conversationId)
    await this.saveLeg(commit.conversationId, commit.leg)
    state.record = {
      ...state.record,
      activeProviderId: commit.activeProviderId,
      ...(commit.activeModelId ? { activeModelId: commit.activeModelId } : {}),
      updatedAt: Date.now(),
    }
    await this.appendEvents(commit.conversationId, commit.events)
  }

  async importConversation(state: ConversationState): Promise<void> {
    this.conversations.set(state.record.conversationId, structuredClone(state))
  }

  async deleteConversation(conversationId: string): Promise<void> {
    this.conversations.delete(conversationId)
    this.contextEntries.delete(conversationId)
    for (const [turnId, entry] of this.taskTelemetry) {
      if (entry.conversationId === conversationId) this.taskTelemetry.delete(turnId)
    }
  }

  close(): void {}
}

export function defaultWorkflowStorePath(homeDirectory: string = homedir()): string {
  return join(homeDirectory, '.claudebr', 'workflow-sessions.sqlite')
}

/**
 * Conversation state is durable data, not cache: it gets its own database
 * instead of sharing the translation LRU, which evicts entries by design and
 * may not even be backed by a file.
 */
export class SqliteWorkflowSessionStore implements WorkflowSessionStore {
  private readonly database: DatabaseSync
  private readonly selectConversation: StatementSync
  private readonly upsertConversation: StatementSync
  private readonly selectLegs: StatementSync
  private readonly upsertLeg: StatementSync
  private readonly selectEvents: StatementSync
  private readonly insertEvent: StatementSync
  private readonly nextSeq: StatementSync
  private readonly selectContext: StatementSync
  private readonly insertContext: StatementSync
  private readonly updateContextSuperseded: StatementSync
  private readonly selectTaskTelemetry: StatementSync
  private readonly insertTaskTelemetry: StatementSync
  private readonly listTaskTelemetryRows: StatementSync
  private readonly selectBySession: StatementSync
  private readonly listRecent: StatementSync
  private readonly updateProjectRoot: StatementSync
  private readonly deleteEvents: StatementSync
  private readonly deleteContext: StatementSync
  private readonly deleteTaskTelemetry: StatementSync
  private readonly deleteLegs: StatementSync
  private readonly deleteRecord: StatementSync

  constructor(path = defaultWorkflowStorePath()) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.database = new DatabaseSync(path)
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS workflow_conversations (
        conversation_id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        project_root TEXT,
        active_provider_id TEXT,
        active_model_id TEXT,
        codex_thread_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflow_legs (
        conversation_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT,
        resolved_model TEXT,
        session_id TEXT,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER NOT NULL,
        synced_through_seq INTEGER NOT NULL,
        PRIMARY KEY (conversation_id, provider_id)
      );
      CREATE INDEX IF NOT EXISTS workflow_legs_session ON workflow_legs(session_id);
      CREATE TABLE IF NOT EXISTS workflow_events (
        conversation_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        visible INTEGER NOT NULL,
        payload TEXT NOT NULL,
        text TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (conversation_id, seq)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS workflow_events_item
        ON workflow_events(conversation_id, json_extract(payload, '$.itemId'))
        WHERE json_extract(payload, '$.itemId') IS NOT NULL;
      CREATE TABLE IF NOT EXISTS workflow_context (
        conversation_id TEXT NOT NULL,
        entry_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        superseded_by TEXT,
        from_seq INTEGER NOT NULL,
        through_seq INTEGER NOT NULL,
        PRIMARY KEY (conversation_id, entry_id)
      );
      CREATE INDEX IF NOT EXISTS workflow_context_live
        ON workflow_context(conversation_id, superseded_by, created_at);
      CREATE TABLE IF NOT EXISTS workflow_task_telemetry (
        turn_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        estimated_cost_usd REAL,
        unpriced_rounds INTEGER NOT NULL,
        input_tokens REAL,
        output_tokens REAL,
        cache_read_tokens REAL,
        wall_ms INTEGER NOT NULL,
        rounds INTEGER NOT NULL,
        outcome TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS workflow_task_telemetry_conversation
        ON workflow_task_telemetry(conversation_id);
    `)
    const conversationColumns = this.database.prepare(
      'PRAGMA table_info(workflow_conversations)',
    ).all() as Array<{ name?: string }>
    if (!conversationColumns.some(column => column.name === 'project_root')) {
      this.database.exec('ALTER TABLE workflow_conversations ADD COLUMN project_root TEXT')
    }
    this.selectConversation = this.database.prepare(
      'SELECT * FROM workflow_conversations WHERE conversation_id = ?',
    )
    this.upsertConversation = this.database.prepare(`
      INSERT INTO workflow_conversations
        (conversation_id, version, project_root, active_provider_id, active_model_id, codex_thread_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(conversation_id) DO UPDATE SET
        version = excluded.version,
        project_root = excluded.project_root,
        active_provider_id = excluded.active_provider_id,
        active_model_id = excluded.active_model_id,
        codex_thread_id = excluded.codex_thread_id,
        updated_at = excluded.updated_at
    `)
    this.selectLegs = this.database.prepare(
      'SELECT * FROM workflow_legs WHERE conversation_id = ? ORDER BY created_at',
    )
    this.upsertLeg = this.database.prepare(`
      INSERT INTO workflow_legs
        (conversation_id, provider_id, model_id, resolved_model, session_id, created_at, last_used_at, synced_through_seq)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(conversation_id, provider_id) DO UPDATE SET
        model_id = excluded.model_id,
        resolved_model = excluded.resolved_model,
        session_id = excluded.session_id,
        last_used_at = excluded.last_used_at,
        synced_through_seq = excluded.synced_through_seq
    `)
    this.selectEvents = this.database.prepare(
      'SELECT * FROM workflow_events WHERE conversation_id = ? ORDER BY seq',
    )
    this.insertEvent = this.database.prepare(
      'INSERT INTO workflow_events (conversation_id, seq, visible, payload, text, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    this.nextSeq = this.database.prepare(
      'SELECT COALESCE(MAX(seq), 0) AS last FROM workflow_events WHERE conversation_id = ?',
    )
    this.selectContext = this.database.prepare(
      'SELECT * FROM workflow_context WHERE conversation_id = ? ORDER BY created_at, rowid',
    )
    this.insertContext = this.database.prepare(`
      INSERT INTO workflow_context
        (conversation_id, entry_id, kind, text, created_at, superseded_by, from_seq, through_seq)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    this.updateContextSuperseded = this.database.prepare(
      'UPDATE workflow_context SET superseded_by = ? WHERE conversation_id = ? AND entry_id = ?',
    )
    this.selectTaskTelemetry = this.database.prepare(
      'SELECT * FROM workflow_task_telemetry WHERE turn_id = ?',
    )
    this.insertTaskTelemetry = this.database.prepare(`
      INSERT INTO workflow_task_telemetry
        (turn_id, conversation_id, mode, estimated_cost_usd, unpriced_rounds,
         input_tokens, output_tokens, cache_read_tokens, wall_ms, rounds, outcome)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    this.listTaskTelemetryRows = this.database.prepare(
      'SELECT * FROM workflow_task_telemetry WHERE conversation_id = ? ORDER BY rowid',
    )
    this.selectBySession = this.database.prepare(
      'SELECT conversation_id FROM workflow_legs WHERE session_id = ? LIMIT 1',
    )
    this.listRecent = this.database.prepare(
      'SELECT conversation_id FROM workflow_conversations ORDER BY updated_at DESC LIMIT ?',
    )
    this.updateProjectRoot = this.database.prepare(
      'UPDATE workflow_conversations SET project_root = ?, updated_at = ? WHERE conversation_id = ?',
    )
    // No foreign keys between these tables, so the cascade is written out here.
    // Dropping only the record would leave legs and events as rows nothing can
    // reach — and a stale session id still resolving to a deleted conversation.
    this.deleteEvents = this.database.prepare(
      'DELETE FROM workflow_events WHERE conversation_id = ?',
    )
    this.deleteContext = this.database.prepare('DELETE FROM workflow_context WHERE conversation_id = ?')
    this.deleteTaskTelemetry = this.database.prepare(
      'DELETE FROM workflow_task_telemetry WHERE conversation_id = ?',
    )
    this.deleteLegs = this.database.prepare('DELETE FROM workflow_legs WHERE conversation_id = ?')
    this.deleteRecord = this.database.prepare(
      'DELETE FROM workflow_conversations WHERE conversation_id = ?',
    )
  }

  async deleteConversation(conversationId: string): Promise<void> {
    this.database.exec('BEGIN')
    try {
      this.deleteEvents.run(conversationId)
      this.deleteContext.run(conversationId)
      this.deleteTaskTelemetry.run(conversationId)
      this.deleteLegs.run(conversationId)
      this.deleteRecord.run(conversationId)
      this.database.exec('COMMIT')
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  private readContextEntries(conversationId: string): ContextEntry[] {
    return (this.selectContext.all(conversationId) as Array<Record<string, unknown>>).flatMap(row => {
      const kind = String(row.kind)
      if (!(CONTEXT_ENTRY_KINDS as readonly string[]).includes(kind)) return []
      return [{
        id: String(row.entry_id),
        conversationId: String(row.conversation_id),
        kind: kind as ContextEntryKind,
        text: String(row.text),
        createdAt: Number(row.created_at),
        fromSeq: Number(row.from_seq),
        throughSeq: Number(row.through_seq),
        ...(row.superseded_by ? { supersededBy: String(row.superseded_by) } : {}),
      }]
    })
  }

  private writeContextEntries(
    conversationId: string,
    inputs: ContextEntryInput[],
  ): ContextEntry[] {
    const existing = this.readContextEntries(conversationId)
    const appended: ContextEntry[] = []
    for (const input of inputs) {
      const entry = normalizeContextEntry(conversationId, input)
      if (existing.some(current => current.id === entry.id)) continue
      this.insertContext.run(
        conversationId,
        entry.id,
        entry.kind,
        entry.text,
        entry.createdAt,
        null,
        entry.fromSeq,
        entry.throughSeq,
      )
      existing.push(entry)
      const changed = retireContextEntries(existing, entry, input.supersedesId)
      for (const entryId of changed) {
        const superseded = existing.find(current => current.id === entryId)
        if (superseded?.supersededBy) {
          this.updateContextSuperseded.run(superseded.supersededBy, conversationId, entryId)
        }
      }
      appended.push(entry)
    }
    return appended
  }

  private readTaskTelemetry(row: Record<string, unknown>): TaskTelemetry {
    const mode = String(row.mode)
    const outcome = String(row.outcome)
    return normalizeTaskTelemetry({
      turnId: String(row.turn_id),
      conversationId: String(row.conversation_id),
      mode: mode as TaskTelemetryMode,
      estimatedCostUsd: row.estimated_cost_usd === null ? null : Number(row.estimated_cost_usd),
      unpricedRounds: Number(row.unpriced_rounds),
      inputTokens: row.input_tokens === null ? null : Number(row.input_tokens),
      outputTokens: row.output_tokens === null ? null : Number(row.output_tokens),
      cacheReadTokens: row.cache_read_tokens === null ? null : Number(row.cache_read_tokens),
      wallMs: Number(row.wall_ms),
      rounds: Number(row.rounds),
      outcome: outcome as TaskTelemetryOutcome,
    })
  }

  private readRecord(conversationId: string): ConversationRecord | undefined {
    const row = this.selectConversation.get(conversationId) as Record<string, unknown> | undefined
    if (!row) return undefined
    return {
      version: Number(row.version),
      conversationId: String(row.conversation_id),
      ...(row.project_root ? { projectRoot: String(row.project_root) } : {}),
      ...(row.active_provider_id
        ? { activeProviderId: String(row.active_provider_id) as ProviderId }
        : {}),
      ...(row.active_model_id ? { activeModelId: String(row.active_model_id) } : {}),
      ...(row.codex_thread_id ? { codexThreadId: String(row.codex_thread_id) } : {}),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }
  }

  private readLegs(conversationId: string): TechnicalLeg[] {
    return (this.selectLegs.all(conversationId) as Array<Record<string, unknown>>).map(row => ({
      providerId: String(row.provider_id) as ProviderId,
      ...(row.model_id ? { modelId: String(row.model_id) } : {}),
      ...(row.resolved_model ? { resolvedModel: String(row.resolved_model) } : {}),
      ...(row.session_id ? { sessionId: String(row.session_id) } : {}),
      createdAt: Number(row.created_at),
      lastUsedAt: Number(row.last_used_at),
      syncedThroughSeq: Number(row.synced_through_seq),
    }))
  }

  private readEvents(conversationId: string): WorkflowEvent[] {
    return (this.selectEvents.all(conversationId) as Array<Record<string, unknown>>).flatMap(row => {
      try {
        return [
          {
            seq: Number(row.seq),
            visible: Number(row.visible) === 1,
            payload: JSON.parse(String(row.payload)) as Record<string, unknown>,
            ...(row.text ? { text: String(row.text) } : {}),
            createdAt: Number(row.created_at),
          },
        ]
      } catch {
        return []
      }
    })
  }

  private writeRecord(record: ConversationRecord): void {
    this.upsertConversation.run(
      record.conversationId,
      record.version,
      record.projectRoot ?? null,
      record.activeProviderId ?? null,
      record.activeModelId ?? null,
      record.codexThreadId ?? null,
      record.createdAt,
      record.updatedAt,
    )
  }

  private writeLeg(conversationId: string, leg: TechnicalLeg): void {
    this.upsertLeg.run(
      conversationId,
      leg.providerId,
      leg.modelId ?? null,
      leg.resolvedModel ?? null,
      leg.sessionId ?? null,
      leg.createdAt,
      leg.lastUsedAt,
      leg.syncedThroughSeq,
    )
  }

  private writeEvents(conversationId: string, events: WorkflowEventInput[]): WorkflowEvent[] {
    const row = this.nextSeq.get(conversationId) as { last: number } | undefined
    let seq = Number(row?.last ?? 0)
    const now = Date.now()
    const appended: WorkflowEvent[] = []
    for (const input of events) {
      seq += 1
      try {
        this.insertEvent.run(
          conversationId,
          seq,
          input.visible === false ? 0 : 1,
          JSON.stringify(input.payload),
          input.text ?? null,
          now,
        )
      } catch (error) {
        // Only the item-identity index may be swallowed. A primary-key clash
        // would mean two writers raced for the same seq, which is a real fault
        // and must not be hidden behind a blanket INSERT OR IGNORE.
        if (!DUPLICATE_ITEM.test(error instanceof Error ? error.message : String(error))) throw error
        seq -= 1
        continue
      }
      appended.push({
        seq,
        visible: input.visible ?? true,
        payload: input.payload,
        ...(input.text ? { text: input.text } : {}),
        createdAt: now,
      })
    }
    return appended
  }

  private transaction<T>(run: () => T): T {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const value = run()
      this.database.exec('COMMIT')
      return value
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  async loadConversation(conversationId: string): Promise<ConversationState | undefined> {
    const record = this.readRecord(conversationId)
    if (!record) return undefined
    return {
      record,
      legs: this.readLegs(conversationId),
      events: this.readEvents(conversationId),
    }
  }

  async saveConversation(record: ConversationRecord): Promise<void> {
    this.writeRecord(record)
  }

  async saveLeg(conversationId: string, leg: TechnicalLeg): Promise<void> {
    this.writeLeg(conversationId, leg)
  }

  async appendEvents(
    conversationId: string,
    events: WorkflowEventInput[],
  ): Promise<WorkflowEvent[]> {
    return this.transaction(() => this.writeEvents(conversationId, events))
  }

  async appendContextEntries(
    conversationId: string,
    inputs: ContextEntryInput[],
  ): Promise<ContextEntry[]> {
    return this.transaction(() => this.writeContextEntries(conversationId, inputs))
  }

  async listContextEntries(conversationId: string): Promise<ContextEntry[]> {
    return this.readContextEntries(conversationId)
  }

  async saveTaskTelemetry(entry: TaskTelemetry): Promise<boolean> {
    const normalized = normalizeTaskTelemetry(entry)
    return this.transaction(() => {
      if (this.selectTaskTelemetry.get(normalized.turnId)) return false
      this.insertTaskTelemetry.run(
        normalized.turnId,
        normalized.conversationId,
        normalized.mode,
        normalized.estimatedCostUsd,
        normalized.unpricedRounds,
        normalized.inputTokens,
        normalized.outputTokens,
        normalized.cacheReadTokens,
        normalized.wallMs,
        normalized.rounds,
        normalized.outcome,
      )
      return true
    })
  }

  async listTaskTelemetry(conversationId: string): Promise<TaskTelemetry[]> {
    return (this.listTaskTelemetryRows.all(conversationId) as Array<Record<string, unknown>>)
      .map(row => this.readTaskTelemetry(row))
  }

  async findConversationBySessionId(sessionId: string): Promise<string | undefined> {
    const row = this.selectBySession.get(sessionId) as { conversation_id?: string } | undefined
    return row?.conversation_id
  }

  async listConversations(limit: number): Promise<ConversationSummary[]> {
    const rows = this.listRecent.all(limit) as Array<{ conversation_id: string }>
    const summaries: ConversationSummary[] = []
    for (const row of rows) {
      const state = await this.loadConversation(row.conversation_id)
      if (state) summaries.push(summarize(state))
    }
    return summaries
  }

  async setProjectRoot(conversationId: string, projectRoot: string): Promise<void> {
    this.updateProjectRoot.run(projectRoot, Date.now(), conversationId)
  }

  /** Leg, cursor, active provider and the transfer event move as one unit. */
  async commitTransfer(commit: TransferCommit): Promise<void> {
    this.transaction(() => {
      const record = this.readRecord(commit.conversationId)
      if (record) {
        this.writeRecord({
          ...record,
          activeProviderId: commit.activeProviderId,
          ...(commit.activeModelId ? { activeModelId: commit.activeModelId } : {}),
          updatedAt: Date.now(),
        })
      }
      this.writeLeg(commit.conversationId, commit.leg)
      this.writeEvents(commit.conversationId, commit.events)
    })
  }

  async importConversation(state: ConversationState): Promise<void> {
    this.transaction(() => {
      this.writeRecord(state.record)
      for (const leg of state.legs) this.writeLeg(state.record.conversationId, leg)
      const existing = this.nextSeq.get(state.record.conversationId) as { last: number } | undefined
      if (Number(existing?.last ?? 0) > 0) return
      this.writeEvents(
        state.record.conversationId,
        state.events.map(event => ({
          payload: event.payload,
          visible: event.visible,
          ...(event.text ? { text: event.text } : {}),
        })),
      )
    })
  }

  close(): void {
    this.database.close()
  }
}
