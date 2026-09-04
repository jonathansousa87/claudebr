import type { PermissionMode, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { AntigravityIncompleteCaptureDiagnostic } from './antigravity-capture.js'
import type {
  CodexAttachment,
  CodexImplementationPolicy,
  CodexServerRequest,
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
import {
  codexElicitationResult,
  composeTurnPrompt,
  consensusPreparationPrompt,
  toolSummary,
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
import { CONSENSUS_PREPARATION_POLICY, PLANNING_FEEDBACK_CHARS } from './consensus-debate.js'
import { clampText } from './workflow-sessions.js'
import { extractConsensus, DEFAULT_CODEX_CHAT_INSTRUCTIONS } from './codex-app-server.js'

/** The domains that own effects during one accepted turn. */
export const TURN_PORT_DOMAINS = [
  'stream',
  'persistence',
  'elicitation',
  'claude',
  'codex',
  'kiro',
  'antigravity',
  'consult',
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
  /** Effort/thinking picked for the reviewer, when its model declares levels. */
  effort?: string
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
  leader: 'claude' | 'codex' | 'kiro' | 'antigravity'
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
  /** Ephemeral Kiro brain selection used by direct Chat; durable session selection stays Claude. */
  kiroBrain?: DebateParticipant
  /** Ephemeral Antigravity brain selection used by direct Chat; no tools in Phase 1. */
  antigravityBrain?: DebateParticipant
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
  speakerLabel?: string
  sessionKey?: string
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

/** Direct Kiro Chat execution. The port owns ACP streaming and shutdown. */
export type TurnKiroPort = {
  run(input: {
    participant: DebateParticipant
    text: string
    attachments?: FileAttachment[]
  }): Promise<{ text: string; stopReason: string }>
}

/** Direct Antigravity Chat execution. Phase 1 deliberately has no tools. */
export type TurnAntigravityPort = {
  run(input: {
    participant: DebateParticipant
    text: string
    attachments?: FileAttachment[]
  }): Promise<{ text: string; stopReason: string }>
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
    planningFeedback?: string
    reviewContext?: string
    fallback?: DebateParticipant
    runProof?: (proof: string) => Promise<PlanProofRun>
    onContextEntries?: (entries: ContextEntryDraft[]) => Promise<void>
    onArtifact(artifact: ImplementationArtifact): void
  }): Promise<ConsensusDebateResult>
}

/**
 * Chat mode with agents: one consultation per participant. The port owns the
 * runtime call, the events and the history entry; the orchestrator only owns
 * the order — every configured agent speaks, after the main answer.
 */
export type TurnConsultPort = {
  run(input: {
    participant: DebateParticipant
    text: string
    previousAnswers?: Array<{ label: string; text: string }>
    attachments?: FileAttachment[]
  }): Promise<{ text: string }>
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
  kiro: TurnKiroPort
  antigravity: TurnAntigravityPort
  consult: TurnConsultPort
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
  /** Set only for the opt-in ACP_TURN_INCOMPLETE capture diagnostic. */
  diagnosticCapture?: { captureId: string }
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

    const consensusRequested = request.mode === 'consensus' && !request.slashCommand
    // O debate precisa de mais de uma voz, não de um runtime específico: roda
    // com o Codex disponível ou com participantes escolhidos à mão.
    const consensusActive =
      consensusRequested && (request.codexAvailable || request.participants.length > 0)
    const codexLeads = consensusActive && request.leader === 'codex' && request.codexAvailable
    const kiroLeads = consensusActive && request.leader === 'kiro'
    const antigravityLeads = consensusActive && request.leader === 'antigravity'
    // ── Codex em modo chat: conversa direta sem consenso/debate ──────────────
    const codexChat = request.mode === 'chat' && request.leader === 'codex' && request.codexAvailable
    const kiroChat = request.mode === 'chat' && request.leader === 'kiro'
    const antigravityChat = request.mode === 'chat' && request.leader === 'antigravity'

    /**
     * Chat com agentes: cada participante configurado é consultado uma vez,
     * depois da resposta principal. Sem rodadas de debate, sem bloco de plano
     * e sem marcador de consenso — o agente apenas entra na conversa com a
     * perspectiva dele. O modo continua sendo Chat; os agentes são opcionais.
     */
    const consultChatParticipants = async (): Promise<void> => {
      if (request.slashCommand || !request.participants.length) return
      const text = `${request.handoffPrefix}${composeTurnPrompt({
        instructions: request.instructions,
        task: request.prompt,
      })}`
      const previousAnswers: Array<{ label: string; text: string }> = []
      for (const participant of request.participants) {
        if (participant.runtime === 'codex' && !request.codexAvailable) continue
        try {
          const answer = await ports.consult.run({
            participant,
            text,
            previousAnswers: [...previousAnswers],
            ...(request.attachments.length ? { attachments: request.attachments } : {}),
          })
          if (answer.text.trim()) previousAnswers.push({ label: participant.label, text: answer.text })
        } catch (error) {
          if (ports.abort.signal.aborted) throw error
        }
      }
    }

    if (kiroChat) {
      const brain = request.kiroBrain
      if (!brain || brain.runtime !== 'kiro' || brain.access !== 'repo-write') {
        throw new Error('O cérebro Kiro do Chat precisa ser configurado com acesso repo-write.')
      }
      ports.stream.emit({ type: 'status', text: 'Kiro está processando…' })
      const text = `${request.handoffPrefix}${platformSkillBlock(request.skills ?? [], 'research')}${composeTurnPrompt({
        instructions: request.instructions,
        task: request.prompt,
      })}`
      await ports.kiro.run({
        participant: brain,
        text,
        ...(request.attachments.length ? { attachments: request.attachments } : {}),
      })
      await consultChatParticipants()
      return { outcome: 'success' as const, conversationId, mode: request.mode }
    }

    if (antigravityChat) {
      const brain = request.antigravityBrain
      if (!brain || brain.runtime !== 'antigravity' || brain.access !== 'opinion') {
        throw new Error('O cérebro Antigravity do Chat precisa ser configurado somente para opinião.')
      }
      ports.stream.emit({ type: 'status', text: 'Antigravity está processando…' })
      const text = `${request.handoffPrefix}${platformSkillBlock(request.skills ?? [], 'research')}${composeTurnPrompt({
        instructions: request.instructions,
        task: request.prompt,
      })}`
      await ports.antigravity.run({
        participant: brain,
        text,
        ...(request.attachments.length ? { attachments: request.attachments } : {}),
      })
      await consultChatParticipants()
      return { outcome: 'success' as const, conversationId, mode: request.mode }
    }

    if (codexChat) {
      ports.stream.emit({ type: 'status', text: 'Codex está processando…' })
      let codexReasoning = ''
      let codexRawReasoning = ''
      const onRequest = async (event: CodexServerRequest): Promise<Record<string, unknown>> => {
        if (event.method === 'mcpServer/elicitation/request') {
          const interaction = await ports.elicitation.request({
            type: 'interaction',
            kind: 'codex_elicitation',
            serverName: typeof event.params.serverName === 'string' ? event.params.serverName : 'MCP',
            mode: typeof event.params.mode === 'string' ? event.params.mode : 'form',
            message: typeof event.params.message === 'string' ? event.params.message : 'O Codex precisa de uma resposta.',
            requestedSchema: event.params.requestedSchema as Record<string, unknown> | undefined,
          })
          return codexElicitationResult(interaction)
        }
        return { decision: 'deny' }
      }
      const codexModel = request.selectedCodexModel ?? request.effectiveCodexModel ?? undefined
      const savedThread = await ports.cache.readCodexThread(conversationId)
      const threadId = await ports.codex.startOrResumeThread(
        savedThread,
        ports.abort.signal,
        DEFAULT_CODEX_CHAT_INSTRUCTIONS,
      )
      await ports.cache.writeCodexThread(conversationId, threadId)
      const text = `${request.handoffPrefix}${platformSkillBlock(request.skills ?? [], 'research')}${composeTurnPrompt({ instructions: request.instructions, task: request.prompt })}`
      await ports.codex.runTurn(
        threadId,
        text,
        (event: CodexStreamEvent) => {
          if (event.type === 'message_delta') {
            ports.stream.emit({
              type: 'claude_delta',
              delta: event.delta,
              origin: 'brain',
              speakerLabel: codexModel ?? 'Codex',
              speakerRuntime: 'codex',
            })
          } else if (event.type === 'message') {
            const shown = extractConsensus(event.text).text
            ports.stream.emit({
              type: 'message',
              role: 'assistant',
              text: shown,
              html: `<p>${shown}</p>`,
              model: codexModel ?? 'Codex',
              origin: 'brain',
              speakerLabel: codexModel ?? 'Codex',
              speakerRuntime: 'codex',
              timestamp: Date.now(),
            })
          } else if (event.type === 'reasoning') {
            if (event.raw) codexRawReasoning += event.delta; else codexReasoning += event.delta
            ports.stream.emit({ type: 'codex_reasoning_delta', delta: event.delta, raw: event.raw })
          } else if (event.type === 'activity') {
            ports.stream.emit({ type: 'codex_activity', name: event.name, details: toolSummary(event.details), lifecycle: event.lifecycle })
          } else if (event.type === 'warning') {
            ports.stream.emit({ type: 'codex_warning', message: event.message })
          }
        },
        ports.abort.signal, codexModel, onRequest, request.requestedCodexEffort,
        request.attachments.length ? request.attachments.map(att => ({ name: att.name, mediaType: att.mediaType, data: att.data })) : undefined,
      )
      if (codexReasoning || codexRawReasoning) {
        ports.stream.emit({ type: 'codex_reasoning_complete', text: codexReasoning, rawText: codexRawReasoning, model: codexModel ?? 'Codex' })
      }
      await consultChatParticipants()
      return { outcome: 'success' as const, conversationId, mode: request.mode }
    }
    let claudePosition = ''

    if (consensusActive && !codexLeads) ports.stream.emit({ type: 'consensus', phase: 'preparing' })
    if (!codexLeads && !kiroLeads && !antigravityLeads && !codexChat && !antigravityChat) {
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

    if (consensusActive && (codexLeads || kiroLeads || antigravityLeads || claudePosition)) {
      const runCycle = async (
        reviewContext?: string,
        planningFeedback?: string,
      ): Promise<ConsensusDebateResult> =>
        ports.debate.run({
          claudePosition,
          ...(preparationEvidence.length ? { initialEvidence: preparationEvidence } : {}),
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
      // O portão humano herdado do antigo modo Planejamento: o Consenso para
      // aqui com o plano acordado e o humano decide — aprovar, corrigir ou
      // redirecionar — antes de qualquer revisão ou implementação.
      let humanApproved = false
      if (debateResult.outcome === 'reached' && artifact) {
        while (true) {
          const decision = await ports.elicitation.request({
            type: 'interaction',
            kind: 'plan_decision',
            plan: artifact.plan,
            ...(artifact.kind === 'agreed-plan' && artifact.improvements?.length
              ? { improvements: artifact.improvements }
              : {}),
            message: 'Plano acordado. Aprove, corrija ou redirecione antes de qualquer implementação.',
          })
          if (decision.choice === 'approve') {
            humanApproved = true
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
            if (debateResult.outcome === 'reached' && artifact) continue
            break
          }
          // `deny`, escolhas malformadas e respostas vazias mantêm o plano
          // acordado sem abrir implementação: nada além do plano é gasto.
          break
        }
      }
      if (humanApproved && artifact) {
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
      } else if (debateResult.outcome === 'reached' && artifact) {
        // O humano recusou o portão do plano: ele fica guardado no histórico
        // e nada além dele é gasto neste turno.
        await declineImplementation()
      }
    } else if (consensusActive && !codexLeads && !claudePosition) {
      const incomplete: TurnEvent = {
        type: 'consensus',
        phase: 'preparation_incomplete',
        message: 'Claude não produziu uma posição utilizável dentro do limite configurado para a preparação.',
      }
      ports.stream.emit(incomplete)
      await persist(incomplete, String(incomplete.message))
    } else if (consensusRequested && !request.codexAvailable && !request.participants.length) {
      ports.stream.emit({
        type: 'consensus',
        phase: 'unavailable',
        message:
          request.codexStatus === 'checking'
            ? 'A verificação do Codex ainda não terminou; esta rodada seguiu apenas com o Claude.'
            : request.codexError ?? 'Codex indisponível.',
      })
    }

    // Chat com Claude e agentes opcionais: a resposta principal já foi emitida
    // acima; agora cada participante configurado entra com a perspectiva dele.
    if (request.mode === 'chat') {
      await consultChatParticipants()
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
    if (error instanceof AntigravityIncompleteCaptureDiagnostic) {
      // Opt-in capture mode: the broken session was preserved on purpose. The
      // result is a failure outcome flagged as diagnostic so the transport
      // never reports a provider failure for an intentional capture.
      return {
        outcome: 'failure',
        conversationId,
        mode: request.mode,
        message: errorMessage(error),
        diagnosticCapture: { captureId: error.captureId },
      }
    }
    return { outcome: 'failure', conversationId, mode: request.mode, message: errorMessage(error) }
  }
}
