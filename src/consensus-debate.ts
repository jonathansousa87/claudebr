import MarkdownIt from 'markdown-it'
import {
  extractConsensus,
  type CodexAttachment,
  type CodexServerRequest,
  type CodexServerRequestHandler,
  type CodexStreamEvent,
  type CodexTurnResult,
} from './codex-app-server.js'
import type { TranslationCache } from './translation-cache.js'
import {
  codexElicitationResult,
  extractPlanBlock,
  PLAN_BLOCK_OPEN,
  PLAN_BLOCK_REQUIREMENT,
  PLAN_PROOF_MARKER,
  readCodexThreadMapping,
  toolSummary,
  validatePlanBlock,
  writeCodexThreadMapping,
  type ImplementationArtifact,
  type InteractionResponse,
  type ParticipantAccess,
} from './web-protocol.js'
import { clampText, isSensitivePath, redactSecrets, type ContextEntryDraft } from './workflow-sessions.js'
import type { TaskRoundUsage } from './task-telemetry.js'
import { platformSkillBlock, type PlatformSkill } from './platform-skills.js'

export {
  PLAN_BLOCK_REQUIREMENT,
  PLAN_PROOF_MARKER,
  planProofOf,
  validatePlanBlock,
  type ImplementationArtifact,
  type PlanBlockValidation,
} from './web-protocol.js'

/**
 * How many full exchanges a debate gets before it is called an impasse.
 *
 * It was 6. Measured on this project with a participant that actually argues:
 * the objections descended from architecture (round 2) to a shared parser
 * contract (3) to module registration (4) to a tsconfig include (5) to a
 * missing .d.ts (6) — converging, and cut off mid-descent. With a participant
 * that agrees quickly the debate closed on round 2 and never came near this.
 *
 * Which is what makes a higher ceiling cheap: only a debate still producing
 * new objections pays for it. The brain's revisions on that run cost US$ 0,05
 * to US$ 0,06 each against a preparation of US$ 1,34 in the same turn.
 */
const MAX_CONSENSUS_ROUNDS = 10
const ORIGINAL_TASK_CHARS = 2_000
/** Enough of the proof's real output to argue from, never the whole log. */
const PROOF_OUTPUT_CHARS = 1_500
const INSTRUCTION_CHARS = 1_500
const CLAUDE_POSITION_CHARS = 2_500
const CODEX_POSITION_CHARS = 4_000
export const PEER_POSITION_CHARS = 2_000
export const PEER_POSITIONS_TOTAL_CHARS = 6_000
const REVIEW_CONTEXT_CHARS = 3_000
export const EVIDENCE_CHARS = 3_000
const EVIDENCE_DETAIL_CHARS = 600
const MAX_EVIDENCE_ENTRIES = 32
const EVIDENCE_OMISSION_MARKER = '[…evidência omitida por limite de tamanho]'
export const PLANNING_FEEDBACK_CHARS = 2_000
const SUBSEQUENT_POSITION_CHARS = 2_000
const MAX_SUBSEQUENT_POSITIONS = 3
const REPOSITORY_READ_TOOLS = new Set([
  'read',
  'grep',
  'glob',
  'readfile',
  'read_file',
  'fileread',
  'file_read',
  'search',
  'filesearch',
  'file_search',
  'listdir',
  'list_dir',
  'listfiles',
  'list_files',
])
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true })

export type PeerPosition = {
  label: string
  text: string
}

const PEER_PROTOCOL_LINE = /^\s*(?:>\s*|[-*+]\s+|\d+\.\s+)?[*_`~]*\s*(?:CONSENSO|PROVA|MELHORIA|BLOQUEIO|EVIDÊNCIA_INSUFICIENTE)\s*[*_`~]*\s*:/iu

function peerPositionText(text: string): string {
  return text
    .split('\n')
    .filter(line => !PEER_PROTOCOL_LINE.test(line))
    .join('\n')
    .trim()
}

function clampPeerText(text: string, max: number): string {
  const clamped = clampText(text, max)
  return clamped.length <= max ? clamped : clamped.slice(0, max)
}

/**
 * Builds a bounded context block for a participant that speaks after peers.
 * The newest positions get room first; older ones are shortened or omitted
 * when the total block would exceed its budget.
 */
export function peerPositionsBlock(
  positions: readonly PeerPosition[],
  heading: string,
  instruction: string,
): string {
  const cleanPositions = positions
    .map(position => ({ label: position.label.trim(), text: peerPositionText(position.text) }))
    .filter(position => position.label && position.text)
  if (!cleanPositions.length) return ''

  const prefix = `${heading}\n`
  const suffix = `\n\n${instruction}\n\n`
  const render = (entries: string[]): string => `${prefix}${entries.join('\n')}${suffix}`
  const fullEntries = cleanPositions.map(position =>
    `— ${position.label}: ${clampPeerText(position.text, PEER_POSITION_CHARS)}`)
  const full = render(fullEntries)
  if (full.length <= PEER_POSITIONS_TOTAL_CHARS) return full

  const retained: string[] = []
  let remaining = PEER_POSITIONS_TOTAL_CHARS - prefix.length - suffix.length
  for (let index = cleanPositions.length - 1; index >= 0; index -= 1) {
    const position = cleanPositions[index]
    if (!position) continue
    const separator = retained.length ? 1 : 0
    const linePrefix = `— ${position.label}: `
    const textBudget = remaining - separator - linePrefix.length
    if (textBudget <= 0) break
    const text = clampPeerText(position.text, Math.min(PEER_POSITION_CHARS, textBudget))
    const line = `${linePrefix}${text}`
    if (line.length + separator > remaining) break
    retained.unshift(line)
    remaining -= separator + line.length
  }
  return render(retained)
}

function isRepositoryReadTool(name: string): boolean {
  return REPOSITORY_READ_TOOLS.has(name.trim().toLowerCase())
}

function clampEvidence(text: string, max: number): string {
  if (text.length <= max) return text
  const suffix = `\n${EVIDENCE_OMISSION_MARKER}`
  const prefixSize = Math.max(0, max - suffix.length)
  const prefix = text.slice(0, prefixSize)
  const boundary = prefix.lastIndexOf('\n')
  const kept = boundary > 0 ? prefix.slice(0, boundary) : prefix
  return `${kept}${suffix}`
}

function hasSensitivePath(detail: string): boolean {
  return detail
    .split(/[\s"'`{}\[\],:]+/)
    .some(token => token && isSensitivePath(token))
}

function safeEvidenceDetail(detail?: string): string {
  if (!detail?.trim()) return ''
  if (hasSensitivePath(detail)) return '[detalhe omitido por arquivo sensível]'
  return clampEvidence(redactSecrets(detail.trim()), EVIDENCE_DETAIL_CHARS)
}

/**
 * Prompt library cards, ahead of the task in every prompt that carries a
 * task. Clamped as its own block so a long instruction cannot crowd out the
 * task the way appending it to `prompt` before clamping would.
 */
function instructionsBlock(instructions: string[]): string {
  const clean = instructions.map(instruction => instruction.trim()).filter(Boolean)
  if (!clean.length) return ''
  return `INSTRUÇÕES SELECIONADAS:\n${clampText(clean.join('\n\n'), INSTRUCTION_CHARS)}\n\n`
}

const MAX_IMPROVEMENTS_PER_DEBATE = 4
const MAX_IMPROVEMENT_CHARS = 500

/** The respondente's role: evaluate the plan against a closed checklist of critical blockers. */
// CONSENSO: SIM/NÃO stays literal in every language: it is the sentinel
// `extractConsensus` matches, not prose, and the same is true of the plan block
// tag, PROVA:, MELHORIA: and BLOQUEIO:. Translating them would move the protocol, not the debate.
const RESPONDENTE_INSTRUCTION =
  'Evaluate the plan in the <plano-acordado> block above. ' +
  'If you agree with the plan, answer with CONSENSO: SIM. Any optional, non-blocking adjustments, ' +
  'preferences or ideas must be recorded as lines starting with MELHORIA: <suggestion> before CONSENSO: SIM. ' +
  'MELHORIA does not block consensus and will be presented directly to the user.\n\n' +
  'CONSENSO: NÃO is strictly reserved for critical blockers that make the plan impossible to execute or dangerous. ' +
  'You may only use CONSENSO: NÃO if your objection matches one of these criteria and you explicitly state it on a separate line BLOQUEIO: <criterion>:\n' +
  '1. Não executável — impossible steps, missing files/contracts, unviable sequence.\n' +
  '2. Premissa falsa comprovada — repository evidence or executed proof shows the problem does not exist or is different.\n' +
  '3. Risco real — data loss, security flaw, leak of secrets, breaking change, or unauthorized disproportionate cost.\n' +
  '4. Restrição violada — violates explicit user constraints, selected instructions, or repository rules (AGENTS.md / CLAUDE.md).\n' +
  '5. Fora do escopo — addresses a problem other than the requested task.\n\n' +
  'Do not use CONSENSO: NÃO for stylistic preferences, alternative implementations, or desirable refactors: record those with MELHORIA:. ' +
  `Do not answer CONSENSO: SIM without having established that the proof on the ${PLAN_PROOF_MARKER} line ` +
  'fails today: run it and report the exit code, if you have tools for that; otherwise state exactly what ' +
  'output it produces today and why that is a failure. Refuse consensus if it is not executable as ' +
  'described, if you cannot assert that it fails today, or if it could pass without the problem having ' +
  'been solved. A proof approved with nobody checking has already closed a debate here: it passed from ' +
  'the start, and that only surfaced after the plan was agreed and paid for.'

/**
 * How a consensus round is allowed to spend the subscription.
 *
 * `harness` decides what the round carries before it says anything. Measured on
 * this project with the Agent SDK: the Claude Code preset plus the
 * user/project/local setting sources cost ~12.300 tokens even with every tool
 * removed, against ~480 for a bare system prompt. A one-turn rebuttal has no
 * use for CLAUDE.md, skills or plugins, so it runs isolated.
 */
export type ClaudeConsensusPolicy = {
  /** Shown in the consumption report. `réplica` is numbered per turn. */
  label: string
  ephemeral: boolean
  sessionKey?: string
  /** `project` keeps the Claude Code preset and the filesystem settings. */
  harness: 'project' | 'isolated'
  /** Replaces the preset entirely. Only read when `harness` is `isolated`. */
  systemPrompt?: string
  tools: string[]
  disallowedTools?: string[]
  maxTurns: number
  /**
   * Stated only by a stage that wants less than the server's backstop. Left
   * out, the round runs under the backstop — which is the honest default for a
   * stage whose length is bounded by its steps rather than by a price.
   */
  maxBudgetUsd?: number
  effort: EffortLevel
}

/**
 * The spending limits every round gets, whatever the caller passes.
 *
 * A round used to reach the SDK uncapped whenever no policy was given, and the
 * implementation — write tools, full harness, long agentic loop — is exactly
 * the call site that passes none. One measured turn cost US$ 78,62 over
 * 66.229.313 context tokens that way. This ceiling is deliberately generous:
 * it is a backstop against an unbounded loop, not the budget of a stage. A
 * stage that wants less says so in its own policy; nothing can ask for more.
 *
 * US$ 5 was not generous enough to be only a backstop. A preparation measured
 * at US$ 1,34 on Sonnet is roughly US$ 6,70 on Opus — same task, same steps,
 * five times the price per token — so the ordinary case on the model this
 * platform plans to plan with would have been cut off by the safety limit.
 * US$ 10 is still an order of magnitude below the incident that created it.
 */
export const ROUND_LIMIT_CEILING = {
  maxTurns: 50,
  maxBudgetUsd: 10,
} as const

export type RoundLimits = {
  maxTurns: number
  maxBudgetUsd: number
}

/**
 * How much thinking a round is allowed to do, in the SDK's own vocabulary.
 *
 * The SDK default is `high` — deep reasoning — and it applies to every round
 * that does not state a level. The stages with a policy always stated one; the
 * implementation and a plain turn never did, so the two longest and most
 * tool-heavy rounds of the whole flow have been reasoning at the deepest
 * setting because nobody chose otherwise. Same shape of defect as the missing
 * spending cap: an omission resolving to the most expensive option.
 */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export type EffortLevel = (typeof EFFORT_LEVELS)[number]

/** What a round runs at when neither the user nor its stage said anything. */
export const DEFAULT_EFFORT: EffortLevel = 'medium'

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === 'string' && (EFFORT_LEVELS as readonly string[]).includes(value)
}

/**
 * A level the user picked in the interface wins over every stage, by explicit
 * decision: one control that means what it says beats four that interact.
 * Without a pick, each stage keeps the level it chose deliberately — a rebuttal
 * has no tools and no use for deep reasoning — and a round with no stage at all
 * falls to `medium` rather than to the SDK's expensive default.
 */
export function resolveEffort(requested: unknown, stage?: EffortLevel): EffortLevel {
  if (isEffortLevel(requested)) return requested
  return stage ?? DEFAULT_EFFORT
}

/** The implementation is the one expensive stage, so its cap is explicit. */
export const CONSENSUS_IMPLEMENTATION_LIMITS: RoundLimits = {
  // 30 was consumed by verification alone on a real plan: the round read 38
  // files, grepped 21 times and ended on its cap without a single edit. The
  // implementer is the cheap side — 4,2 million tokens of context measured at
  // US$ 0,18, 86% served from cache — so steps here buy work, not risk.
  maxTurns: 40,
  maxBudgetUsd: 3,
}

/**
 * A limit is only honoured when it is a finite positive number inside the
 * ceiling. Anything else — absent, null, NaN, zero, negative, infinite, or the
 * string an unvalidated JSON body carries — is treated as "not stated" and
 * falls back to the ceiling, never to "unlimited".
 */
function boundedLimit(value: unknown, ceiling: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ceiling
  return Math.min(value, ceiling)
}

export function roundLimits(
  stage?: { maxTurns?: unknown; maxBudgetUsd?: unknown },
): RoundLimits {
  return {
    maxTurns: boundedLimit(stage?.maxTurns, ROUND_LIMIT_CEILING.maxTurns),
    maxBudgetUsd: boundedLimit(stage?.maxBudgetUsd, ROUND_LIMIT_CEILING.maxBudgetUsd),
  }
}

const CONSENSUS_GRAPH_TOOLS = [
  'mcp__code-review-graph__detect_changes_tool',
  'mcp__code-review-graph__get_impact_radius_tool',
  'mcp__code-review-graph__get_minimal_context_tool',
  'mcp__code-review-graph__get_review_context_tool',
  'mcp__code-review-graph__query_graph_tool',
]

// Measured on this project: the preparation carries ~31.900 tokens, of which
// ~17.000 are the code-review-graph schemas. Dropping the graph would cut it to
// ~15.000, but that is a capability decision, not a cleanup.
//
// maxTurns used to be 8, then 20. In real use on this project it kept
// hitting the cap mid-investigation — the last run at 20 spent $0.92 of the
// $1.50 budget across 970.147 tokens of context and never formed a position,
// so the debate started with nothing to debate. `maxBudgetUsd` is the actual
// dollar backstop; maxTurns only needs to be generous enough that the budget,
// not the turn count, is what stops a real investigation.
export const CONSENSUS_PREPARATION_POLICY: ClaudeConsensusPolicy = {
  label: 'preparação',
  ephemeral: true,
  harness: 'project',
  tools: ['Read', 'Grep', 'Glob', ...CONSENSUS_GRAPH_TOOLS],
  maxTurns: 35,
  // No budget of its own, deliberately. A price is a bad way for this stage to
  // say "enough": the same investigation costs five times more on Opus than on
  // Sonnet, so a fixed allowance would end it on one model and not on the
  // other — a limit that depends on who was picked rather than on the work.
  // Steps mean the same thing on every model, so the steps are the limit and
  // the money is left to the server's backstop.
  effort: 'medium',
}

const CONSENSUS_REBUTTAL_SYSTEM_PROMPT =
  'You are a senior software engineer debating a technical plan with another engineer. ' +
  'You have Read, Grep and Glob over the repository, read-only: check in the code what the plan ' +
  'claims before accepting or refusing it, and say what you read. Do not edit anything and do not ' +
  'run commands — you have no way to. Responda em português do Brasil, concisely, without repeating analysis ' +
  'already made and without agreeing merely to end the debate.'

/**
 * The other seat at the table. It used to run with `tools: []`, judging the
 * plan by its text alone — and it showed: a debate here closed on a `PROVA:`
 * line that already passed, because no seat could open a file to notice.
 *
 * The harness stays `isolated`. The Claude Code preset plus the filesystem
 * settings cost ~12.300 tokens per rebuttal, and across ten rounds and two
 * seats that is the most expensive part of a debate that has no use for
 * CLAUDE.md, skills or MCP. Read, Grep and Glob are built into the SDK and
 * need none of it, so the seat gets the eyes without the baggage.
 *
 * Read-only on purpose. The seat argues about the plan; it does not carry it
 * out, and it cannot run the proof it is asked to judge — which is exactly why
 * `RESPONDENTE_INSTRUCTION` makes the plan state today's output instead.
 *
 * `maxTurns` had to leave 1: a single turn with tools is a seat that calls
 * Read once and is cut off before it answers. The budget rose with it, because
 * reading files is what now fills the context.
 */
export const CONSENSUS_REBUTTAL_POLICY: ClaudeConsensusPolicy = {
  label: 'réplica',
  ephemeral: true,
  harness: 'isolated',
  systemPrompt: CONSENSUS_REBUTTAL_SYSTEM_PROMPT,
  tools: ['Read', 'Grep', 'Glob'],
  disallowedTools: ['mcp__*'],
  maxTurns: 12,
  maxBudgetUsd: 0.8,
  effort: 'low',
}

const CONSENSUS_REVIEWER_SYSTEM_PROMPT =
  'You are a senior software engineer reviewing the plan agreed between two other engineers ' +
  '(Claude Code and Codex). You have no tools and cannot inspect the project: answer only from what ' +
  'is already written in this message. Responda em português do Brasil, concisely. Point out flaws, risks and gaps ' +
  'in the plan; if it is sound, say it is sound and why. Do not rewrite the plan: your opinion is ' +
  'advisory.'

export const CONSENSUS_REVIEWER_POLICY: ClaudeConsensusPolicy = {
  label: 'revisor',
  ephemeral: true,
  harness: 'isolated',
  systemPrompt: CONSENSUS_REVIEWER_SYSTEM_PROMPT,
  tools: [],
  disallowedTools: ['mcp__*'],
  maxTurns: 1,
  maxBudgetUsd: 0.25,
  effort: 'low',
}

const CHAT_CONSULTATION_SYSTEM_PROMPT =
  'You are a specialist invited into an open conversation between the user and another assistant. ' +
  'Answer the latest message directly and concisely. Responda sempre em português do Brasil; add what only your perspective ' +
  'contributes: corrections, risks the main answer missed, and concrete alternatives. Do not restate ' +
  'what was already said, and do not implement anything.'

/**
 * Chat mode with agents: a participant is consulted once per turn, after the
 * main answer, with no debate rounds, plan block or consensus marker. The
 * conversation itself stays free — these policies only bound the consultation.
 */
export const CHAT_CONSULTATION_REPO_POLICY: ClaudeConsensusPolicy = {
  label: 'consulta',
  ephemeral: false,
  sessionKey: 'consulta',
  harness: 'isolated',
  systemPrompt: CHAT_CONSULTATION_SYSTEM_PROMPT,
  tools: ['Read', 'Grep', 'Glob'],
  disallowedTools: ['mcp__*'],
  maxTurns: 12,
  maxBudgetUsd: 0.8,
  effort: 'low',
}

export const CHAT_CONSULTATION_OPINION_POLICY: ClaudeConsensusPolicy = {
  ...CHAT_CONSULTATION_REPO_POLICY,
  tools: [],
}


/**
 * The plan block is the thing under vote. Clamping a position by raw length
 * cut into it: measured on a real debate, positions of 8.013 and 6.068
 * characters reached the respondent as their first 2.500, so it approved a
 * plan whose end it never read — and the brain revised from a copy of its own
 * plan with the tail missing. The prose around the block is still clamped;
 * that part is context, not the decision.
 */
export function clampPosition(position: string, max: number): string {
  // Structural, not approving: a plan still missing its proof is protected
  // exactly like an agreed one, so the criticism it needs can be written
  // against the whole of it.
  const extracted = extractPlanBlock(position)
  if (!extracted.ok) return clampText(position, max)
  const start = position.indexOf(PLAN_BLOCK_OPEN)
  const block = position.slice(start)
  const prose = position.slice(0, start)
  const room = max - block.length
  if (room <= 0) return block
  return `${clampText(prose, room)}${block}`
}

type StreamEvent = Record<string, unknown> & { type: string }

/**
 * A voice in the debate, named by the runtime that carries it.
 *
 * The debate used to be two fixed channels — the Agent SDK and the Codex
 * app-server — with a boolean deciding which spoke first. That made "who
 * debates" a property of the code rather than of the user's choice, and it is
 * why the Codex needed a selector of its own. A participant is now just a model
 * plus the runtime that runs it, so the same list can offer all of them.
 */
export type DebateParticipant = {
  runtime: 'claude' | 'codex' | 'kiro' | 'antigravity'
  /** Assigned by the server: 0 is the brain, respondents start at 1. */
  seat?: number
  /** Only meaningful for the Claude runtime; the Codex has no provider profile. */
  providerId?: string
  modelId?: string
  /** What the seat is allowed to use when forming its opinion. */
  access?: ParticipantAccess | 'repo-write'
  /**
   * `repo-write` is reserved for the direct Kiro Chat brain. Participant
   * seats still reject it at the HTTP boundary and in the debate validator.
   */
  /**
   * The level this seat runs at, already in the vocabulary of its runtime.
   * Absent falls back to the turn's level, which is what the model that opens
   * the debate was set to.
   */
  effort?: string
  label: string
}

function hasRepositoryAccess(voice: DebateParticipant): boolean {
  if (voice.runtime === 'antigravity') return false
  return voice.runtime === 'kiro'
    ? voice.access === 'repo-read'
    : (voice.access ?? 'repo') === 'repo'
}

/** A tool invocation observed while a debate seat is forming its position. */
export type ConsensusToolUse = {
  name: string
  detail?: string
  itemId?: string
}

/** Observer shared by the HTTP adapter and the debate's evidence pool. */
export type ConsensusToolObserver = (toolName: string, detail?: string, itemId?: string) => void

export type ConsensusCodexClient = {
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
}

/** Executes one Kiro debate round without exposing ACP details. */
export type ConsensusKiroRunner = (
  participant: DebateParticipant,
  prompt: string,
  round: number,
) => Promise<string>

/** Executes one Antigravity debate round without exposing ACP details. */
export type ConsensusAntigravityRunner = (
  participant: DebateParticipant,
  prompt: string,
  round: number,
) => Promise<string>

/**
 * What actually happened when the plan's own proof was run.
 *
 * `failed` is the state the plan promised: the check does not pass yet, so
 * there is a real problem to solve. `passed` means the plan described a
 * problem that is not there. `inconclusive` covers everything that stopped the
 * check from running at all — refused, absent, timed out — and is deliberately
 * not a veto: a verifier that blocks on its own inability to run prevents the
 * debate from ever converging, which is worse than not verifying.
 */
export type PlanProofRun =
  | { state: 'failed'; exitCode: number; output: string }
  | { state: 'passed'; output: string }
  | { state: 'inconclusive'; reason: string }

export type EscalationTrigger = 'divergence' | 'proof_refuted' | 'invalid_plan'

export type EscalationEvent = {
  type: 'escalation'
  trigger: EscalationTrigger
  round: number
  from: string
  to: string
}

export type ConsensusDebate = {
  codex: ConsensusCodexClient
  cache: TranslationCache
  sessionId: string
  /** The user task, already translated, as sent to Claude. */
  prompt: string
  /** Prompt library cards selected for this turn, ahead of the task in every round. */
  instructions?: string[]
  /** Trusted platform skills, resolved by ID before orchestration starts. */
  skills?: PlatformSkill[]
  /** Claude's opening position, produced before Codex joins. Only used when Claude leads. */
  claudePosition: string
  runClaudeRound: (
    prompt: string,
    policy?: ClaudeConsensusPolicy,
    overrides?: { providerId?: string; modelId?: string; effort?: string; sessionKey?: string },
    onToolUse?: ConsensusToolObserver,
  ) => Promise<string>
  /** Kiro opening/revision and respondent rounds share this domain port. */
  runKiroRound?: ConsensusKiroRunner
  /** Antigravity opening/revision and respondent rounds share this domain port. */
  runAntigravityRound?: ConsensusAntigravityRunner
  emit: (event: StreamEvent) => void
  appendHistory: (event: Record<string, unknown>, text?: string) => Promise<void>
  /** The brain's only durable context writes: closure or proof refutation. */
  onContextEntries?: (entries: ContextEntryDraft[]) => Promise<void>
  /** Called once for every completed Codex turn; the current protocol exposes no usage. */
  onRoundUsage?: (usage: TaskRoundUsage) => void
  /** Optional same-runtime brain used only after an objective escalation. */
  fallback?: DebateParticipant
  /** Consecutive invalid-plan count carried by a reopened debate cycle. */
  initialInvalidPlanStreak?: number
  /** Lets the turn keep the one-escalation state across reopened cycles. */
  onEscalation?: (participant: DebateParticipant, event: EscalationEvent) => void
  onPlanValidation?: (valid: boolean, round: number, consecutiveInvalid: number) => void
  requestElicitation: (event: StreamEvent) => Promise<InteractionResponse>
  signal?: AbortSignal
  model?: string
  displayModel?: string
  /**
   * Reasoning level for the Codex side, in the app-server's vocabulary. Absent
   * means the user picked none, and each Codex model keeps the
   * `defaultReasoningEffort` it declares — `low` on gpt-5.6-sol.
   */
  effort?: string
  maxRounds?: number
  /** The voice that carries the `<plano-acordado>` block and revises it. */
  brain: DebateParticipant
  /** Who debates with the brain. One or two, in the order the user picked them. */
  respondents: DebateParticipant[]
  /** Read events collected while the opening voice prepared its position. */
  initialEvidence?: ConsensusToolUse[]
  /** Human direction attached to a plan revision or redirection. */
  planningFeedback?: string
  /** Reviewer pareceres from a previous cycle, loaded as context for a new debate. */
  reviewContext?: string
  /**
   * Called exactly once with the artifact the debate settled on: an agreed plan
   * or, on an impasse that preserved a syntactically valid block, a non-consensus
   * draft. The caller decides what happens to it — never the debate itself.
   */
  onArtifact?: (artifact: ImplementationArtifact) => void
  /**
   * Runs the plan's PROVA and reports what happened. Absent means no grounding
   * is available and the debate closes on agreement alone, as it always did.
   */
  runPlanProof?: (proof: string) => Promise<PlanProofRun>
  /** Anexos enviados pelo usuário (imagens, PDFs, texto/código) para incluir nos turns do Codex. */
  attachments?: CodexAttachment[]
}

export type ConsensusDebateResult =
  | { outcome: 'reached'; round: number; improvements?: string[] }
  | { outcome: 'impasse'; rounds: number }

export async function runConsensusDebate(debate: ConsensusDebate): Promise<ConsensusDebateResult> {
  const { codex, cache, sessionId, prompt, emit, appendHistory } = debate
  const maxRounds = debate.maxRounds ?? MAX_CONSENSUS_ROUNDS
  const brain = debate.brain
  if (debate.fallback && debate.fallback.runtime !== brain.runtime) {
    throw new Error('O fallback precisa usar o mesmo runtime do cérebro.')
  }
  const respondents = debate.respondents.length ? debate.respondents : []
  const instructions = instructionsBlock(debate.instructions ?? [])
  const reviewContext = debate.reviewContext
    ? `REVIEWER OPINIONS:\n${clampText(debate.reviewContext, REVIEW_CONTEXT_CHARS)}\n\n`
    : ''
  type StoredEvidence = {
    round: number
    seat?: number
    participant: string
    tool: string
    detail?: string
    itemId?: string
  }
  const evidencePool: StoredEvidence[] = []
  const evidenceKeys = new Set<string>()
  const storeEvidence = (
    voice: DebateParticipant,
    round: number,
    use: ConsensusToolUse,
    identity: string,
  ): boolean => {
    if (!isRepositoryReadTool(use.name)) return false
    const key = `${round}:${voice.seat ?? voice.label}:${use.itemId ?? identity}`
    if (evidenceKeys.has(key)) return false
    evidenceKeys.add(key)
    if (evidencePool.length < MAX_EVIDENCE_ENTRIES) {
      const detail = safeEvidenceDetail(use.detail)
      evidencePool.push({
        round,
        ...(voice.seat !== undefined ? { seat: voice.seat } : {}),
        participant: voice.label,
        tool: use.name,
        ...(detail ? { detail } : {}),
        ...(use.itemId ? { itemId: use.itemId } : {}),
      })
    }
    return true
  }
  const evidenceBlock = (): string => {
    if (!evidencePool.length) return ''
    const lines = evidencePool.map(entry => {
      const identity = [
        `rodada ${entry.round}`,
        entry.seat === undefined ? undefined : `assento ${entry.seat}`,
        entry.participant,
        entry.tool,
      ].filter(Boolean).join(' · ')
      return `- ${identity}${entry.detail ? `: ${entry.detail}` : ''}`
    })
    return clampEvidence(`EVIDÊNCIA JÁ LEVANTADA:\n${lines.join('\n')}\n\n`, EVIDENCE_CHARS)
  }
  let initialEvidenceCount = 0
  for (const [index, use] of (debate.initialEvidence ?? []).entries()) {
    if (storeEvidence(brain, 0, use, `preparation:${index}`)) initialEvidenceCount += 1
  }
  const emitParticipantStatus = (
    voice: DebateParticipant,
    round: number,
    state: 'queued' | 'running' | 'done',
    extra: Record<string, unknown> = {},
  ): void => {
    const access = voice.access ?? 'repo'
    emit({
      type: 'participant_status',
      label: voice.label,
      runtime: voice.runtime,
      access,
      ...(voice.seat !== undefined ? { seat: voice.seat } : {}),
      ...(voice.providerId ? { providerId: voice.providerId } : {}),
      ...(voice.modelId ? { modelId: voice.modelId } : {}),
      ...(voice.effort ? { effort: voice.effort } : {}),
      round,
      state,
      evidence: 0,
      tokens: null,
      ...extra,
    })
  }

  let activeBrain = brain
  let escalationUsed = false
  let invalidPlanStreak = Math.max(0, debate.initialInvalidPlanStreak ?? 0)
  let queuedBrainRound: number | undefined
  const allVoices = (): DebateParticipant[] => [activeBrain, ...respondents]
  const activateEscalation = async (trigger: EscalationTrigger, round: number): Promise<void> => {
    if (!debate.fallback || escalationUsed) return
    const from = activeBrain
    const next = {
      ...debate.fallback,
      seat: from.seat ?? 0,
      access: debate.fallback.access ?? from.access ?? 'repo',
    }
    escalationUsed = true
    activeBrain = next
    queuedBrainRound = round + 1
    const event: EscalationEvent = {
      type: 'escalation',
      trigger,
      round,
      from: from.label,
      to: next.label,
    }
    emit(event)
    await appendHistory(event)
    debate.onEscalation?.(next, event)
    emitParticipantStatus(next, round + 1, 'queued')
  }

  // The brain's opening. A Claude brain prepared it before the debate started;
  // a Codex brain has to speak first to produce one.
  let brainPosition = brain.runtime === 'claude' ? debate.claudePosition : ''
  let lastValidBlock: { plan: string; roundOfOrigin: number } | undefined
  const positionLog: Array<{ round: number; text: string }> = []
  const recordBrainPosition = (text: string, round: number): void => {
    const validated = validatePlanBlock(text)
    if (validated.ok) lastValidBlock = { plan: validated.plan, roundOfOrigin: round }
    const body = extractConsensus(text).text
    if (body) positionLog.push({ round, text: body })
  }
  if (brainPosition) recordBrainPosition(brainPosition, 1)

  const usesCodex = [brain, ...respondents].some(voice => voice.runtime === 'codex')
  let codexThreadId = await readCodexThreadMapping(cache, sessionId)
  if (usesCodex) {
    const resolvedThreadId = await codex.startOrResumeThread(codexThreadId, debate.signal)
    if (resolvedThreadId !== codexThreadId) {
      codexThreadId = resolvedThreadId
      await writeCodexThreadMapping(cache, sessionId, codexThreadId)
    }
  }
  emit({ type: 'consensus', phase: 'started', rounds: maxRounds, threadId: codexThreadId })
  await appendHistory({ type: 'consensus', phase: 'started', rounds: maxRounds })

  let reachedConsensus = false
  let reachedRound = 0
  let reachedImprovements: string[] | undefined
  // What the proof actually printed, carried into the next revision. Argument
  // is what the seats produce; this is the only line in the debate that came
  // from running something.
  let groundingEvidence = ''
  // Result cached from a proof the platform already executed mid-debate, keyed
  // by the exact proof line. Agreement reuses it instead of paying a second
  // execution for a command whose outcome cannot have changed.
  let groundedProof: { proof: string; run: PlanProofRun } | undefined
  let convergenceAttempted = false
  let convergenceDirective = ''
  /**
   * Runs the plan's PROVA line as soon as a valid plan block exists, before the
   * respondents vote. A refusal that today rests on "assert the proof fails
   * today" without tools becomes a judgment over an executed exit code.
   */
  const probePlanProof = async (round: number): Promise<boolean> => {
    if (!debate.runPlanProof || !brainPosition) return false
    const probe = validatePlanBlock(brainPosition)
    if (!probe.ok) return false
    if (groundedProof?.proof === probe.proof) return true
    const run = await debate.runPlanProof(probe.proof)
    groundedProof = { proof: probe.proof, run }
    const settled =
      run.state === 'failed'
        ? {
            type: 'consensus', phase: 'proof_grounded', round, proof: probe.proof,
            exitCode: run.exitCode,
            message: `A prova do plano foi executada durante o debate e falhou hoje (saída ${run.exitCode}); o resultado real entra como evidência para os participantes.`,
          }
        : run.state === 'passed'
          ? {
              type: 'consensus', phase: 'proof_refuted', round, proof: probe.proof,
              message:
                'A prova do plano já passa hoje, antes de qualquer implementação. O plano descreve ' +
                'um problema que não está lá; o consenso não fecha e o debate continua com a saída real.',
            }
          : {
              type: 'consensus', phase: 'proof_inconclusive', round, proof: probe.proof,
              message: `A prova do plano não pôde ser executada durante o debate: ${run.reason}. O debate segue sem essa evidência.`,
            }
    emit(settled)
    await appendHistory(settled)
    if (run.state === 'failed') {
      groundingEvidence =
        `EXECUTED PROOF — the platform ran the plan's proof mid-debate and it fails today:\n` +
        `$ ${probe.proof}\nexit ${run.exitCode}\n${clampText(run.output, PROOF_OUTPUT_CHARS)}`
    } else if (run.state === 'passed') {
      await debate.onContextEntries?.([{
        kind: 'refuted',
        text: `Plano refutado pela prova ${probe.proof}: ${probe.plan}`,
      }])
      await activateEscalation('proof_refuted', round)
      groundingEvidence =
        `EXECUTED PROOF — the plan states this check fails today. It was run, and it passes:\n` +
        `$ ${probe.proof}\nexit 0\n${clampText(run.output, PROOF_OUTPUT_CHARS)}\n\n` +
        'The plan rests on a false premise. Do not re-argue it: establish what actually fails ' +
        'today, and either name a proof that does fail or change the plan to the real problem.'
      return true
    }
    return true
  }
  /**
   * The executed-proof note that replaces the faith-based demand: a respondent
   * who could not run anything no longer has to "assert" the failure — the
   * platform ran it and the exit code is in the message.
   */
  const executedProofNote = (): string => {
    if (!groundedProof || groundedProof.run.state !== 'failed') return ''
    const output = clampText(groundedProof.run.output, PROOF_OUTPUT_CHARS)
    return (
      `\n\nEXECUTED PROOF OVERRIDES THE CHECKLIST DEMAND ABOVE: the platform already ran the plan's ` +
      `PROVA line and it fails today:\n$ ${groundedProof.proof}\nexit ${groundedProof.run.exitCode}\n${output}\n\n` +
      'Treat this executed result as established evidence. You do not need to re-derive the failure, ' +
      'and you must NOT refuse consensus merely because you could not run the command yourself: ' +
      'judge the plan on the checklist criteria alone.'
    )
  }
  const closeAgreement = async (
    plan: string,
    round: number,
    improvements?: string[],
  ): Promise<void> => {
    reachedConsensus = true
    reachedRound = round
    reachedImprovements = improvements
    emit({
      type: 'consensus',
      phase: 'reached',
      round,
      ...(improvements?.length ? { improvements } : {}),
    })
    const planEvent = {
      type: 'consensus_plan',
      plan,
      round,
      model: activeBrain.modelId ?? debate.displayModel,
      ...(improvements?.length ? { improvements } : {}),
    }
    emit(planEvent)
    await appendHistory(planEvent, plan)
    await appendHistory({
      type: 'consensus',
      phase: 'reached',
      round,
      ...(improvements?.length ? { improvements } : {}),
    })
    await debate.onContextEntries?.([{ kind: 'decision', text: plan }])
    debate.onArtifact?.({
      kind: 'agreed-plan',
      plan,
      ...(improvements?.length ? { improvements } : {}),
    })
  }

  /** One voice, one turn. The runtime decides how it speaks, not what it says. */
  const speak = async (
    voice: DebateParticipant,
    text: string,
    round: number,
    options: { allowRepositoryTools: boolean; policy?: ClaudeConsensusPolicy },
  ): Promise<{ text: string; evidence: number }> => {
    // What this voice actually runs, not the turn's Codex default: a debate
    // whose respondente is another model would otherwise attribute its words
    // to the model the user never picked for that seat.
    const spokenModel = voice.modelId ?? debate.displayModel
    const allowRepositoryTools = options.allowRepositoryTools
    let evidence = 0
    const countedReadItems = new Set<string>()
    let observedReadTools = 0
    const countReadTool = (name: string, detail?: string, itemId?: string): void => {
      if (!allowRepositoryTools || !hasRepositoryAccess(voice)) return
      if (!isRepositoryReadTool(name)) return
      observedReadTools += 1
      const key = itemId || `${name}:${evidence}`
      if (countedReadItems.has(key)) return
      countedReadItems.add(key)
      evidence += 1
      storeEvidence(voice, round, { name, detail, itemId }, `${observedReadTools}`)
    }
    if (voice.runtime === 'kiro') {
      if (voice.access !== 'opinion' && voice.access !== 'repo-read') {
        throw new Error('Participantes Kiro aceitam somente acesso de opinião ou repo-read nesta fase.')
      }
      if (!debate.runKiroRound) {
        throw new Error('A execução de respondentes Kiro não foi configurada para este debate.')
      }
    }
    if (voice.runtime === 'antigravity') {
      if (voice.access !== 'opinion') {
        throw new Error('Participantes Antigravity aceitam somente acesso de opinião nesta fase.')
      }
      if (!debate.runAntigravityRound) {
        throw new Error('A execução de respondentes Antigravity não foi configurada para este debate.')
      }
    }
    emitParticipantStatus(voice, round, 'running')
    const phaseEvent = {
      type: 'consensus',
      phase: voice.runtime === 'codex'
        ? 'codex'
        : voice.runtime === 'kiro'
          ? 'kiro'
          : voice.runtime === 'antigravity'
            ? 'antigravity'
            : 'claude',
      round,
      participant: voice.label,
      ...(voice.runtime !== 'claude' ? { model: spokenModel } : {}),
    }
    // Persistido junto do emit: sem ele, o recarregamento da sessão perde os
    // separadores "em ação · rodada N" e as posições do debate se reagrupam
    // de um jeito que nunca existiu na tela.
    emit(phaseEvent)
    await appendHistory(phaseEvent)
    if (voice.runtime === 'claude') {
      // The same override the reviewers already use: an arbitrary provider and
      // model on an ephemeral round. An opinion seat or a non-investigator repo
      // seat gets the no-tool reviewer policy; only the investigator gets the
      // read-only rebuttal policy.
      const policy = options.policy ?? (
        allowRepositoryTools && (voice.access ?? 'repo') === 'repo'
          ? CONSENSUS_REBUTTAL_POLICY
          : CONSENSUS_REVIEWER_POLICY
      )
      const spoken = await debate.runClaudeRound(text, policy, {
        ...(voice.providerId ? { providerId: voice.providerId } : {}),
        ...(voice.modelId ? { modelId: voice.modelId } : {}),
        ...(voice.effort ? { effort: voice.effort } : {}),
        ...(voice === activeBrain
          ? {}
          : { sessionKey: `participant-${voice.seat ?? voice.label}` }),
      }, (toolName, detail, itemId) => countReadTool(toolName, detail, itemId))
      return { text: spoken, evidence }
    }
    if (voice.runtime === 'kiro') {
      if (!debate.runKiroRound) {
        throw new Error('A execução de respondentes Kiro não foi configurada para este debate.')
      }
      const spoken = await debate.runKiroRound(voice, text, round)
      return { text: spoken, evidence }
    }
    if (voice.runtime === 'antigravity') {
      if (!debate.runAntigravityRound) {
        throw new Error('A execução de respondentes Antigravity não foi configurada para este debate.')
      }
      const spoken = await debate.runAntigravityRound(voice, text, round)
      return { text: spoken, evidence }
    }
    let reasoning = ''
    let rawReasoning = ''
    const activities: Array<Record<string, unknown>> = []
    const onCodexEvent = (event: CodexStreamEvent) => {
      if (event.type === 'message_delta') {
        emit({
          type: 'claude_delta',
          delta: event.delta,
          itemId: event.itemId,
          origin: 'debate',
          speakerLabel: voice.label,
          speakerRuntime: 'codex',
          round,
        })
      } else if (event.type === 'reasoning') {
        if (event.raw) rawReasoning += event.delta
        else reasoning += event.delta
        emit({ type: 'codex_reasoning_delta', delta: event.delta, raw: event.raw, round })
      } else if (event.type === 'activity') {
        if (event.lifecycle === 'completed') {
          countReadTool(event.name, toolSummary(event.details), event.itemId)
        }
        const activity = {
          type: 'codex_activity', name: event.name, details: toolSummary(event.details), round,
          itemId: event.itemId, lifecycle: event.lifecycle,
        }
        // Both phases carry the same item, so persisting both wrote every
        // activity to the history twice. Only the completed phase is durable;
        // `started` stays a live signal for the interface.
        if (event.lifecycle === 'completed') activities.push(activity)
        emit(activity)
      } else if (event.type === 'diff') {
        const activity = { type: 'codex_activity', name: 'diff', details: event.diff, round }
        activities.push(activity)
        emit(activity)
      } else if (event.type === 'plan') {
        const activity = { type: 'codex_activity', name: 'plano', details: toolSummary(event.plan), round }
        activities.push(activity)
        emit(activity)
      } else if (event.type === 'warning') {
        emit({ type: 'codex_warning', message: event.message, round })
      }
    }
    const onCodexRequest = async (request: CodexServerRequest): Promise<Record<string, unknown>> => {
      const params = request.params
      const response = await debate.requestElicitation({
        type: 'interaction',
        kind: 'codex_elicitation',
        serverName: typeof params.serverName === 'string' ? params.serverName : 'MCP',
        mode: typeof params.mode === 'string' ? params.mode : 'form',
        message: typeof params.message === 'string' ? params.message : 'O Codex precisa de uma resposta.',
        requestedSchema:
          params.requestedSchema && typeof params.requestedSchema === 'object'
            ? params.requestedSchema
            : { type: 'object', properties: {} },
        url: typeof params.url === 'string' ? params.url : undefined,
        round,
      })
      return codexElicitationResult(response)
    }
    const result = await codex.runTurn(
      codexThreadId ?? '',
      text,
      onCodexEvent,
      debate.signal,
      voice.modelId ?? debate.model,
      onCodexRequest,
      voice.effort ?? debate.effort,
      debate.attachments,
    )
    // The Codex app-server result has no token or cost fields. Counting the
    // completed round as unpriced is honest and keeps it visible in the task
    // subtotal instead of silently treating it as free.
    debate.onRoundUsage?.({ priced: false })
    for (const activity of activities) await appendHistory(activity)
    const finalReasoning = reasoning || result.reasoning
    const finalRawReasoning = rawReasoning || result.rawReasoning
    if (finalReasoning || finalRawReasoning) {
      const thought = {
        type: 'codex_reasoning', text: finalReasoning, rawText: finalRawReasoning,
        round, model: spokenModel,
      }
      emit({ ...thought, type: 'codex_reasoning_complete' })
      await appendHistory(thought)
    }
    const shown = extractConsensus(result.text).text
    if (shown) {
      const codexMessage = {
        type: 'codex_message',
        text: shown,
        html: markdown.render(shown),
        round,
        timestamp: Date.now(),
        model: spokenModel,
        origin: 'debate' as const,
        speakerRuntime: 'codex' as const,
      }
      emit(codexMessage)
      await appendHistory(codexMessage)
    }
    return { text: result.text, evidence }
  }

  const taskBlock = `${reviewContext}${instructions}${platformSkillBlock(debate.skills ?? [], 'planning')}ORIGINAL TASK:\n${clampText(prompt, ORIGINAL_TASK_CHARS)}\n\n`
  let requestedInvestigator: DebateParticipant | undefined


  for (let round = 1; round <= maxRounds; round += 1) {
    const brainCanInvestigate = !brainPosition && hasRepositoryAccess(activeBrain)
    // A fresh read is paid for once per exchange. A later investigation is
    // earned only by an explicit insufficiency marker from the prior round.
    const defaultInvestigator = round === 1
      ? respondents.find(hasRepositoryAccess)
      // Claude rebuttals are isolated ephemeral rounds and need to retain the
      // route credentials on every exchange. Codex keeps its existing thread
      // contract: only its opening respondent turn may inspect afresh unless
      // an explicit insufficiency marker earns another investigation.
      : respondents.find(voice => voice.runtime === 'claude' && hasRepositoryAccess(voice))
    const investigator = requestedInvestigator && hasRepositoryAccess(requestedInvestigator)
      ? requestedInvestigator
      : defaultInvestigator
    requestedInvestigator = undefined
    for (const voice of allVoices()) {
      if (voice === activeBrain && queuedBrainRound === round) continue
      emitParticipantStatus(voice, round, 'queued')
    }
    if (!brainPosition) {
      const opening =
        'Open the debate by presenting your initial technical position on the task: inspect the project ' +
        'read-only, propose a solution and name the points the other participants will have to ' +
        `confront.\n\n${PLAN_BLOCK_REQUIREMENT}\n\n${platformSkillBlock(debate.skills ?? [], 'research')}${brainCanInvestigate ? platformSkillBlock(debate.skills ?? [], 'investigation') : ''}${taskBlock}`
      const openingResult = await speak(activeBrain, opening, round, { allowRepositoryTools: brainCanInvestigate })
      brainPosition = extractConsensus(openingResult.text).text
      emitParticipantStatus(activeBrain, round, 'done', {
        evidence: Math.max(openingResult.evidence, initialEvidenceCount),
      })
      recordBrainPosition(brainPosition, round)
    } else if (round === 1) {
      // Claude's first position is prepared just before this function is
      // called, so the debate receives the same terminal state even though
      // its `speak()` happened in the HTTP orchestrator.
      emitParticipantStatus(activeBrain, round, 'done', { evidence: initialEvidenceCount })
    }

    // Ground the plan before anyone votes on it: the proof runs once per
    // distinct proof line, and a refuted plan skips the vote entirely — there
    // is nothing to agree with while the premise is false.
    let respondentsThisRound = respondents
    const probed = await probePlanProof(round)
    if (probed && groundedProof?.run.state === 'passed') {
      respondentsThisRound = []
    }
    const proofNote = executedProofNote()

    // Every respondent answers the same position, in the order the user picked
    // them. Consensus is unanimity: one objection and the plan goes back.
    const verdicts: Array<{
      label: string
      agreed?: boolean
      text: string
      improvements?: string[]
      blocker?: string
    }> = []
    const peerPositions: PeerPosition[] = []
    for (const respondent of respondentsThisRound) {
      const canInspectRepository = !brainCanInvestigate && respondent === investigator && hasRepositoryAccess(respondent)
      const instruction =
        round === 1
          ? canInspectRepository
            ? 'Talk technically with the plan\'s author: inspect the project read-only, confront the ' +
              'position, name only critical blockers from the checklist (or record non-blocking suggestions with MELHORIA:) ' +
              `and propose a common solution.\n\n${RESPONDENTE_INSTRUCTION}`
            : 'Judge the proposed plan from the text in this message, confront its premises, name ' +
              'only critical blockers from the checklist (or record non-blocking suggestions with MELHORIA:) ' +
              'and propose a common solution. You have no repository tools; do not ' +
              'inspect files or claim evidence that is not in the message. Use the evidence already ' +
              'listed and mark a separate line with EVIDÊNCIA_INSUFICIENTE: if it is not enough.\n\n' +
              RESPONDENTE_INSTRUCTION
          : canInspectRepository
            ? 'Continue the debate from the new position below. Inspect the project read-only only ' +
              'to resolve what the existing evidence cannot establish. Name only remaining critical blockers from the ' +
              `checklist or record non-blocking suggestions as MELHORIA:.\n\n${RESPONDENTE_INSTRUCTION}`
            : 'Continue the debate from the new position below. Do not use tools and do not re-inspect ' +
              'the project. Use the evidence already listed and mark a separate line with ' +
              'EVIDÊNCIA_INSUFICIENTE: if it is not enough. Name only remaining critical blockers from the ' +
              `checklist or record non-blocking suggestions as MELHORIA:.\n\n${RESPONDENTE_INSTRUCTION}`
      const spoken = await speak(
        respondent,
        `${round === 1 ? taskBlock : ''}${canInspectRepository ? platformSkillBlock(debate.skills ?? [], 'investigation') : ''}${evidenceBlock()}${peerPositionsBlock(
          peerPositions,
          'POSIÇÕES DOS COLEGAS NESTA RODADA:',
          'Considere as posições acima: construa sobre o que é correto, aponte divergência concreta quando houver e não repita o que já foi dito.',
        )}MOST RECENT POSITION FROM ${activeBrain.label}:\n` +
          `${clampPosition(brainPosition, CLAUDE_POSITION_CHARS)}\n\n${instruction}${proofNote}`,
        round,
        { allowRepositoryTools: canInspectRepository },
      )
      const parsed = extractConsensus(spoken.text)
      const hasImprovements = Boolean(parsed.improvements && parsed.improvements.length > 0)
      const verdictStatus =
        parsed.agreed === true
          ? hasImprovements
            ? 'agreed_with_improvements'
            : 'agreed'
          : parsed.agreed === false
            ? 'objected'
            : undefined
      emitParticipantStatus(
        respondent,
        round,
        'done',
        verdictStatus
          ? { verdict: verdictStatus, evidence: spoken.evidence }
          : { evidence: spoken.evidence },
      )
      verdicts.push({
        label: respondent.label,
        agreed: parsed.agreed,
        text: parsed.text,
        improvements: parsed.improvements,
        blocker: parsed.blocker,
      })
      peerPositions.push({ label: respondent.label, text: parsed.text })
      if (/EVIDÊNCIA_INSUFICIENTE\s*:/i.test(spoken.text)) {
        if (hasRepositoryAccess(respondent)) requestedInvestigator = respondent
        else if (!requestedInvestigator) requestedInvestigator = respondents.find(hasRepositoryAccess)
      }
    }

    if (verdicts.length && verdicts.every(verdict => verdict.agreed === true)) {
      let validated = validatePlanBlock(brainPosition)
      let repairAttempt = 0
      while (!validated.ok && repairAttempt < 2) {
        repairAttempt += 1
        const repairEvent = {
          type: 'consensus',
          phase: 'plan_repair',
          round,
          attempt: repairAttempt,
          reason: validated.reason,
          message:
            `Os participantes aceitaram o plano de ${activeBrain.label}, mas ` +
            (validated.reason === 'unproven'
              ? `o plano não nomeia a verificação que o prova: falta a linha ${PLAN_PROOF_MARKER}. `
              : 'falta o bloco <plano-acordado> válido. ') +
            `Reparando o formato do plano (tentativa ${repairAttempt}/2)…`,
        }
        emit(repairEvent)
        await appendHistory(repairEvent)

        const repairPrompt =
          `All participants have already agreed with your plan, but the agreed plan block could not be extracted ` +
          `because ${validated.reason === 'unproven' ? `it is missing the '${PLAN_PROOF_MARKER}' line` : 'it is missing a valid <plano-acordado> block'}.\n\n` +
          `Do NOT change the agreed decisions. Do NOT use tools. Re-emit ONLY your final agreed plan in the required format:\n\n` +
          `${PLAN_BLOCK_REQUIREMENT}\n\n` +
          `YOUR PREVIOUS POSITION:\n${clampPosition(brainPosition, CLAUDE_POSITION_CHARS)}`

        const repairResult = await speak(activeBrain, repairPrompt, round, {
          allowRepositoryTools: false,
          policy: {
            label: 'repair',
            ephemeral: true,
            harness: 'isolated',
            tools: [],
            disallowedTools: ['mcp__*'],
            maxTurns: 1,
            maxBudgetUsd: 0.25,
            effort: 'low',
          },
        })
        brainPosition = repairResult.text
        validated = validatePlanBlock(brainPosition)
      }

      if (validated.ok) {
        invalidPlanStreak = 0
        debate.onPlanValidation?.(true, round, invalidPlanStreak)
        // A proof grounded mid-debate is not executed again: the same command
        // line cannot have a different outcome within one debate. Its phase
        // event was already emitted by the probe, so nothing is re-emitted.
        const grounding = groundedProof?.proof === validated.proof
          ? groundedProof.run
          : debate.runPlanProof
            ? await debate.runPlanProof(validated.proof)
            : undefined
        const groundingFromProbe = groundedProof?.proof === validated.proof
        if (groundingFromProbe) {
          // The probe already emitted its phase event, wrote the refutation
          // ledger entry and escalated where due. Agreement only closes.
          const collectedImprovements: string[] = []
          for (const verdict of verdicts) {
            for (const imp of verdict.improvements ?? []) {
              if (collectedImprovements.length >= MAX_IMPROVEMENTS_PER_DEBATE) break
              const clamped = clampText(imp, MAX_IMPROVEMENT_CHARS)
              collectedImprovements.push(`[${verdict.label}]: ${clamped}`)
            }
          }
          await closeAgreement(
            validated.plan,
            round,
            collectedImprovements.length > 0 ? collectedImprovements : undefined,
          )
          break
        }
        if (grounding?.state === 'passed') {
          const refuted = {
            type: 'consensus',
            phase: 'proof_refuted',
            round,
            proof: validated.proof,
            message:
              'A prova do plano já passa hoje, antes de qualquer implementação. O plano descreve ' +
              'um problema que não está lá; o consenso não fecha e o debate continua com a saída real.',
          }
          emit(refuted)
          await appendHistory(refuted)
          await debate.onContextEntries?.([{
            kind: 'refuted',
            text: `Plano refutado pela prova ${validated.proof}: ${validated.plan}`,
          }])
          await activateEscalation('proof_refuted', round)
          groundingEvidence =
            `EXECUTED PROOF — the plan states this check fails today. It was run, and it passes:\n` +
            `$ ${validated.proof}\nexit 0\n${clampText(grounding.output, PROOF_OUTPUT_CHARS)}\n\n` +
            'The plan rests on a false premise. Do not re-argue it: establish what actually fails ' +
            'today, and either name a proof that does fail or change the plan to the real problem.'
        } else {
          const settled = grounding?.state === 'failed'
            ? {
                type: 'consensus', phase: 'proof_grounded', round, proof: validated.proof,
                exitCode: grounding.exitCode,
                message: `A prova do plano falhou hoje (saída ${grounding.exitCode}), como o plano afirma.`,
              }
            : grounding
              ? {
                  type: 'consensus', phase: 'proof_inconclusive', round, proof: validated.proof,
                  message: `A prova do plano não pôde ser executada: ${grounding.reason}.`,
                }
              : undefined
          if (settled) {
            emit(settled)
            await appendHistory(settled)
          }
          const collectedImprovements: string[] = []
          for (const verdict of verdicts) {
            for (const imp of verdict.improvements ?? []) {
              if (collectedImprovements.length >= MAX_IMPROVEMENTS_PER_DEBATE) break
              const clamped = clampText(imp, MAX_IMPROVEMENT_CHARS)
              collectedImprovements.push(`[${verdict.label}]: ${clamped}`)
            }
          }
          await closeAgreement(
            validated.plan,
            round,
            collectedImprovements.length > 0 ? collectedImprovements : undefined,
          )
          break
        }
      } else {
        invalidPlanStreak += 1
        debate.onPlanValidation?.(false, round, invalidPlanStreak)
        emit({
          type: 'consensus', phase: 'plan_invalid', reason: validated.reason, round,
          message:
            `Os participantes aceitaram a posição de ${activeBrain.label}, mas ` +
            (validated.reason === 'unproven'
              ? `o plano não nomeia a verificação que o prova: falta a linha ${PLAN_PROOF_MARKER}`
              : 'ela não contém um bloco <plano-acordado> válido') +
            '. O consenso não fecha; o plano é revisado.',
        })
        if (invalidPlanStreak >= 2) await activateEscalation('invalid_plan', round)
      }
    } else {
      invalidPlanStreak = 0
    }

    const divergent = verdicts.length && verdicts.some(verdict => verdict.agreed === false)
    if (divergent) {
      // One convergence attempt before swapping the brain: the round-3
      // revision is directed at the smallest change set that flips the
      // remaining vetoes, and only a still-divergent later round escalates.
      const canConverge = !convergenceAttempted && round === 3 && round < maxRounds
      if (canConverge) {
        convergenceAttempted = true
        convergenceDirective =
          'Convergence attempt: the debate is divergent. Name the SMALLEST set of changes to your plan ' +
          'that would let every participant answer CONSENSO: SIM without violating the checklist, adopt ' +
          'them, and mark what you changed.'
        const convergenceEvent = {
          type: 'consensus',
          phase: 'convergence_attempt',
          round,
          message: `Divergência persistente: tentativa de convergência dirigida antes do fallback de ${activeBrain.label}.`,
        }
        emit(convergenceEvent)
        await appendHistory(convergenceEvent)
      } else if (round >= 3) {
        await activateEscalation('divergence', round)
      }
    }

    if (round < maxRounds) {
      const analyses = verdicts
        .map(verdict => `ANALYSIS FROM ${verdict.label}:\n${clampText(verdict.text, CODEX_POSITION_CHARS)}`)
        .join('\n\n')
      const revision =
        'Revise your position concisely, without using tools. Answer only with decisions, remaining ' +
        'divergences, evidence already available and the updated plan.\n\n' +
        `${PLAN_BLOCK_REQUIREMENT}\n\n${evidenceBlock()}${taskBlock}` +
        `YOUR PREVIOUS POSITION FROM ${activeBrain.label}:\n${clampPosition(brainPosition, CLAUDE_POSITION_CHARS)}\n\n${analyses}` +
        (convergenceDirective ? `\n\n${convergenceDirective}` : '') +
        (groundingEvidence ? `\n\n${groundingEvidence}` : '')
      convergenceDirective = ''
      groundingEvidence = ''
      const revised = await speak(activeBrain, revision, round + 1, {
        allowRepositoryTools: false,
        // The legacy server contract and its protected coverage identify the
        // brain's revision as a rebuttal round. The prompt still forbids a
        // fresh inspection; only respondent investigation gets counted into
        // the shared pool.
        policy: CONSENSUS_REBUTTAL_POLICY,
      })
      emitParticipantStatus(activeBrain, round + 1, 'done', { evidence: revised.evidence })
      recordBrainPosition(revised.text, round + 1)
      brainPosition = extractConsensus(revised.text).text
    }
  }

  if (reachedConsensus) {
    emit({
      type: 'consensus',
      phase: 'ready',
      ...(reachedImprovements?.length ? { improvements: reachedImprovements } : {}),
    })
    await appendHistory({
      type: 'consensus',
      phase: 'ready',
      ...(reachedImprovements?.length ? { improvements: reachedImprovements } : {}),
    })
    return {
      outcome: 'reached',
      round: reachedRound,
      ...(reachedImprovements?.length ? { improvements: reachedImprovements } : {}),
    }
  }
  // An impasse never closes the debate on its own, but discarding the last
  // syntactically valid block because a later round was malformed is wasted
  // work. It survives as a clearly non-agreed draft, never a plan.
  if (lastValidBlock) {
    const { plan, roundOfOrigin } = lastValidBlock
    const subsequentPositions = positionLog
      .filter(entry => entry.round > roundOfOrigin)
      .slice(-MAX_SUBSEQUENT_POSITIONS)
      .map(entry => clampText(entry.text, SUBSEQUENT_POSITION_CHARS))
    const draftEvent = {
      type: 'consensus_draft',
      plan,
      roundOfOrigin,
      state: 'not_agreed',
      rounds: maxRounds,
    }
    emit(draftEvent)
    await appendHistory(draftEvent, plan)
    debate.onArtifact?.({ kind: 'unagreed-draft', plan, roundOfOrigin, subsequentPositions })
  }
  emit({ type: 'consensus', phase: 'impasse', rounds: maxRounds })
  await appendHistory({ type: 'consensus', phase: 'impasse', rounds: maxRounds })
  return { outcome: 'impasse', rounds: maxRounds }
}
