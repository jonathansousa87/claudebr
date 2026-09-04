import { randomUUID } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import MarkdownIt from 'markdown-it'
import {
  filterEscalatingDefaultMode,
  getSessionMessages,
  listSessions,
  query,
  resolveSettings,
  type ModelInfo,
  type PermissionMode,
  type PermissionResult,
  type Query,
  type SlashCommand,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import {
  PORTUGUESE_RESPONSE_INSTRUCTIONS,
  Translator,
  translateUserInput,
  type FetchLike,
} from './translator.js'
import { executePlanProof } from './plan-proof.js'
import { createTranslationCache, type TranslationCache } from './translation-cache.js'
import {
  DEFAULT_CODEX_CHAT_INSTRUCTIONS,
  CONSENSO_CODEX_APPROVAL_POLICY,
  CONSENSO_CODEX_SANDBOX_POLICY,
  extractConsensus,
  type CodexAttachment,
  type CodexImplementationPolicy,
  type CodexModelInfo,
  type CodexServerRequest,
  type CodexServerRequestHandler,
  type CodexStreamEvent,
  type CodexTurnResult,
} from './codex-app-server.js'
import { CodexAdapter } from './codex-adapter.js'
import { CodexPermissionBridge, type CodexPermissionContext, type CodexPermissionDenial } from './codex-permissions.js'
import {
  KiroAdapter,
  type KiroAdapterOptions,
  type KiroAdapterPort,
  type KiroPermissionRequest,
} from './kiro-adapter.js'
import {
  AntigravityAdapter,
  type AntigravityAgentEvent,
  type AntigravityAdapterOptions,
  type AntigravityAdapterRunInput,
  type AntigravityAdapterRunResult,
} from './antigravity-adapter.js'
import {
  antigravityCaptureDir,
  antigravityCaptureEnabled,
  antigravityCaptureTtlMs,
  buildIncompleteCapture,
  antigravityRelevantPaths,
  hashExistingPaths,
  writeIncompleteCapture,
  type AntigravityIncompleteCapture,
  AntigravityIncompleteCaptureDiagnostic,
} from './antigravity-capture.js'
import type { AntigravityPermissionContext } from './antigravity-permissions.js'
import {
  checkingKiroDiscovery,
  discoverKiroCli,
  type KiroDiscovery,
} from './kiro-discovery.js'
import {
  checkingAntigravityDiscovery,
  discoverAntigravity,
  type AntigravityDiscovery,
} from './antigravity-discovery.js'
import {
  checkingClaudeCodeDiscovery,
  discoverClaudeCode,
  type ClaudeCodeDiscovery,
  type ClaudeCodeModelInfo,
} from './claude-code-discovery.js'
import { discoverClaudeCli } from './claude-cli-discovery.js'
import {
  AcpAgentManager,
  ANTIGRAVITY_AGENT_ID,
  type AcpAgentManagerPort,
} from './acp/agent-manager.js'
import { hasShellControl, isReadOnlyCommand } from './acp/permission-policy.js'
import {
  detectImpeccable,
  installImpeccable,
  type ImpeccableStatus,
  type InstallOptions as ImpeccableInstallOptions,
} from './impeccable-installer.js'
import {
  inspectCodeGraph,
  updateCodeGraph,
  type CodeGraphSnapshot,
  type UpdateCodeGraphOptions,
} from './code-graph.js'
import {
  assertProviderProfileReady,
  checkingProviderDiscovery,
  claudeProfileSdkOptions,
  defaultClaudeProviderProfiles,
  discoverClaudeProviderProfiles,
  unavailableProviderDiscovery,
  validateClaudeProviderProfiles,
  type ClaudeProviderProfile,
  type ClaudeProviderProfiles,
  type ProviderProfileStatuses,
} from './provider-profiles.js'
import {
  buildImplementerChoices,
  buildProviderModelCatalog,
  chosenImplementer,
  chosenImplementerEffort,
  localModelsPath,
  publishPrimaryModels,
  readLocalModels,
  resolveRoleSelection,
  runtimeForProviderId,
  validateLocalModelInput,
  writeLocalModels,
  type LocalModelEntry,
  type ProviderId,
  type ProviderModelCatalog,
  type RoleId,
} from './role-models.js'
import {
  ClaudeCodeAdapter,
  type ClaudeCodeAdapterOptions,
  type ClaudeCodeAdapterRunInput,
  type ClaudeCodeAdapterRunResult,
  type PermissionDecisionResult,
} from './claude-code-adapter.js'
import {
  ClaudeCodeCliAdapter,
  type ClaudeCodeCliAdapterEvent,
  type ClaudeCodeCliAdapterOptions,
  type ClaudeCodeCliAdapterRunInput,
  type ClaudeCodeCliAdapterRunResult,
} from './claude-code-cli-adapter.js'
import {
  PlatformActionExecutor,
  type PlatformActionDecision,
  type PlatformActionKind,
  type PlatformActionRequest,
} from './platform-actions.js'
import type { ClaudeCliHistoryMessage } from './claude-cli-transport.js'
import type { ClaudeCodePermissionContext } from './claude-code-permissions.js'
import {
  MemoryWorkflowSessionStore,
  SqliteWorkflowSessionStore,
  acceptedHandoff,
  buildHandoff,
  clampText,
  htmlToText,
  migrateLegacyConversation,
  newConversationRecord,
  redactSecrets,
  toolResultSummary,
  type ConversationState,
  type ContextEntry,
  type ContextEntryDraft,
  type TaskTelemetryOutcome,
  type TechnicalLeg,
  type WorkflowEvent,
  type WorkflowEventInput,
  type WorkflowSessionStore,
} from './workflow-sessions.js'
import {
  createUserPreferencesStore,
  isThemeId,
  type UserPreferencesStore,
} from './user-preferences.js'
import {
  askUserQuestionPermissionHook,
  cancelledQuestionResult,
  clearCodexThreadMapping,
  codexElicitationResult,
  composeTurnPrompt,
  consensusPreparationPrompt,
  editPreview,
  isSlashCommand,
  normalizeMode,
  parseAttachments,
  parseFallback,
  parseImplementationReviewer,
  parseInstructions,
  parseParticipants,
  parseReviewers,
  permissionPresentation,
  permissionRules,
  promptWithAttachments,
  readClaudeConsultSession,
  clearClaudeCliSession,
  readClaudeCliSession,
  readCodexConsultThread,
  readCodexThreadMapping,
  readPersistedSessionHistory,
  sessionHistoryBlocks,
  sessionMessageText,
  codexChangedPaths,
  toolSummary,
  visibleResultFallback,
  planProofOf,
  PLAN_PROOF_MARKER,
  webPermissionMode,
  writeClaudeConsultSession,
  writeClaudeCliSession,
  writeCodexConsultThread,
  writeCodexThreadMapping,
  writePersistedSessionHistory,
  type FileAttachment,
  type ImplementationArtifact,
  type InteractionResponse,
  type PersistedSessionHistory,
  type TurnMode,
} from './web-protocol.js'
import {
  parseSkills,
  platformSkillBlock,
  publicPlatformSkills,
  resolvePlatformSkills,
  type PlatformSkill,
} from './platform-skills.js'
import {
  formatRoundUsage,
  formatTurnUsage,
  formatUsd,
  roundUsageFrom,
  summarizeTurn,
  type RoundUsage,
} from './turn-usage.js'
import { TaskTelemetryFinalizer, TaskUsageAccumulator } from './task-telemetry.js'
import {
  CHAT_CONSULTATION_OPINION_POLICY,
  CHAT_CONSULTATION_REPO_POLICY,
  CONSENSUS_IMPLEMENTATION_LIMITS,
  CONSENSUS_REVIEWER_POLICY,
  isEffortLevel,
  peerPositionsBlock,
  resolveEffort,
  type DebateParticipant,
  type ConsensusToolObserver,
  type ConsensusToolUse,
  roundLimits,
  runConsensusDebate,
  type ClaudeConsensusPolicy,
  type ConsensusDebate,
  type EffortLevel,
  type PlanProofRun,
  type RoundLimits,
} from './consensus-debate.js'
import {
  runTurn,
  type TurnPorts,
  type TurnRequest,
} from './turn-orchestrator.js'

export { runConsensusDebate } from './consensus-debate.js'
export type { ConsensusDebate } from './consensus-debate.js'

export {
  askUserQuestionPermissionHook,
  cancelledQuestionResult,
  codexElicitationResult,
  composeTurnPrompt,
  consensusPreparationPrompt,
  editPreview,
  isSlashCommand,
  parseAttachments,
  parseImageAttachments,
  parseFallback,
  parseInstructions,
  permissionPresentation,
  permissionRules,
  promptWithAttachments,
  promptWithImages,
  readCodexThreadMapping,
  readPersistedSessionHistory,
  requestedCodexModel,
  sessionHistoryBlocks,
  sessionMessageText,
  visibleResultFallback,
  webPermissionMode,
  writeCodexThreadMapping,
  writePersistedSessionHistory,
} from './web-protocol.js'
export type {
  EditPreview,
  FileAttachment,
  ImageAttachment,
  InstructionCard,
  PersistedSessionHistory,
  SessionHistoryBlock,
} from './web-protocol.js'

/**
 * Isolated Claude rounds replace the preset, so they must carry the product's
 * language rule explicitly. Keep a policy's own instructions intact and add
 * the rule after them; an empty policy gets the rule as its complete prompt.
 */
export function isolatedRoundSystemPrompt(
  policy?: Pick<ClaudeConsensusPolicy, 'systemPrompt'>,
): string {
  const ownPrompt = policy?.systemPrompt?.trim()
  return ownPrompt
    ? `${ownPrompt}\n\n${PORTUGUESE_RESPONSE_INSTRUCTIONS}`
    : PORTUGUESE_RESPONSE_INSTRUCTIONS
}

const WEB_ROOT = fileURLToPath(new URL('../web/dist/', import.meta.url))

const STATIC_CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}
const MAX_BODY_BYTES = 25 * 1024 * 1024 * 1.4 + 1_000_000
const DEFAULT_ANTIGRAVITY_PERMISSION_TIMEOUT_MS = 5 * 60 * 1_000
const DEFAULT_CLAUDE_CODE_PERMISSION_TIMEOUT_MS = 5 * 60 * 1_000
const DEFAULT_CODEX_PERMISSION_TIMEOUT_MS = 5 * 60 * 1_000

/** The part of CodexAppServer the web server actually depends on. */
export type CodexClient = {
  probe(signal?: AbortSignal): Promise<{ available: boolean; error?: string }>
  listModels(signal?: AbortSignal): Promise<CodexModelInfo[]>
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
  /** A separate, writable thread for implementing an agreed plan. */
  startImplementationThread(signal?: AbortSignal, policy?: CodexImplementationPolicy): Promise<string>
  /** A read-only thread for judging an implementation already written. */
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
  close(): void | Promise<void>
}

/**
 * The reasoning levels the Codex app-server accepts, probed against codex-cli
 * 0.147.0. Kept as its own set because `ultra` has no Claude equivalent, and
 * because `turn/start` ignores an unknown value without a word — a level this
 * server fails to recognise must be dropped here, where it is visible, rather
 * than travel to an executor that will quietly disregard it.
 */
const CODEX_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])

/**
 * Explicit, exhaustive mapping of the user's existing permission mode to the
 * Codex app-server policy. A mode without a safe equivalent fails before any
 * thread is created — it never silently widens or narrows permissions.
 */
export function codexImplementationPolicy(mode: PermissionMode): CodexImplementationPolicy {
  switch (mode) {
    case 'acceptEdits':
      return {
        approvalPolicy: CONSENSO_CODEX_APPROVAL_POLICY,
        sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY,
        automaticWorkspaceWrites: true,
      }
    case 'auto':
      return {
        approvalPolicy: CONSENSO_CODEX_APPROVAL_POLICY,
        sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY,
        automaticWorkspaceWrites: true,
      }
    case 'default':
      return {
        approvalPolicy: CONSENSO_CODEX_APPROVAL_POLICY,
        sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY,
      }
    case 'plan':
      throw new Error(
        'O modo Planejamento é somente leitura: o Codex não pode implementar o plano nele. ' +
          'Troque para Manual, Aceitar edições ou Automático antes de escolher o Codex como implementador.',
      )
    case 'bypassPermissions':
    case 'dontAsk':
      throw new Error(
        `O modo de permissão "${mode}" não tem equivalente seguro no Codex. ` +
          'Troque para Manual, Aceitar edições ou Automático antes de escolher o Codex como implementador.',
      )
  }
}

export type ClaudeCatalog = {
  commands: SlashCommand[]
  models: ModelInfo[]
}

export type CodexDiscovery = {
  status: 'checking' | 'available' | 'unavailable'
  available: boolean
  error?: string
  models: CodexModelInfo[]
}

function codexCatalogInput(state: CodexDiscovery) {
  const issue = state.status === 'checking'
    ? 'codex-checking' as const
    : !state.available
      ? 'codex-unavailable' as const
      : state.models.length === 0
        ? 'codex-models-empty' as const
        : undefined
  return {
    ready: state.available && state.status === 'available',
    models: state.models,
    ...(issue ? { issue } : {}),
  }
}

export type ImpeccableService = {
  detect(cwd: string): Promise<ImpeccableStatus>
  install(cwd: string, options: ImpeccableInstallOptions): Promise<void>
}

export type CodeGraphService = {
  inspect(cwd: string): Promise<CodeGraphSnapshot>
  update(cwd: string, options: UpdateCodeGraphOptions): Promise<void>
}

/** Antigravity conversational surface plus optional runtime reconfiguration. */
export type AntigravityAdapterPort = {
  run(input: AntigravityAdapterRunInput): Promise<AntigravityAdapterRunResult>
  /** Uses ACP `session/set_config_option` when the adapter supports it. */
  setModel?(model: string): Promise<void> | void
  close(): Promise<void>
  /** Diagnostics for the opt-in `ACP_TURN_INCOMPLETE` capture; absent in minimal fakes. */
  readonly sessionId?: string
  readonly childPid?: number | null
  readonly childAlive?: boolean
  readonly stderrTail?: string
}

export type ClaudeCodeAdapterPort = {
  run(input: ClaudeCodeAdapterRunInput): Promise<ClaudeCodeAdapterRunResult>
  setModel?(model: string): Promise<void> | void
  setEffort?(effort: string): Promise<void> | void
  readonly sessionId?: string
  close(): Promise<void>
}

/** Production Claude CLI adapter port; session ownership stays in the web turn/cache. */
export type ClaudeCodeCliAdapterPort = {
  run(input: ClaudeCodeCliAdapterRunInput): Promise<ClaudeCodeCliAdapterRunResult>
  setModel?(model: string): Promise<void> | void
  setEffort?(effort: string): Promise<void> | void
  readonly sessionId?: string
  close(): Promise<void>
}

export type WebConfig = {
  cwd: string
  model?: string
  translationCacheUrl?: string
  /** Test seam; production keeps the persistent cache selected by the URL. */
  translationCache?: TranslationCache
  translate: boolean
  // Seams for tests: all default to the real Codex and Claude integrations.
  createCodex?: (cwd: string) => CodexClient
  createKiroAdapter?: (options: KiroAdapterOptions) => KiroAdapterPort
  discoverKiro?: (cwd: string) => Promise<KiroDiscovery>
  createAntigravityAdapter?: (options: AntigravityAdapterOptions) => AntigravityAdapterPort
  discoverAntigravity?: (cwd: string) => Promise<AntigravityDiscovery>
  createClaudeCodeAdapter?: (options: ClaudeCodeAdapterOptions) => ClaudeCodeAdapterPort
  createClaudeCodeCliAdapter?: (options: ClaudeCodeCliAdapterOptions) => ClaudeCodeCliAdapterPort
  /** Explicit test seam for the production Claude CLI executable probe. */
  discoverClaudeCodeCli?: (cwd: string) => Promise<ClaudeCodeDiscovery>
  discoverClaudeCode?: (cwd: string) => Promise<ClaudeCodeDiscovery>
  acpAgentManager?: AcpAgentManagerPort
  translateFetch?: FetchLike
  fetchClaudeCatalog?: () => Promise<ClaudeCatalog>
  listClaudeSessions?: typeof listSessions
  getClaudeSessionMessages?: typeof getSessionMessages
  resolvePermissionMode?: () => Promise<PermissionMode>
  /** Test seam; production uses a finite five-minute Antigravity timeout. */
  antigravityPermissionTimeoutMs?: number
  /** Test seam; production uses a finite five-minute Claude ACP timeout. */
  claudeCodePermissionTimeoutMs?: number
  codexPermissionTimeoutMs?: number
  providerProfiles?: ClaudeProviderProfiles
  validateProviderProfiles?: () => Promise<ProviderProfileStatuses>
  probeClaudeProfile?: (
    profile: ClaudeProviderProfile,
    signal: AbortSignal,
  ) => Promise<ClaudeCatalog | void>
  providerProbeTimeoutMs?: number
  impeccable?: ImpeccableService
  codeGraph?: CodeGraphService
  workflowStore?: WorkflowSessionStore
  preferencesStore?: UserPreferencesStore
  readImplementerModels?: () => Promise<{ entries: LocalModelEntry[]; issue?: 'invalid-models-file' }>
  writeImplementerModels?: (entries: LocalModelEntry[]) => Promise<void>
  createQuery?: typeof query
}

export type WebServer = Server & {
  /** Closes HTTP and all runtime children before resolving. */
  closeGracefully(): Promise<void>
}

type PendingInteraction = {
  resolve: (value: InteractionResponse) => void
  telemetry?: InteractionTelemetry
}

type InteractionTelemetry = {
  turnId: string
  emitted: number
  resolved: number
  expired: number
}

type StreamEvent = Record<string, unknown> & { type: string }

type ClaudeCliTelemetryMetric = number | 'NOT EXPOSED'

type ClaudeCliTelemetryBucket = {
  role: string
  models: Set<string>
  efforts: Set<string>
  sessionIds: Set<string>
  calls: number
  newSessions: number
  resumes: number
  resumeFallbacks: number
  processes: number
  modelTurns: number
  inputTokens: ClaudeCliTelemetryMetric
  outputTokens: ClaudeCliTelemetryMetric
  cacheReadTokens: ClaudeCliTelemetryMetric
  cacheWriteTokens: ClaudeCliTelemetryMetric
  reportedCostUsd: ClaudeCliTelemetryMetric
  durationMs: number
  actionCount: number
  promptBytes: number
  contextBytes: number
}

function addClaudeCliTelemetryMetric(
  current: ClaudeCliTelemetryMetric,
  next: number | 'NOT EXPOSED' | undefined,
): ClaudeCliTelemetryMetric {
  if (current === 'NOT EXPOSED' || next === undefined || next === 'NOT EXPOSED') return 'NOT EXPOSED'
  return current + next
}

function sumClaudeCliTelemetryMetric(
  buckets: readonly ClaudeCliTelemetryBucket[],
  key: 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'reportedCostUsd',
): ClaudeCliTelemetryMetric {
  let total: ClaudeCliTelemetryMetric = 0
  for (const bucket of buckets) total = addClaudeCliTelemetryMetric(total, bucket[key])
  return total
}

const KIRO_ACTIVITY_PATH_KEYS = new Set([
  'path',
  'paths',
  'file',
  'files',
  'file_path',
  'filePath',
  'targetFile',
  'TargetFile',
  'absolutePath',
  'AbsolutePath',
  'directory',
  'directory_path',
  'directoryPath',
  'workingDirectory',
  'workingDir',
  'Cwd',
])
const KIRO_WRITE_TOOL_NAMES = new Set([
  'write',
  'write_file',
  'writefile',
  'create_file',
  'createfile',
  'file_write',
  'file_create',
  'fs_write',
  'edit',
  'edit_file',
  'editfile',
  'file_edit',
  'fs_write_file',
  'fs_edit',
  'replace_in_file',
  'str_replace',
  'insert_edit_into_file',
  'apply_patch',
  'applypatch',
  'apply_diff',
  'patch',
  'git_add',
  'gitadd',
])

function kiroActivityRecord(details: unknown): Record<string, unknown> | undefined {
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    return details as Record<string, unknown>
  }
  if (typeof details !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(details)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

function kiroActivityPaths(details: unknown): string[] {
  const root = kiroActivityRecord(details)
  if (!root) return []
  const paths: string[] = []
  const visit = (value: unknown, depth: number): void => {
    if (depth > 4 || !value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    for (const [key, child] of Object.entries(value)) {
      if (KIRO_ACTIVITY_PATH_KEYS.has(key)) {
        if (typeof child === 'string' && child.trim()) paths.push(child.trim())
        else if (Array.isArray(child)) {
          for (const item of child) {
            if (typeof item === 'string' && item.trim()) paths.push(item.trim())
          }
        }
      }
      if (child && typeof child === 'object') visit(child, depth + 1)
    }
  }
  visit(root, 0)
  return [...new Set(paths)]
}

function kiroActivityCommand(details: unknown): string | undefined {
  const root = kiroActivityRecord(details)
  if (!root) return undefined
  const visit = (value: unknown, depth: number): string | undefined => {
    if (depth > 4 || !value || typeof value !== 'object') return undefined
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = visit(item, depth + 1)
        if (found) return found
      }
      return undefined
    }
    for (const [key, child] of Object.entries(value)) {
      if ((key === 'command' || key === 'cmd' || key === 'shellCommand' || key === 'shell_command' ||
        key === 'commandLine' || key === 'CommandLine') &&
        typeof child === 'string' && child.trim()) {
        return child.trim()
      }
      const found = visit(child, depth + 1)
      if (found) return found
    }
    return undefined
  }
  return visit(root, 0)
}

function kiroActivityToolCallId(details: unknown): string | undefined {
  const root = kiroActivityRecord(details)
  if (!root) return undefined
  const visit = (value: unknown, depth: number): string | undefined => {
    if (depth > 5 || !value || typeof value !== 'object') return undefined
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = visit(item, depth + 1)
        if (found) return found
      }
      return undefined
    }
    for (const [key, child] of Object.entries(value)) {
      if ((key === 'toolCallId' || key === 'tool_call_id') && typeof child === 'string' && child.trim()) {
        return child.trim()
      }
      const found = visit(child, depth + 1)
      if (found) return found
    }
    return undefined
  }
  return visit(root, 0)
}

function kiroActivityIsWrite(toolName: string): boolean {
  const trimmed = toolName.trim()
  const normalized = trimmed.toLowerCase().replace(/[\s./:-]+/g, '_')
  return KIRO_WRITE_TOOL_NAMES.has(normalized) ||
    /^(?:create|creating|write|writing|edit|editing|update|updating|modify|modifying|overwrite|overwriting)\b/i.test(trimmed)
}

const ANTIGRAVITY_WRITE_MARKERS = new Set([
  ...KIRO_WRITE_TOOL_NAMES,
])

function antigravityActivityIsWrite(
  toolName: string,
  details: unknown,
  activities: readonly StreamEvent[] = [],
): boolean {
  const root = kiroActivityRecord(details)
  if (!root) return false
  if (root.authorizationStatus === 'AUTHORIZED') return false
  const operation = antigravityActivityOperation(toolName, details, activities)
  if (operation !== 'unknown') return operation === 'write'
  const operationToolName = toolName.trim().replace(/^[^:]+:\s*/, '')
  const normalizedToolName = operationToolName.toLowerCase().replace(/[\s./:-]+/g, '_')
  if (!/(?:^|_)(?:tool_call|activity)(?:_update)?$/.test(normalizedToolName) && kiroActivityIsWrite(operationToolName)) return true
  // Generic ACP wrappers are not write evidence. Their nested `kind` is
  // authoritative when available; without it, remain conservative.
  if (/(?:^|_)(?:tool_call|activity)(?:_update)?$/.test(normalizedToolName)) return false
  const isWriteMarker = (value: string): boolean => {
    const trimmed = value.trim()
    const operation = trimmed.replace(/^[^:]+:\s*/, '')
    const normalized = operation.toLowerCase().replace(/[\s./:-]+/g, '_')
    return ANTIGRAVITY_WRITE_MARKERS.has(normalized) ||
      /^(?:create|creating|write|writing|edit|editing|update|updating|modify|modifying|overwrite|overwriting)\b/i.test(operation)
  }
  const visit = (value: unknown, depth: number): boolean => {
    if (depth > 5 || value === null || value === undefined) return false
    if (typeof value === 'string') {
      // ACP tool calls can carry rawInput as a serialized JSON string. Parse
      // only bounded objects here; permission authorization remains in the
      // adapter and this helper only accounts for observed write activity.
      if (value.length <= 64 * 1024 && /^[\s]*[\[{]/.test(value)) {
        try {
          return visit(JSON.parse(value) as unknown, depth + 1)
        } catch {
          return false
        }
      }
      return isWriteMarker(value)
    }
    if (Array.isArray(value)) return value.some(item => visit(item, depth + 1))
    if (typeof value !== 'object') return false
    for (const [key, child] of Object.entries(value)) {
      if (
        (key === 'operation' || key === 'kind' || key === 'tool' || key === 'toolName' ||
          key === 'name' || key === 'title' || key === 'sessionUpdate' || key === 'type') &&
        typeof child === 'string' &&
        isWriteMarker(child)
      ) return true
      if (visit(child, depth + 1)) return true
    }
    return false
  }
  return visit(root, 0)
}

type AntigravityAuthorizedOperation = {
  requestId: string
  operation: 'read' | 'write' | 'delete' | 'execute' | 'network' | 'unknown'
  toolName: string | null
  paths: string[]
  canonicalPaths: string[]
  command: string | string[] | null
}

function antigravityAuthorizationFromActivity(activity: StreamEvent): AntigravityAuthorizedOperation | undefined {
  const root = kiroActivityRecord(activity.details)
  if (!root || root.authorizationStatus !== 'AUTHORIZED') return undefined
  const operation = root.operation
  if (
    operation !== 'read' && operation !== 'write' && operation !== 'delete'
    && operation !== 'execute' && operation !== 'network' && operation !== 'unknown'
  ) return undefined
  const paths = Array.isArray(root.paths)
    ? root.paths.filter((path): path is string => typeof path === 'string')
    : []
  const canonicalPaths = Array.isArray(root.canonicalPaths)
    ? root.canonicalPaths.filter((path): path is string => typeof path === 'string')
    : []
  const command = typeof root.command === 'string' || Array.isArray(root.command) || root.command === null
    ? root.command
    : null
  return {
    requestId: typeof root.requestId === 'string' ? root.requestId : 'unknown',
    operation,
    toolName: typeof root.toolName === 'string' ? root.toolName : null,
    paths,
    canonicalPaths,
    command,
  }
}

function antigravityActivityOperation(
  toolName: string,
  details: unknown,
  activities: readonly StreamEvent[] = [],
): AntigravityAuthorizedOperation['operation'] {
  const wrapper = /(?:^|_)(?:tool_call|activity)(?:_update)?$/i
  const classify = (candidateToolName: string, candidateDetails: unknown): AntigravityAuthorizedOperation['operation'] => {
    const root = kiroActivityRecord(candidateDetails)
    const explicit: string[] = []
    const descriptive: string[] = []
    const secondary: string[] = []
    const visit = (value: unknown, depth: number): void => {
      if (depth > 5 || !value || typeof value !== 'object') return
      if (Array.isArray(value)) {
        for (const item of value) visit(item, depth + 1)
        return
      }
      for (const [key, child] of Object.entries(value)) {
        if (typeof child === 'string') {
          const normalized = child.trim().toLowerCase().replace(/[\s./:-]+/g, '_')
          if (key === 'operation' || key === 'kind' || key === 'tool' || key === 'toolName') {
            if (!wrapper.test(normalized)) explicit.push(child)
          } else if (key === 'name' || key === 'title') {
            if (!wrapper.test(normalized)) descriptive.push(child)
          } else if (key === 'sessionUpdate' || key === 'type') {
            if (!wrapper.test(normalized)) secondary.push(child)
          }
        }
        visit(child, depth + 1)
      }
    }
    if (root) visit(root, 0)
    const candidates = [...explicit, ...secondary, ...descriptive, candidateToolName]
    for (const candidate of candidates) {
      const normalized = candidate.toLowerCase().replace(/[\s./:-]+/g, '_')
      if (/delete|remove|unlink|erase|destroy/.test(normalized)) return 'delete'
      if (/write|create|edit|update|modify|overwrite|patch/.test(normalized)) return 'write'
      if (/read|view|list|search|glob|grep|find/.test(normalized)) return 'read'
      if (/execute|command|terminal|shell|run|bash|script/.test(normalized)) return 'execute'
    }
    return 'unknown'
  }

  const direct = classify(toolName, details)
  if (!wrapper.test(toolName.trim().toLowerCase().replace(/[\s./:-]+/g, '_'))) return direct
  const explicit = classify('', details)
  if (explicit !== 'unknown') return explicit
  const toolCallId = kiroActivityToolCallId(details)
  if (toolCallId) {
    for (const candidate of activities) {
      if (kiroActivityToolCallId(candidate.details) !== toolCallId) continue
      const related = classify('', candidate.details)
      if (related !== 'unknown') return related
    }
  }
  return 'unknown'
}

function antigravityRelatedActivityPaths(
  activity: StreamEvent,
  activities: readonly StreamEvent[],
): string[] {
  const direct = kiroActivityPaths(activity.details)
  if (direct.length) return direct
  const toolCallId = kiroActivityToolCallId(activity.details)
  if (!toolCallId) return []
  return [...new Set(activities.flatMap(candidate =>
    kiroActivityToolCallId(candidate.details) === toolCallId
      ? kiroActivityPaths(candidate.details)
      : [],
  ))]
}

function antigravityRelatedActivityCommand(
  activity: StreamEvent,
  activities: readonly StreamEvent[],
): string | undefined {
  const direct = kiroActivityCommand(activity.details)
  if (direct) return direct
  const toolCallId = kiroActivityToolCallId(activity.details)
  if (!toolCallId) return undefined
  for (const candidate of activities) {
    if (kiroActivityToolCallId(candidate.details) !== toolCallId) continue
    const command = kiroActivityCommand(candidate.details)
    if (command) return command
  }
  return undefined
}

function antigravityActivityTargetsOverlap(
  left: StreamEvent,
  right: StreamEvent,
  activities: readonly StreamEvent[],
): boolean {
  const leftId = kiroActivityToolCallId(left.details)
  const rightId = kiroActivityToolCallId(right.details)
  if (leftId && rightId && leftId === rightId) return true
  const leftPaths = antigravityRelatedActivityPaths(left, activities)
  const rightPaths = antigravityRelatedActivityPaths(right, activities)
  if (leftPaths.length && rightPaths.length) {
    const rightSet = new Set(rightPaths)
    if (leftPaths.some(path => rightSet.has(path))) return true
  }
  const leftCommand = antigravityRelatedActivityCommand(left, activities)
  const rightCommand = antigravityRelatedActivityCommand(right, activities)
  return Boolean(leftCommand && rightCommand && leftCommand === rightCommand)
}

function antigravityActivityMatchesAuthorization(
  authorization: AntigravityAuthorizedOperation,
  activity: StreamEvent,
  activities: readonly StreamEvent[],
): boolean {
  if (antigravityAuthorizationFromActivity(activity)) return false
  if (!activity.lifecycle || activity.lifecycle === 'started') return false
  if (antigravityActivityFailed(activity.details)) return false
  if (antigravityActivityOperation(String(activity.toolName ?? ''), activity.details, activities) !== authorization.operation) return false

  const activityPaths = antigravityRelatedActivityPaths(activity, activities)
  if (authorization.canonicalPaths.length) {
    if (!activityPaths.length) return false
    const authorized = new Set([...authorization.paths, ...authorization.canonicalPaths])
    if (!activityPaths.some(path => authorized.has(path))) return false
  } else if (authorization.operation === 'execute' && authorization.command !== null) {
    const activityCommand = antigravityRelatedActivityCommand(activity, activities)
    const requestedCommand = Array.isArray(authorization.command)
      ? authorization.command.join(' ')
      : authorization.command
    if (!activityCommand || activityCommand !== requestedCommand) return false
  }
  return true
}

function antigravityAuthorizedNotExecuted(
  authorizations: readonly AntigravityAuthorizedOperation[],
  activities: readonly StreamEvent[],
): AntigravityAuthorizedOperation[] {
  return authorizations.filter(authorization => !activities.some(activity =>
    antigravityActivityMatchesAuthorization(authorization, activity, activities),
  ))
}

function antigravityActivityRecoveryReason(
  error: unknown,
  activities: readonly StreamEvent[],
  implementationRequested: boolean,
  attemptActivityStart = 0,
): string | undefined {
  const attemptActivities = activities.slice(attemptActivityStart)
  const deniedActivities = attemptActivities.filter(activity =>
    /permissão\s+negada/i.test(String(activity.toolName ?? ''))
      || /permissão\s+antigravity\s+negada/i.test(String(activity.details ?? '')))
  // A denied auxiliary inspection (e.g. `wc -l <file>`) must not suppress the
  // recovery classification: the agent gets another chance to adapt. Only
  // dangerous denials are turn-fatal; a required operation denied earns one
  // adaptation attempt before the implementation can fail.
  const fatalDenial = deniedActivities.some(activity => antigravityIsFatalDenial(activity.details))
  if (fatalDenial) return undefined
  if (attemptActivities.some(activity => antigravityCheckpointFailure(activity.details))) {
    return ANTIGRAVITY_CHECKPOINT_FAILURE_REASON
  }
  const authorized = activities.flatMap(activity => {
    const operation = antigravityAuthorizationFromActivity(activity)
    return operation ? [operation] : []
  })
  // Once the attempt shows a real observed write, any still-unpaired
  // authorization is moot: the agent switched strategy (e.g. after a denial)
  // and the mutation the platform cares about did land. The [x] gate still
  // requires that evidence independently.
  const attemptWriteEvidence = attemptActivities.some(activity =>
    antigravityActivityExecutionEvidence(String(activity.toolName ?? ''), activity.details, activity.lifecycle, activities)
      && antigravityActivityIsWrite(String(activity.toolName ?? ''), activity.details, activities))
  const missing = attemptWriteEvidence
    ? []
    : antigravityAuthorizedNotExecuted(authorized, activities)
  if (missing.length) {
    return `AUTHORIZED_NOT_EXECUTED: ${missing.map(item => item.toolName ?? item.operation).join(', ')}`
  }

  // A failed proposal from an earlier attempt must not poison a later,
  // successful recovery in the same ACP session. Authorization matching stays
  // global so an approval from attempt one can be paired with execution from
  // attempt two; failure diagnostics are scoped to the current attempt.
  const failed = attemptActivities.find(activity => {
    if (!antigravityActivityFailed(activity.details)) return false
    const operation = antigravityActivityOperation(String(activity.toolName ?? ''), activity.details, attemptActivities)
    if (operation === 'unknown') return false
    // Some builds first authorize a high-level create/edit proposal, execute
    // an equivalent lower-level call, and then emit a stale "approved but
    // never executed" update for the proposal. Keep the failed evidence, but
    // do not trigger recovery after the same target has succeeded.
    return !attemptActivities.some(candidate =>
      candidate !== activity
      && antigravityActivityExecutionEvidence(String(candidate.toolName ?? ''), candidate.details, candidate.lifecycle, attemptActivities)
      && antigravityActivityOperation(String(candidate.toolName ?? ''), candidate.details, attemptActivities) === operation
      && antigravityActivityTargetsOverlap(activity, candidate, attemptActivities),
    )
  })
  if (failed) {
    return `a operação segura falhou: ${String(failed.toolName ?? 'ferramenta')}`
  }

  const message = error instanceof Error ? error.message : String(error ?? '')
  // The ACP stream ended without a session/prompt response (e.g. a tool_call
  // left in_progress, or inactivity + failed cancel). The session lifecycle is
  // incomplete: this is a runtime failure, not a lack of implementation evidence.
  if (message.startsWith('ACP_TURN_INCOMPLETE')) return message
  if (/(?:sem\s+resposta\s+ACP|without\s+(?:a\s+)?(?:final\s+)?(?:ACP\s+)?response|no\s+stopReason|nenhuma\s+PromptResponse)/i.test(message)) {
    return `ACP_TURN_INCOMPLETE: ${message}`
  }
  if (/(?:invalid\s+tool|malformed|unsupported\s+(?:tool|strategy)|artifact)/i.test(message)) {
    return message
  }
  if (/(?:donech|could not find.*checkpoint|checkpoint.*(?:missing|failed|error))/i.test(message)) {
    return ANTIGRAVITY_CHECKPOINT_FAILURE_REASON
  }
  // Echoes of the recovery prompt (agent_thought_chunk, message echoes, plan
  // and command announcements) must not be read as runtime failures: the
  // recovery prompt itself names "artifact", and treating that echo as a tool
  // failure made the classifier reproduce its own diagnosis forever. Only
  // tool-call evidence can report an unsupported tool/artifact strategy.
  const toolStrategyFailure = attemptActivities.find(activity => {
    const activityToolName = String(activity.toolName ?? '')
    if (/(?:thought|message|plan|available_commands|usage|turn)/i.test(activityToolName)) return false
    if (!/tool_call|tool_use/i.test(activityToolName) && !kiroActivityToolCallId(activity.details)) return false
    return /(?:invalid\s+tool|malformed|unsupported\s+(?:tool|strategy)|artifact)/i.test(String(activity.details ?? ''))
  })
  if (toolStrategyFailure) {
    return 'a estratégia de ferramenta/artifact não foi suportada pelo runtime'
  }
  if (implementationRequested && !activities.some(activity =>
    antigravityActivityExecutionEvidence(String(activity.toolName ?? ''), activity.details, activity.lifecycle, activities)
      && antigravityActivityIsWrite(String(activity.toolName ?? ''), activity.details, activities),
  )) {
    return 'o turno terminou sem evidência de execução da alteração'
  }
  return undefined
}

function antigravityActivityExecutionEvidence(
  toolName: string,
  details: unknown,
  lifecycle: unknown,
  activities: readonly StreamEvent[] = [],
): boolean {
  // Platform announcements and model narration are never execution evidence:
  // `available_commands_update` even normalizes to a write-like operation
  // because of its name, which once marked a completely empty turn as a
  // proven change.
  if (/(?:available_commands|thought|message|usage|turn_end|turnend|plan|wait_expired)/i.test(toolName.trim())) {
    return false
  }
  if (lifecycle !== 'completed' || antigravityAuthorizationFromActivity({ type: 'activity', toolName, details: String(details ?? '') })) {
    return false
  }
  return !antigravityActivityFailed(details) && antigravityActivityOperation(toolName, details, activities) !== 'unknown'
}

function antigravityActivityFailed(details: unknown): boolean {
  const root = kiroActivityRecord(details)
  if (!root) return false
  const visit = (value: unknown, depth: number): boolean => {
    if (depth > 5 || value === null || value === undefined) return false
    if (typeof value === 'string') {
      return /(?:approved but never executed|\b(?:failed|failure|error|cancelled|rejected)\b)/i.test(value)
    }
    if (Array.isArray(value)) return value.some(item => visit(item, depth + 1))
    if (typeof value !== 'object') return false
    for (const [key, child] of Object.entries(value)) {
      if (key === 'status' && typeof child === 'string' &&
        /^(?:failed|error|cancelled|rejected)$/i.test(child.trim())) return true
      if (visit(child, depth + 1)) return true
    }
    return false
  }
  return visit(root, 0)
}

function antigravityCheckpointFailure(details: unknown): boolean {
  const serialized = typeof details === 'string'
    ? details
    : JSON.stringify(details) ?? ''
  return /(?:donech|could not find[^\n]*checkpoint|checkpoint.*(?:missing|failed|error))/i.test(serialized)
}

function antigravityImplementationRequested(prompt: string): boolean {
  const action = /\b(?:implemente|implementar|implementação|crie|criar|edite|editar|altere|alterar|modifique|modificar|escreva|escrever|create|edit|modify|implement|write)\b/iu.test(prompt)
  const codeTarget = /\b(?:arquivo|arquivos|file|files|código|codigo|code|workspace|projeto|repositório|repositorio|repo|html|css|javascript|typescript|teste|tests?)\b/iu.test(prompt)
  return action && codeTarget
}

/**
 * A repeated empty turn or checkpoint failure is a runtime/model state, not a
 * prompt problem: retrying the same model on a fresh session reproduces it.
 * Prefer a more capable model from the same discovery list when one exists.
 */
function antigravityFallbackModel(
  current: string | undefined,
  models: readonly { id: string }[],
): string | undefined {
  const ids = models
    .map(model => model.id)
    .filter(id => id && id !== current)
  return ids.find(id => /(?:high|pro)/i.test(id)) ?? ids[0]
}

/**
 * Compact handoff summary of work already proven by observed execution
 * evidence: unique tool names and target paths. Bounded and content-free —
 * only what a fresh session needs to avoid repeating completed work.
 */
function antigravityConfirmedEvidenceSummary(activities: readonly StreamEvent[]): string {
  const items: string[] = []
  for (const activity of activities) {
    const toolName = String(activity.toolName ?? '')
    if (!antigravityActivityExecutionEvidence(toolName, activity.details, activity.lifecycle, activities)) continue
    const paths = kiroActivityPaths(activity.details)
    const target = paths.length ? paths.slice(0, 3).join(', ') : kiroActivityCommand(activity.details) ?? ''
    const label = target ? `${toolName} (${target})` : toolName
    if (label && !items.includes(label)) items.push(label)
    if (items.length >= 6) break
  }
  return items.join('; ').slice(0, 400)
}

/**
 * The `doneCh` checkpoint lives entirely inside the Antigravity runtime; when
 * it cannot be resolved the turn dies without stopReason and no amount of
 * evidence can exist. Classified explicitly so a runtime-internal crash is
 * never reported as a plain implementation without proof, and so the recovery
 * never resumes the poisoned session.
 */
const ANTIGRAVITY_CHECKPOINT_FAILURE_REASON =
  'CHECKPOINT_LIFECYCLE_FAILURE: o runtime não encontrou o canal de conclusão do checkpoint (doneCh)'

function antigravityIsCheckpointReason(reason: string | undefined): boolean {
  return Boolean(reason?.startsWith('CHECKPOINT_LIFECYCLE_FAILURE'))
}

/**
 * How a denied permission affects the implementation turn. A safe read-only
 * inspection (e.g. `wc -l <file>`) is auxiliary: the agent must be told the
 * strategy is unavailable and adapt, never abort. Dangerous shapes and required
 * operations stay turn-fatal.
 */
type AntigravityDenyClassification =
  | 'OPTIONAL_INSPECTION_BLOCKED'
  | 'REQUIRED_OPERATION_BLOCKED'
  | 'DANGEROUS_OPERATION_DENIED'

function antigravityDeniedCommand(details: unknown): string | undefined {
  const record = kiroActivityRecord(details)
  if (record && typeof record.command === 'string' && record.command.trim()) {
    return record.command.trim()
  }
  const text = typeof details === 'string' ? details : JSON.stringify(details) ?? ''
  const start = text.lastIndexOf('{"command"')
  if (start >= 0) {
    try {
      const parsed = JSON.parse(text.slice(start)) as { command?: unknown }
      if (typeof parsed.command === 'string' && parsed.command.trim()) return parsed.command.trim()
      if (Array.isArray(parsed.command)) {
        const joined = parsed.command.filter(item => typeof item === 'string').join(' ').trim()
        if (joined) return joined
      }
    } catch {
      // Fall through to the absent-command default.
    }
  }
  return undefined
}

export function antigravityClassifyDenial(details: unknown): AntigravityDenyClassification {
  const command = antigravityDeniedCommand(details)
  if (command && isReadOnlyCommand(command)) return 'OPTIONAL_INSPECTION_BLOCKED'
  // A compound carrying shell control (`&&`, `>`, `|`, ...) is rejected by
  // shape, not because a real path escaped the workspace: the runtime splits
  // it into bogus path tokens, so the "outside workspace" wording is noise.
  if (command && hasShellControl(command)) return 'REQUIRED_OPERATION_BLOCKED'
  const text = String(details ?? '')
  if (/(?:traversal|fora do workspace|symlink|expansão de home|mutante|não seguro)/i.test(text)) {
    return 'DANGEROUS_OPERATION_DENIED'
  }
  return 'REQUIRED_OPERATION_BLOCKED'
}

/**
 * Only a dangerous denial or a command-less denial (permission timeout on a
 * write, missing permission bridge) aborts the turn. Everything else gives the
 * agent one adaptation attempt in the same session.
 */
export function antigravityIsFatalDenial(details: unknown): boolean {
  if (!antigravityDeniedCommand(details)) return true
  return antigravityClassifyDenial(details) === 'DANGEROUS_OPERATION_DENIED'
}

function compactFailedBeyondContextLimit(prompt: string, message: string): boolean {
  if (!/^\s*\/compact(?:\s|$)/i.test(prompt)) return false
  return (
    /requires approximately \d+ tokens/i.test(message) &&
    /context limit/i.test(message) &&
    /reduce or compact/i.test(message)
  )
}

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true })

/**
 * Texto visível durante o streaming: o marcador completo já é cortado por
 * `extractConsensus`; uma última linha que pode ainda estar virando o
 * marcador ("C", "CONSE", "CONSENSO: N"…) fica retida para não piscar no
 * chat — a mensagem final, que chega sem o marcador, substitui tudo.
 */
export function streamVisibleText(text: string): string {
  const complete = extractConsensus(text)
  if (complete.agreed !== undefined) return complete.text
  const lastNewline = text.lastIndexOf('\n')
  const tail = text.slice(lastNewline + 1).replace(/^[ \t]+/, '')
  const head = 'CONSENSO: '
  const upperTail = tail.toUpperCase()
  const holdBack =
    tail.length > 0 && (head.startsWith(upperTail) || upperTail.startsWith(head))
  return (holdBack ? text.slice(0, lastNewline + 1) : text).trimEnd()
}

/** Evento de delta de texto do Claude para o chat (streaming real). */
function claudeDeltaEvent(delta: string): StreamEvent {
  return { type: 'claude_delta', delta }
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

function contextLedgerEvent(entries: ContextEntry[]): StreamEvent {
  return {
    type: 'context_ledger',
    entries: entries.map(entry => ({
      id: entry.id,
      conversationId: entry.conversationId,
      kind: entry.kind,
      text: entry.text,
      createdAt: entry.createdAt,
      fromSeq: entry.fromSeq,
      throughSeq: entry.throughSeq,
      superseded: Boolean(entry.supersededBy),
      ...(entry.supersededBy ? { supersededBy: entry.supersededBy } : {}),
    })),
  }
}

function defaultTaskOutcome(mode: TurnMode): TaskTelemetryOutcome {
  if (mode === 'chat') return 'chat'
  return 'impasse'
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw new Error('Request body is too large')
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
}

/**
 * Resolved on its own so that a catalog failure can never silently relax the
 * mode configured in settings.json. Never rejects.
 */
async function resolvePermissionModeFromSettings(config: WebConfig): Promise<PermissionMode> {
  try {
    const resolved = await resolveSettings({ cwd: config.cwd })
    const effective = filterEscalatingDefaultMode(resolved)
    return webPermissionMode(effective.permissions?.defaultMode) ?? 'default'
  } catch {
    return 'default'
  }
}

async function fetchClaudeCatalogFromSdk(
  config: WebConfig,
  profile: ClaudeProviderProfile,
): Promise<ClaudeCatalog> {
  async function* emptyPrompt() {}
  const catalogQuery = query({
    prompt: emptyPrompt(),
    options: {
      ...claudeProfileSdkOptions(profile),
      cwd: config.cwd,
      model: config.model,
    },
  })
  try {
    const initialization = await catalogQuery.initializationResult()
    return { commands: initialization.commands, models: initialization.models }
  } finally {
    catalogQuery.close()
  }
}

/**
 * Returns the catalog the probe already paid for: the implementer model rows
 * would otherwise need a second CLI spawn just to fill the selector.
 */
async function probeClaudeProfileFromSdk(
  config: WebConfig,
  profile: ClaudeProviderProfile,
  signal: AbortSignal,
): Promise<ClaudeCatalog> {
  const abortController = new AbortController()
  const abort = () => abortController.abort()
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
  async function* emptyPrompt() {}
  const probeQuery = (config.createQuery ?? query)({
    prompt: emptyPrompt(),
    options: {
      ...claudeProfileSdkOptions(profile),
      abortController,
      cwd: config.cwd,
    },
  })
  try {
    const initialization = await probeQuery.initializationResult()
    return { commands: initialization.commands, models: initialization.models }
  } finally {
    signal.removeEventListener('abort', abort)
    probeQuery.close()
  }
}

/** The composite identity a turn runs under. `modelId` is never blank on a gateway. */
type TurnSelection = {
  providerId: ProviderId
  modelId?: string
  label: string
  providerLabel: string
}

function claudeProviderId(providerId: string): ProviderId {
  if (providerId === 'primary' || providerId === 'implementer' || providerId === 'claude-code') return providerId
  throw new Error(`O provedor ${providerId} não pode ocupar uma perna Claude.`)
}

/** Claude Code has its own catalog identity but shares the authenticated
 * Claude installation; it must never be looked up as a Claude SDK profile. */
function claudeProfileFor(profiles: ClaudeProviderProfiles, providerId: ProviderId): ClaudeProviderProfile {
  return profiles[providerId === 'claude-code' ? 'primary' : providerId]
}

function claudeStatusFor(statuses: ProviderProfileStatuses, providerId: ProviderId) {
  return statuses[providerId === 'claude-code' ? 'primary' : providerId]
}

/**
 * The official CLI has no catalog endpoint. Its selected model is still an
 * explicit Claude catalog entry, so the current platform catalog is reused for
 * the CLI picker without inventing ids or effort levels. The executable probe
 * only contributes availability/version; the model rows remain runtime data.
 */
function claudeCliModelsFromCatalog(models: readonly ModelInfo[]): ClaudeCodeModelInfo[] {
  return models.flatMap(model => {
    const id = model.value.trim()
    if (!id || id === 'default') return []
    return [{
      id,
      displayName: model.displayName?.trim() || id,
      ...(model.supportsEffort && model.supportedEffortLevels?.length
        ? { supportedEfforts: [...new Set(model.supportedEffortLevels.filter(level => Boolean(level.trim())))] }
        : {}),
    }]
  })
}

const ANTIGRAVITY_SESSION_CACHE_VERSION = 1

function antigravitySessionCacheKey(conversationId: string, participantKey: string): string {
  return JSON.stringify([
    'claudebr-antigravity-session',
    ANTIGRAVITY_SESSION_CACHE_VERSION,
    conversationId,
    participantKey,
  ])
}

async function readAntigravitySession(
  cache: TranslationCache,
  conversationId: string,
  participantKey: string,
): Promise<string | undefined> {
  const value = await cache.get(antigravitySessionCacheKey(conversationId, participantKey))
  return typeof value === 'string' && value.trim() ? value : undefined
}

async function writeAntigravitySession(
  cache: TranslationCache,
  conversationId: string,
  participantKey: string,
  sessionId: string,
): Promise<void> {
  await cache.set(antigravitySessionCacheKey(conversationId, participantKey), sessionId)
}

async function clearAntigravitySession(
  cache: TranslationCache,
  conversationId: string,
  participantKey: string,
): Promise<void> {
  // TranslationCache intentionally has no delete operation. An empty value is
  // treated as absent by readAntigravitySession and keeps invalid checkpoints
  // from being handed to a newly-created adapter.
  await cache.set(antigravitySessionCacheKey(conversationId, participantKey), '')
}

export function transferNoticeText(from: TurnSelection, to: TurnSelection): string {
  return (
    `Execução transferida: ${from.providerLabel} / ${from.label} → ` +
    `${to.providerLabel} / ${to.label}. O histórico e a conversa continuam os mesmos. ` +
    'Permissões concedidas apenas "nesta sessão" não acompanham a transferência.'
  )
}

export function createWebServer(config: WebConfig): WebServer {
  const pending = new Map<string, PendingInteraction>()
  let activeInteractionTelemetry: InteractionTelemetry | undefined
  const translationCache = config.translationCache ?? createTranslationCache(config.translationCacheUrl)
  const providerProfiles = config.providerProfiles ?? defaultClaudeProviderProfiles()
  let providerStatusesPromise: ReturnType<typeof validateClaudeProviderProfiles> | undefined
  const loadProviderStatuses = () =>
    (providerStatusesPromise ??=
      config.validateProviderProfiles?.() ?? validateClaudeProviderProfiles(providerProfiles))
  const requirePrimaryProfile = async () => {
    const statuses = await loadProviderStatuses()
    assertProviderProfileReady(statuses.primary)
  }
  const codex = config.createCodex?.(config.cwd) ?? new CodexAdapter({ cwd: config.cwd })
  const createKiroAdapter = config.createKiroAdapter ?? ((options: KiroAdapterOptions) => new KiroAdapter(options))
  const kiroAdapters = new Map<string, KiroAdapterPort>()
  const createAntigravityAdapter = config.createAntigravityAdapter ??
    ((options: AntigravityAdapterOptions) => new AntigravityAdapter(options))
  const acpAgentManager = config.acpAgentManager ?? new AcpAgentManager()
  const antigravityPermissionTimeoutMs = Number.isFinite(config.antigravityPermissionTimeoutMs)
    && (config.antigravityPermissionTimeoutMs ?? 0) > 0
    ? config.antigravityPermissionTimeoutMs!
    : DEFAULT_ANTIGRAVITY_PERMISSION_TIMEOUT_MS
  const claudeCodePermissionTimeoutMs = Number.isFinite(config.claudeCodePermissionTimeoutMs)
    && (config.claudeCodePermissionTimeoutMs ?? 0) > 0
    ? config.claudeCodePermissionTimeoutMs!
    : DEFAULT_CLAUDE_CODE_PERMISSION_TIMEOUT_MS
  const codexPermissionTimeoutMs = Number.isFinite(config.codexPermissionTimeoutMs)
    && (config.codexPermissionTimeoutMs ?? 0) > 0
    ? config.codexPermissionTimeoutMs!
    : DEFAULT_CODEX_PERMISSION_TIMEOUT_MS
  const antigravityAdapters = new Map<string, AntigravityAdapterPort>()
  const antigravityAdapterModels = new Map<string, string | undefined>()
  // Opt-in diagnostics (ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION=1): broken
  // ACP_TURN_INCOMPLETE sessions preserved for the resume-recovery spike.
  // Each entry is closed by its short TTL or by server shutdown — never leaked.
  const capturedIncompleteSessions = new Map<string, {
    capture: AntigravityIncompleteCapture
    path: string
    adapter: AntigravityAdapterPort
    timer: NodeJS.Timeout
  }>()
  let captureCounter = 0
  const createClaudeCodeAdapter = config.createClaudeCodeAdapter ??
    ((options: ClaudeCodeAdapterOptions) => new ClaudeCodeAdapter(options))
  const useClaudeCliAdapter = config.createClaudeCodeCliAdapter !== undefined || config.createClaudeCodeAdapter === undefined
  const createClaudeCodeCliAdapter = config.createClaudeCodeCliAdapter ??
    ((options: ClaudeCodeCliAdapterOptions) => new ClaudeCodeCliAdapter(options))
  const claudeCodeAdapters = new Map<string, ClaudeCodeAdapterPort>()
  const claudeCodeAdapterModels = new Map<string, { model?: string; effort?: string }>()
  const listClaudeSessions = config.listClaudeSessions ?? listSessions
  const getClaudeSessionMessages = config.getClaudeSessionMessages ?? getSessionMessages
  const canonicalPath = async (value: string | undefined): Promise<string | undefined> => {
    if (!value) return undefined
    try {
      return await realpath(value)
    } catch {
      return undefined
    }
  }
  const currentProjectRoot = () => canonicalPath(config.cwd)
  const probeClaudeProfile = config.probeClaudeProfile ??
    ((profile: ClaudeProviderProfile, signal: AbortSignal) =>
      probeClaudeProfileFromSdk(config, profile, signal))
  const fetchCatalog = config.fetchClaudeCatalog ?? (async () => {
    await requirePrimaryProfile()
    return fetchClaudeCatalogFromSdk(config, providerProfiles.primary)
  })
  const resolvePermissionMode =
    config.resolvePermissionMode ?? (() => resolvePermissionModeFromSettings(config))
  const impeccable = config.impeccable ?? {
    detect: detectImpeccable,
    install: installImpeccable,
  }
  const codeGraph = config.codeGraph ?? {
    inspect: inspectCodeGraph,
    update: updateCodeGraph,
  }
  // Published atomically: `available` only appears once both the probe and the
  // model list have settled, so the client never sees an empty model picker.
  let codexState: CodexDiscovery = { status: 'checking', available: false, models: [] }
  void Promise.all([codex.probe(), codex.listModels().catch(() => [] as CodexModelInfo[])])
    .then(([probe, models]) => {
      codexState = {
        status: probe.available ? 'available' : 'unavailable',
        available: probe.available,
        error: probe.error,
        models,
      }
      void refreshModelCatalog().catch(() => undefined)
    })
    .catch(error => {
      codexState = {
        status: 'unavailable',
        available: false,
        error: error instanceof Error ? error.message : String(error),
        models: [],
      }
      void refreshModelCatalog().catch(() => undefined)
    })
  let sessionId: string | undefined
  let activeModel = config.model ?? 'Padrão do Claude Code'
  let activePermissionMode: PermissionMode = 'default'
  let commands: SlashCommand[] = []
  let models: ModelInfo[] = []
  let catalogError: string | undefined
  let catalogPromise: Promise<void> | undefined
  let busy = false
  let activeAbort: AbortController | undefined
  let activeQuery: Query | undefined
  let impeccableAbort: AbortController | undefined
  let codeGraphAbort: AbortController | undefined
  let codeGraphSnapshot: CodeGraphSnapshot | undefined
  const providerAbort = new AbortController()
  let providerState = checkingProviderDiscovery(providerProfiles)
  let kiroState = checkingKiroDiscovery()
  let antigravityState = checkingAntigravityDiscovery()
  let claudeCodeState = checkingClaudeCodeDiscovery()

  const claudeCodeModels = (): ClaudeCodeModelInfo[] =>
    claudeCodeState.models.length ? claudeCodeState.models : claudeCliModelsFromCatalog(models)
  const claudeCodePublicState = () => ({
    ...claudeCodeState,
    models: claudeCodeModels(),
    effortLevels: [...new Set(claudeCodeModels().flatMap(model => model.supportedEfforts ?? []))],
  })

  const store: WorkflowSessionStore =
    config.workflowStore ??
    (() => {
      try {
        return new SqliteWorkflowSessionStore()
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        process.stderr.write(
          `Banco de conversas indisponível (${detail}); usando somente memória nesta execução.\n`,
        )
        return new MemoryWorkflowSessionStore()
      }
    })()
  const preferencesStore = config.preferencesStore ?? createUserPreferencesStore()
  let conversation: ConversationState | undefined

  const readCodeGraph = async (refresh = false): Promise<CodeGraphSnapshot> => {
    if (!refresh && codeGraphSnapshot) return codeGraphSnapshot
    codeGraphSnapshot = await codeGraph.inspect(config.cwd)
    return codeGraphSnapshot
  }

  const readLocalModelRegistry =
    config.readImplementerModels ??
    (() => readLocalModels(
      localModelsPath(providerProfiles.implementer),
      join(providerProfiles.implementer.configDir, 'settings.json'),
    ))
  const writeLocalModelRegistry =
    config.writeImplementerModels ??
    ((entries: LocalModelEntry[]) =>
      writeLocalModels(localModelsPath(providerProfiles.implementer), entries))

  const buildModelCatalog = async (): Promise<ProviderModelCatalog> => {
    const statuses = await loadProviderStatuses()
    const local = await readLocalModelRegistry()
    return buildProviderModelCatalog({
      profiles: providerProfiles,
      statuses,
      primaryModels: models,
      localModels: local.entries,
      ...(local.issue ? { localModelsIssue: local.issue } : {}),
      kiro: {
        ready: kiroState.available && kiroState.status === 'available',
        models: kiroState.models,
        ...(kiroState.issue ? { issue: kiroState.issue } : {}),
      },
      antigravity: {
        ready: antigravityState.available && antigravityState.authenticated,
        models: antigravityState.models,
        ...(antigravityState.issue ? { issue: antigravityState.issue } : {}),
      },
      claudeCode: {
        // `claude --version` deliberately does not authenticate. The official
        // CLI owns auth and proves it on the first real `claude -p` turn, so a
        // valid executable must not be hidden behind the ACP auth flag.
        ready: claudeCodeState.available,
        models: claudeCodeModels(),
        ...(claudeCodeState.issue ? { issue: claudeCodeState.issue } : {}),
      },
      codex: codexCatalogInput(codexState),
    })
  }

  // `/api/state` must never await profile validation: a stuck probe would freeze
  // the first page load. It reads this snapshot, refreshed in the background.
  let providerCatalog: ProviderModelCatalog = buildProviderModelCatalog({
    profiles: providerProfiles,
    statuses: {
      primary: { id: 'primary', ready: false },
      implementer: { id: 'implementer', ready: false },
    },
    primaryModels: [],
    localModels: [],
    kiro: {
      ready: false,
      models: [],
      issue: 'kiro-cli-checking',
    },
    antigravity: {
      ready: false,
      models: [],
      issue: 'antigravity-cli-checking',
    },
    claudeCode: {
      ready: false,
      models: [],
      issue: 'claude-code-checking',
    },
    codex: codexCatalogInput(codexState),
  })
  const refreshModelCatalog = async (): Promise<ProviderModelCatalog> => {
    providerCatalog = await buildModelCatalog()
    return providerCatalog
  }

  void (async () => {
    const statuses = await loadProviderStatuses()
    providerState = await discoverClaudeProviderProfiles({
      profiles: providerProfiles,
      statuses,
      probeImplementer: async signal => {
        await probeClaudeProfile(providerProfiles.implementer, signal)
      },
      signal: providerAbort.signal,
      timeoutMs: config.providerProbeTimeoutMs ?? 10_000,
    })
    await refreshModelCatalog()
  })().catch(() => {
    providerState = unavailableProviderDiscovery(providerProfiles)
  })

  void (config.discoverKiro?.(config.cwd) ?? discoverKiroCli({ cwd: config.cwd }))
    .then(discovery => {
      kiroState = discovery
      void refreshModelCatalog().catch(() => undefined)
    })
    .catch(() => {
      kiroState = {
        status: 'unavailable',
        available: false,
        error: 'Não foi possível verificar o kiro-cli.',
        issue: 'kiro-cli-version-failed',
        models: [],
      }
      void refreshModelCatalog().catch(() => undefined)
    })

  const refreshAntigravityDiscovery = async (): Promise<AntigravityDiscovery> => {
    const discovery = config.discoverAntigravity
      ? await config.discoverAntigravity(config.cwd)
      : await discoverAntigravity({ cwd: config.cwd, agentManager: acpAgentManager })
    antigravityState = discovery
    await refreshModelCatalog().catch(() => undefined)
    return discovery
  }

  void refreshAntigravityDiscovery().catch(() => {
    antigravityState = {
      status: 'unavailable',
      available: false,
      authenticated: false,
      error: 'Não foi possível verificar o Antigravity.',
      issue: 'antigravity-initialize-failed',
      models: [],
    }
  })

  const refreshClaudeCodeDiscovery = async (): Promise<ClaudeCodeDiscovery> => {
    // An injected ACP discovery remains an explicit compatibility seam for
    // existing tests/fallback use. Production without a seam probes only the
    // official `claude` CLI; it never starts claude-agent-acp implicitly.
    const discovery = config.discoverClaudeCode
      ? await config.discoverClaudeCode(config.cwd)
      : config.discoverClaudeCodeCli
        ? await config.discoverClaudeCodeCli(config.cwd)
        : await discoverClaudeCli({ cwd: config.cwd, models: claudeCliModelsFromCatalog(models) })
    claudeCodeState = discovery
    await refreshModelCatalog().catch(() => undefined)
    return discovery
  }

  void refreshClaudeCodeDiscovery().catch(() => {
    claudeCodeState = {
      status: 'unavailable',
      available: false,
      authenticated: false,
      error: 'Não foi possível verificar o Claude Code CLI.',
      issue: 'claude-code-session-failed',
      models: [],
      effortLevels: [],
    }
    void refreshModelCatalog().catch(() => undefined)
  })

  /** The conversation exists before any technical session does. */
  const ensureConversation = async (): Promise<ConversationState> => {
    if (conversation) return conversation
    const record = newConversationRecord(randomUUID(), Date.now(), await currentProjectRoot())
    await store.saveConversation(record)
    conversation = { record, legs: [], events: [] }
    return conversation
  }

  const appendEvents = async (inputs: WorkflowEventInput[]): Promise<WorkflowEvent[]> => {
    const current = await ensureConversation()
    const appended = await store.appendEvents(current.record.conversationId, inputs)
    current.events.push(...appended)
    return appended
  }

  const appendHistory = async (
    event: Record<string, unknown>,
    text?: string,
  ): Promise<WorkflowEvent | undefined> => {
    const [appended] = await appendEvents([
      { payload: event, ...(text ? { text: redactSecrets(text) } : {}) },
    ])
    return appended
  }

  const visibleHistory = (): PersistedSessionHistory =>
    (conversation?.events ?? []).filter(event => event.visible).map(event => event.payload)

  const legFor = (providerId: ProviderId): TechnicalLeg | undefined =>
    conversation?.legs.find(leg => leg.providerId === providerId)

  const saveLeg = async (leg: TechnicalLeg): Promise<void> => {
    const current = await ensureConversation()
    await store.saveLeg(current.record.conversationId, leg)
    const index = current.legs.findIndex(entry => entry.providerId === leg.providerId)
    if (index >= 0) current.legs[index] = leg
    else current.legs.push(leg)
  }

  /**
   * Three levels, idempotent, and the legacy cache is never deleted: the stored
   * history first, the primary transcript second, and a minimal conversation
   * when neither can be read.
   */
  const migrateLegacySession = async (
    legacySessionId: string,
  ): Promise<ConversationState | undefined> => {
    const sessions = await listClaudeSessions({
      limit: 500,
      includeProgrammatic: true,
    })
    const source = sessions.find(session => session.sessionId === legacySessionId)
    if (!source) return undefined

    let history = await readPersistedSessionHistory(translationCache, legacySessionId)
    if (!history) {
      history = []
      try {
        const transcript = await getClaudeSessionMessages(
          legacySessionId,
          source.cwd ? { dir: source.cwd } : undefined,
        )
        for (const block of sessionHistoryBlocks(transcript)) {
          if (block.type === 'activity') {
            history.push(block)
          } else if (block.type === 'assistant') {
            history.push({ type: 'assistant', text: block.text, html: markdown.render(block.text), model: block.model })
          } else {
            history.push({ type: 'user', text: block.text, attachments: block.attachments })
          }
        }
      } catch {
        history = []
      }
    }
    const migrated = migrateLegacyConversation({
      sessionId: legacySessionId,
      history,
      ...(await readCodexThreadMapping(translationCache, legacySessionId).then(threadId =>
        threadId ? { codexThreadId: threadId } : {},
      )),
      now: Date.now(),
    })
    await store.importConversation(migrated)
    return (await store.loadConversation(legacySessionId)) ?? migrated
  }

  const loadCatalog = (): Promise<void> => {
    if (models.length) return Promise.resolve()
    if (catalogPromise) return catalogPromise
    catalogPromise = (async () => {
      // Applied before and independently of the catalog: losing the configured
      // mode would silently run turns with more permission than asked for.
      activePermissionMode = await resolvePermissionMode()
      try {
        const catalog = await fetchCatalog()
        commands = catalog.commands
        models = catalog.models
        providerCatalog = publishPrimaryModels(providerCatalog, models)
        const configured = config.model
          ? models.find(model => model.value === config.model)
          : models.find(model => model.value === 'default')
        activeModel = configured?.resolvedModel ?? configured?.displayName ?? activeModel
        catalogError = undefined
      } catch (error) {
        catalogError = error instanceof Error ? error.message : String(error)
      }
      // Local rows and provider readiness continue refreshing in the
      // background; the primary rows above are already safe to publish.
      void refreshModelCatalog().catch(() => undefined)
    })().finally(() => {
      catalogPromise = undefined
    })
    return catalogPromise
  }

  // Start discovery immediately. /api/state awaits the same promise, so the
  // first page load receives the complete catalog without sending a prompt.
  void loadCatalog()

  const waitForInteraction = (
    event: StreamEvent,
    emit: (event: StreamEvent) => void,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ) => {
    const id = randomUUID()
    const telemetry = activeInteractionTelemetry
    if (telemetry) telemetry.emitted += 1
    emit({ ...event, id })
    return new Promise<InteractionResponse>(resolve => {
      let timer: ReturnType<typeof setTimeout> | undefined
      let abortListener: (() => void) | undefined
      let settled = false
      const settle = (response: InteractionResponse): void => {
        if (settled) return
        settled = true
        if (timer !== undefined) clearTimeout(timer)
        if (abortListener && options.signal) options.signal.removeEventListener('abort', abortListener)
        if (pending.get(id)?.resolve === settle) pending.delete(id)
        resolve(response)
      }
      pending.set(id, {
        resolve: settle,
        ...(telemetry ? { telemetry } : {}),
      })
      if (options.timeoutMs !== undefined) {
        timer = setTimeout(() => {
          const interaction = pending.get(id)
          if (!interaction || interaction.resolve !== settle) return
          pending.delete(id)
          if (telemetry) telemetry.expired += 1
          settle({ choice: 'deny', reason: 'Tempo limite de permissão excedido.' })
        }, options.timeoutMs)
      }
      if (options.signal) {
        abortListener = () => {
          if (!pending.has(id)) return
          settle({ choice: 'deny', reason: 'Turno cancelado durante a decisão de permissão.' })
        }
        options.signal.addEventListener('abort', abortListener, { once: true })
        if (options.signal.aborted) abortListener()
      }
    })
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')

    try {
      if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const page = await readFile(`${WEB_ROOT}index.html`)
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        })
        response.end(page)
        return
      }
      // Build do Vite: `web/dist/index.html` mais os módulos em `web/dist/assets`.
      if (request.method === 'GET' && url.pathname.startsWith('/assets/')) {
        // O caminho é resolvido contra o dist e confinado a ele: `..` nunca sobe.
        const resolved = join(WEB_ROOT, url.pathname)
        if (!resolved.startsWith(WEB_ROOT)) {
          sendJson(response, 404, { error: 'Não encontrado.' })
          return
        }
        try {
          const asset = await readFile(resolved)
          const extension = resolved.slice(resolved.lastIndexOf('.'))
          response.writeHead(200, {
            'content-type': STATIC_CONTENT_TYPES[extension] ?? 'application/octet-stream',
            'cache-control': 'no-store',
          })
          response.end(asset)
        } catch {
          sendJson(response, 404, { error: 'Não encontrado.' })
        }
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/state') {
        // Codex discovery is deliberately not awaited: a stuck app-server would
        // otherwise freeze the first page load for the whole request timeout.
        await loadCatalog()
        sendJson(response, 200, {
          cwd: config.cwd,
          activeModel,
          permissionMode: activePermissionMode,
          commands,
          models,
          busy,
          sessionId,
          catalogError,
          kiro: kiroState,
          antigravity: antigravityState,
          claudeCode: claudeCodePublicState(),
          codex: codexState,
          conversationId: conversation?.record.conversationId,
          activeProviderId: conversation?.record.activeProviderId,
          activeModelId: conversation?.record.activeModelId,
          providerCatalog,
        })
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/preferences') {
        sendJson(response, 200, { theme: preferencesStore.getTheme() })
        return
      }
      if (request.method === 'PUT' && url.pathname === '/api/preferences') {
        const contentType = request.headers['content-type'] ?? ''
        if (!contentType.toLowerCase().startsWith('application/json')) {
          sendJson(response, 400, { error: 'A gravação exige confirmação JSON explícita.' })
          return
        }
        let body: Record<string, unknown>
        try {
          body = await readJson(request)
        } catch {
          sendJson(response, 400, { error: 'Preferência inválida.' })
          return
        }
        if (!isThemeId(body.theme)) {
          sendJson(response, 400, { error: 'Tema inválido.' })
          return
        }
        try {
          sendJson(response, 200, { theme: preferencesStore.setTheme(body.theme) })
        } catch {
          sendJson(response, 500, { error: 'Não foi possível salvar a preferência.' })
        }
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/skills') {
        sendJson(response, 200, { skills: publicPlatformSkills() })
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/providers/models') {
        sendJson(response, 200, await refreshModelCatalog())
        return
      }
      if (request.method === 'PUT' && url.pathname === '/api/providers/models') {
        const contentType = request.headers['content-type'] ?? ''
        if (!contentType.toLowerCase().startsWith('application/json')) {
          sendJson(response, 400, { error: 'A gravação exige confirmação JSON explícita.' })
          return
        }
        const body = await readJson(request)
        if (body.confirmation !== 'save-implementer-models') {
          sendJson(response, 400, { error: 'Confirmação da gravação inválida.' })
          return
        }
        // The path is fixed in the backend; the browser only ever sends model data.
        let entries: LocalModelEntry[]
        try {
          entries = validateLocalModelInput(body.models)
        } catch (error) {
          sendJson(response, 400, {
            error: error instanceof Error ? error.message : 'Modelos inválidos.',
          })
          return
        }
        try {
          await writeLocalModelRegistry(entries)
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          sendJson(response, 500, { error: `Não foi possível salvar o registro: ${detail}` })
          return
        }
        sendJson(response, 200, { ok: true, catalog: await refreshModelCatalog() })
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/codex') {
        // Polled while discovery is running. It never touches the Claude
        // catalog, so polling cannot restart the SDK.
        sendJson(response, 200, codexState)
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/kiro') {
        // Kiro discovery is independent from Claude and Codex. In particular,
        // a model-list auth failure must not make an installed CLI disappear.
        sendJson(response, 200, kiroState)
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/antigravity') {
        sendJson(response, 200, antigravityState)
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/claude-code') {
        // The CLI probe is independent from the Claude SDK profile probe. Auth
        // is intentionally deferred to the first real `claude -p` turn.
        sendJson(response, 200, claudeCodePublicState())
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/antigravity/agent') {
        sendJson(response, 200, await acpAgentManager.status(ANTIGRAVITY_AGENT_ID))
        return
      }
      const antigravityAgentAction = url.pathname === '/api/antigravity/agent/install'
        ? 'install'
        : url.pathname === '/api/antigravity/agent/update'
          ? 'update'
          : url.pathname === '/api/antigravity/agent/remove'
            ? 'remove'
            : undefined
      if (request.method === 'POST' && antigravityAgentAction) {
        const contentType = request.headers['content-type'] ?? ''
        if (!contentType.toLowerCase().startsWith('application/json')) {
          sendJson(response, 400, { error: 'A ação do agente exige confirmação JSON explícita.' })
          return
        }
        let body: Record<string, unknown>
        try {
          body = await readJson(request)
        } catch {
          sendJson(response, 400, { error: 'Confirmação da ação do agente inválida.' })
          return
        }
        const expectedConfirmation = `${antigravityAgentAction}-antigravity`
        if (body.confirmation !== expectedConfirmation) {
          sendJson(response, 400, { error: 'Confirmação da ação do agente inválida.' })
          return
        }
        if (busy) {
          sendJson(response, 409, { error: 'Aguarde o turno atual terminar antes de alterar o agente ACP.' })
          return
        }
        try {
          const status = antigravityAgentAction === 'install'
            ? await acpAgentManager.install(ANTIGRAVITY_AGENT_ID)
            : antigravityAgentAction === 'update'
              ? await acpAgentManager.update(ANTIGRAVITY_AGENT_ID)
              : await acpAgentManager.remove(
                ANTIGRAVITY_AGENT_ID,
                typeof body.version === 'string' && body.version.trim() ? body.version.trim() : undefined,
              )
          const discovery = antigravityAgentAction === 'remove'
            ? antigravityState
            : await refreshAntigravityDiscovery()
          sendJson(response, 200, { ok: true, agent: status, antigravity: discovery })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          sendJson(response, 500, { error: message })
        }
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/providers') {
        sendJson(response, 200, providerState)
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/impeccable') {
        sendJson(response, 200, {
          ...await impeccable.detect(config.cwd),
          running: Boolean(impeccableAbort),
        })
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/code-graph') {
        const snapshot = codeGraphAbort && codeGraphSnapshot
          ? codeGraphSnapshot
          : await readCodeGraph(true)
        sendJson(response, 200, {
          ...snapshot,
          updating: Boolean(codeGraphAbort),
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/code-graph/update') {
        const contentType = request.headers['content-type'] ?? ''
        if (!contentType.toLowerCase().startsWith('application/json')) {
          sendJson(response, 400, { error: 'A atualização exige confirmação JSON explícita.' })
          return
        }
        const updateRequest = await readJson(request)
        if (updateRequest.confirmation !== 'update-code-graph') {
          sendJson(response, 400, { error: 'Confirmação da atualização inválida.' })
          return
        }
        if (busy || impeccableAbort) {
          sendJson(response, 409, { error: 'Aguarde a atividade atual terminar antes de atualizar o grafo.' })
          return
        }
        if (codeGraphAbort) {
          sendJson(response, 409, { error: 'A atualização do grafo já está em andamento.' })
          return
        }

        const controller = new AbortController()
        codeGraphAbort = controller
        response.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        })
        const emit = (event: Record<string, unknown>) => response.write(`${JSON.stringify(event)}\n`)
        const disconnect = () => {
          if (!response.writableEnded) controller.abort()
        }
        response.once('close', disconnect)
        emit({ type: 'started' })
        try {
          await codeGraph.update(config.cwd, {
            signal: controller.signal,
            onOutput: event => emit({ type: 'output', ...event }),
          })
          const snapshot = await readCodeGraph(true)
          emit({ type: 'completed', snapshot })
        } catch (error) {
          emit({
            type: controller.signal.aborted ? 'cancelled' : 'failed',
            message: error instanceof Error ? error.message : String(error),
          })
        } finally {
          response.removeListener('close', disconnect)
          if (codeGraphAbort === controller) codeGraphAbort = undefined
          response.end()
        }
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/code-graph/cancel') {
        const cancelled = Boolean(codeGraphAbort)
        codeGraphAbort?.abort()
        sendJson(response, 200, { ok: true, cancelled })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/impeccable/install') {
        const contentType = request.headers['content-type'] ?? ''
        if (!contentType.toLowerCase().startsWith('application/json')) {
          sendJson(response, 400, { error: 'A instalação exige confirmação JSON explícita.' })
          return
        }
        const installationRequest = await readJson(request)
        if (installationRequest.confirmation !== 'install-impeccable') {
          sendJson(response, 400, { error: 'Confirmação da instalação inválida.' })
          return
        }
        if (busy) {
          sendJson(response, 409, { error: 'Aguarde o turno atual terminar antes de instalar o Impeccable.' })
          return
        }
        if (impeccableAbort) {
          sendJson(response, 409, { error: 'A instalação do Impeccable já está em andamento.' })
          return
        }
        const current = await impeccable.detect(config.cwd)
        if (current.installed) {
          sendJson(response, 409, { error: 'O Impeccable já está instalado para Claude e Codex.' })
          return
        }

        const controller = new AbortController()
        impeccableAbort = controller
        response.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        })
        const emit = (event: Record<string, unknown>) => response.write(`${JSON.stringify(event)}\n`)
        const disconnect = () => {
          if (!response.writableEnded) controller.abort()
        }
        response.once('close', disconnect)
        emit({ type: 'started' })
        try {
          await impeccable.install(config.cwd, {
            signal: controller.signal,
            onOutput: event => emit({ type: 'output', ...event }),
          })
          const status = await impeccable.detect(config.cwd)
          if (!status.installed) {
            throw new Error('O instalador terminou sem instalar o Impeccable para Claude e Codex.')
          }
          emit({ type: 'completed', status })
        } catch (error) {
          emit({
            type: controller.signal.aborted ? 'cancelled' : 'failed',
            message: error instanceof Error ? error.message : String(error),
          })
        } finally {
          response.removeListener('close', disconnect)
          if (impeccableAbort === controller) impeccableAbort = undefined
          response.end()
        }
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/impeccable/cancel') {
        const cancelled = Boolean(impeccableAbort)
        impeccableAbort?.abort()
        sendJson(response, 200, { ok: true, cancelled })
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/sessions') {
        // The store is the index: `listSessions()` cannot reach the implementer
        // profile, so a conversation started on the gateway would be invisible.
        // The SDK only enriches primary legs with title, date and branch.
        const conversations = await store.listConversations(50)
        const sdkSessions = await listClaudeSessions({
          limit: 500,
          includeProgrammatic: true,
        })
        const projectRoot = await currentProjectRoot()
        const enrichedSessions = await Promise.all(sdkSessions.map(async session => ({
          session,
          canonicalCwd: await canonicalPath(session.cwd),
        })))
        const byId = new Map(enrichedSessions.map(entry => [entry.session.sessionId, entry]))
        const linked = new Set(
          conversations.flatMap(entry => (entry.primarySessionId ? [entry.primarySessionId] : [])),
        )
        const current: Array<Record<string, unknown>> = []
        const orphans: Array<Record<string, unknown>> = []
        const add = (entry: Record<string, unknown>, isCurrent: boolean) => {
          const bucket = isCurrent ? current : orphans
          bucket.push(entry)
        }
        for (const conversationEntry of conversations) {
          const enriched = conversationEntry.primarySessionId
            ? byId.get(conversationEntry.primarySessionId)
            : undefined
          const storedRoot = await canonicalPath(conversationEntry.projectRoot)
          const isCurrent = Boolean(
            projectRoot && storedRoot && storedRoot === projectRoot,
          )
          const origin =
            enriched?.canonicalCwd ??
            enriched?.session.cwd ??
            conversationEntry.projectRoot ??
            'origem desconhecida'
          add({
            conversationId: conversationEntry.conversationId,
            sessionId: conversationEntry.primarySessionId ?? conversationEntry.conversationId,
            summary: enriched?.session.summary ?? conversationEntry.title ?? 'Conversa do ClaudeBR',
            customTitle: enriched?.session.customTitle,
            firstPrompt: enriched?.session.firstPrompt,
            lastModified: enriched?.session.lastModified ?? conversationEntry.updatedAt,
            gitBranch: enriched?.session.gitBranch,
            cwd: enriched?.session.cwd,
            origin,
            activeProviderId: conversationEntry.activeProviderId,
            activeModelId: conversationEntry.activeModelId,
            legacy: false,
            managed: true,
          }, isCurrent)
        }
        for (const entry of enrichedSessions) {
          if (linked.has(entry.session.sessionId)) continue
          const isCurrent = Boolean(projectRoot && entry.canonicalCwd === projectRoot)
          add({
            conversationId: entry.session.sessionId,
            sessionId: entry.session.sessionId,
            summary: entry.session.summary,
            customTitle: entry.session.customTitle,
            firstPrompt: entry.session.firstPrompt,
            lastModified: entry.session.lastModified,
            gitBranch: entry.session.gitBranch,
            cwd: entry.session.cwd,
            origin: entry.canonicalCwd ?? entry.session.cwd ?? 'origem desconhecida',
            legacy: true,
            managed: false,
          }, isCurrent)
        }
        sendJson(response, 200, {
          sessions: {
            current: current.slice(0, 50),
            orphans: orphans.slice(0, 50),
          },
          activeSessionId: sessionId,
          activeConversationId: conversation?.record.conversationId,
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/sessions/new') {
        if (busy) {
          sendJson(response, 409, { error: 'Claude is already processing a message' })
          return
        }
        sessionId = undefined
        conversation = undefined
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/sessions/import') {
        if (busy) {
          sendJson(response, 409, { error: 'Claude is already processing a message' })
          return
        }
        const body = await readJson(request)
        const target =
          typeof body.conversationId === 'string' && body.conversationId.trim()
            ? body.conversationId.trim()
            : typeof body.sessionId === 'string'
              ? body.sessionId.trim()
              : ''
        if (!target) {
          sendJson(response, 400, { error: 'Informe a conversa que deve ser importada.' })
          return
        }
        if (body.confirmation !== 'import-session-to-project') {
          sendJson(response, 400, { error: 'Confirme a importação desta sessão para o projeto.' })
          return
        }
        const projectRoot = await currentProjectRoot()
        if (!projectRoot) {
          sendJson(response, 503, { error: 'Não foi possível confirmar a origem deste projeto.' })
          return
        }
        let state = await store.loadConversation(target)
        if (!state) {
          const mapped = await store.findConversationBySessionId(target)
          if (mapped) state = await store.loadConversation(mapped)
        }
        if (!state) state = await migrateLegacySession(target)
        if (!state) {
          sendJson(response, 404, { error: 'Sessão não encontrada para importação.' })
          return
        }
        await store.setProjectRoot(state.record.conversationId, projectRoot)
        if (conversation?.record.conversationId === state.record.conversationId) {
          conversation.record = { ...conversation.record, projectRoot, updatedAt: Date.now() }
        }
        sendJson(response, 200, {
          ok: true,
          conversationId: state.record.conversationId,
          projectRoot,
        })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/sessions/delete') {
        if (busy) {
          sendJson(response, 409, { error: 'Claude is already processing a message' })
          return
        }
        const body = await readJson(request)
        const target =
          typeof body.conversationId === 'string' ? body.conversationId.trim() : ''
        if (!target) {
          sendJson(response, 400, { error: 'Informe a conversa que deve ser apagada.' })
          return
        }
        await store.deleteConversation(target)
        // The open conversation is held in memory too. Left there, the next
        // turn would keep writing to a record that no longer exists and
        // silently bring it back.
        if (conversation?.record.conversationId === target) {
          conversation = undefined
          sessionId = undefined
        }
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/sessions/resume') {
        if (busy) {
          sendJson(response, 409, { error: 'Claude is already processing a message' })
          return
        }
        const body = await readJson(request)
        const requested =
          typeof body.conversationId === 'string' && body.conversationId.trim()
            ? body.conversationId.trim()
            : typeof body.sessionId === 'string'
              ? body.sessionId.trim()
              : ''
        if (!requested) {
          sendJson(response, 400, { error: 'Informe a conversa a retomar.' })
          return
        }

        let state = await store.loadConversation(requested)
        if (!state) {
          const mapped = await store.findConversationBySessionId(requested)
          if (mapped) state = await store.loadConversation(mapped)
        }
        if (!state) {
          state = await migrateLegacySession(requested)
          if (!state) {
            sendJson(response, 404, { error: 'Conversa não encontrada para este projeto.' })
            return
          }
        }

        conversation = state
        sessionId = state.legs.find(leg => leg.providerId === 'primary')?.sessionId
        sendJson(response, 200, {
          session: {
            conversationId: state.record.conversationId,
            sessionId: sessionId ?? state.record.conversationId,
          },
          conversationId: state.record.conversationId,
          activeProviderId: state.record.activeProviderId,
          activeModelId: state.record.activeModelId,
          history: visibleHistory(),
          preferSnapshot: false,
        })
        return
      }
      if (request.method === 'POST' && url.pathname.startsWith('/api/interactions/')) {
        const id = url.pathname.slice('/api/interactions/'.length)
        const interaction = pending.get(id)
        if (!interaction) {
          sendJson(response, 404, { error: 'Interaction not found' })
          return
        }
        const body = (await readJson(request)) as InteractionResponse
        pending.delete(id)
        if (interaction.telemetry) interaction.telemetry.resolved += 1
        interaction.resolve(body)
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/cancel') {
        for (const interaction of pending.values()) {
          if (interaction.telemetry) interaction.telemetry.resolved += 1
          interaction.resolve({ choice: 'deny', reason: 'Turno cancelado durante a decisão de permissão.' })
        }
        pending.clear()
        activeAbort?.abort()
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/permission-mode') {
        const body = await readJson(request)
        const mode = webPermissionMode(body.permissionMode)
        if (!mode) {
          sendJson(response, 400, { error: 'Invalid permission mode' })
          return
        }
        if (activeQuery) await activeQuery.setPermissionMode(mode)
        activePermissionMode = mode
        sendJson(response, 200, { permissionMode: mode })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/steer') {
        if (!busy || !activeQuery) {
          sendJson(response, 409, { error: 'Claude is not processing a message' })
          return
        }
        const body = await readJson(request)
        const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
        let attachments: FileAttachment[]
        try {
          attachments = parseAttachments(body.attachments ?? body.images)
        } catch (error) {
          sendJson(response, 400, {
            error: error instanceof Error ? error.message : 'Invalid file attachment',
          })
          return
        }
        if (!rawPrompt && !attachments.length) {
          sendJson(response, 400, { error: 'Prompt or attachment is required' })
          return
        }
        const promptToTranslate = rawPrompt || 'Analise os arquivos anexados.'
        // Instruction cards are the prompt library's fixed English text: only
        // the user's own text goes through translation.
        const instructionCards = isSlashCommand(rawPrompt) ? [] : parseInstructions(body.instructions)
        const shouldTranslate =
          typeof body.translate === 'boolean'
            ? body.translate
            : typeof body.translateInput === 'boolean'
              ? body.translateInput
              : false
        const translator = new Translator(config.translateFetch ?? fetch, config.translate)
        let translationWarning: string | undefined
        if (shouldTranslate) {
          translator.setFailureHandler(failure => {
            translationWarning = failure.message
          })
        }
        const task = await translateUserInput(translator, promptToTranslate, shouldTranslate)
        translator.setFailureHandler()
        const prompt = composeTurnPrompt({
          instructions: instructionCards.map(card => card.prompt),
          task,
        })
        await activeQuery.streamInput(promptWithAttachments(prompt, attachments, 'now'))
        await appendHistory({
          type: 'user',
          text: promptToTranslate,
          instructions: instructionCards.map(card => card.title),
          attachments: attachments.map(attachment => ({
            name: attachment.name,
            mediaType: attachment.mediaType,
          })),
        })
        sendJson(response, 200, { ok: true, translationWarning })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/turn') {
        if (impeccableAbort) {
          sendJson(response, 409, { error: 'Aguarde a instalação do Impeccable terminar.' })
          return
        }
        if (codeGraphAbort) {
          sendJson(response, 409, { error: 'Aguarde a atualização do grafo terminar.' })
          return
        }
        if (busy) {
          sendJson(response, 409, { error: 'Claude is already processing a message' })
          return
        }
        const body = await readJson(request)
        let mode: TurnMode
        try {
          mode = normalizeMode(body.mode, body.consensus)
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
        // Instruction cards are the prompt library's fixed English text: they
        // never enter translation, and a slash command ignores them entirely.
        const instructionCards = isSlashCommand(rawPrompt) ? [] : parseInstructions(body.instructions)
        let selectedSkills: PlatformSkill[]
        try {
          selectedSkills = isSlashCommand(rawPrompt)
            ? []
            : resolvePlatformSkills(parseSkills(body.skills))
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        let attachments: FileAttachment[]
        try {
          attachments = parseAttachments(body.attachments ?? body.images)
        } catch (error) {
          sendJson(response, 400, {
            error: error instanceof Error ? error.message : 'Invalid file attachment',
          })
          return
        }
        if (!rawPrompt && !attachments.length) {
          sendJson(response, 400, { error: 'Prompt or attachment is required' })
          return
        }
        const requestedPermissionMode =
          body.permissionMode === undefined
            ? activePermissionMode
            : webPermissionMode(body.permissionMode)
        if (!requestedPermissionMode) {
          sendJson(response, 400, { error: 'Invalid permission mode' })
          return
        }
        // Snapshot, never the discovery promise: awaiting it here would block
        // the turn for the whole request timeout, out of reach of "Stop".
        const codexModels = codexState.models

        // Composite identity: a modelId alone is ambiguous across providers, and
        // an empty one on the gateway is exactly the silent-fallback we refuse.
        const catalog = await refreshModelCatalog()
        const currentProviderId = conversation?.record.activeProviderId ?? 'primary'
        const rawProviderId =
          typeof body.providerId === 'string' && body.providerId ? body.providerId : currentProviderId
        const rawModelId =
          typeof body.modelId === 'string'
            ? body.modelId.trim()
            : typeof body.model === 'string'
              ? body.model.trim()
              : ''
        // The model selector names the participant that opens, whichever runtime
        // it belongs to. A separate "who starts" control carried the same bit and
        // could contradict it, with nothing to say which one won.
        const codexOpens = rawProviderId === 'codex'
        const kiroOpens = rawProviderId === 'kiro'
        const antigravityOpens = rawProviderId === 'antigravity'
        if ((kiroOpens || antigravityOpens) && isSlashCommand(rawPrompt)) {
          sendJson(response, 400, {
            error: 'Comandos / do Chat precisam de um cérebro Claude; selecione Claude para executá-los.',
          })
          return
        }
        let selectedCodexModel: string | undefined
        try {
          const rawCodexModel = codexOpens
            ? rawModelId
            : typeof body.codexModel === 'string'
              ? body.codexModel
              : undefined
          const codexRole: RoleId = codexOpens ? 'brain' : 'participant'
          selectedCodexModel = rawCodexModel
            ? resolveRoleSelection(
                codexRole,
                { runtime: 'codex', providerId: 'codex', modelId: rawCodexModel },
                { catalog, codexModels },
              ).modelId
            : undefined
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        const effectiveCodexModel = selectedCodexModel ?? codexModels.find(model => model.isDefault)?.id
        // What a Codex seat is called in the debate. A seat the user picked was
        // already named by its display name; a seat that fell back to the
        // default was named by its raw id, so the same model appeared as
        // `gpt-5.6-sol` or `GPT-5.6-Sol` depending on whether the selector had
        // been touched — and the label is not only shown, it is what the brain
        // reads in `ANÁLISE DE …`.
        const codexSeatLabel =
          codexModels.find(model => model.id === effectiveCodexModel)?.displayName
          ?? effectiveCodexModel
          ?? 'Codex'
        // Anything the interface did not offer is not a level: it is discarded
        // here, so `resolveEffort` only ever sees a value or nothing at all.
        // Two vocabularies, two fields. The Claude levels are a closed set this
        // server knows; the Codex ones are whatever the picked model declared,
        // including `ultra`, which has no Claude equivalent — so validating the
        // Codex level against the Claude set would silently drop it.
        const requestedEffort = isEffortLevel(body.effort) ? body.effort : undefined
        // When a Codex model is the one that opens, the composer's single
        // "Esforço" control names it — so its value has to reach the Codex
        // vocabulary. Validating it only against the Claude set discarded the
        // pick and let the model fall to its own default.
        const rawCodexEffort =
          typeof body.codexEffort === 'string'
            ? body.codexEffort
            : rawProviderId === 'codex' && typeof body.effort === 'string'
              ? body.effort
              : undefined
        const requestedCodexEffort =
          rawCodexEffort && CODEX_EFFORTS.has(rawCodexEffort) ? rawCodexEffort : undefined
        let selection: TurnSelection
        let kiroBrainSelection: { modelId: string; label: string } | undefined
        let antigravityBrainSelection: { modelId: string; label: string } | undefined
        try {
          if (codexOpens || kiroOpens || antigravityOpens || (rawProviderId === 'primary' && !rawModelId)) {
            if (kiroOpens) {
              const option = resolveRoleSelection(
                'brain',
                { runtime: 'kiro', providerId: 'kiro', modelId: rawModelId },
                { catalog, codexModels },
              )
              kiroBrainSelection = { modelId: option.modelId, label: option.label }
            }
            if (antigravityOpens) {
              const option = resolveRoleSelection(
                'brain',
                { runtime: 'antigravity', providerId: 'antigravity', modelId: rawModelId },
                { catalog, codexModels },
              )
              antigravityBrainSelection = { modelId: option.modelId, label: option.label }
            }
            // The Codex opening still needs a Claude leg: it is the side that
            // answers, and a Kiro opening also keeps the existing Claude leg as
            // the durable technical projection. Neither runtime replaces the
            // Claude session schema just by opening an ephemeral debate.
            selection = {
              providerId: 'primary',
              ...(config.model ? { modelId: config.model } : {}),
              label: config.model ?? 'Padrão do settings.json',
              providerLabel: providerProfiles.primary.label,
            }
          } else {
            const option = resolveRoleSelection(
              'brain',
              {
                runtime: runtimeForProviderId(rawProviderId) ?? 'claude',
                providerId: rawProviderId,
                modelId: rawModelId,
              },
              { catalog, codexModels },
            )
            const providerId = claudeProviderId(option.providerId)
            selection = {
              providerId,
              modelId: option.modelId,
              label: option.label,
              providerLabel: providerId === 'claude-code' ? 'Claude Code' : claudeProfileFor(providerProfiles, providerId).label,
            }
          }
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        const brainRuntime: 'claude' | 'codex' | 'kiro' | 'antigravity' = kiroOpens
          ? 'kiro'
          : antigravityOpens
            ? 'antigravity'
          : !isSlashCommand(rawPrompt) && codexOpens && codexState.available
            ? 'codex'
            : 'claude'
        let turnProfile = claudeProfileFor(providerProfiles, selection.providerId)
        try {
          const statuses = await loadProviderStatuses()
          // Kiro's opening is an ephemeral ACP voice, so it does not need a
          // Claude profile just to be selected. Claude respondents/reviewers
          // are checked independently below when they are actually present.
          if (brainRuntime !== 'kiro' && brainRuntime !== 'antigravity' && selection.providerId !== 'claude-code') {
            assertProviderProfileReady(claudeStatusFor(statuses, selection.providerId))
          }
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : String(error) })
          return
        }

        // Optional reviewers (0–2), chosen from the combined Claude/OmniRoute
        // catalog. They only run after consensus, and only when the user
        // actually picked a model: an empty list means no review at all.
        const leader: 'claude' | 'codex' | 'kiro' | 'antigravity' = brainRuntime
        let fallback: DebateParticipant | undefined
        try {
          const parsed = parseFallback(body.fallback)
          if (parsed) {
            const fallbackRuntime = runtimeForProviderId(parsed.providerId) ?? 'claude'
            const option = resolveRoleSelection(
              'brain-fallback',
              {
                runtime: fallbackRuntime,
                providerId: parsed.providerId,
                modelId: parsed.modelId,
              },
              { catalog, codexModels },
            )
            if (fallbackRuntime !== brainRuntime) {
              throw new Error('O fallback precisa usar o mesmo runtime do cérebro.')
            }
            if (fallbackRuntime === 'codex') {
              if (parsed.effort && !CODEX_EFFORTS.has(parsed.effort)) {
                throw new Error('Esforço de fallback do Codex inválido.')
              }
              fallback = {
                runtime: 'codex',
                providerId: 'codex',
                seat: 0,
                modelId: option.modelId,
                ...(parsed.effort ? { effort: parsed.effort } : {}),
                access: 'repo',
                label: option.label,
              }
            } else {
              const providerId = claudeProviderId(option.providerId)
              if (parsed.effort && !isEffortLevel(parsed.effort)) {
                throw new Error('Esforço de fallback Claude inválido.')
              }
              fallback = {
                runtime: 'claude',
                providerId,
                seat: 0,
                modelId: option.modelId,
                ...(parsed.effort ? { effort: parsed.effort } : {}),
                access: 'repo',
                label: option.label,
              }
            }
          }
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        // Who debates with the brain, from the same unified list the brain came
        // from. The Codex is one option among them, not a channel of its own.
        const respondents: DebateParticipant[] = []
        try {
          for (const parsed of parseParticipants(body.participants)) {
            const seat = respondents.length + 1
            // Each seat's level, in the vocabulary of its own runtime. A level
            // the runtime has no name for is dropped here, so the seat falls to
            // the turn's level rather than carrying a word its API would reject.
            if (parsed.providerId === 'codex') {
              const option = resolveRoleSelection(
                'participant',
                { runtime: 'codex', providerId: 'codex', modelId: parsed.modelId },
                { catalog, codexModels },
              )
              respondents.push({
                runtime: 'codex',
                providerId: 'codex',
                seat,
                modelId: option.modelId,
                ...(parsed.effort && CODEX_EFFORTS.has(parsed.effort)
                  ? { effort: parsed.effort }
                  : {}),
                access: parsed.access,
                label: option.label,
              })
              continue
            }
            if (parsed.providerId === 'kiro') {
              if (mode !== 'chat' && mode !== 'consensus') {
                throw new Error('Participantes Kiro estão disponíveis somente como respondentes no Chat ou no Consenso.')
              }
              if (parsed.access === 'repo-read' && mode !== 'consensus') {
                throw new Error('Participantes Kiro com repo-read estão disponíveis somente no Consenso nesta fase.')
              }
              if (parsed.access === 'repo') {
                throw new Error('Participantes Kiro entram como leitura de opinião; use repo-read no Consenso para leitura do repositório.')
              }
              if (parsed.access !== 'opinion' && parsed.access !== 'repo-read') {
                throw new Error('Acesso Kiro inválido para esta fase.')
              }
              const option = resolveRoleSelection(
                'participant',
                { runtime: 'kiro', providerId: 'kiro', modelId: parsed.modelId },
                { catalog, codexModels },
              )
              respondents.push({
                runtime: 'kiro',
                providerId: 'kiro',
                seat,
                modelId: option.modelId,
                ...(isEffortLevel(parsed.effort) ? { effort: parsed.effort } : {}),
                access: parsed.access,
                label: option.label,
              })
              continue
            }
            if (parsed.providerId === 'antigravity') {
              if (parsed.access !== 'opinion' && parsed.access !== 'repo') {
                throw new Error('Acesso Antigravity inválido para esta fase.')
              }
              if (parsed.access === 'repo') {
                throw new Error('Participantes Antigravity aceitam somente opinião nesta fase.')
              }
              const option = resolveRoleSelection(
                'participant',
                { runtime: 'antigravity', providerId: 'antigravity', modelId: parsed.modelId },
                { catalog, codexModels },
              )
              respondents.push({
                runtime: 'antigravity',
                providerId: 'antigravity',
                seat,
                modelId: option.modelId,
                access: 'opinion',
                label: option.label,
              })
              continue
            }
            const option = resolveRoleSelection(
              'participant',
              {
                runtime: runtimeForProviderId(parsed.providerId) ?? 'claude',
                providerId: parsed.providerId,
                modelId: parsed.modelId,
              },
              { catalog, codexModels },
            )
            respondents.push({
              runtime: 'claude',
              seat,
              providerId: option.providerId,
              modelId: option.modelId,
              ...(isEffortLevel(parsed.effort) ? { effort: parsed.effort } : {}),
              access: parsed.access,
              label: option.label,
            })
          }
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        if ((kiroOpens || antigravityOpens) && mode === 'consensus' && !codexState.available && respondents.length === 0) {
          sendJson(response, 400, {
            error: `O cérebro ${brainRuntime === 'kiro' ? 'Kiro' : 'Antigravity'} precisa de ao menos um participante quando o Codex está indisponível.`,
          })
          return
        }
        // Distinct from the debate participants above, and read from its own
        // field. The composer no longer offers these — those two slots became
        // participants — but the stage stays reachable, so nothing that already
        // works is deleted on the way to changing what the composer shows.
        const reviewers: Array<{
          providerId: ProviderId
          modelId: string
          label: string
          providerLabel: string
        }> = []
        try {
          for (const parsed of parseReviewers(body.reviewers)) {
            let option
            try {
              option = resolveRoleSelection(
                'reviewer',
                {
                  runtime: runtimeForProviderId(parsed.providerId) ?? 'claude',
                  providerId: parsed.providerId,
                  modelId: parsed.modelId,
                },
                { catalog, codexModels },
              )
            } catch (error) {
              // This legacy field has always executed Claude profiles only;
              // keep its unsupported Codex error stable while still routing
              // every role decision through the matrix.
              if (parsed.providerId === 'codex') {
                throw new Error(`Provedor desconhecido: ${parsed.providerId}.`)
              }
              throw error
            }
            if (option.runtime !== 'claude') {
              throw new Error(`Provedor desconhecido: ${parsed.providerId}.`)
            }
            const providerId = claudeProviderId(option.providerId)
            reviewers.push({
              providerId,
              modelId: option.modelId,
              label: option.label,
              providerLabel: providerId === 'claude-code' ? 'Claude Code' : claudeProfileFor(providerProfiles, providerId).label,
            })
          }
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        // Who reviews the implementation once it exists, as opposed to the
        // reviewers above, who review the plan before it does. Claude, Codex,
        // Kiro and Antigravity all review the working tree read-only; the ACP
        // runtimes use their own repo-read policy. Absent means no review.
        let implementationReviewer:
          | {
              runtime: 'claude' | 'codex' | 'kiro' | 'antigravity'
              providerId: string
              modelId: string
              label: string
              effort?: string
            }
          | undefined
        try {
          const parsedReviewer = parseImplementationReviewer(
            body.implementationReviewer,
            body.implementationReviewerEffort,
          )
          if (parsedReviewer) {
            if (parsedReviewer.providerId === 'kiro') {
              const option = resolveRoleSelection(
                'reviewer',
                { runtime: 'kiro', providerId: 'kiro', modelId: parsedReviewer.modelId },
                { catalog, codexModels },
              )
              implementationReviewer = {
                runtime: 'kiro',
                providerId: 'kiro',
                modelId: option.modelId,
                label: option.label,
              }
            } else if (parsedReviewer.providerId === 'codex') {
              const option = resolveRoleSelection(
                'reviewer',
                { runtime: 'codex', providerId: 'codex', modelId: parsedReviewer.modelId },
                { catalog, codexModels },
              )
              const requestedReviewerEffort = parsedReviewer.effort
              implementationReviewer = {
                runtime: 'codex',
                providerId: 'codex',
                modelId: option.modelId,
                label: option.label,
                ...(typeof requestedReviewerEffort === 'string' &&
                option.supportedEfforts?.includes(requestedReviewerEffort)
                  ? { effort: requestedReviewerEffort }
                  : {}),
              }
            } else if (parsedReviewer.providerId === 'antigravity') {
              const option = resolveRoleSelection(
                'reviewer',
                { runtime: 'antigravity', providerId: 'antigravity', modelId: parsedReviewer.modelId },
                { catalog, codexModels },
              )
              implementationReviewer = {
                runtime: 'antigravity',
                providerId: 'antigravity',
                modelId: option.modelId,
                label: option.label,
              }
            } else {
              const option = resolveRoleSelection(
                'reviewer',
                {
                  runtime: runtimeForProviderId(parsedReviewer.providerId) ?? 'claude',
                  providerId: parsedReviewer.providerId,
                  modelId: parsedReviewer.modelId,
                },
                { catalog, codexModels },
              )
              const providerId = claudeProviderId(option.providerId)
              const requestedReviewerEffort = parsedReviewer.effort
              implementationReviewer = {
                runtime: 'claude',
                providerId,
                modelId: option.modelId,
                label: option.label,
                ...(typeof requestedReviewerEffort === 'string' && isEffortLevel(requestedReviewerEffort)
                  ? { effort: requestedReviewerEffort }
                  : {}),
              }
            }
          }
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        try {
          const statuses = await loadProviderStatuses()
          for (const reviewer of reviewers) {
            if (reviewer.providerId !== 'claude-code') assertProviderProfileReady(claudeStatusFor(statuses, reviewer.providerId))
          }
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        try {
          const statuses = await loadProviderStatuses()
          for (const respondent of respondents) {
            if (respondent.runtime === 'claude') {
              if (respondent.providerId !== 'claude-code') assertProviderProfileReady(claudeStatusFor(statuses, respondent.providerId as ProviderId))
            }
          }
          if (fallback?.runtime === 'claude') {
            if (fallback.providerId !== 'claude-code') assertProviderProfileReady(claudeStatusFor(statuses, fallback.providerId as ProviderId))
          }
          if (implementationReviewer?.runtime === 'claude') {
            if (implementationReviewer.providerId !== 'claude-code') assertProviderProfileReady(claudeStatusFor(statuses, implementationReviewer.providerId as ProviderId))
          }
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : String(error) })
          return
        }

        // A turn id is allocated only after every request and provider choice
        // validation has succeeded. It remains stable across the terminal
        // summary, including an accepted turn that never reaches a model.
        const turnId = randomUUID()
        const turnStartedAt = Date.now()
        const taskUsage = new TaskUsageAccumulator()
        // A CLI adapter is request-scoped because its action executor and
        // abort signal are request-scoped. Only the official Claude session id
        // crosses requests, through the persistent translation cache.
        const claudeCliAdapters = new Map<string, ClaudeCodeCliAdapterPort>()
        const claudeCliTelemetry = new Map<string, ClaudeCliTelemetryBucket>()
        const claudeCliSessionAliases = new Map<string, string>()
        const claudeCliSessionAlias = (sessionId: string): string => {
          const existing = claudeCliSessionAliases.get(sessionId)
          if (existing) return existing
          const alias = `session-${claudeCliSessionAliases.size + 1}`
          claudeCliSessionAliases.set(sessionId, alias)
          return alias
        }
        const recordClaudeCliTelemetry = (
          role: string,
          model: string,
          effort: string,
          result: ClaudeCodeCliAdapterRunResult,
        ): void => {
          const existing = claudeCliTelemetry.get(role)
          const bucket = existing ?? {
            role,
            models: new Set<string>(),
            efforts: new Set<string>(),
            sessionIds: new Set<string>(),
            calls: 0,
            newSessions: 0,
            resumes: 0,
            resumeFallbacks: 0,
            processes: 0,
            modelTurns: 0,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            reportedCostUsd: 0,
            durationMs: 0,
            actionCount: 0,
            promptBytes: 0,
            contextBytes: 0,
          }
          claudeCliTelemetry.set(role, bucket)
          bucket.models.add(model)
          bucket.efforts.add(effort)
          if (result.sessionId) bucket.sessionIds.add(claudeCliSessionAlias(result.sessionId))
          bucket.calls += 1
          bucket.newSessions += result.newSessions
          bucket.resumes += result.resumes
          bucket.resumeFallbacks += result.resumeFallbacks
          bucket.processes += result.processCount
          bucket.modelTurns += result.modelTurns
          bucket.inputTokens = addClaudeCliTelemetryMetric(bucket.inputTokens, result.usage.inputTokens)
          bucket.outputTokens = addClaudeCliTelemetryMetric(bucket.outputTokens, result.usage.outputTokens)
          bucket.cacheReadTokens = addClaudeCliTelemetryMetric(bucket.cacheReadTokens, result.usage.cacheReadTokens)
          bucket.cacheWriteTokens = addClaudeCliTelemetryMetric(bucket.cacheWriteTokens, result.usage.cacheWriteTokens)
          bucket.reportedCostUsd = addClaudeCliTelemetryMetric(bucket.reportedCostUsd, result.reportedCostUsd)
          bucket.durationMs += result.durationMs
          bucket.actionCount += result.actionCount
          bucket.promptBytes += result.promptBytesByTurn.reduce((sum, value) => sum + value, 0)
          bucket.contextBytes += result.contextBytesByTurn.reduce((sum, value) => sum + value, 0)
        }
        let claudeCliTelemetryReported = false
        const reportClaudeCliTelemetry = async (): Promise<void> => {
          if (claudeCliTelemetryReported || claudeCliTelemetry.size === 0) return
          claudeCliTelemetryReported = true
          const buckets = [...claudeCliTelemetry.values()].sort((left, right) => left.role.localeCompare(right.role))
          const roles = buckets.map(bucket => ({
            role: bucket.role,
            models: [...bucket.models].sort(),
            efforts: [...bucket.efforts].sort(),
            sessionIds: [...bucket.sessionIds].sort(),
            calls: bucket.calls,
            newSessions: bucket.newSessions,
            resumes: bucket.resumes,
            resumeFallbacks: bucket.resumeFallbacks,
            processes: bucket.processes,
            modelTurns: bucket.modelTurns,
            inputTokens: bucket.inputTokens,
            outputTokens: bucket.outputTokens,
            cacheReadTokens: bucket.cacheReadTokens,
            cacheWriteTokens: bucket.cacheWriteTokens,
            reportedCostUsd: bucket.reportedCostUsd,
            durationMs: bucket.durationMs,
            actionCount: bucket.actionCount,
            promptBytes: bucket.promptBytes,
            contextBytes: bucket.contextBytes,
          }))
          const event = {
            type: 'claude_cli_usage_summary',
            scope: 'turn',
            conversationId: active.record.conversationId,
            turnId,
            roles,
            total: {
              calls: buckets.reduce((sum, bucket) => sum + bucket.calls, 0),
              newSessions: buckets.reduce((sum, bucket) => sum + bucket.newSessions, 0),
              resumes: buckets.reduce((sum, bucket) => sum + bucket.resumes, 0),
              resumeFallbacks: buckets.reduce((sum, bucket) => sum + bucket.resumeFallbacks, 0),
              processes: buckets.reduce((sum, bucket) => sum + bucket.processes, 0),
              modelTurns: buckets.reduce((sum, bucket) => sum + bucket.modelTurns, 0),
              inputTokens: sumClaudeCliTelemetryMetric(buckets, 'inputTokens'),
              outputTokens: sumClaudeCliTelemetryMetric(buckets, 'outputTokens'),
              cacheReadTokens: sumClaudeCliTelemetryMetric(buckets, 'cacheReadTokens'),
              cacheWriteTokens: sumClaudeCliTelemetryMetric(buckets, 'cacheWriteTokens'),
              reportedCostUsd: sumClaudeCliTelemetryMetric(buckets, 'reportedCostUsd'),
              durationMs: buckets.reduce((sum, bucket) => sum + bucket.durationMs, 0),
              actionCount: buckets.reduce((sum, bucket) => sum + bucket.actionCount, 0),
              promptBytes: buckets.reduce((sum, bucket) => sum + bucket.promptBytes, 0),
              contextBytes: buckets.reduce((sum, bucket) => sum + bucket.contextBytes, 0),
            },
          }
          emit(event)
          await appendHistory(event, JSON.stringify(event)).catch(() => undefined)
        }
        activeInteractionTelemetry = { turnId, emitted: 0, resolved: 0, expired: 0 }
        let taskOutcome = defaultTaskOutcome(mode)
        busy = true
        activeAbort = new AbortController()
        // Narrowed once for the whole turn: nested consensus helpers read the
        // abort signal, and TypeScript does not keep outer narrowing inside
        // closures for a `let` that is reassigned per turn.
        const turnAbort = activeAbort
        response.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          'connection': 'keep-alive',
        })
        // A client disconnect (timeout, user reload, fetch abort) must abort
        // the turn: otherwise a hung runtime keeps the ACP adapter and its
        // child process alive with no one listening.
        const disconnectTurn = () => {
          if (!response.writableEnded) turnAbort.abort()
        }
        response.once('close', disconnectTurn)
        const emit = (event: StreamEvent) => {
          if (event.type === 'consensus') {
            if (event.phase === 'reached') taskOutcome = 'reached'
            else if (event.phase === 'impasse') taskOutcome = 'impasse'
            // `planned` sobrevive à remoção do modo Planejamento como o desfecho
            // "plano guardado, nada implementado" — o portão humano do Consenso
            // e a recusa da implementação terminam exatamente aqui.
            else if (event.phase === 'implementation_declined') taskOutcome = 'planned'
          }
          response.write(`${JSON.stringify(event)}\n`)
        }
        const shouldTranslate =
          typeof body.translate === 'boolean'
            ? body.translate
            : typeof body.translateInput === 'boolean'
              ? body.translateInput
              : false
        const translator = new Translator(config.translateFetch ?? fetch, config.translate)
        if (shouldTranslate) {
          translator.setFailureHandler(failure => {
            const warningEvent = {
              type: 'translation_warning',
              message: failure.message,
            }
            emit(warningEvent)
            // O aviso faz parte do que o leitor viu; sem ele o recarregamento
            // mostra uma conversa limpa onde houve um problema de tradução.
            void appendHistory(warningEvent).catch(() => undefined)
          })
        }
        let requestedModel = selection.modelId
        let requestedModelLabel = selection.label

        const promptToTranslate = rawPrompt || 'Analise os arquivos anexados.'
        const prompt = await translateUserInput(translator, promptToTranslate, shouldTranslate)

        const active = await ensureConversation()
        const taskFinalizer = new TaskTelemetryFinalizer(store, event => emit(event))
        const finalizeTaskTelemetry = async (): Promise<void> => {
          const summary = taskUsage.snapshot()
          await taskFinalizer.finalize({
            turnId,
            conversationId: active.record.conversationId,
            mode,
            ...summary,
            wallMs: Math.max(0, Date.now() - turnStartedAt),
            outcome: taskOutcome,
          })
        }
        let contextEntries = await store.listContextEntries(active.record.conversationId)
        emit(contextLedgerEvent(contextEntries))
        let previousProviderId = active.record.activeProviderId
        let transferSource: TurnSelection = previousProviderId
          ? {
              providerId: previousProviderId,
              ...(active.record.activeModelId ? { modelId: active.record.activeModelId } : {}),
              label: active.record.activeModelId ?? activeModel,
              providerLabel: previousProviderId === 'claude-code' ? 'Claude Code' : claudeProfileFor(providerProfiles, previousProviderId).label,
            }
          : selection
        let switchingProvider =
          previousProviderId !== undefined && previousProviderId !== selection.providerId
        let targetLeg = legFor(selection.providerId)
        // The conversation exists before any technical session, so the user
        // message is persisted once, up front, on every turn.
        const [userEvent] = await appendEvents([
          {
            payload: {
              type: 'user',
              text: promptToTranslate,
              instructions: instructionCards.map(card => card.title),
              attachments: attachments.map(attachment => ({
                name: attachment.name,
                mediaType: attachment.mediaType,
              })),
            },
            text: promptToTranslate,
          },
        ])
        const currentUserSeq = userEvent?.seq ?? 0
        let transferSyncedThroughSeq = Math.max(currentUserSeq - 1, 0)

        const writeContext = async (drafts: ContextEntryDraft[]): Promise<void> => {
          const throughSeq = active.events.at(-1)?.seq ?? currentUserSeq
          await store.appendContextEntries(active.record.conversationId, drafts.map(draft => ({
            ...draft,
            fromSeq: currentUserSeq,
            throughSeq,
          })))
          contextEntries = await store.listContextEntries(active.record.conversationId)
          emit(contextLedgerEvent(contextEntries))
        }

        // What the conversation knows lives in the log; a technical session is
        // only a projection of it. A leg's cursor says how far its session was
        // shown, and it means nothing without a session to resume — a leg that
        // only ever ran ephemeral rounds has seen nothing at all.
        const legCursor = targetLeg?.sessionId ? targetLeg.syncedThroughSeq : 0
        // Consensus opens on an ephemeral round: nothing they are told outlives
        // the round, so the whole span has to travel again. It runs with the
        // Codex available or with hand-picked participants — the debate only
        // needs more than one voice, whichever runtime carries the second one.
        const ephemeralFirstRound =
          !isSlashCommand(rawPrompt) &&
          mode === 'consensus' &&
          (codexState.available || respondents.length > 0)
        const handoffSinceSeq = ephemeralFirstRound ? 0 : legCursor
        const needsHandoff = transferSyncedThroughSeq > handoffSinceSeq
        const transferTo = { providerLabel: selection.providerLabel, modelLabel: selection.label }
        const transferFrom = !switchingProvider
          ? transferTo
          : previousProviderId
            ? {
                providerLabel: previousProviderId === 'claude-code' ? 'Claude Code' : claudeProfileFor(providerProfiles, previousProviderId).label,
                modelLabel: active.record.activeModelId ?? activeModel,
              }
            : { providerLabel: providerProfiles.primary.label, modelLabel: activeModel }

        let handoffPrefix = ''
        if (needsHandoff) {
          handoffPrefix = `${buildHandoff({
            events: active.events,
            contextEntries,
            sinceSeq: handoffSinceSeq,
            throughSeq: transferSyncedThroughSeq,
            from: transferFrom,
            to: transferTo,
          })}\n\n`
        }
        if (switchingProvider) {
          emit({ type: 'provider_transfer_pending', from: transferFrom, to: transferTo })
        }
        let transferSettled = !switchingProvider
        // A non-ephemeral round that reached a planned ending and generated
        // something: the only evidence that this leg's session absorbed the span
        // it was shown, and the only thing that may move its cursor.
        let legAbsorbedTurn = false
        let legSessionId = targetLeg?.sessionId
        let lastFailure: { category?: string; httpStatus?: number; message: string } | undefined
        // Files this turn actually changed. An implementation that ends without
        // touching one produced nothing, however much it read — measured twice
        // on a real task, where the round spent every turn investigating and
        // the turn still reported `done`.
        let writesObserved = 0
        // Which model a round is actually running, for the moment it throws.
        // A debate round runs on a profile and model of its own, so the turn's
        // selection names the wrong one: measured live, a participant on the
        // gateway died and the failure was published as `primary/sonnet`.
        // This diagnostic also names non-Claude runtimes (Kiro/Antigravity),
        // so it is intentionally wider than the Claude profile ProviderId.
        let failingRound: { providerId: string; modelId?: string } | undefined
        const toolInputs = new Map<string, { name: string; input: unknown }>()
        const summarizedToolUses = new Set<string>()
        // One user message is several technical sessions. Ephemeral ones leave
        // no transcript on disk, so this is the only surviving record of what
        // the message cost.
        const turnRounds: RoundUsage[] = []
        let rebuttalIndex = 0
        let plainRoundLabel = 'turno'
        let turnUsageReported = false
        const reportTurnUsage = async (): Promise<void> => {
          if (turnUsageReported || turnRounds.length === 0) return
          turnUsageReported = true
          const turn = summarizeTurn(turnRounds)
          const event = {
            type: 'usage',
            scope: 'turn',
            // Four separate facts, never one number standing in for all of
            // them: what could be estimated, what could not, the ceiling the
            // turn ran under, and how many rounds a limit cut short.
            estimatedCostUsd: turn.estimatedCostUsd,
            unpricedRounds: turn.unpricedRounds,
            limitUsd: turn.limitUsd,
            stoppedByBudget: turn.stoppedByBudget,
            stoppedByLimit: turn.stoppedByLimit,
            contextTokens: turn.contextTokens,
            cacheReadTokens: turn.cacheReadTokens,
            outputTokens: turn.outputTokens,
            rounds: turn.rounds.length,
            text: formatTurnUsage(turn),
          }
          emit(event)
          await appendHistory(event, event.text).catch(() => undefined)
        }

        try {
          const promptTextForClaudeCode = async (
            value: string | AsyncIterable<SDKUserMessage>,
          ): Promise<string> => {
            if (typeof value === 'string') return value
            const parts: string[] = []
            for await (const message of value) {
              const content = (message.message as { content?: unknown }).content
              if (typeof content === 'string') {
                parts.push(content)
                continue
              }
              if (!Array.isArray(content)) continue
              for (const block of content) {
                if (!block || typeof block !== 'object' || Array.isArray(block)) continue
                const text = (block as { text?: unknown }).text
                if (typeof text === 'string') parts.push(text)
              }
            }
            return parts.join('\n')
          }

          const cliHistoryBeforeCurrent = (): ClaudeCliHistoryMessage[] => {
            const history: ClaudeCliHistoryMessage[] = []
            for (const event of active.events) {
              if (event.seq >= currentUserSeq || !event.text?.trim()) continue
              const eventType = typeof event.payload.type === 'string' ? event.payload.type : ''
              if (eventType === 'user') history.push({ role: 'user', content: event.text })
              else if (eventType === 'assistant' || eventType === 'message' || eventType === 'codex_message') {
                history.push({ role: 'assistant', content: event.text })
              }
            }
            return history
          }

          const runClaudeCodeCliRound = async (
            roundPrompt: string | AsyncIterable<SDKUserMessage>,
            roundPolicy?: ClaudeConsensusPolicy,
            roundOverrides?: {
              providerId?: ProviderId
              modelId?: string
              limits?: RoundLimits
              effort?: EffortLevel
              speakerLabel?: string
              sessionKey?: string
            },
          ): Promise<string> => {
            const roundProviderId = roundOverrides?.providerId ?? selection.providerId
            if (roundProviderId !== 'claude-code') {
              throw new Error('A execução CLI do Claude Code recebeu um provedor diferente de Claude Code.')
            }
            const roundModelId = roundOverrides?.modelId ?? requestedModel
            if (!roundModelId) throw new Error('O Claude Code CLI precisa de um modelo selecionado.')
            const roundEffort = resolveEffort(roundOverrides?.effort ?? requestedEffort, roundPolicy?.effort)
            const ephemeral = roundPolicy?.ephemeral === true
            const roundLabel = roundPolicy
              ? roundPolicy.label === 'réplica'
                ? `réplica ${(rebuttalIndex += 1)}`
                : roundPolicy.label
              : plainRoundLabel
            const participantSessionKey = roundOverrides?.sessionKey ?? roundPolicy?.sessionKey
            const roundOrigin: 'brain' | 'participant' | 'debate' = participantSessionKey
              ? 'participant'
              : roundPolicy?.label === 'réplica' || roundPolicy?.label === 'preparação'
                ? 'debate'
                : 'brain'
            const roundSpeakerLabel =
              roundOverrides?.speakerLabel ??
              (roundOrigin === 'participant'
                ? (roundModelId ?? 'Claude Code')
                : (requestedModelLabel ?? roundModelId ?? 'Claude Code'))
            const implementer = roundLabel === 'implementação'
            const reviewer = /^revisor(?:\s|$)/iu.test(roundLabel)
            const roleScope = implementer
              ? 'implementer'
              : reviewer
                ? `reviewer:${roundLabel}`
                : participantSessionKey
                  ? `participant:${participantSessionKey}`
                  : `brain:${mode}`
            const cliSessionKey = `${roleScope}|${roundModelId}|${roundEffort}`
            const repoRead = roundPolicy?.tools.includes('Read') === true
            const actionMode = reviewer
              ? 'review' as const
              : requestedPermissionMode === 'auto'
                ? 'auto' as const
                : 'manual' as const
            const allowedKinds: readonly PlatformActionKind[] | undefined = reviewer
              ? ['read_file', 'run_command']
              : !implementer && repoRead
                ? ['read_file']
                : undefined
            const canUsePlatformActions = implementer || reviewer || repoRead
            const rolePrompt = implementer
              ? 'Atue como implementador. O subprocesso não possui ferramentas: proponha read_file, write_file e run_command conforme necessário; nunca diga que uma alteração ocorreu sem o resultado da plataforma.'
              : reviewer
                ? 'Atue como revisor read-only. Use somente read_file e run_command para verificar o workspace; nunca proponha write_file.'
                : repoRead
                  ? 'Você pode solicitar leitura por read_file; não modifique arquivos nesta etapa.'
                  : 'Responda sem solicitar ações da plataforma nesta etapa.'
            const systemPrompt = [
              roundPolicy?.systemPrompt ?? PORTUGUESE_RESPONSE_INSTRUCTIONS,
              rolePrompt,
            ].join('\n\n')
            const actionExecutor = canUsePlatformActions
              ? new PlatformActionExecutor({
                  workspaceRoot: config.cwd,
                  mode: actionMode,
                  ...(allowedKinds ? { allowedKinds } : {}),
                  decisionTimeoutMs: claudeCodePermissionTimeoutMs,
                  decide: async (request: PlatformActionRequest, signal?: AbortSignal): Promise<PlatformActionDecision> => {
                    const reply = await waitForInteraction(
                      {
                        type: 'interaction',
                        kind: 'permission',
                        toolName: `Claude Code: ${request.action.kind}`,
                        details: request.details,
                        diff: undefined,
                        canSession: false,
                        canPersist: false,
                      },
                      emit,
                      { timeoutMs: claudeCodePermissionTimeoutMs, signal: signal ?? turnAbort.signal },
                    )
                    if (reply.choice === 'once' || reply.choice === 'approve' || reply.choice === 'session' || reply.choice === 'always') return 'allow'
                    if (/cancelad/i.test(reply.reason ?? '')) return 'cancel'
                    return 'deny'
                  },
                  onDenied: async denial => {
                    const activity: StreamEvent = {
                      type: 'activity',
                      toolName: 'Claude Code: ação negada',
                      details: denial.reason,
                      lifecycle: 'completed',
                      origin: roundOrigin,
                      speakerRuntime: 'claude',
                    }
                    emit(activity)
                    await appendHistory(activity, `Claude Code: ação negada: ${denial.reason}`).catch(() => undefined)
                  },
                })
              : undefined
            const limits = roundLimits(roundOverrides?.limits ?? roundPolicy)
            let adapter = claudeCliAdapters.get(cliSessionKey)
            if (!adapter) {
              const persistedSessionId = await readClaudeCliSession(
                translationCache,
                active.record.conversationId,
                cliSessionKey,
              )
              adapter = createClaudeCodeCliAdapter({
                cwd: config.cwd,
                model: roundModelId,
                effort: roundEffort,
                systemPrompt,
                mode: implementer ? 'implementer' : reviewer ? 'reviewer' : 'chat',
                sessionMode: 'resume',
                ...(persistedSessionId ? { initialSessionId: persistedSessionId } : {}),
                ...(actionExecutor ? { actionExecutor } : {}),
              })
              claudeCliAdapters.set(cliSessionKey, adapter)
            }
            failingRound = { providerId: roundProviderId, modelId: roundModelId }
            // The CLI session is a projection scoped to this conversation and
            // logical role. It is never shared with another role or provider.
            targetLeg = undefined
            legSessionId = undefined
            emit({
              type: 'metadata',
              model: roundModelId,
              permissionMode: requestedPermissionMode,
              commands,
              models,
              cwd: config.cwd,
              ...(claudeCodeState.version ? { claudeVersion: claudeCodeState.version } : {}),
              transport: 'claude-cli',
              sessionPersistence: 'resume',
              role: roleScope,
            })
            const cliEvent = (event: ClaudeCodeCliAdapterEvent): void => {
              if (event.type === 'claude_delta') {
                if (ephemeral) return
                emit({
                  ...claudeDeltaEvent(event.delta),
                  origin: roundOrigin,
                  speakerLabel: roundSpeakerLabel,
                  speakerRuntime: 'claude',
                  ...(roundPolicy?.label && roundOrigin === 'debate' ? { round: roundLabel } : {}),
                })
                return
              }
              if (event.type === 'action_proposed') {
                const activity: StreamEvent = {
                  type: 'activity',
                  toolName: `Claude Code: ${event.action.kind}`,
                  details: JSON.stringify(event.action),
                  lifecycle: 'started',
                  origin: roundOrigin,
                  speakerRuntime: 'claude',
                }
                emit(activity)
                return
              }
              if (event.type === 'action_result') {
                if (event.ok && event.action.kind === 'write_file') writesObserved += 1
                const activity: StreamEvent = {
                  type: 'activity',
                  toolName: `Claude Code: ${event.action.kind}`,
                  details: event.summary,
                  lifecycle: 'completed',
                  origin: roundOrigin,
                  speakerRuntime: 'claude',
                }
                emit(activity)
                return
              }
              if (event.type === 'context') {
                emit({
                  type: 'cli_context',
                  turn: event.turn,
                  promptBytes: event.promptBytes,
                  contextBytes: event.contextBytes,
                  origin: roundOrigin,
                })
                return
              }
              emit({
                type: 'cli_usage',
                stopReason: event.stopReason,
                usage: event.usage,
                origin: roundOrigin,
              })
            }
            try {
              const promptText = await promptTextForClaudeCode(roundPrompt)
              const cliPrompt = !implementer && handoffPrefix && promptText.startsWith(handoffPrefix)
                ? promptText.slice(handoffPrefix.length).trimStart()
                : promptText
              const result = await adapter.run({
                prompt: cliPrompt,
                history: cliHistoryBeforeCurrent(),
                signal: turnAbort.signal,
                onEvent: cliEvent,
              })
              if (result.sessionId) {
                await writeClaudeCliSession(
                  translationCache,
                  active.record.conversationId,
                  cliSessionKey,
                  result.sessionId,
                )
              }
              recordClaudeCliTelemetry(roleScope, roundModelId, roundEffort, result)
              if (result.resumeFallbackReason) {
                const fallbackEvent = {
                  type: 'claude_cli_resume_fallback',
                  role: roleScope,
                  reason: redactSecrets(result.resumeFallbackReason),
                }
                emit(fallbackEvent)
                await appendHistory(fallbackEvent, JSON.stringify(fallbackEvent)).catch(() => undefined)
              }
              const numeric = (value: number | 'NOT EXPOSED'): number => typeof value === 'number' ? value : 0
              const round: RoundUsage = {
                label: roundLabel,
                priced: false,
                limitUsd: limits.maxBudgetUsd,
                inputTokens: numeric(result.usage.inputTokens),
                cacheWriteTokens: numeric(result.usage.cacheWriteTokens),
                cacheReadTokens: numeric(result.usage.cacheReadTokens),
                outputTokens: numeric(result.usage.outputTokens),
                contextTokens: numeric(result.usage.inputTokens) + numeric(result.usage.cacheReadTokens) + numeric(result.usage.cacheWriteTokens),
              }
              taskUsage.recordClaude(round)
              turnRounds.push(round)
              const usageEvent = {
                type: 'usage',
                scope: 'round',
                providerId: 'claude-code',
                transport: 'claude-cli',
                ...round,
                usage: result.usage,
                processCount: result.processCount,
                actionCount: result.actionCount,
                model: roundModelId,
                effort: roundEffort,
                role: roleScope,
                sessionActions: result.sessionActions,
                newSessions: result.newSessions,
                resumes: result.resumes,
                resumeFallbacks: result.resumeFallbacks,
                ...(result.sessionId ? { sessionId: claudeCliSessionAlias(result.sessionId) } : {}),
                ...(result.reportedCostUsd === undefined ? {} : { reportedCostUsd: result.reportedCostUsd }),
                durationMs: result.durationMs,
                promptBytesByTurn: result.promptBytesByTurn,
                contextBytesByTurn: result.contextBytesByTurn,
                text: formatRoundUsage(round),
              }
              emit(usageEvent)
              await appendHistory(usageEvent, usageEvent.text).catch(() => undefined)

              if (!transferSettled && result.text.trim()) {
                transferSettled = true
                const notice = {
                  type: 'provider_transfer',
                  text: transferNoticeText(transferSource, selection),
                }
                emit(notice)
                await appendHistory(notice, String(notice.text))
              }
              const shown = extractConsensus(result.text).text
              if (shown) {
                const message: StreamEvent = {
                  type: 'message',
                  role: 'assistant',
                  text: shown,
                  html: markdown.render(shown),
                  model: roundModelId,
                  requestedModel: roundModelId,
                  origin: roundOrigin,
                  speakerLabel: roundSpeakerLabel,
                  speakerRuntime: 'claude',
                  ...(roundPolicy?.label && roundOrigin === 'debate' ? { round: roundLabel } : {}),
                  timestamp: Date.now(),
                }
                emit(message)
                await appendHistory(message, shown)
              }
              return result.text.trim()
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error)
              if (!turnAbort.signal.aborted && !/cancelad/i.test(message)) {
                await clearClaudeCliSession(translationCache, active.record.conversationId, cliSessionKey).catch(() => undefined)
              }
              throw error
            }
          }

          /**
           * Claude Code ACP remains an explicit compatibility/fallback seam.
           * Production dispatch uses the persistent-session official Claude CLI path
           * above; this branch preserves the frozen ACP reference behavior.
           */
          const runClaudeCodeRound = async (
            roundPrompt: string | AsyncIterable<SDKUserMessage>,
            roundPolicy?: ClaudeConsensusPolicy,
            roundOverrides?: {
              providerId?: ProviderId
              modelId?: string
              limits?: RoundLimits
              effort?: EffortLevel
              speakerLabel?: string
              sessionKey?: string
            },
          ): Promise<string> => {
            const roundProviderId = roundOverrides?.providerId ?? selection.providerId
            if (roundProviderId !== 'claude-code') {
              throw new Error('A execução ACP do Claude Code recebeu um provedor diferente de Claude Code.')
            }
            if (useClaudeCliAdapter) return runClaudeCodeCliRound(roundPrompt, roundPolicy, roundOverrides)
            const roundModelId = roundOverrides?.modelId ?? requestedModel
            const roundEffort = roundOverrides?.effort ?? requestedEffort ?? roundPolicy?.effort
            const ephemeral = roundPolicy?.ephemeral === true
            const sessionKey = roundPolicy?.sessionKey
            const roundLabel = roundPolicy
              ? roundPolicy.label === 'réplica'
                ? `réplica ${(rebuttalIndex += 1)}`
                : roundPolicy.label
              : plainRoundLabel
            const roundOrigin: 'brain' | 'participant' | 'debate' = sessionKey
              ? 'participant'
              : roundPolicy?.label === 'réplica' || roundPolicy?.label === 'preparação'
                ? 'debate'
                : 'brain'
            const roundSpeakerLabel =
              roundOverrides?.speakerLabel ??
              (roundOrigin === 'participant'
                ? (roundModelId ?? 'Claude Code')
                : (requestedModelLabel ?? roundModelId ?? 'Claude Code'))
            const keepAdapter = !ephemeral
            const adapterKey = `${active.record.conversationId}|${sessionKey ?? (ephemeral ? `${turnId}:${roundLabel}` : 'brain')}`
            const persistedSessionId = sessionKey
              ? await readClaudeConsultSession(translationCache, active.record.conversationId, sessionKey)
              : !ephemeral
                ? legSessionId
                : undefined
            const systemPrompt = roundPolicy?.harness === 'isolated'
              ? isolatedRoundSystemPrompt(roundPolicy)
              : PORTUGUESE_RESPONSE_INSTRUCTIONS
            let adapter = keepAdapter ? claudeCodeAdapters.get(adapterKey) : undefined
            let configured = keepAdapter ? claudeCodeAdapterModels.get(adapterKey) : undefined
            let closeAfterRound = false

            const replaceAdapter = async (): Promise<void> => {
              await adapter?.close().catch(() => undefined)
              claudeCodeAdapters.delete(adapterKey)
              claudeCodeAdapterModels.delete(adapterKey)
              adapter = undefined
              configured = undefined
            }
            if (
              adapter &&
              ((roundModelId !== undefined && roundModelId !== configured?.model && typeof adapter.setModel !== 'function') ||
                (roundEffort !== undefined && roundEffort !== configured?.effort && typeof adapter.setEffort !== 'function'))
            ) {
              await replaceAdapter()
            }
            if (!adapter) {
              adapter = createClaudeCodeAdapter({
                cwd: config.cwd,
                ...(roundModelId ? { model: roundModelId } : {}),
                ...(roundEffort ? { effort: roundEffort } : {}),
                ...(persistedSessionId ? { sessionId: persistedSessionId } : {}),
                systemPrompt,
                permissionMode: requestedPermissionMode === 'auto' ? 'auto' : 'manual',
                onPermissionRequest: resolveClaudeCodePermission,
                onPermissionDenied: recordClaudeCodePermissionDenied,
                onLog: message => process.stderr.write(`[Claude Code ACP] ${message}\n`),
              })
              closeAfterRound = !keepAdapter
              if (keepAdapter) {
                claudeCodeAdapters.set(adapterKey, adapter)
                claudeCodeAdapterModels.set(adapterKey, {
                  ...(roundModelId ? { model: roundModelId } : {}),
                  ...(roundEffort ? { effort: roundEffort } : {}),
                })
                configured = claudeCodeAdapterModels.get(adapterKey)
              }
            } else {
              if (roundModelId !== undefined && roundModelId !== configured?.model) {
                await adapter.setModel?.(roundModelId)
                configured = { ...configured, model: roundModelId }
              }
              if (roundEffort !== undefined && roundEffort !== configured?.effort) {
                await adapter.setEffort?.(roundEffort)
                configured = { ...configured, effort: roundEffort }
              }
              if (keepAdapter) claudeCodeAdapterModels.set(adapterKey, configured ?? {})
            }

            failingRound = { providerId: roundProviderId, modelId: roundModelId }
            emit({
              type: 'metadata',
              model: roundModelId ?? roundSpeakerLabel,
              permissionMode: requestedPermissionMode,
              commands,
              models,
              cwd: config.cwd,
              ...(claudeCodeState.version ? { claudeVersion: claudeCodeState.version } : {}),
            })
            try {
              const result = await adapter.run({
                prompt: await promptTextForClaudeCode(roundPrompt),
                signal: turnAbort.signal,
                onEvent: event => {
                  if (event.type !== 'claude_delta' || ephemeral) return
                  emit({
                    ...claudeDeltaEvent(event.delta),
                    origin: roundOrigin,
                    speakerLabel: roundSpeakerLabel,
                    speakerRuntime: 'claude',
                    ...(roundPolicy?.label && roundOrigin === 'debate' ? { round: roundLabel } : {}),
                  })
                },
              })
              taskUsage.recordUnknown()

              if (sessionKey) {
                await writeClaudeConsultSession(
                  translationCache,
                  active.record.conversationId,
                  sessionKey,
                  result.sessionId,
                )
              } else if (!ephemeral) {
                legSessionId = result.sessionId
                sessionId = result.sessionId
                legAbsorbedTurn = true
                const existing = legFor(roundProviderId)
                await saveLeg({
                  providerId: roundProviderId,
                  ...(roundModelId ? { modelId: roundModelId } : {}),
                  sessionId: result.sessionId,
                  createdAt: existing?.createdAt ?? Date.now(),
                  lastUsedAt: Date.now(),
                  syncedThroughSeq: existing?.syncedThroughSeq ?? 0,
                })
                if (!transferSettled) {
                  transferSettled = true
                  await store.commitTransfer({
                    conversationId: active.record.conversationId,
                    leg: {
                      providerId: roundProviderId,
                      ...(roundModelId ? { modelId: roundModelId } : {}),
                      sessionId: result.sessionId,
                      createdAt: existing?.createdAt ?? Date.now(),
                      lastUsedAt: Date.now(),
                      syncedThroughSeq: transferSyncedThroughSeq,
                    },
                    activeProviderId: roundProviderId,
                    ...(roundModelId ? { activeModelId: roundModelId } : {}),
                    events: [],
                  })
                  const reloaded = await store.loadConversation(active.record.conversationId)
                  if (reloaded) {
                    active.record = reloaded.record
                    active.legs = reloaded.legs
                  }
                  const notice = {
                    type: 'provider_transfer',
                    text: transferNoticeText(transferSource, selection),
                  }
                  emit(notice)
                  await appendHistory(notice, String(notice.text))
                }
              }

              const shown = extractConsensus(result.text).text
              if (shown) {
                const message: StreamEvent = {
                  type: 'message',
                  role: 'assistant',
                  text: shown,
                  html: markdown.render(shown),
                  model: roundModelId ?? roundSpeakerLabel,
                  requestedModel: roundModelId,
                  origin: roundOrigin,
                  speakerLabel: roundSpeakerLabel,
                  speakerRuntime: 'claude',
                  ...(roundPolicy?.label && roundOrigin === 'debate' ? { round: roundLabel } : {}),
                  timestamp: Date.now(),
                }
                emit(message)
                await appendHistory(message, shown)
              }
              return result.text.trim()
            } finally {
              if (closeAfterRound) await adapter.close().catch(() => undefined)
            }
          }

          const runClaudeRound = async (
            roundPrompt: string | AsyncIterable<SDKUserMessage>,
            roundPolicy?: ClaudeConsensusPolicy,
            roundOverrides?: {
              providerId?: ProviderId
              profile?: ClaudeProviderProfile
              modelId?: string
              limits?: RoundLimits
              effort?: EffortLevel
              speakerLabel?: string
              sessionKey?: string
            },
            onToolUse?: ConsensusToolObserver,
          ): Promise<string> => {
            const roundProviderId = roundOverrides?.providerId ?? selection.providerId
            if (roundProviderId === 'claude-code') {
              return runClaudeCodeRound(roundPrompt, roundPolicy, roundOverrides)
            }
            // A reviewer is an ephemeral round against an arbitrary
            // provider/model of its own, never the active leg's: the override
            // keeps the reviewer from silently reusing the turn's selection.
            const roundProfile = roundOverrides?.profile ?? turnProfile
            const roundModelId = roundOverrides?.modelId ?? requestedModel
            failingRound = { providerId: roundProfile.id, modelId: roundModelId }
            // Never conditional on a policy being passed: a caller that forgets
            // one gets the ceiling, not an unbounded loop.
            const limits = roundLimits(roundOverrides?.limits ?? roundPolicy)
            const ephemeral = roundPolicy?.ephemeral === true
            const sessionKey = roundPolicy?.sessionKey
            const consultSessionId = sessionKey
              ? await readClaudeConsultSession(translationCache, active.record.conversationId, sessionKey)
              : undefined
            const isolated = roundPolicy?.harness === 'isolated'
            const roundLabel = roundPolicy
              ? roundPolicy.label === 'réplica'
                ? `réplica ${(rebuttalIndex += 1)}`
                : roundPolicy.label
              : plainRoundLabel
            const roundOrigin: 'brain' | 'participant' | 'debate' = roundPolicy?.sessionKey
              ? 'participant'
              : roundPolicy?.label === 'réplica' || roundPolicy?.label === 'preparação'
                ? 'debate'
                : 'brain'
            const roundSpeakerLabel =
              roundOverrides?.speakerLabel ??
              (roundOrigin === 'participant'
                ? (roundOverrides?.modelId ?? 'Claude')
                : (requestedModelLabel ?? activeModel ?? 'Claude'))
            const roundSpeakerRuntime: 'claude' | 'codex' = 'claude'
            let roundText = ''
            let roundPrinted = false
            // Streaming real: a posição corrente é reconstruída dos deltas e o
            // que já virou linha visível no chat fica registrado, para cada
            // evento levar só o trecho novo.
            let streamRaw = ''
            let streamVisibleEmitted = ''
            const claudeQuery = (config.createQuery ?? query)({
              prompt: roundPrompt,
              options: {
                ...claudeProfileSdkOptions(roundProfile),
                abortController: activeAbort,
                cwd: config.cwd,
                model: roundModelId,
                permissionMode: requestedPermissionMode,
                ...(sessionKey
                  ? (consultSessionId ? { resume: consultSessionId } : {})
                  : ephemeral
                    ? { persistSession: false }
                    : { resume: legSessionId }),
                maxTurns: limits.maxTurns,
                // A dollar ceiling can only bind where the dollars are real.
                // The SDK enforces it against `total_cost_usd`, which on a
                // gateway route is this model priced as another one — observed
                // killing an implementation at "US$ 3" after US$ 0,055 of
                // actual spend. On that leg the turn count is the only guard
                // this server can count, so it is the only one it sets.
                ...(roundProfile.role === 'gateway' ? {} : { maxBudgetUsd: limits.maxBudgetUsd }),
                // Like the limits, never conditional on a policy: an omitted
                // effort is the SDK's `high`, the most expensive setting, on
                // exactly the rounds that carry write tools and run longest.
                effort: resolveEffort(roundOverrides?.effort ?? requestedEffort, roundPolicy?.effort),
                ...(roundPolicy
                  ? {
                      tools: roundPolicy.tools,
                      disallowedTools: roundPolicy.disallowedTools,
                    }
                  : {}),
                // An isolated round replaces the preset and drops the
                // filesystem settings: no CLAUDE.md, no skills, no MCP servers.
                // A gateway profile keeps `user`, and only `user`: its base URL
                // and token live in that profile's own settings.json and
                // nowhere else, so dropping it does not isolate the round — it
                // unauthenticates it, and the round fails with "Not logged in".
                ...(ephemeral ? {} : { includePartialMessages: true }),
                // `project` and `local` stay out either way; they are the ones
                // that would carry the repository's context into the debate.
                ...(isolated
                  ? {
                      settingSources: (roundProfile.role === 'gateway'
                        ? ['user']
                        : []) as ['user'] | [],
                      systemPrompt: isolatedRoundSystemPrompt(roundPolicy),
                    }
                  : {
                      systemPrompt: {
                        type: 'preset' as const,
                        preset: 'claude_code' as const,
                        append: PORTUGUESE_RESPONSE_INSTRUCTIONS,
                      },
                    }),
                hooks: {
                  PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [askUserQuestionPermissionHook] }],
                },
                canUseTool: async (toolName, input, context): Promise<PermissionResult> => {
                  if (toolName === 'AskUserQuestion') {
                    const rawQuestions = Array.isArray(input.questions) ? input.questions : []
                    const questions = rawQuestions.map(raw => {
                      const question = raw as {
                        question?: string
                        header?: string
                        multiSelect?: boolean
                        options?: Array<{ label: string; description?: string }>
                      }
                      return {
                        header: question.header,
                        question: question.question ?? '',
                        multiSelect: question.multiSelect ?? false,
                        options: (question.options ?? []).map(option => ({
                          label: option.label,
                          description: option.description ?? '',
                        })),
                      }
                    })
                    const reply = await waitForInteraction(
                      { type: 'interaction', kind: 'question', questions },
                      emit,
                    )
                    const cancelled = cancelledQuestionResult(reply.choice)
                    if (cancelled) return cancelled
                    const answers: Record<string, string> = {}
                    for (let index = 0; index < rawQuestions.length; index += 1) {
                      const original = rawQuestions[index] as {
                        question: string
                        options?: Array<{ label: string }>
                      }
                      const answer = reply.answers?.[index]
                      answers[original.question] = answer?.text?.trim()
                        ? await translator.translate(answer.text.trim(), 'pt', 'en')
                        : (answer?.selected ?? [])
                            .map(optionIndex => original.options?.[optionIndex]?.label)
                            .filter((label): label is string => Boolean(label))
                            .join(', ')
                    }
                    return { behavior: 'allow', updatedInput: { ...input, answers } }
                  }

                  const presentation = permissionPresentation(toolName, input)
                  const rules = permissionRules(context.suggestions)
                  const reply = await waitForInteraction(
                    {
                      type: 'interaction',
                      kind: 'permission',
                      toolName,
                      details: presentation.details,
                      planHtml: presentation.planHtml,
                      diff: editPreview(toolName, input),
                      canSession: rules.session.length > 0,
                      canPersist: rules.persistent.length > 0,
                    },
                    emit,
                  )
                  if (reply.choice === 'once') return { behavior: 'allow', updatedInput: input }
                  if (reply.choice === 'session' && rules.session.length) {
                    return { behavior: 'allow', updatedInput: input, updatedPermissions: rules.session }
                  }
                  if (reply.choice === 'always' && rules.persistent.length) {
                    return { behavior: 'allow', updatedInput: input, updatedPermissions: rules.persistent }
                  }
                  const reason = reply.reason?.trim()
                    ? await translator.translate(reply.reason.trim(), 'pt', 'en')
                    : 'User denied this action.'
                  return { behavior: 'deny', message: reason }
                },
              },
            })
            activeQuery = claudeQuery
            const initialization = await claudeQuery.initializationResult()
            // Each profile owns its own rows: letting a gateway turn overwrite
            // `models` would republish the gateway catalog as the subscription's.
            if (selection.providerId === 'primary') {
              commands = initialization.commands
              models = initialization.models
            }
            emit({
              type: 'metadata',
              model: activeModel,
              permissionMode: requestedPermissionMode,
              commands,
              models,
              cwd: config.cwd,
            })

            // Set when this server's own cap ends the round. The SDK reports
            // that twice: once as the `result` message handled below, and again
            // by making the iterator throw. Without remembering the first, the
            // second reads as a provider failure and kills the turn — observed
            // on a real run, where the round announced "Seguindo com o texto já
            // produzido" and the very next event ended everything.
            let cappedByOwnLimit = false
            try {
            for await (const message of claudeQuery) {
              if (message.type === 'stream_event') {
                // Streaming real do chat: só rodadas visíveis e do fio
                // principal (trabalho de subagente não é texto do chat).
                // Revisores efêmeros não pedem partial messages, mas a guarda
                // fica aqui também para valer por si só.
                if (!ephemeral && message.parent_tool_use_id === null) {
                  const event = message.event
                  if (event.type === 'content_block_start' && event.content_block.type === 'text') {
                    streamRaw = ''
                    streamVisibleEmitted = ''
                  } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
                    streamRaw += event.delta.text
                    const visible = streamVisibleText(streamRaw)
                    if (visible.length > streamVisibleEmitted.length && visible.startsWith(streamVisibleEmitted)) {
                      emit(claudeDeltaEvent(visible.slice(streamVisibleEmitted.length)))
                      streamVisibleEmitted = visible
                    }
                  } else if (event.type === 'content_block_stop') {
                    streamRaw = ''
                    streamVisibleEmitted = ''
                  }
                }
                continue
              }
              if ('session_id' in message && typeof message.session_id === 'string') {
                if (sessionKey) {
                  await writeClaudeConsultSession(
                    translationCache,
                    active.record.conversationId,
                    sessionKey,
                    message.session_id,
                  )
                } else if (!ephemeral) {
                  // Stage 1: record the leg identity only. A retry must not leave
                  // an orphan session behind, but nothing else moves yet.
                  if (message.session_id !== legSessionId) {
                    legSessionId = message.session_id
                    const existing = legFor(selection.providerId)
                    await saveLeg({
                      providerId: selection.providerId,
                      ...(selection.modelId ? { modelId: selection.modelId } : {}),
                      sessionId: legSessionId,
                      createdAt: existing?.createdAt ?? Date.now(),
                      lastUsedAt: Date.now(),
                      syncedThroughSeq: existing?.syncedThroughSeq ?? 0,
                    })
                  }
                  if (selection.providerId === 'primary') sessionId = message.session_id
                }
              }
              if (!ephemeral && !sessionKey && acceptedHandoff(message)) legAbsorbedTurn = true
              if (!ephemeral && !sessionKey && !transferSettled && acceptedHandoff(message)) {
                // Stage 2: the model generated tokens on this leg, so the
                // handoff was consumed. Only now does the cursor move.
                transferSettled = true
                const existing = legFor(selection.providerId)
                await store.commitTransfer({
                  conversationId: active.record.conversationId,
                  leg: {
                    providerId: selection.providerId,
                    ...(selection.modelId ? { modelId: selection.modelId } : {}),
                    ...(legSessionId ? { sessionId: legSessionId } : {}),
                    createdAt: existing?.createdAt ?? Date.now(),
                    lastUsedAt: Date.now(),
                    syncedThroughSeq: transferSyncedThroughSeq,
                  },
                  activeProviderId: selection.providerId,
                  ...(selection.modelId ? { activeModelId: selection.modelId } : {}),
                  events: [],
                })
                const reloaded = await store.loadConversation(active.record.conversationId)
                if (reloaded) {
                  active.record = reloaded.record
                  active.legs = reloaded.legs
                }
                const notice = {
                  type: 'provider_transfer',
                  text: transferNoticeText(transferSource, selection),
                }
                emit(notice)
                await appendHistory(notice, String(notice.text))
              }
              if (message.type === 'assistant' && message.error) {
                lastFailure = { category: message.error, message: message.error }
              }
              if (message.type === 'system' && message.subtype === 'init') {
                activeModel = message.model
                activePermissionMode = message.permissionMode
                emit({
                  type: 'metadata', model: activeModel, permissionMode: activePermissionMode,
                  commands, models, cwd: message.cwd, claudeVersion: message.claude_code_version,
                })
              }
              if (message.type === 'system' && message.subtype === 'api_retry') {
                emit({ type: 'status', text: `Claude reconectando (${message.attempt}/${message.max_retries})…` })
              }
              if (message.type === 'system' && message.subtype === 'status') {
                if (message.permissionMode) {
                  activePermissionMode = message.permissionMode
                  emit({ type: 'permission_mode', permissionMode: activePermissionMode })
                }
                if (message.status === 'compacting') {
                  emit({ type: 'compaction', phase: 'started' })
                  await appendHistory({ type: 'compaction', phase: 'started' }).catch(() => undefined)
                }
                if (message.compact_result) {
                  const compactionEvent = {
                    type: 'compaction',
                    phase: message.compact_result === 'success' ? 'completed' : 'failed',
                    error: message.compact_error,
                  }
                  emit(compactionEvent)
                  await appendHistory(compactionEvent).catch(() => undefined)
                }
              }
              if (message.type === 'system' && message.subtype === 'compact_boundary') {
                const boundaryEvent = { type: 'compaction', phase: 'completed', trigger: message.compact_metadata.trigger,
                  preTokens: message.compact_metadata.pre_tokens, postTokens: message.compact_metadata.post_tokens,
                  durationMs: message.compact_metadata.duration_ms }
                emit(boundaryEvent)
                await appendHistory(boundaryEvent).catch(() => undefined)
              }
              if (message.type === 'system' && message.subtype === 'local_command_output') {
                roundText += `${roundText ? '\n' : ''}${message.content}`
                const timestamp = Date.now()
                emit({ type: 'message', role: 'assistant', text: message.content, html: markdown.render(message.content), timestamp })
                await appendHistory(
                  { type: 'assistant', text: message.content, html: markdown.render(message.content), model: activeModel, timestamp },
                  message.content,
                )
                roundPrinted = true
              }
              if (message.type === 'assistant') {
                for (const block of message.message.content) {
                  if (block.type === 'text') {
                    const visible = extractConsensus(block.text).text
                    // The debate reads the CONSENSO marker off this return
                    // value, so what accumulates is the raw text; only what is
                    // shown and stored drops the marker. Stripping it here left
                    // Claude unable to ever accept a plan as the respondente,
                    // which is every round of a debate the Codex opens.
                    roundText += `${roundText ? '\n' : ''}${block.text}`
                    const timestamp = Date.now()
                    emit({
                      type: 'message',
                      role: 'assistant',
                      text: visible,
                      html: markdown.render(visible),
                      model: message.message.model,
                      requestedModel: requestedModelLabel,
                      origin: roundOrigin,
                      speakerLabel: roundSpeakerLabel,
                      speakerRuntime: roundSpeakerRuntime,
                      timestamp,
                    })
                    await appendHistory(
                      {
                        type: 'assistant',
                        text: visible,
                        html: markdown.render(visible),
                        model: message.message.model,
                        origin: roundOrigin,
                        speakerLabel: roundSpeakerLabel,
                        speakerRuntime: roundSpeakerRuntime,
                        timestamp,
                      },
                      visible,
                    )
                    roundPrinted = true
                  } else if (block.type === 'tool_use' && block.name !== 'AskUserQuestion') {
                    onToolUse?.(block.name, toolSummary(block.input), block.id)
                    const activity = { type: 'activity', toolName: block.name,
                      details: toolSummary(block.input), diff: editPreview(block.name, block.input) }
                    if (activity.diff) writesObserved += 1
                    emit(activity)
                    toolInputs.set(block.id, { name: block.name, input: block.input })
                    await appendHistory(activity, `${block.name}: ${toolSummary(block.input)}`)
                  }
                }
              }
              // Tool results are captured as internal events so the handoff can
              // carry outcomes, never rendered twice in the chat.
              if (message.type === 'tool_use_summary') {
                const target = message.preceding_tool_use_ids
                  .map(id => toolInputs.get(id))
                  .find(entry => entry !== undefined)
                await appendEvents([
                  {
                    payload: { type: 'tool_result', toolName: target?.name ?? 'ferramenta' },
                    visible: false,
                    text: toolResultSummary({
                      toolName: target?.name ?? 'ferramenta',
                      input: target?.input,
                      result: message.summary,
                    }),
                  },
                ])
              }
              if (message.type === 'user') {
                const content = (message.message as { content?: unknown }).content
                for (const block of Array.isArray(content) ? content : []) {
                  const entry = block as { type?: unknown; tool_use_id?: unknown; content?: unknown }
                  if (entry.type !== 'tool_result' || typeof entry.tool_use_id !== 'string') continue
                  const target = toolInputs.get(entry.tool_use_id)
                  if (!target || summarizedToolUses.has(entry.tool_use_id)) continue
                  summarizedToolUses.add(entry.tool_use_id)
                  await appendEvents([
                    {
                      payload: { type: 'tool_result', toolName: target.name },
                      visible: false,
                      text: toolResultSummary({
                        toolName: target.name,
                        input: target.input,
                        result: typeof entry.content === 'string'
                          ? entry.content
                          : JSON.stringify(entry.content ?? ''),
                      }),
                    },
                  ])
                }
              }
              if (message.type === 'result' && message.subtype === 'success' && !roundPrinted) {
                const fallback = visibleResultFallback(message.result)
                if (fallback) {
                  const visible = extractConsensus(fallback).text
                  roundText = fallback
                  const timestamp = Date.now()
                  emit({
                    type: 'message',
                    role: 'assistant',
                    text: visible,
                    html: markdown.render(visible),
                    model: activeModel,
                    requestedModel: requestedModelLabel,
                    origin: roundOrigin,
                    speakerLabel: roundSpeakerLabel,
                    speakerRuntime: roundSpeakerRuntime,
                    timestamp,
                  })
                  await appendHistory(
                    {
                      type: 'assistant',
                      text: visible,
                      html: markdown.render(visible),
                      model: activeModel,
                      origin: roundOrigin,
                      speakerLabel: roundSpeakerLabel,
                      speakerRuntime: roundSpeakerRuntime,
                      timestamp,
                    },
                    visible,
                  )
                }
              }
              if (message.type === 'result') {
                // Recorded before the failure branch below: a round stopped by
                // `maxBudgetUsd` is exactly the one worth reporting.
                const round = roundUsageFrom(
                  roundLabel,
                  message,
                  limits.maxBudgetUsd,
                  roundProfile.role,
                )
                taskUsage.recordClaude(round)
                if (round) {
                  turnRounds.push(round)
                  const usageEvent = { type: 'usage', scope: 'round', ...round, text: formatRoundUsage(round) }
                  emit(usageEvent)
                  await appendHistory(usageEvent).catch(() => undefined)
                }
              }
              if (message.type === 'result' && message.subtype !== 'success') {
                lastFailure = {
                  category: message.subtype,
                  message: message.errors.join('\n'),
                }
                // maxTurns/maxBudgetUsd exist precisely so an ephemeral round
                // stops itself — that is the limiter working, not a failure.
                // Failing the whole turn here would discard money already
                // spent and whatever position the round did produce.
                // Every round now carries a cap, so these two subtypes can only
                // come from a limit this server set: a planned ending, never a
                // failure. Any other subtype is a real error and still throws.
                cappedByOwnLimit =
                  message.subtype === 'error_max_turns' || message.subtype === 'error_max_budget_usd'
                if (!cappedByOwnLimit) throw new Error(message.errors.join('\n'))
                // Durable, and specific about which limit fired. As a `status`
                // this said neither: the two caps read the same, and the whole
                // notice was gone on reload — leaving a round that visibly
                // stopped short with no recorded reason for having done so.
                const stoppedByBudget = message.subtype === 'error_max_budget_usd'
                const roundLimit = {
                  type: 'round_limit',
                  round: roundLabel,
                  limit: stoppedByBudget ? 'budget' : 'turns',
                  ...(stoppedByBudget
                    ? { limitUsd: limits.maxBudgetUsd }
                    : { maxTurns: limits.maxTurns }),
                  text:
                    `${roundLabel}: limite da rodada atingido — ` +
                    (stoppedByBudget
                      ? `orçamento de ${formatUsd(limits.maxBudgetUsd)}`
                      : `${limits.maxTurns} rodadas internas`) +
                    '. Seguindo com o texto já produzido.',
                }
                emit(roundLimit)
                await appendHistory(roundLimit, roundLimit.text)
              }
            }
            } catch (error) {
              // Only the echo of a cap this server set is swallowed. Anything
              // else is a real failure and still reaches the turn's handler.
              if (!cappedByOwnLimit) throw error
            }
            activeQuery = undefined
            return roundText.trim()
          }

          const resolveKiroPermission = async (
            permission: KiroPermissionRequest,
          ): Promise<'allow' | 'deny'> => {
            // Kiro calls this resolver only after KiroAdapter has validated the
            // operation, workspace paths and tool/command allowlist. Automatic
            // mode therefore skips only the human interaction; it does not
            // widen the adapter policy or authorize an unassessed request.
            if (requestedPermissionMode === 'auto') return 'allow'

            const response = await waitForInteraction(
              {
                type: 'interaction',
                kind: 'permission',
                toolName: permission.toolName,
                details: permission.details,
                diff: undefined,
                canSession: false,
                canPersist: false,
              },
              emit,
            )
            return response.choice === 'once'
              || response.choice === 'session'
              || response.choice === 'always'
              || response.choice === 'approve'
              ? 'allow'
              : 'deny'
          }

          const resolveAntigravityPermission = async (
            permission: AntigravityPermissionContext,
          ): Promise<'allow' | 'deny'> => {
            const response = await waitForInteraction(
              {
                type: 'interaction',
                kind: 'permission',
                toolName: permission.normalized.toolName ?? permission.normalized.kind,
                details: permission.details,
                diff: undefined,
                // The Antigravity bridge currently implements one-shot ACP
                // options only; it must not imply a persistence mechanism the
                // runtime does not provide.
                canSession: false,
                canPersist: false,
              },
              emit,
              { timeoutMs: antigravityPermissionTimeoutMs },
            )
            return response.choice === 'once'
              || response.choice === 'session'
              || response.choice === 'always'
              || response.choice === 'approve'
              ? 'allow'
              : 'deny'
          }

          const recordClaudeCodePermissionDenied = async (
            _request: import('./acp/acp-client.js').RpcRequest,
            reason: string,
          ): Promise<void> => {
            const activity: StreamEvent = {
              type: 'activity',
              toolName: 'Claude Code: permissão negada',
              details: reason,
              lifecycle: 'completed',
              speakerRuntime: 'claude',
            }
            emit(activity)
            await appendHistory(activity, `Claude Code: permissão negada: ${reason}`).catch(() => undefined)
          }

          const resolveClaudeCodePermission = async (
            permission: ClaudeCodePermissionContext,
          ): Promise<PermissionDecisionResult> => {
            const response = await waitForInteraction(
              {
                type: 'interaction',
                kind: 'permission',
                toolName: permission.normalized.toolName ?? permission.normalized.kind,
                details: permission.details,
                diff: undefined,
                canSession: false,
                canPersist: false,
              },
              emit,
              { timeoutMs: claudeCodePermissionTimeoutMs, signal: turnAbort.signal },
            )
            const allowed = response.choice === 'once'
              || response.choice === 'session'
              || response.choice === 'always'
              || response.choice === 'approve'
            return allowed
              ? { decision: 'allow' }
              : {
                  decision: 'deny',
                  reason: response.reason?.trim() || 'a permissão foi negada pelo Consenso',
                }
          }

          const resolveAntigravityReviewPermission = async (
            permission: AntigravityPermissionContext,
          ): Promise<'allow' | 'deny'> => {
            // A reviewer may inspect and validate, but it can never mutate the
            // workspace. The adapter still performs the normal path and
            // command validation before this callback is reached.
            if (permission.normalized.kind !== 'read' && permission.normalized.kind !== 'execute') {
              return 'deny'
            }
            return resolveAntigravityPermission(permission)
          }

          type KiroParticipantRunMode = 'chat' | 'consensus'
          type KiroRunOrigin = 'brain' | 'participant' | 'debate'
          const runKiroParticipant = async ({
            participant,
            prompt: participantPrompt,
            mode: runMode,
            round,
            origin,
            attachments: participantAttachments,
          }: {
            participant: DebateParticipant
            prompt: string
            mode: KiroParticipantRunMode
            round?: number
            origin?: KiroRunOrigin
            attachments?: FileAttachment[]
          }): Promise<{ text: string; stopReason: string }> => {
            if (participant.runtime !== 'kiro') {
              throw new Error('A execução compartilhada do Kiro recebeu um runtime diferente de Kiro.')
            }
            const messageOrigin: KiroRunOrigin = runMode === 'consensus' ? 'debate' : origin ?? 'participant'
            const chatBrainWrite = runMode === 'chat' && messageOrigin === 'brain'
            if (
              participant.access !== 'opinion' &&
              participant.access !== 'repo-read' &&
              !(participant.access === 'repo-write' && chatBrainWrite)
            ) {
              throw new Error('Participantes Kiro aceitam opinião ou repo-read; repo-write é reservado ao cérebro Kiro do Chat.')
            }
            if (participant.access === 'repo-read' && runMode !== 'consensus') {
              throw new Error('Participantes Kiro com repo-read estão disponíveis somente no Consenso nesta fase.')
            }
            if (participant.access === 'repo-write' && !chatBrainWrite) {
              throw new Error('repo-write do Kiro está disponível somente para o cérebro direto do Chat.')
            }
            const spokenModel = participant.modelId ?? 'Kiro'
            const participantStatus = (
              state: 'running' | 'done',
              extra: Record<string, unknown> = {},
            ): void => {
              emit({
                type: 'participant_status',
                label: participant.label,
                runtime: 'kiro',
                access: participant.access,
                ...(participant.seat !== undefined ? { seat: participant.seat } : {}),
                ...(participant.modelId ? { modelId: participant.modelId } : {}),
                ...(participant.effort ? { effort: participant.effort } : {}),
                round: 1,
                state,
                evidence: 0,
                tokens: null,
                ...extra,
              })
            }
            if (runMode === 'chat' && messageOrigin === 'participant') participantStatus('running')
            const participantKey = `${participant.seat ?? participant.label}|${participant.providerId ?? ''}|${participant.modelId ?? ''}|${participant.access}`
            const adapterKey = `${active.record.conversationId}|${participantKey}`
            let adapter = kiroAdapters.get(adapterKey)
            if (!adapter) {
              adapter = createKiroAdapter({
                cwd: config.cwd,
                ...(participant.modelId ? { model: participant.modelId } : {}),
                access: participant.access,
                onPermissionRequest: resolveKiroPermission,
              })
              kiroAdapters.set(adapterKey, adapter)
            }
            const activities: StreamEvent[] = []
            const turn = await adapter.run({
              prompt: participantPrompt,
              ...(participantAttachments?.length ? { attachments: participantAttachments } : {}),
              signal: turnAbort.signal,
              onEvent: event => {
                if (event.type === 'claude_delta') {
                  emit({
                    type: 'claude_delta',
                    delta: event.delta,
                    origin: messageOrigin,
                    speakerLabel: participant.label,
                    speakerRuntime: 'kiro',
                    ...(runMode === 'consensus' && round !== undefined ? { round } : {}),
                  })
                } else if (event.type === 'activity') {
                  const activity: StreamEvent = {
                    type: 'activity',
                    toolName: event.toolName,
                    ...(event.details ? { details: event.details } : {}),
                    ...(event.itemId ? { itemId: event.itemId } : {}),
                    ...(event.lifecycle ? { lifecycle: event.lifecycle } : {}),
                    ...(runMode === 'consensus' && round !== undefined ? { round } : {}),
                    speakerRuntime: 'kiro',
                  }
                  activities.push(activity)
                  emit(activity)
                }
                // The adapter's `done` event is local to the participant. The
                // surrounding chat/debate flow emits the durable completion.
              },
            })
            taskUsage.recordUnknown()
            for (const activity of activities) {
              await appendHistory(
                activity,
                `${String(activity.toolName ?? 'ferramenta')}${activity.details ? `: ${String(activity.details)}` : ''}`,
              )
            }
            const shown = extractConsensus(turn.text).text
            if (shown) {
              const message: StreamEvent = {
                type: 'message',
                role: 'assistant',
                text: shown,
                html: markdown.render(shown),
                timestamp: Date.now(),
                model: spokenModel,
                origin: messageOrigin,
                speakerLabel: participant.label,
                speakerRuntime: 'kiro',
                ...(runMode === 'consensus' && round !== undefined ? { round } : {}),
              }
              emit(message)
              await appendHistory(message, shown)
            }
            if (runMode === 'chat' && messageOrigin === 'participant') participantStatus('done', { stopReason: turn.stopReason })
            return { text: turn.text, stopReason: turn.stopReason }
          }

          type AntigravityParticipantRunMode = 'chat' | 'consensus'
          type AntigravityRunOrigin = 'brain' | 'participant' | 'debate'
          const runAntigravityParticipant = async ({
            participant,
            prompt: participantPrompt,
            mode: runMode,
            round,
            origin,
            attachments: participantAttachments,
          }: {
            participant: DebateParticipant
            prompt: string
            mode: AntigravityParticipantRunMode
            round?: number
            origin?: AntigravityRunOrigin
            attachments?: FileAttachment[]
          }): Promise<AntigravityAdapterRunResult> => {
            if (participant.runtime !== 'antigravity') {
              throw new Error('A execução compartilhada do Antigravity recebeu um runtime diferente de Antigravity.')
            }
            if (participant.access !== 'opinion') {
              throw new Error('Participantes Antigravity aceitam somente opinião nesta fase.')
            }
            // Chat may use a placeholder `primary` selection while the
            // Antigravity brain is running. Record the real leg before any
            // adapter/start/permission work can fail, otherwise the error
            // handler misattributes the failure to primary and offers an
            // unrelated provider fallback.
            failingRound = { providerId: 'antigravity', modelId: participant.modelId }
            const messageOrigin: AntigravityRunOrigin = runMode === 'consensus' ? 'debate' : origin ?? 'participant'
            const spokenModel = participant.modelId ?? 'Antigravity'
            const participantStatus = (
              state: 'running' | 'done',
              extra: Record<string, unknown> = {},
            ): void => {
              emit({
                type: 'participant_status',
                label: participant.label,
                runtime: 'antigravity',
                access: participant.access,
                ...(participant.seat !== undefined ? { seat: participant.seat } : {}),
                ...(participant.modelId ? { modelId: participant.modelId } : {}),
                ...(participant.effort ? { effort: participant.effort } : {}),
                round: round ?? 1,
                state,
                evidence: 0,
                tokens: null,
                ...extra,
              })
            }
            if (runMode === 'chat' && messageOrigin === 'participant') participantStatus('running')
            // The model is a session config, not the identity of the
            // conversation leg. A runtime adapter that supports setModel can
            // therefore keep the same ACP session when effort/model changes.
            const participantKey = `${participant.seat ?? participant.label}|${participant.providerId ?? ''}|${participant.access}`
            const adapterKey = `${active.record.conversationId}|${participantKey}`
            let adapter = antigravityAdapters.get(adapterKey)
            const requestedModel = participant.modelId
            const configuredModel = antigravityAdapterModels.get(adapterKey)
            if (
              adapter
              && requestedModel !== configuredModel
              && typeof adapter.setModel !== 'function'
            ) {
              await adapter.close().catch(() => undefined)
              antigravityAdapters.delete(adapterKey)
              antigravityAdapterModels.delete(adapterKey)
              adapter = undefined
            }
            if (!adapter) {
              const persistedSessionId = await readAntigravitySession(
                translationCache,
                active.record.conversationId,
                participantKey,
              )
              adapter = createAntigravityAdapter({
                cwd: config.cwd,
                agentManager: acpAgentManager,
                ...(participant.modelId ? { model: participant.modelId } : {}),
                ...(persistedSessionId ? { sessionId: persistedSessionId } : {}),
                permissionMode: requestedPermissionMode === 'auto' ? 'auto' : 'manual',
                onPermissionRequest: resolveAntigravityPermission,
                onLog: message => process.stderr.write(`[Antigravity] ${message}\n`),
              })
              antigravityAdapters.set(adapterKey, adapter)
              antigravityAdapterModels.set(adapterKey, requestedModel)
            } else if (requestedModel && requestedModel !== configuredModel) {
              await adapter.setModel?.(requestedModel)
              antigravityAdapterModels.set(adapterKey, requestedModel)
            }
            const activities: StreamEvent[] = []
            const implementationRequested = runMode === 'chat'
              && antigravityImplementationRequested(participantPrompt)
            const authorizations: AntigravityAuthorizedOperation[] = []
            let persistedActivityCount = 0
            let recoveryAttempts = 0
            let attemptActivityStart = 0
            const persistActivities = async (): Promise<void> => {
              for (const activity of activities.slice(persistedActivityCount)) {
                await appendHistory(
                  activity,
                  `${String(activity.toolName ?? 'ferramenta')}${activity.details ? `: ${String(activity.details)}` : ''}`,
                )
              }
              persistedActivityCount = activities.length
            }
            const executionEvidence = (): Record<string, unknown> => {
              const authorizedNotExecuted = antigravityAuthorizedNotExecuted(authorizations, activities)
              return {
                requested: activities.length,
                authorized: authorizations.length,
                executed: activities.filter(activity => antigravityActivityExecutionEvidence(
                  String(activity.toolName ?? ''),
                  activity.details,
                  activity.lifecycle,
                  activities,
                )).length,
                failed: activities.filter(activity => antigravityActivityFailed(activity.details)).length,
                authorizedNotExecuted: authorizedNotExecuted.length,
                recoveryAttempts,
              }
            }
            const recordImplementationState = async (
              state: '[ ]' | '[~]' | '[x]' | '[!]',
              message: string,
            ): Promise<void> => {
              const status: StreamEvent = {
                type: 'consensus',
                phase: 'implementation_progress',
                state,
                message,
                evidence: executionEvidence(),
              }
              emit(status)
              await appendHistory(status, message)
            }
            const recordImplementationIncomplete = async (message: string): Promise<void> => {
              // Keep the durable phase consumed by the existing transcript/UI,
              // while making the platform-owned partial state explicit. This
              // event is never a completion signal: it always carries `[~]`.
              const incomplete: StreamEvent = {
                type: 'consensus',
                phase: 'implementation_incomplete',
                state: '[~]',
                message,
                evidence: executionEvidence(),
              }
              emit(incomplete)
              await appendHistory(incomplete, message)
            }
            const onEvent = (event: AntigravityAgentEvent): void => {
              if (event.type === 'claude_delta') {
                emit({
                  type: 'claude_delta',
                  delta: event.delta,
                  origin: messageOrigin,
                  speakerLabel: participant.label,
                  speakerRuntime: 'antigravity',
                  ...(runMode === 'consensus' && round !== undefined ? { round } : {}),
                })
                return
              }
              if (event.type === 'permission') {
                const authorization: AntigravityAuthorizedOperation = {
                  requestId: event.requestId,
                  operation: event.operation,
                  toolName: event.toolName,
                  paths: [...event.paths],
                  canonicalPaths: [...event.canonicalPaths],
                  command: event.command,
                }
                authorizations.push(authorization)
                const activity: StreamEvent = {
                  type: 'activity',
                  toolName: 'Antigravity: autorização concedida',
                  details: JSON.stringify({
                    authorizationStatus: 'AUTHORIZED',
                    executionStatus: event.executionStatus.toUpperCase(),
                    requestId: event.requestId,
                    operation: event.operation,
                    toolName: event.toolName,
                    paths: event.paths,
                    canonicalPaths: event.canonicalPaths,
                    command: event.command,
                  }),
                  lifecycle: 'completed',
                  ...(runMode === 'consensus' && round !== undefined ? { round } : {}),
                  speakerRuntime: 'antigravity',
                }
                activities.push(activity)
                emit(activity)
                return
              }
              if (event.type !== 'activity') return
              const activity: StreamEvent = {
                type: 'activity',
                toolName: event.toolName,
                ...(event.details ? { details: event.details } : {}),
                ...(event.itemId ? { itemId: event.itemId } : {}),
                ...(event.lifecycle ? { lifecycle: event.lifecycle } : {}),
                ...(runMode === 'consensus' && round !== undefined ? { round } : {}),
                speakerRuntime: 'antigravity',
              }
              activities.push(activity)
              emit(activity)
            }
            const runAttempt = async (prompt: string): Promise<AntigravityAdapterRunResult> => {
              attemptActivityStart = activities.length
              if (!adapter) throw new Error('O adapter do Antigravity não está disponível.')
              const result = await adapter.run({
                prompt,
                ...(participantAttachments?.length ? { attachments: participantAttachments } : {}),
                signal: turnAbort.signal,
                onEvent,
              })
              await writeAntigravitySession(
                translationCache,
                active.record.conversationId,
                participantKey,
                result.sessionId,
              )
              taskUsage.recordUnknown()
              return result
            }
            const deniedActivity = (): StreamEvent | undefined => activities.find(activity =>
              /permissão\s+negada|permission\s+denied/i.test(String(activity.toolName ?? ''))
                || /permissão\s+antigravity\s+negada|permission\s+denied/i.test(String(activity.details ?? '')),
            )
            const incompleteReason = (error?: unknown): string | undefined =>
              antigravityActivityRecoveryReason(error, activities, implementationRequested, attemptActivityStart)
            let deniedInspectionCommand: string | null = null
            const recoveryPrompt = (reason: string): string => {
              const detail = reason.startsWith('AUTHORIZED_NOT_EXECUTED')
                ? 'A autorização anterior foi concedida, mas nenhuma execução foi observada.'
                : 'A tentativa anterior não produziu uma execução comprovada.'
              // Do not name "artifact" or "unsupported strategy" here: the agent
              // echoes the prompt back as thought/message updates, and the
              // recovery classifier would then diagnose the echo, not the turn.
              const denialNote = deniedInspectionCommand
                ? hasShellControl(deniedInspectionCommand)
                  ? 'O pipe e o redirecionamento não são permitidos nesta política. ' +
                    'Execute o comando de inspeção diretamente, por exemplo `diff -u <arquivoA> <arquivoB>`; a plataforma limita a saída. ' +
                    `O comando \`${deniedInspectionCommand}\` não será autorizado nessa forma. `
                  : `O comando \`${deniedInspectionCommand}\` não está disponível nesta política. Não considere a tarefa concluída por ele. `
                : ''
              return `${denialNote}${detail} Não repita a abordagem anterior, que não produziu execução comprovada. ` +
                'Use somente uma ferramenta nativa disponível do runtime para concluir a ação no workspace e valide a existência ou o resultado antes de encerrar.'
            }
            if (implementationRequested) {
              await recordImplementationState('[ ]', 'Implementação Antigravity pendente de evidência da plataforma.')
            }
            let turn: AntigravityAdapterRunResult | undefined
            let failure: unknown
            let turnTextObserved = false
            const toolActivityObserved = (from: number): boolean => activities.slice(from).some(activity =>
              /tool_call|tool_use/i.test(String(activity.toolName ?? ''))
                || Boolean(kiroActivityToolCallId(activity.details)),
            )
            try {
              turn = await runAttempt(participantPrompt)
              turnTextObserved = Boolean(turn.text.trim())
            } catch (error) {
              failure = error
            }
            const denied = deniedActivity()
            if (denied && antigravityIsFatalDenial(denied.details)) {
              await persistActivities()
              const reason = String(denied.details ?? 'a permissão foi negada')
              if (implementationRequested) {
                const message = `Implementação Antigravity aguardando correção: ${reason}.`
                await recordImplementationState('[~]', message)
                await recordImplementationIncomplete(message)
              }
              throw new Error(`A implementação do Antigravity não foi concluída: ${reason}.`)
            }
            if (denied) {
              // Auxiliary inspection denied (or a non-dangerous shape the
              // policy does not allowlist): keep the task open, tell the agent
              // the strategy is unavailable and let it adapt in the same,
              // healthy session instead of aborting the implementation.
              deniedInspectionCommand = (antigravityDeniedCommand(denied.details) ?? 'ferramenta de inspeção').slice(0, 160)
              await persistActivities()
              const message = `Ferramenta auxiliar negada (${deniedInspectionCommand}). ` +
                'A tarefa permanece em progresso; uma estratégia alternativa será solicitada.'
              const status: StreamEvent = { type: 'status', text: message }
              emit(status)
              await appendHistory(status, message)
              if (implementationRequested) {
                await recordImplementationState('[~]', message)
              }
            }
            let reason = incompleteReason(failure)
            // A checkpoint lifecycle failure is internal to the runtime: the
            // session's own checkpoint is broken, so resuming the same session
            // can only reproduce the crash or return an empty turn. Skip the
            // in-session recovery and go straight to the discard/fallback path.
            const checkpointLifecycleFailure = antigravityIsCheckpointReason(reason)
            const turnIncomplete = Boolean(reason?.startsWith('ACP_TURN_INCOMPLETE'))
            if (reason && !checkpointLifecycleFailure && !turnIncomplete) {
              recoveryAttempts += 1
              await persistActivities()
              if (implementationRequested) {
                await recordImplementationState('[~]', `Implementação Antigravity parcial: ${reason}. Retomando a mesma sessão.`)
              }
              try {
                turn = await runAttempt(recoveryPrompt(reason))
                failure = undefined
                turnTextObserved = turnTextObserved || Boolean(turn.text.trim())
              } catch (error) {
                failure = error
              }
              const deniedAfterRecovery = deniedActivity()
              if (deniedAfterRecovery) {
                await persistActivities()
                if (antigravityIsFatalDenial(deniedAfterRecovery.details)) {
                  reason = String(deniedAfterRecovery.details ?? 'a permissão foi negada')
                } else {
                  deniedInspectionCommand = (antigravityDeniedCommand(deniedAfterRecovery.details) ?? 'ferramenta de inspeção').slice(0, 160)
                  reason = undefined
                }
              } else {
                reason = incompleteReason(failure)
              }
            }
            await persistActivities()
            if (turnAbort.signal.aborted) {
              // The HTTP client is gone (timeout, reload, explicit abort): no
              // one will observe this session. Terminate the adapter child now
              // instead of leaving it until the next server close.
              if (antigravityAdapters.get(adapterKey) === adapter) {
                antigravityAdapters.delete(adapterKey)
                antigravityAdapterModels.delete(adapterKey)
              }
              await adapter.close().catch(() => undefined)
              await clearAntigravitySession(
                translationCache,
                active.record.conversationId,
                participantKey,
              ).catch(() => undefined)
            }
            if (failure && !reason) throw failure
            if (!turn || reason) {
              let finalReason = checkpointLifecycleFailure
                ? ANTIGRAVITY_CHECKPOINT_FAILURE_REASON
                : reason ?? 'o turno não produziu um resultado ACP concluído'
              if (deniedInspectionCommand && !checkpointLifecycleFailure && !turnIncomplete) {
                finalReason = `OPTIONAL_INSPECTION_BLOCKED (${deniedInspectionCommand}): ${finalReason}`
              }
              const checkpointFailure = checkpointLifecycleFailure
                || antigravityIsCheckpointReason(finalReason)
              // A turn that produced no model output at all (only command
              // announcements, no text, no tool call) leaves the ACP session in
              // an unreliable state. Resuming the same session replayed the same
              // empty turn forever; discard it so the next explicit Continue
              // creates a clean session instead.
              const emptyRuntimeTurn = implementationRequested && !checkpointFailure && !turnIncomplete
                && !turnTextObserved && !toolActivityObserved(0)
              // A client disconnect / turn abort leaves no one to observe the
              // session: discard the adapter so its child process is always
              // terminated instead of leaking until the next server close.
              const turnAborted = turnAbort.signal.aborted
              // An ACP turn that ended without a response left at least one
              // tool_call in_progress and the session lifecycle unfinished:
              // treat the session as suspect and discard it like a checkpoint
              // failure instead of resuming it.
              const confirmedEvidence = antigravityConfirmedEvidenceSummary(activities)
              const runtimeUnusable = checkpointFailure || emptyRuntimeTurn || turnIncomplete || turnAborted
              if (runtimeUnusable) {
                // Opt-in diagnostics (ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION=1):
                // preserve a broken ACP_TURN_INCOMPLETE session for the
                // resume-recovery spike before the normal cleanup. The session
                // is never reused or prompted here: it is unlinked from the
                // conversation immediately and the child is closed by the short
                // TTL (or shutdown), whichever comes first. With the flag OFF
                // the behavior below is exactly the pre-capture discard.
                const captureWanted = turnIncomplete
                  && antigravityCaptureEnabled(process.env)
                  && typeof adapter.sessionId === 'string'
                  && adapter.sessionId !== ''
                if (antigravityAdapters.get(adapterKey) === adapter) {
                  antigravityAdapters.delete(adapterKey)
                  antigravityAdapterModels.delete(adapterKey)
                }
                await clearAntigravitySession(
                  translationCache,
                  active.record.conversationId,
                  participantKey,
                ).catch(() => undefined)
                if (captureWanted) {
                  let captureDiagnostic: AntigravityIncompleteCaptureDiagnostic | undefined
                  try {
                    const brokenAdapter = adapter
                    const capture = buildIncompleteCapture({
                      conversationId: active.record.conversationId ?? null,
                      attemptId: `attempt-${captureCounter + 1}`,
                      sessionId: String(adapter.sessionId),
                      pid: brokenAdapter.childPid ?? null,
                      childAlive: brokenAdapter.childAlive ?? false,
                      modelId: spokenModel ?? null,
                      workspace: config.cwd,
                      activities,
                      confirmedEvidence,
                      stderrTail: brokenAdapter.stderrTail,
                      ttlMs: antigravityCaptureTtlMs(process.env),
                      fileHashesAfter: await hashExistingPaths(config.cwd, antigravityRelevantPaths(activities)),
                    })
                    captureCounter += 1
                    const capturePath = await writeIncompleteCapture(antigravityCaptureDir(process.env), capture)
                    const ttlTimer = setTimeout(() => {
                      capturedIncompleteSessions.delete(capture.captureId)
                      void brokenAdapter.close().catch(() => undefined)
                    }, antigravityCaptureTtlMs(process.env))
                    ttlTimer.unref?.()
                    capturedIncompleteSessions.set(capture.captureId, { capture, path: capturePath, adapter, timer: ttlTimer })
                    const captureStatus: StreamEvent = {
                      type: 'status',
                      text: `Sessão incompleta preservada para diagnóstico (captureId=${capture.captureId}, ttlMs=${capture.ttlMs}).`,
                    }
                    emit(captureStatus)
                    await appendHistory(captureStatus, String(captureStatus.text))
                    if (implementationRequested) {
                      await recordImplementationState('[~]', String(captureStatus.text))
                    }
                    captureDiagnostic = new AntigravityIncompleteCaptureDiagnostic(capture.captureId)
                  } catch (captureError) {
                    process.stderr.write(`[Antigravity] captura de sessão incompleta falhou: ${captureError instanceof Error ? captureError.message : 'erro desconhecido'}\n`)
                    await adapter.close().catch(() => undefined)
                  }
                  if (captureDiagnostic) throw captureDiagnostic
                } else {
                  await adapter.close().catch(() => undefined)
                }
              }
              const discardNotice = runtimeUnusable
                ? ' A sessão foi descartada; o próximo Continue abrirá uma sessão nova.'
                : ''
              // Recovery chain for a discarded (unusable) runtime: attempt 1
              // re-runs the SAME model in a brand-new session; attempt 2 falls
              // back to an alternative model announced by the current
              // discovery. Each attempt rebuilds context from persisted
              // platform state plus a compact handoff of already-proven work —
              // never the broken session. At most two automatic retries, then
              // the task is explicitly blocked.
              const retryModels: string[] = []
              if (runtimeUnusable && !turnAbort.signal.aborted) {
                if (turnIncomplete && requestedModel) retryModels.push(requestedModel)
                const fallbackModel = antigravityFallbackModel(requestedModel, antigravityState.models)
                if (fallbackModel) retryModels.push(fallbackModel)
              }
              const dedupedRetryModels = [...new Set(retryModels.filter(id => id && id !== ''))]
              const handoffPrompt = (previousReason: string): string =>
                `${participantPrompt}\n\n` +
                `A tentativa anterior foi interrompida sem resposta do runtime (${previousReason}). ` +
                'OBJECTIVE: complete a tarefa acima a partir do estado atual do workspace. ' +
                `COMPLETED_WITH_EVIDENCE: ${confirmedEvidence || 'nenhuma execução comprovada até agora'}. ` +
                'PENDING: verifique os arquivos atuais antes de agir e complete somente o que falta. ' +
                'Não repita trabalho já concluído e não considere a tarefa concluída sem validar o resultado.'
              let lastFallbackReason = finalReason
              for (const [index, retryModel] of dedupedRetryModels.entries()) {
                const attemptKind = index === 0 && turnIncomplete
                  ? 'mesma configuração em sessão nova'
                  : 'modelo alternativo em sessão nova'
                const fromModel = index === 0
                  ? requestedModel
                  : dedupedRetryModels[index - 1] ?? requestedModel
                if (implementationRequested) {
                  const message = `Implementação Antigravity parcial: ${finalReason}. Tentando novamente (${attemptKind}).`
                  await recordImplementationState('[~]', message)
                }
                const status: StreamEvent = {
                  type: 'status',
                  text: `O runtime Antigravity falhou em ${spokenModel} (fallbackReason=${turnIncomplete ? 'ACP_TURN_INCOMPLETE' : 'RUNTIME_UNUSABLE'}, fromModel=${fromModel}, toModel=${retryModel}). Tentando novamente em uma sessão nova…`,
                }
                emit(status)
                await appendHistory(status, String(status.text))
                adapter = createAntigravityAdapter({
                  cwd: config.cwd,
                  agentManager: acpAgentManager,
                  model: retryModel,
                  permissionMode: requestedPermissionMode === 'auto' ? 'auto' : 'manual',
                  onPermissionRequest: resolveAntigravityPermission,
                  onLog: message => process.stderr.write(`[Antigravity] ${message}\n`),
                })
                antigravityAdapters.set(adapterKey, adapter)
                antigravityAdapterModels.set(adapterKey, retryModel)
                try {
                  turn = await runAttempt(handoffPrompt(lastFallbackReason))
                  failure = undefined
                  turnTextObserved = Boolean(turn.text.trim())
                  reason = incompleteReason(undefined)
                } catch (error) {
                  failure = error
                  reason = incompleteReason(error)
                }
                lastFallbackReason = reason ?? lastFallbackReason
                if (!reason && turn) break
                // This attempt left another unusable runtime behind: discard
                // it before the next attempt (or before giving up).
                if (antigravityAdapters.get(adapterKey) === adapter) {
                  antigravityAdapters.delete(adapterKey)
                  antigravityAdapterModels.delete(adapterKey)
                }
                await adapter.close().catch(() => undefined)
                await clearAntigravitySession(
                  translationCache,
                  active.record.conversationId,
                  participantKey,
                ).catch(() => undefined)
                finalReason = checkpointLifecycleFailure
                  ? ANTIGRAVITY_CHECKPOINT_FAILURE_REASON
                  : reason ?? finalReason
              }
              const retrySucceeded = dedupedRetryModels.length > 0 && turn && !reason
              if (!retrySucceeded) {
                if (dedupedRetryModels.length) {
                  // Every automatic retry failed: stop and surface the real
                  // cause plus the evidence already preserved. Never retry
                  // indefinitely and never mark [x] without proof.
                  const blockedMessage = implementationRequested
                    ? `BLOCKED_BY_ANTIGRAVITY_RUNTIME: ${finalReason}. Evidências já preservadas: ${confirmedEvidence || 'nenhuma'}.`
                    : `A operação do Antigravity não foi concluída: ${finalReason}.`
                  if (implementationRequested) {
                    await recordImplementationState('[!]', blockedMessage)
                    await recordImplementationIncomplete(blockedMessage)
                  }
                  throw new Error(
                    implementationRequested
                      ? `A implementação do Antigravity não foi concluída: ${blockedMessage}`
                      : `A operação do Antigravity não foi concluída: ${finalReason}.`,
                  )
                }
                const noRetryMessage = `A implementação do Antigravity não foi concluída: ${finalReason}.${discardNotice}`
                if (implementationRequested) {
                  await recordImplementationState('[~]', `Implementação Antigravity não comprovada: ${finalReason}.${discardNotice}`)
                  await recordImplementationIncomplete(`Implementação Antigravity não comprovada: ${finalReason}.${discardNotice}`)
                }
                throw new Error(
                  implementationRequested
                    ? noRetryMessage
                    : `A operação do Antigravity não foi concluída: ${finalReason}.${discardNotice}`,
                )
              }
            }
            const mutationObserved = activities.some(activity =>
              antigravityActivityExecutionEvidence(String(activity.toolName ?? ''), activity.details, activity.lifecycle, activities)
              && antigravityActivityIsWrite(String(activity.toolName ?? ''), activity.details, activities)
            )
            if (implementationRequested && !mutationObserved) {
              const finalReason = deniedInspectionCommand
                ? `OPTIONAL_INSPECTION_BLOCKED (${deniedInspectionCommand}): o turno terminou sem evidência de uma alteração observada pela plataforma`
                : 'o turno terminou sem evidência de uma alteração observada pela plataforma'
              const message = `Implementação Antigravity não comprovada: ${finalReason}.`
              await recordImplementationState('[~]', message)
              await recordImplementationIncomplete(message)
              throw new Error(`A implementação do Antigravity não foi concluída: ${finalReason}.`)
            }
            if (implementationRequested) {
              await recordImplementationState('[x]', 'Implementação Antigravity comprovada por atividade de execução concluída.')
            }
            const shown = extractConsensus(turn!.text).text
            if (shown) {
              const message: StreamEvent = {
                type: 'message',
                role: 'assistant',
                text: shown,
                html: markdown.render(shown),
                timestamp: Date.now(),
                model: spokenModel,
                origin: messageOrigin,
                speakerLabel: participant.label,
                speakerRuntime: 'antigravity',
                ...(runMode === 'consensus' && round !== undefined ? { round } : {}),
              }
              emit(message)
              await appendHistory(message, shown)
            }
            if (runMode === 'chat' && messageOrigin === 'participant') {
              participantStatus('done', { stopReason: turn!.stopReason })
            }
            return turn!
          }

          // Opt-in, and only ever true because the composer asked: it runs the
          // plan's own PROVA line in a shell, which is the whole point and also
          // the whole risk. Absent behaves exactly as every turn did before.
          const groundPlanProof = body.groundPlanProof === true
          const codexStatus = codexState
          const instructionTexts = instructionCards.map(card => card.prompt)
          // One prefix for every route now: the span the leg has not been shown,
          // built the same way whether the provider changed, the rounds are
          // ephemeral, or nothing changed at all.
          const consensusContextPrefix = handoffPrefix
          // The user can pick who opens the debate: Claude (read-only
          // preparation), Codex or Kiro. Codex and Kiro produce the opening
          // inside the existing debate port; no runtime-specific harness takes
          // over the Consensus flow.
          const consensusActive = ephemeralFirstRound
          const codexLeads = consensusActive && leader === 'codex' && codexState.available
          let claudePosition = ''
          {
            // The debate follows the active leg, and is keyed by the logical
            // conversation so the Codex thread survives a provider switch.
            let settledArtifact: ImplementationArtifact | undefined
            let escalatedBrain: DebateParticipant | undefined
            let escalationUsed = false
            let invalidPlanStreak = 0
            const defaultBrain: DebateParticipant = brainRuntime === 'kiro'
              ? {
                  runtime: 'kiro',
                  providerId: 'kiro',
                  seat: 0,
                  access: 'repo-read',
                  ...(kiroBrainSelection ? { modelId: kiroBrainSelection.modelId } : {}),
                  label: kiroBrainSelection?.label ?? 'Kiro',
                }
              : brainRuntime === 'antigravity'
                ? {
                    runtime: 'antigravity',
                    providerId: 'antigravity',
                    seat: 0,
                    access: 'opinion',
                    ...(antigravityBrainSelection ? { modelId: antigravityBrainSelection.modelId } : {}),
                    label: antigravityBrainSelection?.label ?? 'Antigravity',
                  }
              : codexLeads
                ? {
                  runtime: 'codex',
                  providerId: 'codex',
                  seat: 0,
                  access: 'repo',
                  ...(selectedCodexModel ? { modelId: selectedCodexModel } : {}),
                  ...(requestedCodexEffort ? { effort: requestedCodexEffort } : {}),
                    label: codexSeatLabel,
                  }
                : {
                    runtime: 'claude',
                    seat: 0,
                    providerId: selection.providerId,
                    access: 'repo',
                    ...(selection.modelId ? { modelId: selection.modelId } : {}),
                    ...(requestedEffort ? { effort: requestedEffort } : {}),
                    label: selection.label,
                  }
            const runDebateCycle = (
              reviewContext?: string,
              runPlanProof?: (proof: string) => Promise<PlanProofRun>,
              initialEvidence?: ConsensusToolUse[],
              planningFeedback?: string,
              onContextEntries?: (entries: ContextEntryDraft[]) => Promise<void>,
            ) => {
              const brain = escalatedBrain ?? defaultBrain
              return runConsensusDebate({
                codex,
                cache: translationCache,
                sessionId: active.record.conversationId,
                prompt,
                instructions: instructionTexts,
                skills: selectedSkills,
                claudePosition,
                ...(initialEvidence?.length ? { initialEvidence } : {}),
                ...(planningFeedback ? { planningFeedback } : {}),
                ...(onContextEntries ? { onContextEntries } : {}),
                onRoundUsage: usage => taskUsage.record(usage),
                brain,
                attachments: attachments.length ? attachments.map(att => ({ name: att.name, mediaType: att.mediaType, data: att.data })) : undefined,
                respondents: respondents.length
                  ? respondents
                  : // Nothing picked: the counterpart is the other runtime, kept so
                  // an untouched composer still debates. Defaulting to the Codex
                  // regardless would have had a Codex brain debating itself.
                  codexLeads
                    ? [{
                        runtime: 'claude' as const,
                        seat: 1,
                        providerId: selection.providerId,
                        access: 'repo' as const,
                        ...(selection.modelId ? { modelId: selection.modelId } : {}),
                        ...(requestedEffort ? { effort: requestedEffort } : {}),
                        label: selection.label,
                      }]
                    : [{
                        runtime: 'codex' as const,
                        providerId: 'codex',
                        seat: 1,
                        access: 'repo' as const,
                        ...(selectedCodexModel ? { modelId: selectedCodexModel } : {}),
                        ...(requestedCodexEffort ? { effort: requestedCodexEffort } : {}),
                        label: codexSeatLabel,
                      }],
                reviewContext,
                ...(fallback && !escalationUsed ? { fallback } : {}),
                initialInvalidPlanStreak: invalidPlanStreak,
                onEscalation: participant => {
                  escalatedBrain = participant
                  escalationUsed = true
                },
                onPlanValidation: (_valid, _round, consecutiveInvalid) => {
                  invalidPlanStreak = consecutiveInvalid
                },
                runClaudeRound: (text, policy, overrides, onToolUse) =>
                  runClaudeRound(
                    text,
                    policy,
                    {
                      ...(overrides?.providerId ? { providerId: overrides.providerId as ProviderId } : {}),
                      ...(overrides?.providerId && overrides.providerId !== 'claude-code'
                        ? { profile: claudeProfileFor(providerProfiles, overrides.providerId as ProviderId) }
                        : {}),
                      ...(overrides?.modelId ? { modelId: overrides.modelId } : {}),
                      ...(isEffortLevel(overrides?.effort) ? { effort: overrides.effort } : {}),
                      ...(overrides?.sessionKey ? { sessionKey: overrides.sessionKey } : {}),
                    },
                    onToolUse,
                  ),
                runKiroRound: (participant, text, round) =>
                  runKiroParticipant({
                    participant,
                    prompt: text,
                    mode: 'consensus',
                    round,
                    ...(attachments.length ? { attachments } : {}),
                  }).then(result => result.text),
                runAntigravityRound: (participant, text, round) =>
                  runAntigravityParticipant({
                    participant,
                    prompt: text,
                    mode: 'consensus',
                    round,
                    ...(attachments.length ? { attachments } : {}),
                  }).then(result => result.text),
                emit,
                appendHistory: async event => {
                  await appendHistory(event)
                },
                requestElicitation: event => waitForInteraction(event, emit),
                signal: turnAbort.signal,
                model: selectedCodexModel,
                displayModel: effectiveCodexModel,
                // Only when the user picked one: the Codex models declare their
                // own default, and unlike the Claude SDK's `high` it is cheap.
                ...(requestedCodexEffort ? { effort: requestedCodexEffort } : {}),
                onArtifact: artifact => {
                  settledArtifact = artifact
                },
                ...(runPlanProof ? { runPlanProof } : {}),
              })
            }
            // The agreed plan (or the non-consensus draft) reaches the
            // implementer as an explicit, reserved block — never through the
            // handoff budget, which may have omitted older content.
            const implementationPrompt = (artifact: ImplementationArtifact): string => {
              const implementationSkills = platformSkillBlock(selectedSkills, 'implementation')
              const planBlock =
                artifact.kind === 'agreed-plan'
                  ? `AGREED PLAN:\n${artifact.plan}`
                  : `UNAGREED DRAFT — round ${artifact.roundOfOrigin}:\n${artifact.plan}` +
                    (artifact.subsequentPositions.length
                      ? `\n\nOPEN DIVERGENCES:\n${artifact.subsequentPositions.join('\n\n')}`
                      : '') +
                    '\n\nIMPORTANT: this plan was NOT agreed. Validate its premises and re-inspect the state before writing any code.'
              // The plan names a check that fails today. Running it is what
              // separates a plan that was verified from one that merely read
              // well: a shared false premise survives review, but it does not
              // survive being executed.
              const proof =
                artifact.kind === 'agreed-plan' ? planProofOf(artifact.plan) : undefined
              return (
                `${implementationSkills}${planBlock}\n\n` +
                'Carry on with the implementation as the plan above states, without repeating analysis ' +
                'already made. Inspect only what you need, preserve unrelated behaviour and run the tests ' +
                'and npm run check before concluding.' +
                (proof
                  ? `\n\nThe plan names this ${PLAN_PROOF_MARKER.replace(':', '')}: ${proof}\n` +
                    'Run it when you finish and confirm it passes; report the output. If it is a quick ' +
                    'command, run it before starting too, just to record that it failed. If it already ' +
                    'passes from the start, or is not executable as described, stop and say so: the plan ' +
                    'started from a false premise and implementing it anyway is implementing the wrong ' +
                    'thing.\n' +
                    // Measured twice: told to prove before changing anything, the implementer spent
                    // every turn of the round investigating and wrote nothing at all.
                    'Do not turn that check into an investigation: the plan was already debated and ' +
                    'agreed. Start writing early and adjust as you find things.'
                  : '')
              )
            }
            /**
             * What the plan reviewers never got to see: the result.
             *
             * Every opinion this server collects is about the plan, formed
             * before a line exists. Measured on this project, that is not
             * enough — a run ended with 350 green tests and a screen that
             * answered 400, because the proof named in the plan was never
             * checked against what was written. This prompt points the
             * reviewer at the working tree and at that proof.
             */
            const implementationReviewPrompt = (artifact: ImplementationArtifact): string => {
              const reviewSkills = platformSkillBlock(selectedSkills, 'review')
              const proof = planProofOf(artifact.plan)
              return [
                'Uma implementação acabou de ser feita neste repositório. Revise o resultado, não o plano.',
                ...(reviewSkills ? [reviewSkills.trim()] : []),
                'Comece por `git status --porcelain` e `git diff` (e `git diff --staged`, se houver) para ver ' +
                  'exatamente o que mudou. Leia o código ao redor do que mudou, não só o diff.',
                artifact.kind === 'agreed-plan'
                  ? `PLANO ACORDADO:\n${artifact.plan}`
                  : `RASCUNHO SEM CONSENSO — rodada ${artifact.roundOfOrigin}:\n${artifact.plan}\n\n` +
                    'IMPORTANTE: este plano não foi acordado, então divergir dele não é por si só um defeito. ' +
                    'Julgue o que foi escrito.',
                proof
                  ? `O plano nomeia esta ${PLAN_PROOF_MARKER.replace(':', '')}: ${proof}\n` +
                    'Execute-a e relate a saída e o código de saída. Se ela passa mas o problema continua, ' +
                    'diga isso explicitamente: uma prova verde sobre a coisa errada é o defeito que esta ' +
                    'revisão existe para pegar.'
                  : `O plano não trouxe uma linha ${PLAN_PROOF_MARKER} — diga como verificar, hoje, se o ` +
                    'problema descrito na tarefa foi de fato resolvido, e verifique.',
                'Responda com: o que foi feito, o que está errado ou faltando, e o que você não conseguiu ' +
                  'verificar. Não reescreva a implementação — seu parecer é consultivo.',
                `TAREFA ORIGINAL DO USUÁRIO:\n${clampText(prompt, 2_000)}`,
              ].join('\n\n')
            }
            // Reviewers are optional (0–2), run sequentially after consensus,
            // each in its own ephemeral round against the provider/model the
            // user picked — never the active leg's selection.
            const runReviewers = async (): Promise<
              Array<{
                index: number
                providerId: ProviderId
                modelId: string
                providerLabel: string
                label: string
                parecer: string
              }>
            > => {
              const reviewSkills = platformSkillBlock(selectedSkills, 'review')
              const results: Array<{
                index: number
                providerId: ProviderId
                modelId: string
                providerLabel: string
                label: string
                parecer: string
              }> = []
              for (let index = 0; index < reviewers.length; index += 1) {
                // The loop bound guarantees the index, so the access is safe.
                const reviewer = reviewers[index]!
                const policy = { ...CONSENSUS_REVIEWER_POLICY, label: `revisor ${index + 1}` }
                const reviewStartEvent = {
                  type: 'review',
                  phase: 'started',
                  index,
                  providerId: reviewer.providerId,
                  modelId: reviewer.modelId,
                  providerLabel: reviewer.providerLabel,
                  label: reviewer.label,
                }
                emit(reviewStartEvent)
                await appendHistory(reviewStartEvent).catch(() => undefined)
                const artifact = settledArtifact
                const parecer = await runClaudeRound(
                  [
                    'Review the plan below with a senior engineer\'s eye. Point out concrete flaws, risks ' +
                      'and gaps; if it is sound, say it is sound and why. Do not rewrite the plan.',
                    ...(reviewSkills ? [reviewSkills.trim()] : []),
                    `ORIGINAL USER TASK:\n${clampText(prompt, 2_000)}`,
                    artifact?.kind === 'unagreed-draft'
                      ? `UNAGREED DRAFT — round ${artifact.roundOfOrigin}:\n${artifact.plan}`
                      : `AGREED PLAN:\n${artifact?.plan ?? ''}`,
                    ...(results.length
                      ? [`EARLIER OPINIONS:\n${results.map(r => `${r.index + 1}: ${r.parecer}`).join('\n\n')}`]
                      : []),
                  ].join('\n\n'),
                  policy,
                  {
                    providerId: reviewer.providerId,
                    ...(reviewer.providerId === 'claude-code'
                      ? {}
                      : { profile: claudeProfileFor(providerProfiles, reviewer.providerId) }),
                    modelId: reviewer.modelId,
                  },
                )
                results.push({ index, ...reviewer, parecer })
                const resultEvent = {
                  type: 'review',
                  phase: 'result',
                  index,
                  providerId: reviewer.providerId,
                  modelId: reviewer.modelId,
                  providerLabel: reviewer.providerLabel,
                  label: reviewer.label,
                  parecer,
                }
                emit(resultEvent)
                await appendHistory(resultEvent, parecer)
              }
              return results
            }
            // Codex implements in a fresh, writable thread created only now —
            // never the debate thread, which stays read-only. The permission
            // policy maps the user's existing mode; a mode with no safe
            // equivalent refuses before any thread is created.
            async function executeWithCodex(
              modelId: string,
              label: string,
              artifact: ImplementationArtifact,
              effort?: string,
            ): Promise<void> {
              let policy: CodexImplementationPolicy
              try {
                policy = codexImplementationPolicy(activePermissionMode)
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error)
                const declined = { type: 'consensus', phase: 'implementation_declined', message }
                emit(declined)
                await appendHistory(declined, message)
                return
              }
              const from = {
                providerLabel: selection.providerLabel,
                modelLabel: selection.label,
              }
              const to = { providerLabel: 'Codex', modelLabel: label }
              emit({ type: 'provider_transfer_pending', from, to })
              const implementing = {
                type: 'consensus',
                phase: 'implementing',
                runtime: 'codex',
                providerLabel: 'Codex',
                modelId,
                modelLabel: label,
              }
              emit(implementing)
              await appendHistory(implementing)
              const permissionBridge = new CodexPermissionBridge({
                workspaceRoot: config.cwd,
                automaticWorkspaceWrites: policy.automaticWorkspaceWrites === true,
                // The bridge receives only the intersection: a caller cannot
                // turn on network access when the platform-owned Codex sandbox
                // is read-only and network-disabled.
                allowNetwork: policy.sandboxPolicy.networkAccess === true
                  && CONSENSO_CODEX_SANDBOX_POLICY.networkAccess === true,
                decisionTimeoutMs: codexPermissionTimeoutMs,
                decide: async (context: CodexPermissionContext, signal?: AbortSignal) => {
                  const response = await waitForInteraction(
                    {
                      type: 'interaction',
                      kind: 'permission',
                      toolName: typeof context.details.toolName === 'string'
                        ? context.details.toolName
                        : context.operation,
                      details: context.details,
                      diff: undefined,
                      canSession: false,
                      canPersist: false,
                    },
                    emit,
                    { timeoutMs: codexPermissionTimeoutMs, ...(signal ? { signal } : {}) },
                  )
                  return response.choice === 'once'
                    || response.choice === 'approve'
                    || response.choice === 'session'
                    || response.choice === 'always'
                    ? 'allow'
                    : signal?.aborted
                      ? 'cancel'
                      : 'deny'
                },
                onDenied: async (denial: CodexPermissionDenial) => {
                  const deniedEvent = {
                    type: 'codex_permission_denied',
                    method: denial.method,
                    operation: denial.operation,
                    resource: denial.resource,
                    decision: denial.decision,
                    reason: denial.reason,
                    origin: denial.origin,
                    timestamp: denial.timestamp,
                    ...(denial.threadId ? { threadId: denial.threadId } : {}),
                    ...(denial.turnId ? { turnId: denial.turnId } : {}),
                    ...(denial.itemId ? { itemId: denial.itemId } : {}),
                  }
                  emit(deniedEvent)
                  await appendHistory(deniedEvent, denial.reason)
                },
              })
              const implementationThreadId = await codex.startImplementationThread(turnAbort.signal, policy)
              // The implementation is the part of the turn worth keeping, so
              // durable items are written before they are shown: a crash
              // between the two would otherwise leave the browser displaying an
              // event that no longer exists after a reload. Reasoning deltas
              // and the running diff stay emit-only — they are streaming
              // signals, not facts, and the completed items already carry the
              // outcome.
              const persistedItems = new Set<string>()
              let durableWrites: Promise<void> = Promise.resolve()
              const persistThenEmit = (
                stored: Record<string, unknown>,
                shown: Record<string, unknown> & { type: string },
                itemId: string,
                text?: string,
              ): void => {
                // A reconnection or a retry redelivers items already reported.
                if (itemId && persistedItems.has(itemId)) return
                if (itemId) persistedItems.add(itemId)
                durableWrites = durableWrites.then(async () => {
                  await appendHistory(stored, text)
                  emit(shown)
                })
              }
              const onEvent = (event: CodexStreamEvent) => {
                if (event.type === 'reasoning') {
                  emit({ type: 'codex_reasoning_delta', delta: event.delta, raw: event.raw })
                } else if (event.type === 'message') {
                  const html = markdown.render(event.text)
                  const timestamp = Date.now()
                  persistThenEmit(
                    { type: 'assistant', text: event.text, html, model: label, itemId: event.itemId, timestamp },
                    { type: 'message', role: 'assistant', text: event.text, html, model: label, itemId: event.itemId, timestamp },
                    event.itemId,
                    event.text,
                  )
                } else if (event.type === 'activity') {
                  const paths = codexChangedPaths(event.details)
                  const activity = {
                    type: 'codex_activity',
                    name: event.name,
                    details: toolSummary(event.details),
                    itemId: event.itemId,
                    lifecycle: event.lifecycle,
                    ...(paths.length ? { paths } : {}),
                  }
                  if (paths.length) writesObserved += 1
                  if (event.lifecycle === 'started') emit(activity)
                  else persistThenEmit(activity, activity, event.itemId, `${event.name}: ${toolSummary(event.details)}`)
                } else if (event.type === 'diff') {
                  emit({ type: 'codex_activity', name: 'diff', details: event.diff })
                } else if (event.type === 'warning') {
                  emit({ type: 'codex_warning', message: event.message })
                }
              }
              const onRequest = async (request: CodexServerRequest): Promise<Record<string, unknown>> => {
                const method = request.method
                const params = request.params
                if (method === 'mcpServer/elicitation/request') {
                  const response = await waitForInteraction(
                    {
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
                    },
                    emit,
                  )
                  return codexElicitationResult(response)
                }
                return permissionBridge.handle(request, turnAbort.signal)
              }
              const before = writesObserved
              await codex.runImplementationTurn(
                implementationThreadId,
                implementationPrompt(artifact),
                onEvent,
                turnAbort.signal,
                policy,
                modelId,
                onRequest,
                effort ?? requestedCodexEffort,
              )
              taskUsage.recordUnknown()
              // The turn is only over once everything it produced is written.
              await durableWrites
              await announceEmptyImplementation(before)
              await runPostImplementationProof(before, artifact)
              await reviewImplementation(before, artifact)
            }

            // Kiro implements in its own ephemeral ACP session. The writable
            // policy is stricter than a generic sandbox: every read, edit and
            // command reaches the existing permission policy; Manual opens a
            // human interaction, while Automatic skips it only for allowlisted
            // requests. The adapter enforces workspace and allowlist boundaries.
            async function executeWithKiro(
              modelId: string,
              label: string,
              artifact: ImplementationArtifact,
            ): Promise<void> {
              const from = {
                providerLabel: selection.providerLabel,
                modelLabel: selection.label,
              }
              const to = { providerLabel: 'Kiro', modelLabel: label }
              emit({ type: 'provider_transfer_pending', from, to })
              const implementing = {
                type: 'consensus',
                phase: 'implementing',
                runtime: 'kiro',
                providerId: 'kiro',
                providerLabel: 'Kiro',
                modelId,
                modelLabel: label,
              }
              emit(implementing)
              await appendHistory(implementing)

              const before = writesObserved
              const activities: StreamEvent[] = []
              const adapter = createKiroAdapter({
                cwd: config.cwd,
                model: modelId,
                access: 'repo-write',
                onPermissionRequest: resolveKiroPermission,
              })
              try {
                const turn = await adapter.run({
                  prompt: implementationPrompt(artifact),
                  signal: turnAbort.signal,
                  onEvent: event => {
                    if (event.type === 'claude_delta') {
                      emit({ type: 'claude_delta', delta: event.delta, speakerRuntime: 'kiro' })
                      return
                    }
                    if (event.type !== 'activity') return
                    const paths = kiroActivityPaths(event.details)
                    const command = kiroActivityCommand(event.details)
                    const isWrite = kiroActivityIsWrite(event.toolName) ||
                      /^git\s+add(?:\s|$)/i.test(command ?? '')
                    const activity: StreamEvent = {
                      type: 'activity',
                      toolName: event.toolName,
                      ...(event.details ? { details: event.details } : {}),
                      ...(event.itemId ? { itemId: event.itemId } : {}),
                      ...(event.lifecycle ? { lifecycle: event.lifecycle } : {}),
                      ...(paths.length ? { paths } : {}),
                      ...(command ? { command } : {}),
                      speakerRuntime: 'kiro',
                    }
                    activities.push(activity)
                    if (isWrite && event.lifecycle !== 'started') writesObserved += 1
                    emit(activity)
                  },
                  ...(attachments.length ? { attachments } : {}),
                })
                taskUsage.recordUnknown()
                for (const activity of activities) {
                  await appendHistory(
                    activity,
                    `${String(activity.toolName ?? 'ferramenta')}${activity.details ? `: ${String(activity.details)}` : ''}`,
                  )
                }
                const shown = extractConsensus(turn.text).text
                if (shown) {
                  const message: StreamEvent = {
                    type: 'message',
                    role: 'assistant',
                    text: shown,
                    html: markdown.render(shown),
                    timestamp: Date.now(),
                    model: label,
                    origin: 'implementation',
                    speakerLabel: label,
                    speakerRuntime: 'kiro',
                  }
                  emit(message)
                  await appendHistory(message, shown)
                }
              } finally {
                await adapter.close().catch(() => undefined)
              }
              await announceEmptyImplementation(before)
              await reviewImplementation(before, artifact)
            }

            // Antigravity implements through the same ACP bridge used by chat.
            // The platform owns the implementation gate: a successful agent
            // turn alone is not enough; a write activity must be observed
            // before the optional post-implementation review is started.
            async function executeWithAntigravity(
              modelId: string,
              label: string,
              artifact: ImplementationArtifact,
            ): Promise<void> {
              const from = {
                providerLabel: selection.providerLabel,
                modelLabel: selection.label,
              }
              const to = { providerLabel: 'Antigravity', modelLabel: label }
              emit({ type: 'provider_transfer_pending', from, to })
              const implementing = {
                type: 'consensus',
                phase: 'implementing',
                runtime: 'antigravity',
                providerId: 'antigravity',
                providerLabel: 'Antigravity',
                modelId,
                modelLabel: label,
              }
              emit(implementing)
              await appendHistory(implementing)

              const before = writesObserved
              const activities: StreamEvent[] = []
              const adapter = createAntigravityAdapter({
                cwd: config.cwd,
                agentManager: acpAgentManager,
                model: modelId,
                permissionMode: requestedPermissionMode === 'auto' ? 'auto' : 'manual',
                onPermissionRequest: resolveAntigravityPermission,
              })
              try {
                const turn = await adapter.run({
                  prompt: implementationPrompt(artifact),
                  signal: turnAbort.signal,
                  onEvent: event => {
                    if (event.type === 'claude_delta') {
                      emit({
                        type: 'claude_delta',
                        delta: event.delta,
                        origin: 'implementation',
                        speakerRuntime: 'antigravity',
                      })
                      return
                    }
                    if (event.type !== 'activity') return
                    const paths = kiroActivityPaths(event.details)
                    const command = kiroActivityCommand(event.details)
                    const activity: StreamEvent = {
                      type: 'activity',
                      toolName: event.toolName,
                      ...(event.details ? { details: event.details } : {}),
                      ...(event.itemId ? { itemId: event.itemId } : {}),
                      ...(event.lifecycle ? { lifecycle: event.lifecycle } : {}),
                      ...(paths.length ? { paths } : {}),
                      ...(command ? { command } : {}),
                      origin: 'implementation',
                      speakerRuntime: 'antigravity',
                    }
                    activities.push(activity)
                    const isWrite = antigravityActivityIsWrite(event.toolName, event.details, activities) ||
                      /^git\s+add(?:\s|$)/i.test(command ?? '')
                    if (isWrite && event.lifecycle !== 'started') writesObserved += 1
                    emit(activity)
                  },
                  ...(attachments.length ? { attachments } : {}),
                })
                taskUsage.recordUnknown()
                for (const activity of activities) {
                  await appendHistory(
                    activity,
                    `${String(activity.toolName ?? 'ferramenta')}${activity.details ? `: ${String(activity.details)}` : ''}`,
                  )
                }
                const shown = extractConsensus(turn.text).text
                if (shown) {
                  const message: StreamEvent = {
                    type: 'message',
                    role: 'assistant',
                    text: shown,
                    html: markdown.render(shown),
                    timestamp: Date.now(),
                    model: label,
                    origin: 'implementation',
                    speakerLabel: label,
                    speakerRuntime: 'antigravity',
                  }
                  emit(message)
                  await appendHistory(message, shown)
                }
              } finally {
                await adapter.close().catch(() => undefined)
              }
              await announceEmptyImplementation(before)
              await reviewImplementation(before, artifact)
            }

            // The Claude executor (subscription or OmniRoute) is the existing
            // leg flow, with the plan delivered explicitly ahead of the task.
            /**
             * A stage that produced none of its artefact has to say so, the way
             * the preparation already does. Measured twice on a real task: the
             * implementer read 38 files, grepped 21 times, wrote nothing, and
             * the turn still ended in `done` — leaving a consensus, a plan, a
             * bill and no change on disk.
             */
            async function announceEmptyImplementation(before: number): Promise<void> {
              if (writesObserved > before) return
              const incomplete = {
                type: 'consensus',
                phase: 'implementation_incomplete',
                message:
                  'A implementação terminou sem alterar nenhum arquivo. O plano continua ' +
                  'disponível: reveja o limite da rodada ou peça a continuação com outro modelo.',
              }
              emit(incomplete)
              await appendHistory(incomplete, String(incomplete.message))
            }

            /**
             * `end_turn` is a model signal, not implementation evidence. When
             * the user enabled grounded proof, the platform runs the command
             * named by the agreed plan after the CLI action loop and before a
             * reviewer can judge the result. A failed or inconclusive proof
             * fails the platform turn; it can never be reported as completed.
             */
            async function runPostImplementationProof(
              before: number,
              artifact: ImplementationArtifact,
            ): Promise<void> {
              if (!groundPlanProof || writesObserved <= before || artifact.kind !== 'agreed-plan') return
              const proof = planProofOf(artifact.plan)
              if (!proof) return
              const result = await executePlanProof(proof, {
                cwd: config.cwd,
                signal: turnAbort.signal,
              })
              const evidence = result.state === 'inconclusive' ? result.reason : result.output
              const event = {
                type: 'plan_proof',
                phase: 'post_implementation',
                state: result.state,
                proof,
                ...(result.state === 'failed' ? { exitCode: result.exitCode } : {}),
                ...(evidence ? { output: clampText(redactSecrets(evidence), 4_000) } : {}),
              }
              emit(event)
              await appendHistory(event, `Prova pós-implementação: ${result.state}. ${evidence ?? ''}`)
              if (result.state !== 'passed') {
                throw new Error(`A prova pós-implementação não passou: ${result.state}.`)
              }
            }

            /**
             * The last stage, and the only one that judges a fact instead of a
             * proposal. Optional: it runs when the user picked a Claude, Codex,
             * Kiro or Antigravity model
             * for it, and only when the implementation actually changed
             * something — nothing on disk is nothing to review, and a review
             * costs a turn.
             *
             * Read-only by construction: Claude uses its read-only policy,
             * Codex uses `startReviewThread`, and Kiro uses `repo-read`. The
             * reviewer reports rather than repairs; what to do with the
             * parecer is the user's.
             */
            async function reviewImplementation(
              before: number,
              artifact: ImplementationArtifact,
            ): Promise<void> {
              if (!implementationReviewer) return
              if (writesObserved <= before) return
              const identity = {
                runtime: implementationReviewer.runtime,
                modelId: implementationReviewer.modelId,
                modelLabel: implementationReviewer.label,
              }
              const reviewStartEvent = { type: 'implementation_review', phase: 'started', ...identity }
              emit(reviewStartEvent)
              await appendHistory(reviewStartEvent).catch(() => undefined)
              let parecer: string
              try {
                if (implementationReviewer.runtime === 'claude') {
                  const prompt = implementationReviewPrompt(artifact)
                  parecer = await runClaudeRound(
                    prompt,
                    CONSENSUS_REVIEWER_POLICY,
                    {
                      profile: claudeProfileFor(providerProfiles, implementationReviewer.providerId as ProviderId),
                      modelId: implementationReviewer.modelId,
                      speakerLabel: implementationReviewer.label,
                      ...(implementationReviewer.effort
                        ? { effort: implementationReviewer.effort as EffortLevel }
                        : {}),
                    },
                  )
                } else if (implementationReviewer.runtime === 'kiro') {
                  const reviewActivities: StreamEvent[] = []
                  const adapter = createKiroAdapter({
                    cwd: config.cwd,
                    model: implementationReviewer.modelId,
                    access: 'repo-read',
                    onPermissionRequest: resolveKiroPermission,
                  })
                  try {
                    const turn = await adapter.run({
                      prompt: implementationReviewPrompt(artifact),
                      signal: turnAbort.signal,
                      onEvent: event => {
                        if (event.type !== 'activity') return
                        const activity: StreamEvent = {
                          type: 'activity',
                          toolName: event.toolName,
                          ...(event.details ? { details: event.details } : {}),
                          ...(event.itemId ? { itemId: event.itemId } : {}),
                          ...(event.lifecycle ? { lifecycle: event.lifecycle } : {}),
                          speakerRuntime: 'kiro',
                        }
                        reviewActivities.push(activity)
                        emit(activity)
                      },
                    })
                    taskUsage.recordUnknown()
                    for (const activity of reviewActivities) {
                      await appendHistory(
                        activity,
                        `${String(activity.toolName ?? 'ferramenta')}${activity.details ? `: ${String(activity.details)}` : ''}`,
                      )
                    }
                    parecer = turn.text
                  } finally {
                    await adapter.close().catch(() => undefined)
                  }
                } else if (implementationReviewer.runtime === 'antigravity') {
                  const reviewActivities: StreamEvent[] = []
                  const adapter = createAntigravityAdapter({
                    cwd: config.cwd,
                    agentManager: acpAgentManager,
                    model: implementationReviewer.modelId,
                    permissionMode: requestedPermissionMode === 'auto' ? 'auto' : 'manual',
                    onPermissionRequest: resolveAntigravityReviewPermission,
                  })
                  try {
                    const turn = await adapter.run({
                      prompt: implementationReviewPrompt(artifact),
                      signal: turnAbort.signal,
                      onEvent: event => {
                        if (event.type === 'claude_delta') {
                          emit({
                            type: 'claude_delta',
                            delta: event.delta,
                            origin: 'review',
                            speakerRuntime: 'antigravity',
                          })
                          return
                        }
                        if (event.type !== 'activity') return
                        const paths = kiroActivityPaths(event.details)
                        const command = kiroActivityCommand(event.details)
                        const activity: StreamEvent = {
                          type: 'activity',
                          toolName: event.toolName,
                          ...(event.details ? { details: event.details } : {}),
                          ...(event.itemId ? { itemId: event.itemId } : {}),
                          ...(event.lifecycle ? { lifecycle: event.lifecycle } : {}),
                          ...(paths.length ? { paths } : {}),
                          ...(command ? { command } : {}),
                          origin: 'review',
                          speakerRuntime: 'antigravity',
                        }
                        reviewActivities.push(activity)
                        emit(activity)
                      },
                    })
                    taskUsage.recordUnknown()
                    for (const activity of reviewActivities) {
                      await appendHistory(
                        activity,
                        `${String(activity.toolName ?? 'ferramenta')}${activity.details ? `: ${String(activity.details)}` : ''}`,
                      )
                    }
                    parecer = turn.text
                  } finally {
                    await adapter.close().catch(() => undefined)
                  }
                } else {
                  const threadId = await codex.startReviewThread(turnAbort.signal)
                  const turn = await codex.runTurn(
                    threadId,
                    implementationReviewPrompt(artifact),
                    event => {
                      if (event.type === 'reasoning') {
                        emit({ type: 'codex_reasoning_delta', delta: event.delta, raw: event.raw })
                      } else if (event.type === 'activity') {
                        emit({
                          type: 'codex_activity',
                          name: event.name,
                          details: toolSummary(event.details),
                          itemId: event.itemId,
                          lifecycle: event.lifecycle,
                        })
                      }
                    },
                    turnAbort.signal,
                    implementationReviewer.modelId,
                    undefined,
                    implementationReviewer.effort ?? requestedCodexEffort,
                  )
                  taskUsage.recordUnknown()
                  parecer = turn.text
                }
              } catch (error) {
                // A review that fails is not an implementation that failed:
                // the code is written either way, and saying so is better than
                // ending the turn as if nobody had been asked.
                const message = error instanceof Error ? error.message : String(error)
                const failed = {
                  type: 'implementation_review',
                  phase: 'failed',
                  ...identity,
                  message,
                }
                emit(failed)
                await appendHistory(failed, `Revisão da implementação falhou: ${message}`)
                return
              }
              const result = { type: 'implementation_review', phase: 'result', ...identity, parecer }
              await appendHistory(result, parecer)
              emit(result)
            }

            async function chooseAndExecuteImplementer(artifact: ImplementationArtifact): Promise<void> {
              const choices = buildImplementerChoices({ catalog, codexModels })
              const response = choices.length
                ? await waitForInteraction(
                    {
                      type: 'interaction',
                      kind: 'implementer_choice',
                      options: choices.map(choice => ({
                        label: choice.label,
                        providerLabel: choice.providerLabel,
                        // Os níveis que o modelo declara, para a interface
                        // oferecer o esforço/thinking ao lado da escolha.
                        ...(choice.supportedEfforts?.length
                          ? { efforts: choice.supportedEfforts }
                          : {}),
                      })),
                    },
                    emit,
                  )
                : undefined
              const chosen = choices.length ? chosenImplementer(choices, response ?? {}) : undefined
              // O nível vale para o modelo escolhido e só para ele: um nível
              // que o modelo não declarou é descartado, nunca adivinhado.
              const chosenEffort = chosen ? chosenImplementerEffort(chosen, response?.effort) : undefined
              if (!choices.length) {
                const unavailable = {
                  type: 'consensus',
                  phase: 'implementation_unavailable',
                  message: 'Nenhum modelo disponível para executar o plano acordado.',
                }
                emit(unavailable)
                await appendHistory(unavailable)
                return
              }
              if (!chosen) {
                // The plan is already in the history: nothing is lost by
                // stopping here, and nothing else spends quota.
                const declined = {
                  type: 'consensus',
                  phase: 'implementation_declined',
                  message: 'Plano acordado e guardado. Nenhum modelo foi escolhido para implementar.',
                }
                emit(declined)
                await appendHistory(declined, String(declined.message))
                return
              }
              if (chosen.runtime === 'codex') {
                await executeWithCodex(chosen.modelId, chosen.label, artifact, chosenEffort)
                return
              }
              if (chosen.runtime === 'kiro') {
                await executeWithKiro(chosen.modelId, chosen.label, artifact)
                return
              }
              if (chosen.runtime === 'antigravity') {
                await executeWithAntigravity(chosen.modelId, chosen.label, artifact)
                return
              }
              const planningSelection = selection
              transferSource = planningSelection
              const implementationSelection: TurnSelection = {
                providerId: chosen.providerId,
                modelId: chosen.modelId,
                label: chosen.label,
                providerLabel: chosen.providerLabel,
              }
              transferSyncedThroughSeq = active.events.at(-1)?.seq ?? currentUserSeq
              targetLeg = legFor(chosen.providerId)
              handoffPrefix = `${buildHandoff({
                events: active.events,
                contextEntries,
                sinceSeq: targetLeg?.syncedThroughSeq ?? 0,
                throughSeq: transferSyncedThroughSeq,
                from: {
                  providerLabel: planningSelection.providerLabel,
                  modelLabel: planningSelection.label,
                },
                to: {
                  providerLabel: implementationSelection.providerLabel,
                  modelLabel: implementationSelection.label,
                },
              })}\n\n`
              previousProviderId = active.record.activeProviderId ?? planningSelection.providerId
              selection = implementationSelection
              turnProfile = claudeProfileFor(providerProfiles, chosen.providerId)
              requestedModel = implementationSelection.modelId
              requestedModelLabel = implementationSelection.label
              switchingProvider = previousProviderId !== chosen.providerId
              transferSettled = !switchingProvider
              legSessionId = targetLeg?.sessionId
              if (switchingProvider) {
                emit({
                  type: 'provider_transfer_pending',
                  from: {
                    providerLabel: planningSelection.providerLabel,
                    modelLabel: planningSelection.label,
                  },
                  to: {
                    providerLabel: implementationSelection.providerLabel,
                    modelLabel: implementationSelection.label,
                  },
                })
              }
              const implementing = {
                type: 'consensus',
                phase: 'implementing',
                providerId: implementationSelection.providerId,
                providerLabel: implementationSelection.providerLabel,
                modelId: implementationSelection.modelId,
                modelLabel: implementationSelection.label,
              }
              emit(implementing)
              await appendHistory(implementing)
              plainRoundLabel = 'implementação'
              // The stage with write tools and the longest loop is the one that
              // has to state its budget, not inherit the generic ceiling.
              const before = writesObserved
              await runClaudeRound(
                `${handoffPrefix}${implementationPrompt(artifact)}`,
                undefined,
                {
                  limits: CONSENSUS_IMPLEMENTATION_LIMITS,
                  // O esforço escolhido junto do implementador, quando o modelo
                  // escolhido declara níveis e o nível veio válido.
                  ...(isEffortLevel(chosenEffort) ? { effort: chosenEffort } : {}),
                },
              )
              await announceEmptyImplementation(before)
              if (chosen.providerId === 'claude-code') await runPostImplementationProof(before, artifact)
              await reviewImplementation(before, artifact)
            }
            const turnRequest: TurnRequest = {
              rawPrompt,
              prompt,
              mode,
              permissionMode: requestedPermissionMode,
              instructions: instructionTexts,
              skills: selectedSkills,
              attachments,
              selection,
              leader,
              ...(kiroOpens && mode === 'chat' && kiroBrainSelection
                ? {
                    kiroBrain: {
                      runtime: 'kiro' as const,
                      providerId: 'kiro',
                      seat: 0,
                      modelId: kiroBrainSelection.modelId,
                      access: 'repo-write' as const,
                      label: kiroBrainSelection.label,
                  },
                }
                : {}),
              ...(antigravityOpens && mode === 'chat' && antigravityBrainSelection
                ? {
                    antigravityBrain: {
                      runtime: 'antigravity' as const,
                      providerId: 'antigravity',
                      seat: 0,
                      modelId: antigravityBrainSelection.modelId,
                      access: 'opinion' as const,
                      label: antigravityBrainSelection.label,
                    },
                  }
                : {}),
              ...(requestedEffort ? { requestedEffort } : {}),
              ...(requestedCodexEffort ? { requestedCodexEffort } : {}),
              ...(selectedCodexModel ? { selectedCodexModel } : {}),
              ...(effectiveCodexModel ? { effectiveCodexModel } : {}),
              codexAvailable: codexStatus.available,
              codexStatus: codexStatus.status,
              ...(codexStatus.error ? { codexError: codexStatus.error } : {}),
              slashCommand: isSlashCommand(rawPrompt),
              handoffPrefix: consensusContextPrefix,
              participants: respondents,
              ...(fallback ? { fallback } : {}),
              reviewers,
              ...(implementationReviewer ? { implementationReviewer } : {}),
              groundPlanProof,
              session: {
                conversation: active,
                currentUserSeq,
                transferSyncedThroughSeq,
                legCursor,
                ...(targetLeg ? { targetLeg } : {}),
                ...(previousProviderId ? { previousProviderId } : {}),
              },
            }
            const turnPorts: TurnPorts = {
              stream: { emit },
              persistence: {
                appendEvents,
                appendHistory,
                writeContext,
                saveLeg,
                saveConversation: record => store.saveConversation(record),
                commitTransfer: commit => store.commitTransfer(commit),
              },
              elicitation: { request: event => waitForInteraction(event, emit) },
              claude: {
                  runRound: (roundPrompt, policy, overrides, onToolUse) => runClaudeRound(
                    roundPrompt,
                    policy,
                    {
                      ...(overrides?.providerId ? { providerId: overrides.providerId } : {}),
                      ...(overrides?.providerId && overrides.providerId !== 'claude-code'
                        ? { profile: claudeProfileFor(providerProfiles, overrides.providerId) }
                        : {}),
                    ...(overrides?.modelId ? { modelId: overrides.modelId } : {}),
                    ...(overrides?.limits ? { limits: overrides.limits } : {}),
                    ...(overrides?.effort ? { effort: overrides.effort } : {}),
                    ...(overrides?.sessionKey ? { sessionKey: overrides.sessionKey } : {}),
                  },
                  onToolUse,
                ),
              },
              codex,
              kiro: {
                run: ({ participant, text, attachments: kiroAttachments }) => runKiroParticipant({
                  participant,
                  prompt: text,
                  mode: 'chat',
                  origin: 'brain',
                  ...(kiroAttachments?.length ? { attachments: kiroAttachments } : {}),
                }),
              },
              antigravity: {
                run: ({ participant, text, attachments: antigravityAttachments }) => runAntigravityParticipant({
                  participant,
                  prompt: text,
                  mode: 'chat',
                  origin: 'brain',
                  ...(antigravityAttachments?.length ? { attachments: antigravityAttachments } : {}),
                }),
              },
              consult: {
                // Chat com agentes: uma consulta por participante, sem rodadas
                // de debate nem marcadores de consenso. O participante Claude
                // usa a mesma runClaudeRound (emite e persiste com o modelo
                // dele); o Codex ganha um fio próprio e persistente por conversa.
                run: async ({ participant, text, previousAnswers = [], attachments: consultAttachments }) => {
                  const peerContext = peerPositionsBlock(
                    previousAnswers,
                    'PERSPECTIVAS DOS OUTROS AGENTES NESTA CONVERSA:',
                    'Considere as perspectivas acima; complemente, concorde ou discorde com razão específica — não repita.',
                  )
                  const participantText = peerContext ? `${text}\n\n${peerContext}` : text
                  if (participant.runtime === 'claude') {
                    const consultationPolicy = {
                      ...((participant.access ?? 'repo') === 'repo'
                        ? CHAT_CONSULTATION_REPO_POLICY
                        : CHAT_CONSULTATION_OPINION_POLICY),
                      sessionKey: `consulta-${participant.seat ?? participant.label}-${participant.providerId ?? ''}-${participant.modelId ?? ''}`,
                    }
                    const response = await runClaudeRound(
                      participantText,
                      consultationPolicy,
                      {
                        ...(participant.providerId === 'claude-code'
                          ? { providerId: 'claude-code' as const }
                          : participant.providerId
                            ? { providerId: participant.providerId as ProviderId, profile: claudeProfileFor(providerProfiles, participant.providerId as ProviderId) }
                            : {}),
                        ...(participant.modelId ? { modelId: participant.modelId } : {}),
                        ...(isEffortLevel(participant.effort) ? { effort: participant.effort } : {}),
                        speakerLabel: participant.label,
                      },
                    )
                    return { text: response }
                  }
                  if (participant.runtime === 'kiro') {
                    const turn = await runKiroParticipant({
                      participant,
                      prompt: participantText,
                      mode: 'chat',
                      ...(consultAttachments?.length ? { attachments: consultAttachments } : {}),
                    })
                    return { text: turn.text }
                  }
                  if (participant.runtime === 'antigravity') {
                    const turn = await runAntigravityParticipant({
                      participant,
                      prompt: participantText,
                      mode: 'chat',
                      ...(consultAttachments?.length ? { attachments: consultAttachments } : {}),
                    })
                    return { text: turn.text }
                  }
                  const spokenModel = participant.modelId ?? effectiveCodexModel ?? 'Codex'
                  const consultStatus = (
                    state: 'running' | 'done',
                    extra: Record<string, unknown> = {},
                  ): void => {
                    emit({
                      type: 'participant_status',
                      label: participant.label,
                      runtime: 'codex',
                      access: participant.access ?? 'repo',
                      ...(participant.seat !== undefined ? { seat: participant.seat } : {}),
                      ...(participant.modelId ? { modelId: participant.modelId } : {}),
                      ...(participant.effort ? { effort: participant.effort } : {}),
                      round: 1,
                      state,
                      evidence: 0,
                      tokens: null,
                      ...extra,
                    })
                  }
                  consultStatus('running')
                  let reasoning = ''
                  let rawReasoning = ''
                  const participantKey = `${participant.seat ?? participant.label}|${participant.providerId ?? ''}|${participant.modelId ?? ''}`
                  const savedThread = await readCodexConsultThread(
                    translationCache,
                    active.record.conversationId,
                    participantKey,
                  )
                  const threadId = await codex.startOrResumeThread(
                    savedThread,
                    turnAbort.signal,
                    DEFAULT_CODEX_CHAT_INSTRUCTIONS,
                  )
                  await writeCodexConsultThread(
                    translationCache,
                    active.record.conversationId,
                    participantKey,
                    threadId,
                  )
                  const turn = await codex.runTurn(
                    threadId,
                    participantText,
                    (event: CodexStreamEvent) => {
                      if (event.type === 'message_delta') {
                        emit({
                          type: 'claude_delta',
                          delta: event.delta,
                          origin: 'participant',
                          speakerLabel: participant.label,
                          speakerRuntime: 'codex',
                        })
                      } else if (event.type === 'reasoning') {
                        if (event.raw) rawReasoning += event.delta
                        else reasoning += event.delta
                        emit({ type: 'codex_reasoning_delta', delta: event.delta, raw: event.raw })
                      } else if (event.type === 'activity') {
                        emit({
                          type: 'codex_activity',
                          name: event.name,
                          details: toolSummary(event.details),
                          itemId: event.itemId,
                          lifecycle: event.lifecycle,
                        })
                      } else if (event.type === 'warning') {
                        emit({ type: 'codex_warning', message: event.message })
                      }
                    },
                    turnAbort.signal,
                    participant.modelId,
                    undefined,
                    participant.effort,
                    attachments.length
                      ? attachments.map(att => ({ name: att.name, mediaType: att.mediaType, data: att.data }))
                      : undefined,
                  )
                  taskUsage.recordUnknown()
                  if (reasoning || rawReasoning) {
                    emit({
                      type: 'codex_reasoning_complete',
                      text: reasoning,
                      rawText: rawReasoning,
                      model: spokenModel,
                    })
                  }
                  const shown = extractConsensus(turn.text).text
                  if (shown) {
                    const message = {
                      type: 'codex_message',
                      text: shown,
                      html: markdown.render(shown),
                      timestamp: Date.now(),
                      model: spokenModel,
                      origin: 'participant' as const,
                      speakerLabel: participant.label,
                      speakerRuntime: 'codex' as const,
                    }
                    emit(message)
                    await appendHistory(message, shown)
                  }
                  consultStatus('done')
                  return { text: turn.text }
                },
              },
              debate: {
                run: async input => {
                  claudePosition = input.claudePosition
                  const result = await runDebateCycle(
                    input.reviewContext,
                    input.runProof,
                    input.initialEvidence,
                    input.planningFeedback,
                    input.onContextEntries,
                  )
                  if (settledArtifact) input.onArtifact(settledArtifact)
                  return result
                },
              },
              proof: {
                run: proof => executePlanProof(proof, { cwd: config.cwd, signal: turnAbort.signal }),
              },
              implementation: {
                execute: async ({ artifact }) => {
                  await chooseAndExecuteImplementer(artifact)
                  return { changed: writesObserved > 0 }
                },
              },
              review: {
                run: async ({ artifact }) => {
                  settledArtifact = artifact
                  const results = await runReviewers()
                  return results.map(({ index: _index, ...review }) => review)
                },
              },
              transfer: {
                buildHandoff,
                notice: transferNoticeText,
                commit: commit => store.commitTransfer(commit),
              },
              usage: {
                record: round => turnRounds.push(round),
                report: async () => {
                  await reportTurnUsage()
                  return undefined
                },
              },
              attachments: { prompt: promptWithAttachments },
              cache: {
                readCodexThread: session => readCodexThreadMapping(translationCache, session),
                writeCodexThread: (session, thread) => writeCodexThreadMapping(translationCache, session, thread),
                clearCodexThread: session => clearCodexThreadMapping(translationCache, session),
              },
              abort: { signal: turnAbort.signal },
            }
            const turnResult = await runTurn(turnRequest, turnPorts)
            if (turnResult.outcome === 'failure') {
              // Opt-in capture diagnostic keeps its typed terminal: the catch
              // below reports the capture status instead of provider_failure.
              if (turnResult.diagnosticCapture) {
                throw new AntigravityIncompleteCaptureDiagnostic(turnResult.diagnosticCapture.captureId)
              }
              throw new Error(turnResult.message)
            }
            if (turnResult.outcome === 'cancelled') {
              throw new Error(turnResult.message ?? 'Turn cancelado.')
            }
          }
          if (transferSettled) {
            const settled = legFor(selection.providerId)
            // Only a session that exists and absorbed the turn may claim to
            // know it. A turn made entirely of ephemeral rounds leaves the
            // cursor where it was, so the next turn transfers the span again
            // instead of assuming a session that was never created knows it.
            const cursor =
              legSessionId && legAbsorbedTurn
                ? (active.events.at(-1)?.seq ?? currentUserSeq)
                : (settled?.syncedThroughSeq ?? 0)
            await saveLeg({
              providerId: selection.providerId,
              ...(selection.modelId ? { modelId: selection.modelId } : {}),
              ...(legSessionId ? { sessionId: legSessionId } : {}),
              createdAt: settled?.createdAt ?? Date.now(),
              lastUsedAt: Date.now(),
              syncedThroughSeq: cursor,
            })
            await store.saveConversation({
              ...active.record,
              activeProviderId: selection.providerId,
              ...(selection.modelId ? { activeModelId: selection.modelId } : {}),
              updatedAt: Date.now(),
            })
            active.record = {
              ...active.record,
              activeProviderId: selection.providerId,
              ...(selection.modelId ? { activeModelId: selection.modelId } : {}),
              updatedAt: Date.now(),
            }
          }
          await finalizeTaskTelemetry()
          emit({
            type: 'done',
            sessionId,
            conversationId: active.record.conversationId,
            providerId: active.record.activeProviderId,
            modelId: active.record.activeModelId,
            permissionMode: activePermissionMode,
          })
        } catch (error) {
          // The conversation survives: the error becomes a persisted event so it
          // is still there after a reload, sanitised of hosts and credentials.
          if (error instanceof AntigravityIncompleteCaptureDiagnostic) {
            // Opt-in capture mode: report the diagnostic terminal instead of a
            // provider failure. The capture JSON on disk is the real evidence;
            // the preserved session is closed by its TTL or by shutdown.
            taskOutcome = 'failure'
            const diagnostic: StreamEvent = { type: 'status', text: error.message }
            emit(diagnostic)
            await appendHistory(diagnostic, error.message).catch(() => undefined)
            await finalizeTaskTelemetry()
            emit({
              type: 'done',
              sessionId,
              conversationId: active.record.conversationId,
              providerId: active.record.activeProviderId,
              modelId: active.record.activeModelId,
              permissionMode: activePermissionMode,
            })
            return
          }
          taskOutcome = turnAbort.signal.aborted ? 'cancelled' : 'failure'
          const text = redactSecrets(error instanceof Error ? error.message : String(error))
          if (compactFailedBeyondContextLimit(rawPrompt, text)) {
            // The provider rejected the transcript before Claude Code could
            // summarize it. Retrying the same technical session can never
            // succeed, so rotate only that projection. The durable logical
            // conversation remains intact and the next turn receives its
            // bounded, redacted handoff instead of the oversized transcript.
            const stale = legFor(selection.providerId)
            await saveLeg({
              providerId: selection.providerId,
              ...(selection.modelId ? { modelId: selection.modelId } : {}),
              createdAt: stale?.createdAt ?? Date.now(),
              lastUsedAt: Date.now(),
              syncedThroughSeq: 0,
            })
            if (selection.providerId === 'primary') sessionId = undefined
            const recovery = {
              type: 'compaction',
              phase: 'recovered',
              message:
                'A sessão técnica excedeu o limite do modelo. Ela foi renovada; a próxima mensagem continuará com um contexto reduzido.',
            }
            emit(recovery)
            await appendHistory(recovery, recovery.message).catch(() => undefined)
            await finalizeTaskTelemetry()
            emit({
              type: 'done',
              sessionId,
              conversationId: active.record.conversationId,
              providerId: active.record.activeProviderId,
              modelId: active.record.activeModelId,
              permissionMode: activePermissionMode,
            })
          } else {
            const implementerReady =
              providerState.profiles.find(profile => profile.id === 'implementer')?.ready === true
            const blamed = failingRound ?? {
              providerId: selection.providerId,
              modelId: selection.modelId,
            }
            const failure = {
              type: 'provider_failure',
              providerId: blamed.providerId,
              modelId: blamed.modelId,
              category: lastFailure?.category,
              message: text,
              canContinueWithImplementer: blamed.providerId === 'primary' && implementerReady,
            }
            emit({ type: 'error', message: text })
            emit(failure)
            await appendHistory({ type: 'error', message: text }).catch(() => undefined)
            await appendHistory(failure, text).catch(() => undefined)
            if (switchingProvider && !transferSettled) {
              // Nothing reached the model: the leg, the cursor and the active
              // provider stay exactly where they were.
              const aborted = { type: 'provider_transfer_failed', to: selection.label, message: text }
              emit(aborted)
              await appendHistory(aborted, `Transferência não concluída: ${text}`).catch(() => undefined)
            }
          }
        } finally {
          await reportClaudeCliTelemetry()
          await reportTurnUsage()
          await finalizeTaskTelemetry()
          if (activeInteractionTelemetry?.turnId === turnId) {
            for (const [interactionId, interaction] of pending) {
              if (interaction.telemetry !== activeInteractionTelemetry) continue
              pending.delete(interactionId)
              activeInteractionTelemetry.expired += 1
              interaction.resolve({ choice: 'deny' })
            }
            emit({
              type: 'interaction_telemetry',
              turnId,
              emitted: activeInteractionTelemetry.emitted,
              resolved: activeInteractionTelemetry.resolved,
              expired: activeInteractionTelemetry.expired,
            })
            activeInteractionTelemetry = undefined
          }
          translator.setFailureHandler()
          await Promise.all([...claudeCliAdapters.values()].map(adapter => adapter.close().catch(() => undefined)))
          busy = false
          activeAbort = undefined
          activeQuery = undefined
          response.end()
        }
        return
      }

      sendJson(response, 404, { error: 'Not found' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!response.headersSent) sendJson(response, 500, { error: message })
      else response.end(`${JSON.stringify({ type: 'error', message })}\n`)
      busy = false
    }
  })

  let closeResourcesPromise: Promise<void> | undefined
  const closeResources = (): Promise<void> => {
    if (closeResourcesPromise) return closeResourcesPromise
    providerAbort.abort()
    activeAbort?.abort()
    activeQuery?.close()
    store.close()
    preferencesStore.close()
    impeccableAbort?.abort()
    codeGraphAbort?.abort()
    closeResourcesPromise = Promise.all([
      Promise.resolve().then(() => codex.close()).catch(() => undefined),
      ...[...kiroAdapters.values()].map(adapter => adapter.close().catch(() => undefined)),
      ...[...antigravityAdapters.values()].map(adapter => adapter.close().catch(() => undefined)),
      ...[...capturedIncompleteSessions.values()].map(entry => {
        clearTimeout(entry.timer)
        capturedIncompleteSessions.delete(entry.capture.captureId)
        return entry.adapter.close().catch(() => undefined)
      }),
      ...[...claudeCodeAdapters.values()].map(adapter => adapter.close().catch(() => undefined)),
      Promise.resolve(translationCache.close?.()).catch(() => undefined),
    ]).then(() => undefined)
    return closeResourcesPromise
  }

  server.on('close', () => {
    void closeResources()
  })
  const webServer = server as WebServer
  let gracefulClosePromise: Promise<void> | undefined
  webServer.closeGracefully = () => {
    if (gracefulClosePromise) return gracefulClosePromise
    gracefulClosePromise = (server.listening
      ? new Promise<void>((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve())
        })
      : Promise.resolve()
    ).then(() => closeResources())
    return gracefulClosePromise
  }
  return webServer
}
