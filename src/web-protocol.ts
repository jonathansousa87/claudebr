import MarkdownIt from 'markdown-it'
import type {
  HookJSONOutput,
  PermissionMode,
  PermissionResult,
  PermissionUpdate,
  SDKUserMessage,
  SessionMessage,
} from '@anthropic-ai/claude-agent-sdk'
import type { CodexModelInfo } from './codex-app-server.js'
import type { EnabledKiroAccess } from './kiro-access.js'
import type { TranslationCache } from './translation-cache.js'
import { platformSkillBlock, type PlatformSkill } from './platform-skills.js'

export {
  MAX_PLATFORM_SKILLS,
  PLATFORM_SKILLS,
  PLATFORM_SKILL_STAGES,
  parseSkills,
  platformSkillBlock,
  publicPlatformSkills,
  resolvePlatformSkills,
  skillsForStage,
  type PlatformSkill,
  type PlatformSkillStage,
  type PublicPlatformSkill,
} from './platform-skills.js'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PDF_BYTES = 20 * 1024 * 1024
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_ATTACHMENTS = 10
const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024
const MAX_INSTRUCTION_CARDS = 5
const MAX_INSTRUCTION_CHARS = 2_000
const SESSION_HISTORY_VERSION = 1
const CODEX_THREAD_MAPPING_VERSION = 1
export const CODEX_CONSULT_THREAD_VERSION = 1
export const CLAUDE_CONSULT_SESSION_VERSION = 1
export const CLAUDE_CLI_SESSION_VERSION = 1
const WEB_PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto'] as const
const TURN_MODES = ['chat', 'consensus'] as const
const IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const

/**
 * Instructions come from the prompt library cards, which are written in
 * English and never pass through translation. They must stay ahead of the
 * task, in their own labeled block, so the model reads method-and-constraints
 * before what-to-do.
 */
function instructionsBlock(instructions: string[]): string {
  const clean = instructions.map(instruction => instruction.trim()).filter(Boolean)
  if (!clean.length) return ''
  return `INSTRUÇÕES SELECIONADAS:\n${clean.join('\n\n')}\n\n`
}

/**
 * Every substantive position of the main brain ends with an explicit,
 * delimited plan block. The respondente accepts exactly that block, so a
 * `CONSENSO: SIM` without one never closes — the agreement is structural, not
 * inferred from prose.
 */
/**
 * The line inside the plan that names how the plan will be proven. Kept short
 * and uppercase so it survives a model's own formatting, and read back with
 * `planProofOf`.
 */
export const PLAN_PROOF_MARKER = 'PROVA:'

export const PLAN_BLOCK_REQUIREMENT =
  `End your position with the exact block <plano-acordado>…</plano-acordado> holding the complete ` +
  `proposed plan, untruncated. Inside the block, the last line must be ${PLAN_PROOF_MARKER} followed by a ` +
  `concrete, executable check — a command, a request, an interaction — that fails today and passes once ` +
  `the plan is applied. "Add tests" does not count: name what will be run, what output it prints TODAY ` +
  `and why that output means failure, and what output it must print afterwards. Prefer a check whose ` +
  `output today you can state without running it; nobody in the debate has a terminal. ` +
  `Without that block and that line, the other participant cannot close the consensus.`

export const PLAN_BLOCK_OPEN = '<plano-acordado>'
const PLAN_BLOCK_CLOSE = '</plano-acordado>'
const MAX_PLAN_CHARS = 8_000

export type PlanBlockExtraction =
  | { ok: true; plan: string }
  | { ok: false; reason: 'missing' | 'malformed' | 'oversized' }

export type PlanBlockValidation =
  | { ok: true; plan: string; proof: string }
  | { ok: false; reason: 'missing' | 'malformed' | 'oversized' | 'unproven' }

/**
 * Finds the delimited block and nothing more. This is the structural half:
 * whether a plan is there and intact, not whether it is good enough to close
 * on. The clamps use this one, because a plan that still has to be criticized
 * is exactly the plan that has to reach the other side whole.
 */
export function extractPlanBlock(text: string): PlanBlockExtraction {
  if (!text) return { ok: false, reason: 'missing' }
  const start = text.indexOf(PLAN_BLOCK_OPEN)
  if (start < 0) return { ok: false, reason: 'missing' }
  const end = text.indexOf(PLAN_BLOCK_CLOSE, start + PLAN_BLOCK_OPEN.length)
  if (end < 0) return { ok: false, reason: 'malformed' }
  const plan = text.slice(start + PLAN_BLOCK_OPEN.length, end).trim()
  if (!plan) return { ok: false, reason: 'malformed' }
  if (plan.length > MAX_PLAN_CHARS) return { ok: false, reason: 'oversized' }
  return { ok: true, plan }
}

/**
 * Reads the proof a plan names: the check that fails before it and passes
 * after. Markdown decoration around the marker is tolerated — models bold and
 * bullet it — but an empty one is not a proof.
 */
export function planProofOf(plan: string): string | undefined {
  for (const line of plan.split('\n')) {
    const cleaned = line.replace(/^[\s>*\-+#\d.)\]]*/, '').replace(/\*\*/g, '')
    if (!cleaned.startsWith(PLAN_PROOF_MARKER)) continue
    const proof = cleaned.slice(PLAN_PROOF_MARKER.length).trim()
    if (proof) return proof
  }
  return undefined
}

/**
 * Extracts the plan block and refuses one the debate never made falsifiable.
 * A block that is absent, unclosed, empty or oversized is rejected — it is
 * never truncated silently, because closing on a partial plan would implement
 * the wrong thing. A block that names no check is rejected too: two debates on
 * this project agreed on plans that were precise and false, because the
 * premise both sides shared was never executed by either of them.
 */
export function validatePlanBlock(text: string): PlanBlockValidation {
  const extracted = extractPlanBlock(text)
  if (!extracted.ok) return extracted
  const proof = planProofOf(extracted.plan)
  if (!proof) return { ok: false, reason: 'unproven' }
  return { ok: true, plan: extracted.plan, proof }
}

/**
 * What the debate settled on and handed to an implementer. The two cases are
 * structurally distinct so a draft can never be mistaken for an agreed plan:
 * `unagreed-draft` carries the round it came from and the positions produced
 * after it, and the implementer prompt prefixes it with a non-consensus marker.
 */
export type ImplementationArtifact =
  | { kind: 'agreed-plan'; plan: string; improvements?: string[] }
  | { kind: 'unagreed-draft'; plan: string; roundOfOrigin: number; subsequentPositions: string[] }

/** No cards selected: byte-identical to the translated task, no label attached. */
export function composeTurnPrompt(input: { instructions: string[]; task: string }): string {
  const block = instructionsBlock(input.instructions)
  return block ? `${block}TAREFA DO USUÁRIO:\n${input.task}` : input.task
}

export function consensusPreparationPrompt(
  prompt: string,
  instructions: string[] = [],
  skills: readonly PlatformSkill[] = [],
): string {
  return 'Before running or completing the task, form a complete technical position to debate with ' +
    'Codex. Investigate the project with whatever read tools you need, but do not edit files at this ' +
    'stage. Do not run or invoke the `codex` command, the Codex CLI or the app-server through tools: the ' +
    'orchestrator will start Codex automatically once your position is ready. Spell out the proposed ' +
    `solution, risks, evidence and validations. Responda em português do Brasil.\n\n${PLAN_BLOCK_REQUIREMENT}` +
    `\n\n${instructionsBlock(instructions)}${platformSkillBlock(skills, 'research')}TAREFA DO USUÁRIO:\n${prompt}`
}

/** `/compact`, `/clear`… are handled locally by Claude Code, never by the model. */
export function isSlashCommand(prompt: string): boolean {
  return /^\s*\//.test(prompt)
}

export type InstructionCard = { title: string; prompt: string }

/**
 * Prompt library cards, sent alongside the user's own text. They are not a
 * new trust boundary — same origin as the rest of the turn body — but a
 * malformed value must degrade to "no instructions" rather than fail the
 * turn.
 */
export function parseInstructions(value: unknown): InstructionCard[] {
  if (!Array.isArray(value)) return []
  const cards: InstructionCard[] = []
  for (const item of value) {
    if (cards.length >= MAX_INSTRUCTION_CARDS) break
    if (!item || typeof item !== 'object') continue
    const candidate = item as { title?: unknown; prompt?: unknown }
    if (typeof candidate.title !== 'string' || typeof candidate.prompt !== 'string') continue
    const title = candidate.title.trim()
    const prompt = candidate.prompt.trim().slice(0, MAX_INSTRUCTION_CHARS)
    if (!title || !prompt) continue
    cards.push({ title, prompt })
  }
  return cards
}

export type ReviewerSelection = {
  providerId: string
  modelId: string
  /**
   * The level picked for this seat alone. Left out when the composer offered
   * none, which is what a model that declares no levels gets. Validated
   * against a vocabulary by the server, which is the side that knows which
   * vocabulary the runtime speaks.
   */
  effort?: string
}

export type ParticipantAccess = 'repo' | EnabledKiroAccess

export type ParticipantSelection = ReviewerSelection & {
  access: ParticipantAccess
}

/** Optional model tuple used only when an objective escalation is triggered. */
export type FallbackSelection = ReviewerSelection

const MAX_REVIEWERS = 2
const MAX_PARTICIPANTS = 4

/**
 * Optional reviewers (0, 1 or 2) chosen from the combined Claude/OmniRoute
 * catalog. Only used when the user actually picks a model: an empty value is a
 * deliberate "no review". Rejects more than two selections and duplicates. The
 * catalog resolution happens in the server, against the same registry that
 * fills the selector, so an unknown id degrades to a clear 400.
 */
export function parseReviewers(value: unknown): ReviewerSelection[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('Revisores inválidos.')
  if (value.length > MAX_REVIEWERS) {
    throw new Error(`São permitidos no máximo ${MAX_REVIEWERS} revisores.`)
  }
  const reviewers: ReviewerSelection[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Cada revisor precisa ser um objeto com provedor e modelo.')
    }
    const candidate = item as { providerId?: unknown; modelId?: unknown }
    if (typeof candidate.providerId !== 'string' || !candidate.providerId) {
      throw new Error('Revisor sem provedor.')
    }
    if (typeof candidate.modelId !== 'string' || !candidate.modelId.trim()) {
      throw new Error('Revisor sem modelo.')
    }
    const effort = (item as { effort?: unknown }).effort
    if (effort !== undefined && typeof effort !== 'string') {
      throw new Error('Esforço do revisor inválido.')
    }
    const reviewer = {
      providerId: candidate.providerId,
      modelId: candidate.modelId.trim(),
      ...(effort ? { effort } : {}),
    }
    const key = `${reviewer.providerId}${reviewer.modelId}`
    if (seen.has(key)) throw new Error('Revisor duplicado.')
    seen.add(key)
    reviewers.push(reviewer)
  }
  return reviewers
}

/**
 * Parses the fallback independently from participants and reviewers. The
 * server resolves its runtime, catalog identity and effort vocabulary after
 * this shape check, so an omitted fallback remains a deliberate no-fallback
 * choice and a malformed one cannot disappear silently.
 */
export function parseFallback(value: unknown): FallbackSelection | undefined {
  if (value === undefined || value === null) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Fallback inválido.')
  }
  const candidate = value as { providerId?: unknown; modelId?: unknown; effort?: unknown }
  if (typeof candidate.providerId !== 'string' || !candidate.providerId.trim()) {
    throw new Error('Fallback sem provedor.')
  }
  if (typeof candidate.modelId !== 'string' || !candidate.modelId.trim()) {
    throw new Error('Fallback sem modelo.')
  }
  if (candidate.effort !== undefined && typeof candidate.effort !== 'string') {
    throw new Error('Esforço do fallback inválido.')
  }
  return {
    providerId: candidate.providerId.trim(),
    modelId: candidate.modelId.trim(),
    ...(typeof candidate.effort === 'string' && candidate.effort.trim()
      ? { effort: candidate.effort.trim() }
      : {}),
  }
}

/**
 * Participants are the seats that debate the selected opening model. They are
 * deliberately separate from post-consensus reviewers: the two flows have
 * different limits and different lifecycle stages.
 */
export function parseParticipants(value: unknown): ParticipantSelection[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('Participantes inválidos.')
  if (value.length > MAX_PARTICIPANTS) {
    throw new Error(`São permitidos no máximo ${MAX_PARTICIPANTS} participantes.`)
  }
  const participants: ParticipantSelection[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Cada participante precisa ser um objeto com provedor e modelo.')
    }
    const candidate = item as { providerId?: unknown; modelId?: unknown; effort?: unknown; access?: unknown }
    if (typeof candidate.providerId !== 'string' || !candidate.providerId) {
      throw new Error('Participante sem provedor.')
    }
    if (typeof candidate.modelId !== 'string' || !candidate.modelId.trim()) {
      throw new Error('Participante sem modelo.')
    }
    if (candidate.effort !== undefined && typeof candidate.effort !== 'string') {
      throw new Error('Esforço do participante inválido.')
    }
    const access: ParticipantSelection['access'] = candidate.access === undefined
      ? candidate.providerId === 'kiro' || candidate.providerId === 'antigravity' ? 'opinion' : 'repo'
      : (candidate.access as ParticipantSelection['access'])
    const validAccess = candidate.providerId === 'kiro'
      // `repo` is accepted at the wire boundary only as a legacy value so the
      // server can return the old, explicit migration error for stale clients.
      ? access === 'opinion' || access === 'repo-read' || access === 'repo'
      : candidate.providerId === 'antigravity'
        ? access === 'opinion' || access === 'repo'
      : access === 'opinion' || access === 'repo'
    if (!validAccess) {
      throw new Error('Acesso do participante inválido.')
    }
    const participant = {
      providerId: candidate.providerId,
      modelId: candidate.modelId.trim(),
      ...(candidate.effort ? { effort: candidate.effort } : {}),
      access,
    }
    const key = `${participant.providerId}\u001f${participant.modelId}`
    if (seen.has(key)) throw new Error('Participante duplicado.')
    seen.add(key)
    participants.push(participant)
  }
  return participants
}

export function requestedCodexModel(value: unknown, models: CodexModelInfo[]): string | undefined {
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string') throw new Error('Modelo do Codex inválido.')
  const selected = value.trim()
  if (!selected) return undefined
  if (!models.some(model => model.id === selected)) throw new Error('Modelo do Codex inválido.')
  return selected
}

export type ImplementationReviewerSelection = {
  providerId: string
  modelId: string
  effort?: string
}

export function parseImplementationReviewer(
  value: unknown,
  effort?: unknown,
): ImplementationReviewerSelection | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) {
    const candidate = value as Record<string, unknown>
    if (typeof candidate.providerId === 'string' && typeof candidate.modelId === 'string') {
      const providerId = candidate.providerId.trim()
      const modelId = candidate.modelId.trim()
      if (!providerId || !modelId) return undefined
      const eff =
        typeof candidate.effort === 'string' && candidate.effort.trim()
          ? candidate.effort.trim()
          : typeof effort === 'string' && effort.trim()
            ? effort.trim()
            : undefined
      return { providerId, modelId, ...(eff ? { effort: eff } : {}) }
    }
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    const index = trimmed.indexOf('\u001f')
    const eff = typeof effort === 'string' && effort.trim() ? effort.trim() : undefined
    if (index >= 0) {
      const providerId = trimmed.slice(0, index).trim()
      const modelId = trimmed.slice(index + 1).trim()
      if (!providerId || !modelId) return undefined
      return { providerId, modelId, ...(eff ? { effort: eff } : {}) }
    }
    return { providerId: 'codex', modelId: trimmed, ...(eff ? { effort: eff } : {}) }
  }
  throw new Error('Revisor da implementação inválido.')
}

type ImageMediaType = (typeof IMAGE_MEDIA_TYPES)[number]

export type EditPreview = {
  path: string
  operation: 'edit' | 'write' | 'notebook'
  removed: string[]
  added: string[]
  truncated: boolean
}

export type ImageAttachment = {
  name: string
  mediaType: ImageMediaType
  data: string
}

export type FileAttachment =
  | ImageAttachment
  | { name: string; mediaType: 'application/pdf'; data: string }
  | { name: string; mediaType: 'text/plain'; data: string }

export type InteractionResponse = {
  choice?: 'once' | 'session' | 'always' | 'deny' | 'approve' | 'revise' | 'redirect'
  reason?: string
  answers?: Array<{ selected?: number[]; text?: string }>
  content?: Record<string, unknown> | null
  option?: number
  text?: string
  /** Effort/thinking picked beside an option that declares levels. */
  effort?: string
}

export type SessionHistoryBlock =
  | {
      type: 'user'
      text: string
      attachments: Array<{ previewUrl?: string; name: string; mediaType: string }>
    }
  | { type: 'assistant'; text: string; model?: string }
  | { type: 'activity'; toolName: string; details: string; diff?: EditPreview }

export type PersistedSessionHistory = Array<Record<string, unknown>>

export async function askUserQuestionPermissionHook(): Promise<HookJSONOutput> {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: 'The web client must render this question for the user.',
    },
  }
}

export function codexElicitationResult(response: InteractionResponse): Record<string, unknown> {
  if (response.choice === 'deny') return { action: 'decline', content: null }
  return { action: 'accept', content: response.content === null ? null : response.content ?? {} }
}

export function cancelledQuestionResult(
  choice: InteractionResponse['choice'],
): PermissionResult | undefined {
  if (choice !== 'deny') return undefined
  return {
    behavior: 'deny',
    message: 'The user chose not to answer these questions. Continue without an answer.',
  }
}

function sessionHistoryCacheKey(sessionId: string): string {
  return JSON.stringify(['claudebr-session-history', SESSION_HISTORY_VERSION, sessionId])
}

function codexThreadCacheKey(sessionId: string): string {
  return JSON.stringify(['claudebr-codex-thread', CODEX_THREAD_MAPPING_VERSION, sessionId])
}

export async function readCodexThreadMapping(
  cache: TranslationCache,
  sessionId: string,
): Promise<string | undefined> {
  const value = await cache.get(codexThreadCacheKey(sessionId))
  return typeof value === 'string' && value.trim() ? value : undefined
}

export async function writeCodexThreadMapping(
  cache: TranslationCache,
  sessionId: string,
  threadId: string,
): Promise<void> {
  await cache.set(codexThreadCacheKey(sessionId), threadId)
}

/**
 * Starts the Codex on a fresh thread for the next debate cycle: a "voltar ao
 * debate" after a review is a new cycle, not a resume of the closed one.
 * `readCodexThreadMapping` treats an empty value as "no thread", so clearing
 * to `''` makes the next `runConsensusDebate` open a new thread.
 */
export async function clearCodexThreadMapping(
  cache: TranslationCache,
  sessionId: string,
): Promise<void> {
  await cache.set(codexThreadCacheKey(sessionId), '')
}

export function codexConsultThreadCacheKey(
  conversationId: string,
  participantKey: string,
): string {
  return JSON.stringify([
    'claudebr-codex-consult-thread',
    CODEX_CONSULT_THREAD_VERSION,
    conversationId,
    participantKey,
  ])
}

export async function readCodexConsultThread(
  cache: TranslationCache,
  conversationId: string,
  participantKey: string,
): Promise<string | undefined> {
  const value = await cache.get(codexConsultThreadCacheKey(conversationId, participantKey))
  return typeof value === 'string' && value.trim() ? value : undefined
}

export async function writeCodexConsultThread(
  cache: TranslationCache,
  conversationId: string,
  participantKey: string,
  threadId: string,
): Promise<void> {
  await cache.set(codexConsultThreadCacheKey(conversationId, participantKey), threadId)
}

export function claudeConsultSessionCacheKey(
  conversationId: string,
  sessionKey: string,
): string {
  return JSON.stringify([
    'claudebr-claude-consult-session',
    CLAUDE_CONSULT_SESSION_VERSION,
    conversationId,
    sessionKey,
  ])
}

export async function readClaudeConsultSession(
  cache: TranslationCache,
  conversationId: string,
  sessionKey: string,
): Promise<string | undefined> {
  const value = await cache.get(claudeConsultSessionCacheKey(conversationId, sessionKey))
  return typeof value === 'string' && value.trim() ? value : undefined
}

export async function writeClaudeConsultSession(
  cache: TranslationCache,
  conversationId: string,
  sessionKey: string,
  sessionId: string,
): Promise<void> {
  await cache.set(claudeConsultSessionCacheKey(conversationId, sessionKey), sessionId)
}

export function claudeCliSessionCacheKey(
  conversationId: string,
  sessionKey: string,
): string {
  return JSON.stringify([
    'claudebr-claude-cli-session',
    CLAUDE_CLI_SESSION_VERSION,
    conversationId,
    sessionKey,
  ])
}

export async function readClaudeCliSession(
  cache: TranslationCache,
  conversationId: string,
  sessionKey: string,
): Promise<string | undefined> {
  const value = await cache.get(claudeCliSessionCacheKey(conversationId, sessionKey))
  return typeof value === 'string' && value.trim() ? value : undefined
}

export async function writeClaudeCliSession(
  cache: TranslationCache,
  conversationId: string,
  sessionKey: string,
  sessionId: string,
): Promise<void> {
  await cache.set(claudeCliSessionCacheKey(conversationId, sessionKey), sessionId)
}

export async function clearClaudeCliSession(
  cache: TranslationCache,
  conversationId: string,
  sessionKey: string,
): Promise<void> {
  await cache.set(claudeCliSessionCacheKey(conversationId, sessionKey), '')
}

export async function readPersistedSessionHistory(
  cache: TranslationCache,
  sessionId: string,
): Promise<PersistedSessionHistory | undefined> {
  const serialized = await cache.get(sessionHistoryCacheKey(sessionId))
  if (serialized === undefined) return undefined
  try {
    const value = JSON.parse(serialized) as unknown
    if (!Array.isArray(value) || !value.every(event => event && typeof event === 'object')) {
      return undefined
    }
    return value as PersistedSessionHistory
  } catch {
    return undefined
  }
}

export async function writePersistedSessionHistory(
  cache: TranslationCache,
  sessionId: string,
  history: PersistedSessionHistory,
): Promise<void> {
  await cache.set(sessionHistoryCacheKey(sessionId), JSON.stringify(history))
}

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true })

export function permissionPresentation(
  toolName: string,
  input: Record<string, unknown>,
): { details: Record<string, unknown>; planHtml?: string } {
  const details = { ...input }
  if (toolName !== 'ExitPlanMode' || typeof details.plan !== 'string') return { details }
  const planHtml = markdown.render(details.plan)
  delete details.plan
  return { details, planHtml }
}

/**
 * The paths a Codex `fileChange` item touched. The item carries every change of
 * the turn at once, and the durable log needs the paths as data — the rendered
 * summary is for the reader, not for the handoff.
 */
export function codexChangedPaths(details: unknown): string[] {
  if (!details || typeof details !== 'object') return []
  const changes = (details as { changes?: unknown }).changes
  if (!Array.isArray(changes)) return []
  const paths: string[] = []
  for (const change of changes) {
    const path = (change as { path?: unknown } | null)?.path
    if (typeof path === 'string' && path) paths.push(path)
  }
  return paths
}

export function toolSummary(input: unknown): string {
  const serialized = JSON.stringify(input, null, 2) ?? ''
  return serialized.length > 4_000 ? `${serialized.slice(0, 4_000)}\n…` : serialized
}

function previewLines(value: string): { lines: string[]; truncated: boolean } {
  const allLines = value.replaceAll('\r\n', '\n').split('\n')
  const truncated = allLines.length > 300 || value.length > 60_000
  return { lines: allLines.slice(0, 300), truncated }
}

export function editPreview(toolName: string, input: unknown): EditPreview | undefined {
  if (!input || typeof input !== 'object') return undefined
  const value = input as Record<string, unknown>

  if (
    toolName === 'Edit' &&
    typeof value.file_path === 'string' &&
    typeof value.old_string === 'string' &&
    typeof value.new_string === 'string'
  ) {
    const removed = previewLines(value.old_string)
    const added = previewLines(value.new_string)
    return {
      path: value.file_path,
      operation: 'edit',
      removed: removed.lines,
      added: added.lines,
      truncated: removed.truncated || added.truncated,
    }
  }

  if (
    toolName === 'Write' &&
    typeof value.file_path === 'string' &&
    typeof value.content === 'string'
  ) {
    const added = previewLines(value.content)
    return {
      path: value.file_path,
      operation: 'write',
      removed: [],
      added: added.lines,
      truncated: added.truncated,
    }
  }

  if (toolName === 'NotebookEdit' && typeof value.notebook_path === 'string') {
    const added = previewLines(typeof value.new_source === 'string' ? value.new_source : '')
    return {
      path: value.notebook_path,
      operation: 'notebook',
      removed: [],
      added: added.lines,
      truncated: added.truncated,
    }
  }

  return undefined
}

function hasImageSignature(bytes: Buffer, mediaType: ImageMediaType): boolean {
  if (mediaType === 'image/png') {
    return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  }
  if (mediaType === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (mediaType === 'image/gif') {
    const header = bytes.subarray(0, 6).toString('ascii')
    return header === 'GIF87a' || header === 'GIF89a'
  }
  return (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  )
}

export function parseAttachments(value: unknown): FileAttachment[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('Attachments must be an array')
  if (value.length > MAX_ATTACHMENTS) {
    throw new Error(`You can attach at most ${MAX_ATTACHMENTS} files`)
  }

  let totalBytes = 0
  return value.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(`Attachment ${index + 1} is invalid`)
    const candidate = item as { name?: unknown; mediaType?: unknown; data?: unknown }
    const supportedMediaType =
      typeof candidate.mediaType === 'string' &&
      (IMAGE_MEDIA_TYPES.some(mediaType => mediaType === candidate.mediaType) ||
        candidate.mediaType === 'application/pdf' ||
        candidate.mediaType === 'text/plain')
    if (!supportedMediaType) {
      throw new Error(`Attachment ${index + 1} has an unsupported format`)
    }
    if (
      typeof candidate.data !== 'string' ||
      !candidate.data.length ||
      candidate.data.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(candidate.data)
    ) {
      throw new Error(`Attachment ${index + 1} has invalid Base64 data`)
    }
    const bytes = Buffer.from(candidate.data, 'base64')
    if (!bytes.length) throw new Error(`Attachment ${index + 1} is empty`)
    const mediaType = candidate.mediaType as FileAttachment['mediaType']
    const maxBytes =
      mediaType === 'application/pdf'
        ? MAX_PDF_BYTES
        : mediaType === 'text/plain'
          ? MAX_TEXT_BYTES
          : MAX_IMAGE_BYTES
    if (bytes.length > maxBytes) {
      throw new Error(
        `Attachment ${index + 1} must be no larger than ${maxBytes / 1024 / 1024} MB`,
      )
    }
    totalBytes += bytes.length
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) throw new Error('Attached files are too large')
    if (
      IMAGE_MEDIA_TYPES.some(imageType => imageType === mediaType) &&
      !hasImageSignature(bytes, mediaType as ImageMediaType)
    ) {
      throw new Error(`Attachment ${index + 1} does not match its declared format`)
    }
    if (mediaType === 'application/pdf' && bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new Error(`Attachment ${index + 1} is not a valid PDF`)
    }
    if (mediaType === 'text/plain') {
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        if (text.includes('\0')) throw new Error('binary content')
      } catch {
        throw new Error(`Attachment ${index + 1} is not valid UTF-8 text`)
      }
    }
    const name =
      typeof candidate.name === 'string' && candidate.name.trim()
        ? candidate.name.trim().slice(0, 200)
        : `attachment-${index + 1}`
    return { name, mediaType, data: candidate.data }
  })
}

export function promptWithAttachments(
  prompt: string,
  attachments: FileAttachment[],
  priority?: SDKUserMessage['priority'],
): AsyncIterable<SDKUserMessage> {
  return (async function* attachmentPrompt() {
    const content: SDKUserMessage['message']['content'] = attachments.length
      ? [
          ...attachments.map(attachment =>
            IMAGE_MEDIA_TYPES.some(mediaType => mediaType === attachment.mediaType)
              ? {
                  type: 'image' as const,
                  source: {
                    type: 'base64' as const,
                    media_type: attachment.mediaType as ImageMediaType,
                    data: attachment.data,
                  },
                }
              : {
                  type: 'document' as const,
                  title: attachment.name,
                  source:
                    attachment.mediaType === 'application/pdf'
                      ? {
                          type: 'base64' as const,
                          media_type: 'application/pdf' as const,
                          data: attachment.data,
                        }
                      : {
                          type: 'text' as const,
                          media_type: 'text/plain' as const,
                          data: Buffer.from(attachment.data, 'base64').toString('utf8'),
                        },
                },
          ),
          { type: 'text' as const, text: prompt },
        ]
      : prompt
    yield {
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      ...(priority ? { priority } : {}),
    }
  })()
}

/** Backward-compatible aliases for integrations that used the image-only API. */
export const parseImageAttachments = parseAttachments
export const promptWithImages = promptWithAttachments

export function webPermissionMode(value: unknown): PermissionMode | undefined {
  return typeof value === 'string' && WEB_PERMISSION_MODES.some(mode => mode === value)
    ? (value as PermissionMode)
    : undefined
}

export type TurnMode = (typeof TURN_MODES)[number]

/**
 * Resolves the new mode once, with the old boolean retained only as fallback.
 * `planning` is the removed third mode: Consenso absorbed its job, so a client
 * that still sends it is routed there instead of being rejected.
 */
export function normalizeMode(value: unknown, consensus: unknown): TurnMode {
  if (value === undefined) return consensus === false ? 'chat' : 'consensus'
  if (typeof value === 'string') {
    if (value === 'planning') return 'consensus'
    if (TURN_MODES.some(mode => mode === value)) {
      return value as TurnMode
    }
  }
  throw new Error('Modo de turno inválido.')
}

export function permissionRules(suggestions: PermissionUpdate[] = []): {
  session: PermissionUpdate[]
  persistent: PermissionUpdate[]
} {
  return {
    session: suggestions.filter(suggestion => suggestion.destination === 'session'),
    persistent: suggestions.filter(suggestion => suggestion.destination === 'localSettings'),
  }
}

export function sessionMessageText(entry: SessionMessage): string {
  if (!entry.message || typeof entry.message !== 'object') return ''
  const content = (entry.message as { content?: unknown }).content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(
      (block): block is { type: 'text'; text: string } =>
        Boolean(
          block &&
            typeof block === 'object' &&
            (block as { type?: unknown }).type === 'text' &&
            typeof (block as { text?: unknown }).text === 'string',
        ),
    )
    .map(block => block.text)
    .join('\n\n')
    .trim()
}

export function visibleResultFallback(result: string): string | undefined {
  const normalized = result.trim()
  if (!normalized || /^no response (?:was )?requested[.!]?$/i.test(normalized)) return undefined
  return normalized
}

export function sessionHistoryBlocks(entries: SessionMessage[]): SessionHistoryBlock[] {
  const history: SessionHistoryBlock[] = []
  for (const entry of entries) {
    if (!entry.message || typeof entry.message !== 'object') continue
    const message = entry.message as { content?: unknown; model?: unknown }
    const content =
      typeof message.content === 'string'
        ? [{ type: 'text', text: message.content }]
        : Array.isArray(message.content)
          ? message.content
          : []

    if (entry.type === 'user') {
      const text = content
        .flatMap(block => {
          if (!block || typeof block !== 'object') return []
          const value = block as { type?: unknown; text?: unknown }
          return value.type === 'text' && typeof value.text === 'string' ? [value.text] : []
        })
        .join('\n\n')
        .trim()
      const attachments = content.flatMap(block => {
        if (!block || typeof block !== 'object') return []
        const value = block as {
          type?: unknown
          source?: { type?: unknown; media_type?: unknown; data?: unknown }
        }
        if (value.type === 'image' && value.source?.type === 'base64') {
          if (
            typeof value.source.media_type === 'string' &&
            IMAGE_MEDIA_TYPES.some(mediaType => mediaType === value.source?.media_type) &&
            typeof value.source.data === 'string'
          ) {
            return [
              {
                previewUrl: `data:${value.source.media_type};base64,${value.source.data}`,
                name: 'Imagem da sessão',
                mediaType: value.source.media_type,
              },
            ]
          }
          return []
        }
        if (value.type !== 'document') return []
        const document = block as {
          title?: unknown
          source?: { type?: unknown; media_type?: unknown; data?: unknown }
        }
        if (document.source?.media_type === 'application/pdf') {
          return [
            {
              name: typeof document.title === 'string' ? document.title : 'Documento.pdf',
              mediaType: 'application/pdf',
            },
          ]
        }
        if (document.source?.media_type === 'text/plain') {
          return [
            {
              name:
                typeof document.title === 'string' ? document.title : 'Documento de texto',
              mediaType: 'text/plain',
            },
          ]
        }
        return []
      })
      if (text || attachments.length) history.push({ type: 'user', text, attachments })
      continue
    }

    if (entry.type !== 'assistant') continue
    const model = typeof message.model === 'string' ? message.model : undefined
    for (const block of content) {
      if (!block || typeof block !== 'object') continue
      const value = block as {
        type?: unknown
        text?: unknown
        name?: unknown
        input?: unknown
      }
      if (value.type === 'text' && typeof value.text === 'string' && value.text.trim()) {
        history.push({ type: 'assistant', text: value.text, model })
      } else if (
        value.type === 'tool_use' &&
        typeof value.name === 'string' &&
        value.name !== 'AskUserQuestion'
      ) {
        history.push({
          type: 'activity',
          toolName: value.name,
          details: toolSummary(value.input),
          diff: editPreview(value.name, value.input),
        })
      }
    }
  }
  return history
}
