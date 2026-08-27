import type { PermissionMode, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type {
  CodexImplementationPolicy,
  CodexServerRequestHandler,
  CodexStreamEvent,
  CodexTurnResult,
} from './codex-app-server.js'
import type {
  ClaudeConsensusPolicy,
  ConsensusDebateResult,
  DebateParticipant,
  EffortLevel,
  PlanProofRun,
  RoundLimits,
  ConsensusToolObserver,
  ConsensusToolUse,
} from './consensus-debate.js'
import type {
  FileAttachment,
  ImplementationArtifact,
  InteractionResponse,
  TurnMode,
} from './web-protocol.js'
import type {
  ConversationState,
  ContextEntryDraft,
  HandoffInput,
  TechnicalLeg,
  TransferCommit,
  WorkflowEvent,
  WorkflowEventInput,
} from './workflow-sessions.js'
import type { RoundUsage, TurnUsage } from './turn-usage.js'
import type { ProviderId } from './role-models.js'
import { platformSkillBlock, type PlatformSkill } from './platform-skills.js'
import { composeTurnPrompt, consensusPreparationPrompt } from './web-protocol.js'
import { CONSENSUS_PREPARATION_POLICY, PLANNING_FEEDBACK_CHARS } from './consensus-debate.js'
import { clampText } from './workflow-sessions.js'

/** The domains that own effects during one accepted turn. */
export const TURN_PORT_DOMAINS = [
  'stream',
  'persistence',
  'elicitation',
  'claude',
  'codex',
  'debate',
  'proof',
  'implementation',
  'review',
  'transfer',
  'usage',
  'attachments',
  'cache',
  'abort',
] as const

export type TurnPortDomain = (typeof TURN_PORT_DOMAINS)[number]

export type TurnEvent = Record<string, unknown> & { type: string }

export type TurnSelection = {
  providerId: ProviderId
  modelId?: string
  label: string
  providerLabel: string
}

export type TurnReviewer = {
  providerId: ProviderId
  modelId: string
  label: string
  providerLabel: string
}

export type TurnImplementationReviewer = {
  modelId: string
  label: string
}

/** State already created by the HTTP boundary before orchestration starts. */
export type TurnSessionContext = {
  conversation: ConversationState
  currentUserSeq: number
  transferSyncedThroughSeq: number
  legCursor: number
  targetLeg?: TechnicalLeg
  previousProviderId?: ProviderId
}

/** Fully normalized input; raw `mode`/`consensus` are intentionally absent. */
export type TurnRequest = {
  rawPrompt: string
  prompt: string
  mode: TurnMode
  permissionMode: PermissionMode
  instructions: string[]
  /** Server-resolved platform skills; only their declared stages consume them. */
  skills?: PlatformSkill[]
  attachments: FileAttachment[]
  selection: TurnSelection
  leader: 'claude' | 'codex'
  requestedEffort?: EffortLevel
  requestedCodexEffort?: string
  selectedCodexModel?: string
  effectiveCodexModel?: string
  codexAvailable: boolean
  codexStatus: 'checking' | 'available' | 'unavailable'
  codexError?: string
  slashCommand: boolean
  handoffPrefix: string
  participants: DebateParticipant[]
  /** Optional same-runtime brain reserve, selected and validated by HTTP. */
  fallback?: DebateParticipant
  reviewers: TurnReviewer[]
  implementationReviewer?: TurnImplementationReviewer
  groundPlanProof: boolean
  session: TurnSessionContext
}

export type TurnClaudeOverrides = {
  providerId?: ProviderId
  modelId?: string
  effort?: EffortLevel
  limits?: RoundLimits
}

export type TurnClaudePort = {
  runRound(
    prompt: string | AsyncIterable<SDKUserMessage>,
    policy?: ClaudeConsensusPolicy,
    overrides?: TurnClaudeOverrides,
    onToolUse?: ConsensusToolObserver,
  ): Promise<string>
}

export type TurnCodexPort = {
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
  startImplementationThread(signal?: AbortSignal): Promise<string>
  startReviewThread(signal?: AbortSignal): Promise<string>
  runImplementationTurn(
    threadId: string,
    prompt: string,
    onEvent: (event: CodexStreamEvent) => void,
    signal: AbortSignal | undefined,
    policy: CodexImplementationPolicy,
    model?: string,
    onRequest?: CodexServerRequestHandler,
    effort?: string,
  ): Promise<CodexTurnResult>
}

export type TurnStreamPort = {
  /** Emits one NDJSON/SSE event; ordering is owned by the orchestrator. */
  emit(event: TurnEvent): void
}

export type TurnPersistencePort = {
  appendEvents(inputs: WorkflowEventInput[]): Promise<WorkflowEvent[]>
  appendHistory(event: TurnEvent, text?: string): Promise<WorkflowEvent | undefined>
  writeContext(entries: ContextEntryDraft[]): Promise<void>
  saveLeg(leg: TechnicalLeg): Promise<void>
  saveConversation(record: ConversationState['record']): Promise<void>
  commitTransfer(commit: TransferCommit): Promise<void>
}

export type TurnElicitationPort = {
  request(event: TurnEvent): Promise<InteractionResponse>
}

export type TurnDebatePort = {
  run(input: {
    claudePosition: string
    initialEvidence?: ConsensusToolUse[]
    skills?: PlatformSkill[]
    planning?: boolean
    planningFeedback?: string
    reviewContext?: string
    fallback?: DebateParticipant
    runProof?: (proof: string) => Promise<PlanProofRun>
    onContextEntries?: (entries: ContextEntryDraft[]) => Promise<void>
    onArtifact(artifact: ImplementationArtifact): void
  }): Promise<ConsensusDebateResult>
}

export type TurnProofPort = {
  run(proof: string): Promise<PlanProofRun>
}

export type TurnImplementationResult = {
  changed: boolean
  sessionId?: string
  text?: string
}

export type TurnImplementationPort = {
  execute(input: {
    artifact: ImplementationArtifact
    skills: PlatformSkill[]
  }): Promise<TurnImplementationResult>
}

export type TurnReviewResult = TurnReviewer & {
  parecer: string
}

export type TurnReviewPort = {
  run(input: {
    artifact: ImplementationArtifact
    reviewers: TurnReviewer[]
    skills: PlatformSkill[]
  }): Promise<TurnReviewResult[]>
}

export type TurnTransferPort = {
  buildHandoff(input: HandoffInput): string
  notice(from: TurnSelection, to: TurnSelection): string
  commit(commit: TransferCommit): Promise<void>
}

export type TurnUsagePort = {
  record(round: RoundUsage): void
  report(): Promise<TurnUsage | undefined>
}

export type TurnAttachmentsPort = {
  prompt(
    text: string,
    attachments: FileAttachment[],
    priority?: SDKUserMessage['priority'],
  ): AsyncIterable<SDKUserMessage>
}

export type TurnCachePort = {
  readCodexThread(sessionId: string): Promise<string | undefined>
  writeCodexThread(sessionId: string, threadId: string): Promise<void>
  clearCodexThread(sessionId: string): Promise<void>
}

export type TurnAbortPort = {
  signal: AbortSignal
}

/** Every external effect needed by `runTurn` has one named owner here. */
export type TurnPorts = {
  stream: TurnStreamPort
  persistence: TurnPersistencePort
  elicitation: TurnElicitationPort
  claude: TurnClaudePort
  codex: TurnCodexPort
  debate: TurnDebatePort
  proof: TurnProofPort
  implementation: TurnImplementationPort
  review: TurnReviewPort
  transfer: TurnTransferPort
  usage: TurnUsagePort
  attachments: TurnAttachmentsPort
  cache: TurnCachePort
  abort: TurnAbortPort
}

export type TurnSuccess = {
  outcome: 'success'
  conversationId: string
  mode: TurnMode
  artifact?: ImplementationArtifact
  sessionId?: string
}

export type TurnFailure = {
  outcome: 'failure'
  conversationId: string
  mode: TurnMode
  message: string
  providerId?: ProviderId
  modelId?: string
}

export type TurnCancellation = {
  outcome: 'cancelled'
  conversationId: string
  mode: TurnMode
  message?: string
}

export type TurnResult = TurnSuccess | TurnFailure | TurnCancellation

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Owns the order of one accepted turn. Integrations stay behind `TurnPorts`;
 * this function is deliberately unaware of HTTP, SDK sessions and storage
 * implementations.
 */
export async function runTurn(request: TurnRequest, ports: TurnPorts): Promise<TurnResult> {
  const conversationId = request.session.conversation.record.conversationId
  let artifact: ImplementationArtifact | undefined
  let implementationSessionId: string | undefined

  const persist = async (event: TurnEvent, text?: string): Promise<void> => {
    await ports.persistence.appendHistory(event, text)
  }
  const promptForClaude = (
    text: string,
    priority?: SDKUserMessage['priority'],
  ): AsyncIterable<SDKUserMessage> => ports.attachments.prompt(text, request.attachments, priority)
  let preparationEvidence: ConsensusToolUse[] = []

  const prepare = async (reviewContext?: string, planningFeedback?: string): Promise<string> => {
    const review = reviewContext ? `REVIEWER OPINIONS:\n${reviewContext}\n\n` : ''
    const feedback = planningFeedback?.trim()
      ? `HUMAN PLANNING FEEDBACK:\n${clampText(planningFeedback.trim(), PLANNING_FEEDBACK_CHARS)}\n\n`
      : ''
    const text = `${request.handoffPrefix}${review}${feedback}${consensusPreparationPrompt(
      request.prompt,
      request.instructions,
      request.skills ?? [],
    )}`
    preparationEvidence = []
    const onToolUse: ConsensusToolObserver = (name, detail, itemId) => {
      if (preparationEvidence.length >= 64) return
      preparationEvidence.push({ name, ...(detail ? { detail } : {}), ...(itemId ? { itemId } : {}) })
    }
    return ports.claude.runRound(promptForClaude(text), CONSENSUS_PREPARATION_POLICY, undefined, onToolUse)
  }

  const reviewContext = (reviews: TurnReviewResult[]): string =>
    reviews
      .map((review, index) => `Revisor ${index + 1} (${review.providerLabel} / ${review.label}): ${review.parecer}`)
      .join('\n\n')

  const declineImplementation = async (): Promise<void> => {
    const declined: TurnEvent = {
      type: 'consensus',
      phase: 'implementation_declined',
      message: 'Plano acordado e guardado. Nenhum modelo foi escolhido para implementar.',
    }
    ports.stream.emit(declined)
    await persist(declined, String(declined.message))
  }

  const finishPlanning = async (round?: number): Promise<void> => {
    const planned: TurnEvent = {
      type: 'consensus',
      phase: 'planning_ready',
      ...(round === undefined ? {} : { round }),
      message: 'Plano preparado. Nenhuma revisão ou implementação foi iniciada neste modo.',
    }
    ports.stream.emit(planned)
    await persist(planned, String(planned.message))
  }

  const executeImplementation = async (nextArtifact: ImplementationArtifact): Promise<void> => {
    const result = await ports.implementation.execute({
      artifact: nextArtifact,
      skills: request.skills ?? [],
    })
    implementationSessionId = result.sessionId
  }

  try {
    if (ports.abort.signal.aborted) {
      return {
        outcome: 'cancelled',
        conversationId,
        mode: request.mode,
        message: 'Turn cancelado antes de iniciar.',
      }
    }

    const planningRequested = request.mode === 'planning' && !request.slashCommand
    const consensusRequested = request.mode !== 'chat' && !request.slashCommand
    const consensusActive = planningRequested || (consensusRequested && request.codexAvailable)
    const codexLeads = consensusActive && request.leader === 'codex' && request.codexAvailable
    let claudePosition = ''

    if (consensusActive && !codexLeads) ports.stream.emit({ type: 'consensus', phase: 'preparing' })
    if (!codexLeads) {
      claudePosition = consensusActive
        ? await prepare()
        : await ports.claude.runRound(
            promptForClaude(
              `${request.handoffPrefix}${platformSkillBlock(request.skills ?? [], 'research')}${composeTurnPrompt({
                instructions: request.instructions,
                task: request.prompt,
              })}`,
            ),
          )
    }

    if (consensusActive && (codexLeads || claudePosition)) {
      const runCycle = async (
        reviewContext?: string,
        planningFeedback?: string,
      ): Promise<ConsensusDebateResult> =>
        ports.debate.run({
          claudePosition,
          ...(preparationEvidence.length ? { initialEvidence: preparationEvidence } : {}),
          ...(planningRequested ? { planning: true } : {}),
          ...(planningFeedback ? { planningFeedback } : {}),
          ...(reviewContext ? { reviewContext } : {}),
          ...(request.skills?.length ? { skills: request.skills } : {}),
          ...(request.fallback ? { fallback: request.fallback } : {}),
          ...(request.groundPlanProof ? { runProof: proof => ports.proof.run(proof) } : {}),
          ...(ports.persistence.writeContext
            ? { onContextEntries: (entries: ContextEntryDraft[]) => ports.persistence.writeContext(entries) }
            : {}),
          onArtifact: next => {
            artifact = next
          },
        })

      let debateResult = await runCycle()
      if (request.mode === 'planning') {
        if (artifact) {
          while (true) {
            const decision = await ports.elicitation.request({
              type: 'interaction',
              kind: 'plan_decision',
              plan: artifact.plan,
              message: 'Plano preparado. Aprove, corrija ou redirecione antes de qualquer implementação.',
            })
            if (decision.choice === 'approve') {
              await finishPlanning(debateResult.outcome === 'reached' ? debateResult.round : undefined)
              break
            }
            const humanText = typeof decision.text === 'string' ? decision.text.trim() : ''
            if ((decision.choice === 'revise' || decision.choice === 'redirect') && humanText) {
              const planningFeedback = clampText(humanText, PLANNING_FEEDBACK_CHARS)
              await ports.cache.clearCodexThread(conversationId)
              ports.stream.emit({ type: 'consensus', phase: 're_plan' })
              artifact = undefined
              claudePosition = request.leader === 'claude'
                ? await prepare(undefined, planningFeedback)
                : ''
              debateResult = await runCycle(undefined, planningFeedback)
              if (artifact) continue
            }
            // `deny`, malformed choices and empty revise/redirect responses are
            // the legacy close path: preserve the prepared plan without opening
            // an implementation or a loop the old client cannot answer.
            await finishPlanning(debateResult.outcome === 'reached' ? debateResult.round : undefined)
            break
          }
        }
      } else if (debateResult.outcome === 'reached' && artifact) {
        if (request.reviewers.length) {
          const reviews = await ports.review.run({
            artifact,
            reviewers: request.reviewers,
            skills: request.skills ?? [],
          })
          const gate = await ports.elicitation.request({
            type: 'interaction',
            kind: 'review_decision',
            reviews: reviews.map(review => ({
              providerLabel: review.providerLabel,
              label: review.label,
              parecer: review.parecer,
            })),
            options: [
              { label: 'Implementar', description: 'Prosseguir para a escolha do modelo.' },
              { label: 'Abrir novo debate', description: 'Reiniciar o debate com os pareceres como contexto.' },
              { label: 'Manter só o plano', description: 'Guardar o plano sem implementar.' },
            ],
          })
          const choice = gate.choice === 'deny' ? 2 : gate.option
          if (choice === 1) {
            await ports.cache.clearCodexThread(conversationId)
            ports.stream.emit({ type: 'consensus', phase: 're_debate' })
            claudePosition = request.leader === 'claude'
              ? await prepare(reviewContext(reviews))
              : ''
            debateResult = await runCycle(reviewContext(reviews))
            if (debateResult.outcome === 'reached' && artifact) {
              await executeImplementation(artifact)
            }
          } else if (choice === 0) {
            await executeImplementation(artifact)
          } else {
            await declineImplementation()
          }
        } else {
          await executeImplementation(artifact)
        }
      } else if (artifact?.kind === 'unagreed-draft') {
        const draft = await ports.elicitation.request({
          type: 'interaction',
          kind: 'draft_choice',
          plan: artifact.plan,
          roundOfOrigin: artifact.roundOfOrigin,
          options: [
            { label: 'Implementar rascunho sem consenso', description: 'Entregar o rascunho ao implementador com o marcador de não-acordo.' },
            { label: 'Abrir novo debate', description: 'Reiniciar o debate.' },
            { label: 'Encerrar', description: 'Guardar o rascunho e não implementar.' },
          ],
        })
        const choice = draft.choice === 'deny' ? 2 : draft.option
        if (choice === 0) {
          await executeImplementation(artifact)
        } else if (choice === 1) {
          await ports.cache.clearCodexThread(conversationId)
          ports.stream.emit({ type: 'consensus', phase: 're_debate' })
          claudePosition = request.leader === 'claude' ? await prepare() : ''
          debateResult = await runCycle()
          if (debateResult.outcome === 'reached' && artifact) {
            await executeImplementation(artifact)
          }
        }
      }
    } else if (consensusActive && !codexLeads && !claudePosition) {
      const incomplete: TurnEvent = {
        type: 'consensus',
        phase: 'preparation_incomplete',
        message: 'Claude não produziu uma posição utilizável dentro do limite configurado para a preparação.',
      }
      ports.stream.emit(incomplete)
      await persist(incomplete, String(incomplete.message))
    } else if (consensusRequested && !request.codexAvailable) {
      ports.stream.emit({
        type: 'consensus',
        phase: 'unavailable',
        message:
          request.codexStatus === 'checking'
            ? 'A verificação do Codex ainda não terminou; esta rodada seguiu apenas com o Claude.'
            : request.codexError ?? 'Codex indisponível.',
      })
    }

    return {
      outcome: 'success',
      conversationId,
      mode: request.mode,
      ...(artifact ? { artifact } : {}),
      ...(implementationSessionId ? { sessionId: implementationSessionId } : {}),
    }
  } catch (error) {
    if (ports.abort.signal.aborted) {
      return { outcome: 'cancelled', conversationId, mode: request.mode, message: errorMessage(error) }
    }
    return { outcome: 'failure', conversationId, mode: request.mode, message: errorMessage(error) }
  }
}
