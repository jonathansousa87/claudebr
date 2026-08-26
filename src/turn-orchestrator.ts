import type { PermissionMode, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type {
  CodexImplementationPolicy,
  CodexModelInfo,
  CodexServerRequestHandler,
  CodexStreamEvent,
  CodexTurnResult,
} from './codex-app-server.js'
import type {
  ClaudeConsensusPolicy,
  ConsensusDebate,
  ConsensusDebateResult,
  DebateParticipant,
  EffortLevel,
  PlanProofRun,
  RoundLimits,
} from './consensus-debate.js'
import type {
  FileAttachment,
  ImplementationArtifact,
  InteractionResponse,
  TurnMode,
} from './web-protocol.js'
import type {
  ConversationState,
  HandoffInput,
  TechnicalLeg,
  TransferCommit,
  WorkflowEvent,
  WorkflowEventInput,
} from './workflow-sessions.js'
import type { RoundUsage, TurnUsage } from './turn-usage.js'
import type { ProviderId } from './role-models.js'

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
  attachments: FileAttachment[]
  selection: TurnSelection
  leader: 'claude' | 'codex'
  requestedEffort?: EffortLevel
  requestedCodexEffort?: string
  selectedCodexModel?: string
  effectiveCodexModel?: string
  participants: DebateParticipant[]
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
  saveLeg(leg: TechnicalLeg): Promise<void>
  saveConversation(record: ConversationState['record']): Promise<void>
  commitTransfer(commit: TransferCommit): Promise<void>
}

export type TurnElicitationPort = {
  request(event: TurnEvent): Promise<InteractionResponse>
}

export type TurnDebatePort = {
  run(debate: ConsensusDebate): Promise<ConsensusDebateResult>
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
  claude(input: {
    artifact: ImplementationArtifact
    prompt: string
    limits: RoundLimits
  }): Promise<TurnImplementationResult>
  codex(input: {
    artifact: ImplementationArtifact
    prompt: string
    modelId: string
    effort?: string
  }): Promise<TurnImplementationResult>
}

export type TurnReviewResult = TurnReviewer & {
  parecer: string
}

export type TurnReviewPort = {
  run(input: {
    artifact: ImplementationArtifact
    reviewers: TurnReviewer[]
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
