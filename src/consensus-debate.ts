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
} from './web-protocol.js'
import { clampText } from './workflow-sessions.js'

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

/** The respondente's whole role: accept only the exact block, and only if proven. */
const RESPONDENTE_INSTRUCTION =
  'Responda com uma linha isolada CONSENSO: SIM apenas se concordar integralmente com o plano do bloco ' +
  '<plano-acordado> acima; caso contrário, use CONSENSO: NÃO seguido de suas objeções e emendas. ' +
  `Não responda CONSENSO: SIM sem ter estabelecido que a prova da linha ${PLAN_PROOF_MARKER} falha hoje: ` +
  'execute-a e relate o código de saída, se você tiver ferramentas para isso; caso contrário, diga ' +
  'exatamente que saída ela produz hoje e por que isso é uma falha. Recuse o consenso se ela não for ' +
  'executável como descrita, se você não conseguir afirmar que falha hoje, ou se ela puder passar sem ' +
  'que o problema tenha sido resolvido. Uma prova aprovada sem ninguém verificar já fechou um debate ' +
  'aqui: ela passava desde o início, e isso só apareceu depois do plano acordado e pago.'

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
  'Você é um engenheiro de software sênior debatendo um plano técnico com outro engenheiro. ' +
  'Você tem Read, Grep e Glob no repositório, em modo somente leitura: confira no código o que ' +
  'o plano afirma antes de aceitar ou recusar, e diga o que leu. Não edite nada e não execute ' +
  'comandos — você não tem como. Responda em português do Brasil, de forma concisa, sem ' +
  'repetir análises já feitas e sem concordar apenas para encerrar o debate.'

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
  runtime: 'claude' | 'codex'
  /** Only meaningful for the Claude runtime; the Codex has no provider profile. */
  providerId?: string
  modelId?: string
  /**
   * The level this seat runs at, already in the vocabulary of its runtime.
   * Absent falls back to the turn's level, which is what the model that opens
   * the debate was set to.
   */
  effort?: string
  label: string
}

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
  runClaudeRound: (
    prompt: string,
    policy?: ClaudeConsensusPolicy,
    overrides?: { providerId?: string; modelId?: string; effort?: string },
  ) => Promise<string>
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
  /** The voice that carries the `<plano-acordado>` block and revises it. */
  brain: DebateParticipant
  /** Who debates with the brain. One or two, in the order the user picked them. */
  respondents: DebateParticipant[]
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
  const brain = debate.brain
  const respondents = debate.respondents.length ? debate.respondents : []
  const instructions = instructionsBlock(debate.instructions ?? [])
  const reviewContext = debate.reviewContext
    ? `PARECERES DOS REVISORES:\n${clampText(debate.reviewContext, REVIEW_CONTEXT_CHARS)}\n\n`
    : ''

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

  /** One voice, one turn. The runtime decides how it speaks, not what it says. */
  const speak = async (
    voice: DebateParticipant,
    text: string,
    round: number,
  ): Promise<string> => {
    // What this voice actually runs, not the turn's Codex default: a debate
    // whose respondente is another model would otherwise attribute its words
    // to the model the user never picked for that seat.
    const spokenModel = voice.modelId ?? debate.displayModel
    emit({
      type: 'consensus',
      phase: voice.runtime === 'codex' ? 'codex' : 'claude',
      round,
      participant: voice.label,
      ...(voice.runtime === 'codex' ? { model: spokenModel } : {}),
    })
    if (voice.runtime === 'claude') {
      // The same override the reviewers already use: an arbitrary provider and
      // model on an ephemeral, tool-less round.
      return debate.runClaudeRound(text, CONSENSUS_REBUTTAL_POLICY, {
        ...(voice.providerId ? { providerId: voice.providerId } : {}),
        ...(voice.modelId ? { modelId: voice.modelId } : {}),
        ...(voice.effort ? { effort: voice.effort } : {}),
      })
    }
    let reasoning = ''
    let rawReasoning = ''
    const activities: Array<Record<string, unknown>> = []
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
    const result = await codex.runTurn(
      codexThreadId ?? '',
      text,
      onCodexEvent,
      debate.signal,
      voice.modelId ?? debate.model,
      onCodexRequest,
      voice.effort ?? debate.effort,
    )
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
        type: 'codex_message', html: markdown.render(shown), round,
        model: spokenModel,
      }
      emit(codexMessage)
      await appendHistory(codexMessage)
    }
    return result.text
  }

  const taskBlock = `${reviewContext}${instructions}TAREFA ORIGINAL:\n${clampText(prompt, ORIGINAL_TASK_CHARS)}\n\n`

  for (let round = 1; round <= maxRounds; round += 1) {
    if (!brainPosition) {
      const opening =
        'Abra o debate apresentando sua posição técnica inicial sobre a tarefa: verifique o projeto ' +
        'em modo somente leitura, proponha uma solução e aponte os pontos que os demais participantes ' +
        `deverão confrontar.\n\n${PLAN_BLOCK_REQUIREMENT}\n\n${taskBlock}`
      brainPosition = extractConsensus(await speak(brain, opening, round)).text
      recordBrainPosition(brainPosition, round)
    }

    // Every respondent answers the same position, in the order the user picked
    // them. Consensus is unanimity: one objection and the plan goes back.
    const verdicts: Array<{ label: string; agreed?: boolean; text: string }> = []
    for (const respondent of respondents) {
      const instruction =
        round === 1
          ? 'Converse tecnicamente com o autor do plano: verifique o projeto em modo somente leitura, ' +
            'confronte a posição, aponte divergências com evidências e proponha uma solução comum. ' +
            `Não concorde apenas para encerrar.\n\n${RESPONDENTE_INSTRUCTION}`
          : 'Continue o debate a partir da nova posição abaixo. Não use ferramentas nem reinspecione ' +
            `o projeto. Aponte apenas mudanças e divergências restantes.\n\n${RESPONDENTE_INSTRUCTION}`
      const text = await speak(
        respondent,
        `${round === 1 ? taskBlock : ''}POSIÇÃO MAIS RECENTE DE ${brain.label}:\n` +
          `${clampPosition(brainPosition, CLAUDE_POSITION_CHARS)}\n\n${instruction}`,
        round,
      )
      const parsed = extractConsensus(text)
      verdicts.push({ label: respondent.label, agreed: parsed.agreed, text: parsed.text })
    }

    if (verdicts.length && verdicts.every(verdict => verdict.agreed === true)) {
      const validated = validatePlanBlock(brainPosition)
      if (validated.ok) {
        await closeAgreement(validated.plan, round)
        break
      }
      emit({
        type: 'consensus', phase: 'plan_invalid', reason: validated.reason, round,
        message:
          `Os participantes aceitaram a posição de ${brain.label}, mas ` +
          (validated.reason === 'unproven'
            ? `o plano não nomeia a verificação que o prova: falta a linha ${PLAN_PROOF_MARKER}`
            : 'ela não contém um bloco <plano-acordado> válido') +
          '. O consenso não fecha; o plano é revisado.',
      })
    }

    if (round < maxRounds) {
      const analyses = verdicts
        .map(verdict => `ANÁLISE DE ${verdict.label}:\n${clampText(verdict.text, CODEX_POSITION_CHARS)}`)
        .join('\n\n')
      const revision =
        'Revise a posição de forma concisa, sem usar ferramentas. Responda somente com decisões, ' +
        'divergências restantes, evidências já disponíveis e o plano atualizado.\n\n' +
        `${PLAN_BLOCK_REQUIREMENT}\n\n${taskBlock}` +
        `SUA POSIÇÃO ANTERIOR:\n${clampPosition(brainPosition, CLAUDE_POSITION_CHARS)}\n\n${analyses}`
      const revised = await speak(brain, revision, round + 1)
      recordBrainPosition(revised, round + 1)
      brainPosition = extractConsensus(revised).text
    }
  }

  if (reachedConsensus) {
    emit({ type: 'consensus', phase: 'ready' })
    await appendHistory({ type: 'consensus', phase: 'ready' })
    return { outcome: 'reached', round: reachedRound }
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
