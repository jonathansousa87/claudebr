import MarkdownIt from 'markdown-it'
import {
  extractConsensus,
  type CodexServerRequest,
  type CodexServerRequestHandler,
  type CodexStreamEvent,
  type CodexTurnResult,
} from './codex-app-server.js'
import type { TranslationCache } from './translation-cache.js'
import {
  codexElicitationResult,
  PLAN_BLOCK_REQUIREMENT,
  readCodexThreadMapping,
  toolSummary,
  validatePlanBlock,
  writeCodexThreadMapping,
  type ImplementationArtifact,
  type InteractionResponse,
} from './web-protocol.js'
import { clampText } from './workflow-sessions.js'

export {
  PLAN_BLOCK_REQUIREMENT,
  validatePlanBlock,
  type ImplementationArtifact,
  type PlanBlockValidation,
} from './web-protocol.js'

const MAX_CONSENSUS_ROUNDS = 6
const ORIGINAL_TASK_CHARS = 2_000
const INSTRUCTION_CHARS = 1_500
const CLAUDE_POSITION_CHARS = 2_500
const CODEX_POSITION_CHARS = 4_000
const REVIEW_CONTEXT_CHARS = 3_000
const SUBSEQUENT_POSITION_CHARS = 2_000
const MAX_SUBSEQUENT_POSITIONS = 3
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true })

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

/** The respondente's whole role: accept only the exact block. */
const RESPONDENTE_INSTRUCTION =
  'Responda com uma linha isolada CONSENSO: SIM apenas se concordar integralmente com o plano do bloco ' +
  '<plano-acordado> acima; caso contrário, use CONSENSO: NÃO seguido de suas objeções e emendas.'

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
  ephemeral: true
  /** `project` keeps the Claude Code preset and the filesystem settings. */
  harness: 'project' | 'isolated'
  /** Replaces the preset entirely. Only read when `harness` is `isolated`. */
  systemPrompt?: string
  tools: string[]
  disallowedTools?: string[]
  maxTurns: number
  maxBudgetUsd: number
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
 */
export const ROUND_LIMIT_CEILING = {
  maxTurns: 50,
  maxBudgetUsd: 5,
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
  maxTurns: 30,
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
// maxTurns used to be 8. In real use on this project it was consistently
// hitting that cap mid-investigation — one run spent $0.48 of the $1.50
// budget across 516.092 tokens of context without finishing. `maxBudgetUsd`
// is the actual dollar backstop; maxTurns only needs to be generous enough
// that the budget, not the turn count, is what stops a real investigation.
export const CONSENSUS_PREPARATION_POLICY: ClaudeConsensusPolicy = {
  label: 'preparação',
  ephemeral: true,
  harness: 'project',
  tools: ['Read', 'Grep', 'Glob', ...CONSENSUS_GRAPH_TOOLS],
  maxTurns: 20,
  maxBudgetUsd: 1.5,
  effort: 'medium',
}

const CONSENSUS_REBUTTAL_SYSTEM_PROMPT =
  'Você é um engenheiro de software sênior debatendo um plano técnico com outro engenheiro. ' +
  'Você não tem ferramentas e não pode inspecionar o projeto: responda apenas com o que já ' +
  'está escrito nesta mensagem. Responda em português do Brasil, de forma concisa, sem ' +
  'repetir análises já feitas e sem concordar apenas para encerrar o debate.'

export const CONSENSUS_REBUTTAL_POLICY: ClaudeConsensusPolicy = {
  label: 'réplica',
  ephemeral: true,
  harness: 'isolated',
  systemPrompt: CONSENSUS_REBUTTAL_SYSTEM_PROMPT,
  tools: [],
  disallowedTools: ['mcp__*'],
  maxTurns: 1,
  maxBudgetUsd: 0.35,
  effort: 'low',
}

const CONSENSUS_REVIEWER_SYSTEM_PROMPT =
  'Você é um engenheiro de software sênior revisando o plano acordado entre dois outros engenheiros ' +
  '(Claude Code e Codex). Você não tem ferramentas e não pode inspecionar o projeto: responda apenas ' +
  'com o que já está escrito nesta mensagem. Responda em português do Brasil, de forma concisa. Aponte ' +
  'falhas, riscos e lacunas do plano; se estiver adequado, diga que está adequado e por quê. Não ' +
  'reescreva o plano: seu parecer é consultivo.'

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

type StreamEvent = Record<string, unknown> & { type: string }

export type ConsensusCodexClient = {
  startOrResumeThread(threadId?: string, signal?: AbortSignal): Promise<string>
  runTurn(
    threadId: string,
    prompt: string,
    onEvent: (event: CodexStreamEvent) => void,
    signal?: AbortSignal,
    model?: string,
    onRequest?: CodexServerRequestHandler,
    effort?: string,
  ): Promise<CodexTurnResult>
}

export type ConsensusDebate = {
  codex: ConsensusCodexClient
  cache: TranslationCache
  sessionId: string
  /** The user task, already translated, as sent to Claude. */
  prompt: string
  /** Prompt library cards selected for this turn, ahead of the task in every round. */
  instructions?: string[]
  /** Claude's opening position, produced before Codex joins. Only used when Claude leads. */
  claudePosition: string
  runClaudeRound: (prompt: string, policy?: ClaudeConsensusPolicy) => Promise<string>
  emit: (event: StreamEvent) => void
  appendHistory: (event: Record<string, unknown>, text?: string) => Promise<void>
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
  /** Who opens the debate. `claude` (today) prepares first; `codex` opens with its own position. */
  leader?: 'claude' | 'codex'
  /** Reviewer pareceres from a previous cycle, loaded as context for a new debate. */
  reviewContext?: string
  /**
   * Called exactly once with the artifact the debate settled on: an agreed plan
   * or, on an impasse that preserved a syntactically valid block, a non-consensus
   * draft. The caller decides what happens to it — never the debate itself.
   */
  onArtifact?: (artifact: ImplementationArtifact) => void
}

export type ConsensusDebateResult =
  | { outcome: 'reached'; round: number }
  | { outcome: 'impasse'; rounds: number }

export async function runConsensusDebate(debate: ConsensusDebate): Promise<ConsensusDebateResult> {
  const { codex, cache, sessionId, prompt, emit, appendHistory } = debate
  const maxRounds = debate.maxRounds ?? MAX_CONSENSUS_ROUNDS
  const mainBrainIsClaude = (debate.leader ?? 'claude') === 'claude'
  const instructions = instructionsBlock(debate.instructions ?? [])
  const reviewContext = debate.reviewContext
    ? `PARECERES DOS REVISORES:\n${clampText(debate.reviewContext, REVIEW_CONTEXT_CHARS)}\n\n`
    : ''
  let claudePosition = mainBrainIsClaude ? debate.claudePosition : ''
  let codexPosition = ''
  // The last syntactically valid block the main brain produced, plus every
  // position in round order. On an impasse the block becomes a non-consensus
  // draft, never an agreed plan.
  let lastValidBlock: { plan: string; roundOfOrigin: number } | undefined
  const positionLog: Array<{ round: number; text: string }> = []
  const recordMainPosition = (text: string, round: number): void => {
    const validated = validatePlanBlock(text)
    if (validated.ok) lastValidBlock = { plan: validated.plan, roundOfOrigin: round }
    const body = extractConsensus(text).text
    if (body) positionLog.push({ round, text: body })
  }
  if (mainBrainIsClaude) recordMainPosition(claudePosition, 1)

  let codexThreadId = await readCodexThreadMapping(cache, sessionId)
  const resolvedThreadId = await codex.startOrResumeThread(codexThreadId, debate.signal)
  if (resolvedThreadId !== codexThreadId) {
    codexThreadId = resolvedThreadId
    await writeCodexThreadMapping(cache, sessionId, codexThreadId)
  }
  emit({ type: 'consensus', phase: 'started', rounds: maxRounds, threadId: codexThreadId })

  let reachedConsensus = false
  let reachedRound = 0
  const closeAgreement = async (plan: string, round: number): Promise<void> => {
    reachedConsensus = true
    reachedRound = round
    emit({ type: 'consensus', phase: 'reached', round })
    const planEvent = { type: 'consensus_plan', plan, round, model: debate.displayModel }
    emit(planEvent)
    await appendHistory(planEvent, plan)
    await appendHistory({ type: 'consensus', phase: 'reached', round })
    debate.onArtifact?.({ kind: 'agreed-plan', plan })
  }

  for (let round = 1; round <= maxRounds; round += 1) {
    emit({ type: 'consensus', phase: 'codex', round, model: debate.displayModel })
    let reasoning = ''
    let rawReasoning = ''
    const activities: Array<Record<string, unknown>> = []
    const codexInstruction =
      round === 1
        ? mainBrainIsClaude
          ? 'Converse tecnicamente com o Claude: verifique o projeto em modo somente leitura, confronte a ' +
            'posição, aponte divergências com evidências e proponha uma solução comum. Não concorde apenas ' +
            `para encerrar.\n\n${RESPONDENTE_INSTRUCTION}`
          : 'Abra o debate apresentando sua posição técnica inicial sobre a tarefa: verifique o projeto em ' +
            'modo somente leitura, proponha uma solução e aponte os pontos que o Claude deverá ' +
            `confrontar.\n\n${PLAN_BLOCK_REQUIREMENT}`
        : 'Continue o debate usando somente o contexto desta thread e a nova posição abaixo. Não use ' +
          'ferramentas nem reinspecione o projeto. Aponte apenas mudanças, divergências restantes e a ' +
          `próxima versão do plano.\n\n${mainBrainIsClaude ? RESPONDENTE_INSTRUCTION : PLAN_BLOCK_REQUIREMENT}`
    const codexPrompt =
      (round === 1
        ? `${reviewContext}${instructions}Tarefa original do usuário:\n${clampText(prompt, ORIGINAL_TASK_CHARS)}\n\n`
        : '') +
      (mainBrainIsClaude || round > 1
        ? `Posição mais recente do Claude Code:\n${clampText(claudePosition, CLAUDE_POSITION_CHARS)}\n\n`
        : '') +
      codexInstruction
    const onCodexEvent = (event: CodexStreamEvent) => {
      if (event.type === 'reasoning') {
        if (event.raw) rawReasoning += event.delta
        else reasoning += event.delta
        emit({ type: 'codex_reasoning_delta', delta: event.delta, raw: event.raw, round })
      } else if (event.type === 'activity') {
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
    const codexResult = await codex.runTurn(
      codexThreadId,
      codexPrompt,
      onCodexEvent,
      debate.signal,
      debate.model,
      onCodexRequest,
      debate.effort,
    )
    const parsed = extractConsensus(codexResult.text)
    for (const activity of activities) await appendHistory(activity)
    const finalReasoning = reasoning || codexResult.reasoning
    const finalRawReasoning = rawReasoning || codexResult.rawReasoning
    if (finalReasoning || finalRawReasoning) {
      const thought = {
        type: 'codex_reasoning', text: finalReasoning, rawText: finalRawReasoning,
        round, model: debate.displayModel,
      }
      emit({ ...thought, type: 'codex_reasoning_complete' })
      await appendHistory(thought)
    }
    if (parsed.text) {
      codexPosition = parsed.text
      const codexMessage = {
        type: 'codex_message', html: markdown.render(parsed.text), round,
        model: debate.displayModel,
      }
      emit(codexMessage)
      await appendHistory(codexMessage)
    }

    if (mainBrainIsClaude) {
      // Codex is the respondente: its CONSENSO closes the debate against the
      // Claude position that carries the block.
      if (parsed.agreed === true) {
        const validated = validatePlanBlock(claudePosition)
        if (validated.ok) {
          await closeAgreement(validated.plan, round)
          break
        }
        emit({
          type: 'consensus', phase: 'plan_invalid', reason: validated.reason, round,
          message:
            'O Codex aceitou a posição, mas ela não contém um bloco <plano-acordado> válido. ' +
            'O consenso não fecha; o Claude revisa a posição.',
        })
      }
    } else {
      // Codex is the main brain: its position carries the block.
      recordMainPosition(codexPosition, round)
    }

    if (round < maxRounds) {
      emit({ type: 'consensus', phase: 'claude', round: round + 1 })
      const claudePrompt = mainBrainIsClaude
        ? 'Revise a posição de forma concisa, sem usar ferramentas. Responda somente com decisões, ' +
          'divergências restantes, evidências já disponíveis e o plano atualizado.\n\n' +
          `${PLAN_BLOCK_REQUIREMENT}\n\n` +
          `${reviewContext}${instructions}TAREFA ORIGINAL:\n${clampText(prompt, ORIGINAL_TASK_CHARS)}\n\n` +
          `SUA POSIÇÃO ANTERIOR:\n${clampText(claudePosition, CLAUDE_POSITION_CHARS)}\n\n` +
          `ANÁLISE DO CODEX:\n${clampText(parsed.text, CODEX_POSITION_CHARS)}`
        : 'Você é o participante que decide se a posição do Codex abaixo fecha o consenso.\n\n' +
          `${RESPONDENTE_INSTRUCTION}\n\n` +
          `${reviewContext}${instructions}TAREFA ORIGINAL:\n${clampText(prompt, ORIGINAL_TASK_CHARS)}\n\n` +
          `POSIÇÃO DO CODEX:\n${clampText(codexPosition, CODEX_POSITION_CHARS)}`
      const claudeResponse = await debate.runClaudeRound(claudePrompt, CONSENSUS_REBUTTAL_POLICY)
      if (mainBrainIsClaude) {
        recordMainPosition(claudeResponse, round + 1)
        claudePosition = extractConsensus(claudeResponse).text
      } else {
        // Claude is the respondente: its CONSENSO closes the debate against the
        // Codex position that carries the block.
        const claudeParsed = extractConsensus(claudeResponse)
        if (claudeParsed.agreed === true) {
          const validated = validatePlanBlock(codexPosition)
          if (validated.ok) {
            await closeAgreement(validated.plan, round + 1)
            break
          }
          emit({
            type: 'consensus', phase: 'plan_invalid', reason: validated.reason, round: round + 1,
            message:
              'O Claude aceitou a posição, mas ela não contém um bloco <plano-acordado> válido. ' +
              'O consenso não fecha; o Codex revisa o plano.',
          })
        }
        claudePosition = claudeParsed.text
        if (claudePosition) positionLog.push({ round: round + 1, text: claudePosition })
      }
    }
  }
  if (reachedConsensus) {
    emit({ type: 'consensus', phase: 'ready' })
    await appendHistory({ type: 'consensus', phase: 'ready' })
    return { outcome: 'reached', round: reachedRound }
  } else {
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
      debate.onArtifact?.({
        kind: 'unagreed-draft',
        plan,
        roundOfOrigin,
        subsequentPositions,
      })
    }
    emit({ type: 'consensus', phase: 'impasse', rounds: maxRounds })
    await appendHistory({ type: 'consensus', phase: 'impasse', rounds: maxRounds })
    return { outcome: 'impasse', rounds: maxRounds }
  }
}
