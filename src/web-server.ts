import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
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
  CodexAppServer,
  DEFAULT_CODEX_CHAT_INSTRUCTIONS,
  extractConsensus,
  type CodexImplementationPolicy,
  type CodexModelInfo,
  type CodexServerRequest,
  type CodexServerRequestHandler,
  type CodexStreamEvent,
  type CodexTurnResult,
} from './codex-app-server.js'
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
  buildProviderModelCatalog,
  chosenImplementer,
  chosenImplementerEffort,
  implementerChoices,
  localModelsPath,
  publishPrimaryModels,
  readLocalModels,
  resolveProviderModelSelection,
  validateLocalModelInput,
  writeLocalModels,
  type LocalModelEntry,
  type ProviderId,
  type ProviderModelCatalog,
} from './role-models.js'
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
  parseInstructions,
  parseParticipants,
  parseReviewers,
  permissionPresentation,
  permissionRules,
  promptWithAttachments,
  readClaudeConsultSession,
  readCodexConsultThread,
  readCodexThreadMapping,
  readPersistedSessionHistory,
  requestedCodexModel,
  sessionHistoryBlocks,
  sessionMessageText,
  codexChangedPaths,
  toolSummary,
  visibleResultFallback,
  planProofOf,
  PLAN_PROOF_MARKER,
  webPermissionMode,
  writeClaudeConsultSession,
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

/** The part of CodexAppServer the web server actually depends on. */
export type CodexClient = {
  probe(signal?: AbortSignal): Promise<{ available: boolean; error?: string }>
  listModels(signal?: AbortSignal): Promise<CodexModelInfo[]>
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
  /** A separate, writable thread for implementing an agreed plan. */
  startImplementationThread(signal?: AbortSignal): Promise<string>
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
  close(): void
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
      // File changes are accepted in the handler below; commands still ask.
      return { approvalPolicy: 'on-request', sandboxPolicy: { type: 'workspace-write', networkAccess: true } }
    case 'auto':
      return { approvalPolicy: 'never', sandboxPolicy: { type: 'workspace-write', networkAccess: true } }
    case 'default':
      return { approvalPolicy: 'on-request', sandboxPolicy: { type: 'workspace-write', networkAccess: true } }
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

export type ImpeccableService = {
  detect(cwd: string): Promise<ImpeccableStatus>
  install(cwd: string, options: ImpeccableInstallOptions): Promise<void>
}

export type CodeGraphService = {
  inspect(cwd: string): Promise<CodeGraphSnapshot>
  update(cwd: string, options: UpdateCodeGraphOptions): Promise<void>
}

type WebConfig = {
  cwd: string
  model?: string
  translationCacheUrl?: string
  translate: boolean
  // Seams for tests: all default to the real Codex and Claude integrations.
  createCodex?: (cwd: string) => CodexClient
  translateFetch?: FetchLike
  fetchClaudeCatalog?: () => Promise<ClaudeCatalog>
  resolvePermissionMode?: () => Promise<PermissionMode>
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
  readImplementerModels?: () => Promise<{ entries: LocalModelEntry[]; issue?: 'invalid-models-file' }>
  writeImplementerModels?: (entries: LocalModelEntry[]) => Promise<void>
  createQuery?: typeof query
}

type PendingInteraction = {
  resolve: (value: InteractionResponse) => void
}

type StreamEvent = Record<string, unknown> & { type: string }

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

export function transferNoticeText(from: TurnSelection, to: TurnSelection): string {
  return (
    `Execução transferida: ${from.providerLabel} / ${from.label} → ` +
    `${to.providerLabel} / ${to.label}. O histórico e a conversa continuam os mesmos. ` +
    'Permissões concedidas apenas "nesta sessão" não acompanham a transferência.'
  )
}

export function createWebServer(config: WebConfig) {
  const pending = new Map<string, PendingInteraction>()
  const translationCache = createTranslationCache(config.translationCacheUrl)
  const providerProfiles = config.providerProfiles ?? defaultClaudeProviderProfiles()
  let providerStatusesPromise: ReturnType<typeof validateClaudeProviderProfiles> | undefined
  const loadProviderStatuses = () =>
    (providerStatusesPromise ??=
      config.validateProviderProfiles?.() ?? validateClaudeProviderProfiles(providerProfiles))
  const requirePrimaryProfile = async () => {
    const statuses = await loadProviderStatuses()
    assertProviderProfileReady(statuses.primary)
  }
  const codex = config.createCodex?.(config.cwd) ?? new CodexAppServer(config.cwd)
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
    })
    .catch(error => {
      codexState = {
        status: 'unavailable',
        available: false,
        error: error instanceof Error ? error.message : String(error),
        models: [],
      }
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

  /** The conversation exists before any technical session does. */
  const ensureConversation = async (): Promise<ConversationState> => {
    if (conversation) return conversation
    const record = newConversationRecord(randomUUID(), Date.now())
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
    const sessions = await listSessions({
      dir: config.cwd,
      limit: 500,
      includeProgrammatic: true,
    })
    if (!sessions.some(session => session.sessionId === legacySessionId)) return undefined

    let history = await readPersistedSessionHistory(translationCache, legacySessionId)
    if (!history) {
      history = []
      try {
        const transcript = await getSessionMessages(legacySessionId, { dir: config.cwd })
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

  const waitForInteraction = (event: StreamEvent, emit: (event: StreamEvent) => void) => {
    const id = randomUUID()
    emit({ ...event, id })
    return new Promise<InteractionResponse>(resolve => pending.set(id, { resolve }))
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
          codex: codexState,
          conversationId: conversation?.record.conversationId,
          activeProviderId: conversation?.record.activeProviderId,
          activeModelId: conversation?.record.activeModelId,
          providerCatalog,
        })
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
        const sdkSessions = await listSessions({
          dir: config.cwd,
          limit: 500,
          includeProgrammatic: true,
        })
        const byId = new Map(sdkSessions.map(session => [session.sessionId, session]))
        const linked = new Set(
          conversations.flatMap(entry => (entry.primarySessionId ? [entry.primarySessionId] : [])),
        )
        const sessions = [
          ...conversations.map(entry => {
            const enriched = entry.primarySessionId ? byId.get(entry.primarySessionId) : undefined
            return {
              conversationId: entry.conversationId,
              sessionId: entry.primarySessionId ?? entry.conversationId,
              summary: enriched?.summary ?? entry.title ?? 'Conversa do ClaudeBR',
              lastModified: enriched?.lastModified ?? entry.updatedAt,
              gitBranch: enriched?.gitBranch,
              cwd: enriched?.cwd,
              activeProviderId: entry.activeProviderId,
              activeModelId: entry.activeModelId,
              legacy: false,
            }
          }),
          ...sdkSessions
            .filter(session => !linked.has(session.sessionId))
            .slice(0, 50)
            .map(session => ({
              conversationId: session.sessionId,
              sessionId: session.sessionId,
              summary: session.summary,
              lastModified: session.lastModified,
              gitBranch: session.gitBranch,
              cwd: session.cwd,
              legacy: true,
            })),
        ]
        sendJson(response, 200, {
          sessions,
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
        interaction.resolve(body)
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/cancel') {
        activeAbort?.abort()
        for (const interaction of pending.values()) interaction.resolve({ choice: 'deny' })
        pending.clear()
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
        const translator = new Translator(config.translateFetch ?? fetch, config.translate)
        let translationWarning: string | undefined
        translator.setFailureHandler(failure => {
          translationWarning = failure.message
        })
        const task = await translateUserInput(translator, promptToTranslate)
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
        let selectedCodexModel: string | undefined
        try {
          selectedCodexModel = codexOpens
            ? requestedCodexModel(rawModelId, codexModels)
            : requestedCodexModel(body.codexModel, codexModels)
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
        try {
          if (codexOpens || (rawProviderId === 'primary' && !rawModelId)) {
            // The Codex opening still needs a Claude leg: it is the side that
            // answers, and it falls to the profile default rather than to a
            // model the user never picked for that role.
            selection = {
              providerId: 'primary',
              ...(config.model ? { modelId: config.model } : {}),
              label: config.model ?? 'Padrão do settings.json',
              providerLabel: providerProfiles.primary.label,
            }
          } else {
            const option = resolveProviderModelSelection(catalog, {
              providerId: rawProviderId,
              modelId: rawModelId,
            })
            selection = {
              providerId: option.providerId,
              modelId: option.modelId,
              label: option.label,
              providerLabel: providerProfiles[option.providerId].label,
            }
          }
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        let turnProfile = providerProfiles[selection.providerId]
        try {
          const statuses = await loadProviderStatuses()
          assertProviderProfileReady(statuses[selection.providerId])
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : String(error) })
          return
        }

        // Optional reviewers (0–2), chosen from the combined Claude/OmniRoute
        // catalog. They only run after consensus, and only when the user
        // actually picked a model: an empty list means no review at all.
        const leader: 'claude' | 'codex' = codexOpens ? 'codex' : 'claude'
        const brainRuntime: 'claude' | 'codex' =
          !isSlashCommand(rawPrompt) && codexOpens && codexState.available
            ? 'codex'
            : 'claude'
        let fallback: DebateParticipant | undefined
        try {
          const parsed = parseFallback(body.fallback)
          if (parsed) {
            const fallbackRuntime = parsed.providerId === 'codex' ? 'codex' : 'claude'
            if (fallbackRuntime !== brainRuntime) {
              throw new Error('O fallback precisa usar o mesmo runtime do cérebro.')
            }
            if (fallbackRuntime === 'codex') {
              const model = requestedCodexModel(parsed.modelId, codexModels)
              if (!model) throw new Error('Modelo de fallback do Codex inválido.')
              if (parsed.effort && !CODEX_EFFORTS.has(parsed.effort)) {
                throw new Error('Esforço de fallback do Codex inválido.')
              }
              fallback = {
                runtime: 'codex',
                providerId: 'codex',
                seat: 0,
                modelId: model,
                ...(parsed.effort ? { effort: parsed.effort } : {}),
                access: 'repo',
                label: codexModels.find(entry => entry.id === model)?.displayName ?? model,
              }
            } else {
              const option = resolveProviderModelSelection(catalog, parsed)
              if (parsed.effort && !isEffortLevel(parsed.effort)) {
                throw new Error('Esforço de fallback Claude inválido.')
              }
              fallback = {
                runtime: 'claude',
                providerId: option.providerId,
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
              const model = requestedCodexModel(parsed.modelId, codexModels)
              respondents.push({
                runtime: 'codex',
                providerId: 'codex',
                seat,
                ...(model ? { modelId: model } : {}),
                ...(parsed.effort && CODEX_EFFORTS.has(parsed.effort)
                  ? { effort: parsed.effort }
                  : {}),
                access: parsed.access,
                label: codexModels.find(entry => entry.id === model)?.displayName ?? 'Codex',
              })
              continue
            }
            const option = resolveProviderModelSelection(catalog, parsed)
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
            const option = resolveProviderModelSelection(catalog, parsed)
            reviewers.push({
              providerId: option.providerId,
              modelId: option.modelId,
              label: option.label,
              providerLabel: providerProfiles[option.providerId].label,
            })
          }
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        // Who reviews the implementation once it exists, as opposed to the
        // reviewers above, who review the plan before it does. A Codex model:
        // it is the runtime that reaches the working tree read-only, so it can
        // run `git diff` and the plan's own proof. Absent means no review.
        let implementationReviewer: { modelId: string; label: string; effort?: string } | undefined
        try {
          const reviewerModel = requestedCodexModel(body.implementationReviewer, codexModels)
          if (reviewerModel) {
            implementationReviewer = {
              modelId: reviewerModel,
              label: codexModels.find(entry => entry.id === reviewerModel)?.displayName ?? reviewerModel,
            }
            // O nível do revisor só é aceito se o modelo escolhido o declarar:
            // um seletor que ofereceu outro modelo não pode ditar o nível aqui.
            const reviewerEfforts =
              codexModels.find(entry => entry.id === reviewerModel)?.supportedEfforts ?? []
            const requestedReviewerEffort = body.implementationReviewerEffort
            if (typeof requestedReviewerEffort === 'string' && reviewerEfforts.includes(requestedReviewerEffort)) {
              implementationReviewer.effort = requestedReviewerEffort
            }
          }
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        try {
          const statuses = await loadProviderStatuses()
          for (const reviewer of reviewers) {
            assertProviderProfileReady(statuses[reviewer.providerId])
          }
        } catch (error) {
          sendJson(response, 409, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        try {
          const statuses = await loadProviderStatuses()
          for (const respondent of respondents) {
            if (respondent.runtime === 'claude') {
              assertProviderProfileReady(statuses[respondent.providerId as ProviderId])
            }
          }
          if (fallback?.runtime === 'claude') {
            assertProviderProfileReady(statuses[fallback.providerId as ProviderId])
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
          connection: 'keep-alive',
        })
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
        const translator = new Translator(config.translateFetch ?? fetch, config.translate)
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
        let requestedModel = selection.modelId
        let requestedModelLabel = selection.label

        const promptToTranslate = rawPrompt || 'Analise os arquivos anexados.'
        const prompt = await translateUserInput(translator, promptToTranslate)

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
              providerLabel: providerProfiles[previousProviderId].label,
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
                providerLabel: providerProfiles[previousProviderId].label,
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
        let failingRound: { providerId: ProviderId; modelId?: string } | undefined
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
          const runClaudeRound = async (
            roundPrompt: string | AsyncIterable<SDKUserMessage>,
            roundPolicy?: ClaudeConsensusPolicy,
            roundOverrides?: {
              profile?: ClaudeProviderProfile
              modelId?: string
              limits?: RoundLimits
              effort?: EffortLevel
              speakerLabel?: string
            },
            onToolUse?: ConsensusToolObserver,
          ): Promise<string> => {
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
                      systemPrompt: roundPolicy?.systemPrompt ?? '',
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
          // The user can pick who opens the debate: Claude (today, with its
          // read-only preparation) or Codex, whose first turn produces the
          // opening position and whose thread is never made writable.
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
            const defaultBrain: DebateParticipant = codexLeads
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
                      ...(overrides?.providerId
                        ? { profile: providerProfiles[overrides.providerId as ProviderId] }
                        : {}),
                      ...(overrides?.modelId ? { modelId: overrides.modelId } : {}),
                      ...(isEffortLevel(overrides?.effort) ? { effort: overrides.effort } : {}),
                    },
                    onToolUse,
                  ),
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
                  { profile: providerProfiles[reviewer.providerId], modelId: reviewer.modelId },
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
              const implementationThreadId = await codex.startImplementationThread(turnAbort.signal)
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
                // acceptEdits accepts file changes without asking, but commands
                // and anything else still go through the normal permission card.
                if (
                  activePermissionMode === 'acceptEdits' &&
                  (method === 'item/fileChange/requestApproval' || method === 'applyPatchApproval')
                ) {
                  return { decision: 'approve' }
                }
                const reply = await waitForInteraction(
                  {
                    type: 'interaction',
                    kind: 'permission',
                    toolName: method,
                    details: params,
                    diff: undefined,
                    canSession: false,
                    canPersist: false,
                  },
                  emit,
                )
                return reply.choice === 'deny' ? { decision: 'decline' } : { decision: 'approve' }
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
             * The last stage, and the only one that judges a fact instead of a
             * proposal. Optional: it runs when the user picked a Codex model
             * for it, and only when the implementation actually changed
             * something — nothing on disk is nothing to review, and a review
             * costs a turn.
             *
             * Read-only by construction (`startReviewThread`), so it reports
             * rather than repairs. What to do with the parecer is the user's.
             */
            async function reviewImplementation(
              before: number,
              artifact: ImplementationArtifact,
            ): Promise<void> {
              if (!implementationReviewer) return
              if (writesObserved <= before) return
              const identity = {
                modelId: implementationReviewer.modelId,
                modelLabel: implementationReviewer.label,
              }
              const reviewStartEvent = { type: 'implementation_review', phase: 'started', ...identity }
              emit(reviewStartEvent)
              await appendHistory(reviewStartEvent).catch(() => undefined)
              let parecer: string
              try {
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

            async function executeWithClaude(artifact: ImplementationArtifact): Promise<void> {
              const choices = implementerChoices({ catalog, codexModels })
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
              turnProfile = providerProfiles[chosen.providerId]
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
                    ...(overrides?.providerId
                      ? { profile: providerProfiles[overrides.providerId] }
                      : {}),
                    ...(overrides?.modelId ? { modelId: overrides.modelId } : {}),
                    ...(overrides?.limits ? { limits: overrides.limits } : {}),
                    ...(overrides?.effort ? { effort: overrides.effort } : {}),
                  },
                  onToolUse,
                ),
              },
              codex,
              consult: {
                // Chat com agentes: uma consulta por participante, sem rodadas
                // de debate nem marcadores de consenso. O participante Claude
                // usa a mesma runClaudeRound (emite e persiste com o modelo
                // dele); o Codex ganha um fio próprio e persistente por conversa.
                run: async ({ participant, text }) => {
                  if (participant.runtime === 'claude') {
                    await runClaudeRound(
                      text,
                      (participant.access ?? 'repo') === 'repo'
                        ? CHAT_CONSULTATION_REPO_POLICY
                        : CHAT_CONSULTATION_OPINION_POLICY,
                      {
                        ...(participant.providerId
                          ? { profile: providerProfiles[participant.providerId as ProviderId] }
                          : {}),
                        ...(participant.modelId ? { modelId: participant.modelId } : {}),
                        ...(isEffortLevel(participant.effort) ? { effort: participant.effort } : {}),
                        speakerLabel: participant.label,
                      },
                    )
                    return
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
                    text,
                    (event: CodexStreamEvent) => {
                      if (event.type === 'reasoning') {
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
                  await executeWithClaude(artifact)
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
            if (turnResult.outcome === 'failure') throw new Error(turnResult.message)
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
          await reportTurnUsage()
          await finalizeTaskTelemetry()
          translator.setFailureHandler()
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

  server.on('close', () => {
    providerAbort.abort()
    store.close()
    impeccableAbort?.abort()
    codeGraphAbort?.abort()
    codex.close()
    void translationCache.close?.()
  })
  return server
}
