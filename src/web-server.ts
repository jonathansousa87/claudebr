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
} from './translator.js'
import { createTranslationCache, type TranslationCache } from './translation-cache.js'
import {
  CodexAppServer,
  extractConsensus,
  type CodexModelInfo,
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
  htmlToText,
  migrateLegacyConversation,
  newConversationRecord,
  redactSecrets,
  toolResultSummary,
  type ConversationState,
  type TechnicalLeg,
  type WorkflowEvent,
  type WorkflowEventInput,
  type WorkflowSessionStore,
} from './workflow-sessions.js'
import {
  askUserQuestionPermissionHook,
  cancelledQuestionResult,
  codexElicitationResult,
  consensusPreparationPrompt,
  editPreview,
  parseAttachments,
  permissionPresentation,
  permissionRules,
  promptWithAttachments,
  readCodexThreadMapping,
  readPersistedSessionHistory,
  requestedCodexModel,
  sessionHistoryBlocks,
  sessionMessageText,
  toolSummary,
  visibleResultFallback,
  webPermissionMode,
  writeCodexThreadMapping,
  writePersistedSessionHistory,
  type FileAttachment,
  type InteractionResponse,
  type PersistedSessionHistory,
} from './web-protocol.js'
import {
  CONSENSUS_PREPARATION_POLICY,
  runConsensusDebate,
  type ClaudeConsensusPolicy,
  type ConsensusDebate,
} from './consensus-debate.js'

export { runConsensusDebate } from './consensus-debate.js'
export type { ConsensusDebate } from './consensus-debate.js'

export {
  askUserQuestionPermissionHook,
  cancelledQuestionResult,
  codexElicitationResult,
  consensusPreparationPrompt,
  editPreview,
  parseAttachments,
  parseImageAttachments,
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
  PersistedSessionHistory,
  SessionHistoryBlock,
} from './web-protocol.js'

const WEB_ROOT = fileURLToPath(new URL('../web/', import.meta.url))
const WEB_JAVASCRIPT_MODULES = new Map([
  ['/app.js', 'app.js'],
  ['/conversation-scroll.js', 'conversation-scroll.js'],
  ['/code-graph-panel.js', 'code-graph-panel.js'],
  ['/impeccable-controller.js', 'impeccable-controller.js'],
  ['/interactions.js', 'interactions.js'],
  ['/provider-model-manager.js', 'provider-model-manager.js'],
  ['/prompt-library.js', 'prompt-library.js'],
])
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
  ): Promise<CodexTurnResult>
  close(): void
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

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true })
const AUTOMATIC_IMPLEMENTATION_PROMPT =
  'Continue the implementation using the agreed plan in the transferred context. ' +
  'Do not repeat the analysis or reopen decisions that were already settled. ' +
  'Inspect only what is necessary to execute the plan, implement it incrementally, ' +
  'preserve unrelated behavior, and run the relevant tests and repository quality check.'

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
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
            history.push({ type: 'assistant', html: markdown.render(block.text), model: block.model })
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
      if (request.method === 'GET' && url.pathname === '/') {
        const page = await readFile(`${WEB_ROOT}index.html`)
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        })
        response.end(page)
        return
      }
      if (request.method === 'GET' && url.pathname === '/app.css') {
        const css = await readFile(`${WEB_ROOT}app.css`)
        response.writeHead(200, {
          'content-type': 'text/css; charset=utf-8',
          'cache-control': 'no-store',
        })
        response.end(css)
        return
      }
      const webModule = WEB_JAVASCRIPT_MODULES.get(url.pathname)
      if (request.method === 'GET' && webModule) {
        const script = await readFile(`${WEB_ROOT}${webModule}`)
        response.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': 'no-store',
        })
        response.end(script)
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
        const translator = new Translator(fetch, config.translate)
        let translationWarning: string | undefined
        translator.setFailureHandler(failure => {
          translationWarning = failure.message
        })
        const prompt = await translateUserInput(translator, promptToTranslate)
        translator.setFailureHandler()
        await activeQuery.streamInput(promptWithAttachments(prompt, attachments, 'now'))
        await appendHistory({
          type: 'user',
          text: promptToTranslate,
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
        let selectedCodexModel: string | undefined
        try {
          selectedCodexModel = requestedCodexModel(body.codexModel, codexModels)
        } catch (error) {
          sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) })
          return
        }
        const effectiveCodexModel = selectedCodexModel ?? codexModels.find(model => model.isDefault)?.id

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
        let selection: TurnSelection
        try {
          if (rawProviderId === 'primary' && !rawModelId) {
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

        busy = true
        activeAbort = new AbortController()
        response.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        })
        const emit = (event: StreamEvent) => response.write(`${JSON.stringify(event)}\n`)
        const translator = new Translator(fetch, config.translate)
        translator.setFailureHandler(failure => {
          emit({
            type: 'translation_warning',
            message: failure.message,
          })
        })
        let requestedModel = selection.modelId
        let requestedModelLabel = selection.label

        const promptToTranslate = rawPrompt || 'Analise os arquivos anexados.'
        const prompt = await translateUserInput(translator, promptToTranslate)

        const active = await ensureConversation()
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

        let handoffPrefix = ''
        if (switchingProvider) {
          const from = previousProviderId
            ? {
                providerLabel: providerProfiles[previousProviderId].label,
                modelLabel: active.record.activeModelId ?? activeModel,
              }
            : { providerLabel: providerProfiles.primary.label, modelLabel: activeModel }
          handoffPrefix = `${buildHandoff({
            events: active.events,
            sinceSeq: targetLeg?.syncedThroughSeq ?? 0,
            throughSeq: transferSyncedThroughSeq,
            from,
            to: { providerLabel: selection.providerLabel, modelLabel: selection.label },
          })}\n\n`
          emit({
            type: 'provider_transfer_pending',
            from,
            to: { providerLabel: selection.providerLabel, modelLabel: selection.label },
          })
        }
        let transferSettled = !switchingProvider
        let legSessionId = targetLeg?.sessionId
        let lastFailure: { category?: string; httpStatus?: number; message: string } | undefined
        const toolInputs = new Map<string, { name: string; input: unknown }>()
        const summarizedToolUses = new Set<string>()

        try {
          const runClaudeRound = async (
            roundPrompt: string | AsyncIterable<SDKUserMessage>,
            roundPolicy?: ClaudeConsensusPolicy,
          ): Promise<string> => {
            const ephemeral = roundPolicy?.ephemeral === true
            let roundText = ''
            let roundPrinted = false
            const claudeQuery = (config.createQuery ?? query)({
              prompt: roundPrompt,
              options: {
                ...claudeProfileSdkOptions(turnProfile),
                abortController: activeAbort,
                cwd: config.cwd,
                model: requestedModel,
                permissionMode: requestedPermissionMode,
                ...(ephemeral ? { persistSession: false } : { resume: legSessionId }),
                ...(roundPolicy
                  ? {
                      tools: roundPolicy.tools,
                      disallowedTools: roundPolicy.disallowedTools,
                      maxTurns: roundPolicy.maxTurns,
                      maxBudgetUsd: roundPolicy.maxBudgetUsd,
                      effort: roundPolicy.effort,
                    }
                  : {}),
                systemPrompt: {
                  type: 'preset',
                  preset: 'claude_code',
                  append: PORTUGUESE_RESPONSE_INSTRUCTIONS,
                },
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

            for await (const message of claudeQuery) {
              if ('session_id' in message && typeof message.session_id === 'string') {
                // Stage 1: record the leg identity only. A retry must not leave
                // an orphan session behind, but nothing else moves yet.
                if (!ephemeral && message.session_id !== legSessionId) {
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
                if (!ephemeral && selection.providerId === 'primary') sessionId = message.session_id
              }
              if (!ephemeral && !transferSettled && acceptedHandoff(message)) {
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
                if (message.status === 'compacting') emit({ type: 'compaction', phase: 'started' })
                if (message.compact_result) {
                  emit({ type: 'compaction', phase: message.compact_result === 'success' ? 'completed' : 'failed', error: message.compact_error })
                }
              }
              if (message.type === 'system' && message.subtype === 'compact_boundary') {
                emit({ type: 'compaction', phase: 'completed', trigger: message.compact_metadata.trigger,
                  preTokens: message.compact_metadata.pre_tokens, postTokens: message.compact_metadata.post_tokens,
                  durationMs: message.compact_metadata.duration_ms })
              }
              if (message.type === 'system' && message.subtype === 'local_command_output') {
                roundText += `${roundText ? '\n' : ''}${message.content}`
                emit({ type: 'message', role: 'assistant', html: markdown.render(message.content) })
                await appendHistory(
                  { type: 'assistant', html: markdown.render(message.content), model: activeModel },
                  message.content,
                )
                roundPrinted = true
              }
              if (message.type === 'assistant') {
                for (const block of message.message.content) {
                  if (block.type === 'text') {
                    const visible = extractConsensus(block.text).text
                    roundText += `${roundText ? '\n' : ''}${visible}`
                    emit({ type: 'message', role: 'assistant', html: markdown.render(visible),
                      model: message.message.model, requestedModel: requestedModelLabel })
                    await appendHistory(
                      { type: 'assistant', html: markdown.render(visible), model: message.message.model },
                      visible,
                    )
                    roundPrinted = true
                  } else if (block.type === 'tool_use' && block.name !== 'AskUserQuestion') {
                    const activity = { type: 'activity', toolName: block.name,
                      details: toolSummary(block.input), diff: editPreview(block.name, block.input) }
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
                  roundText = visible
                  emit({ type: 'message', role: 'assistant', html: markdown.render(visible),
                    model: activeModel, requestedModel: requestedModelLabel })
                  await appendHistory(
                    { type: 'assistant', html: markdown.render(visible), model: activeModel },
                    visible,
                  )
                }
              }
              if (message.type === 'result' && message.subtype !== 'success') {
                lastFailure = {
                  category: message.subtype,
                  message: message.errors.join('\n'),
                }
                throw new Error(message.errors.join('\n'))
              }
            }
            activeQuery = undefined
            return roundText.trim()
          }

          const consensusRequested = body.consensus !== false && !/^\s*\//.test(rawPrompt)
          const codexStatus = codexState
          const consensusActive = consensusRequested && codexStatus.available
          const firstClaudePrompt = consensusActive
            ? consensusPreparationPrompt(prompt)
            : prompt
          const consensusContextPrefix =
            consensusActive && !handoffPrefix && currentUserSeq > 1
              ? `${buildHandoff({
                  events: active.events,
                  sinceSeq: 0,
                  throughSeq: Math.max(currentUserSeq - 1, 0),
                  from: { providerLabel: selection.providerLabel, modelLabel: selection.label },
                  to: { providerLabel: selection.providerLabel, modelLabel: selection.label },
                })}\n\n`
              : handoffPrefix
          if (consensusActive) emit({ type: 'consensus', phase: 'preparing' })
          let claudePosition = await runClaudeRound(
            promptWithAttachments(`${consensusContextPrefix}${firstClaudePrompt}`, attachments),
            consensusActive ? CONSENSUS_PREPARATION_POLICY : undefined,
          )
          if (consensusActive && claudePosition) {
            // The debate follows the active leg, and is keyed by the logical
            // conversation so the Codex thread survives a provider switch.
            const debateResult = await runConsensusDebate({
              codex,
              cache: translationCache,
              sessionId: active.record.conversationId,
              prompt,
              claudePosition,
              runClaudeRound,
              emit,
              appendHistory: async event => {
                await appendHistory(event)
              },
              requestElicitation: event => waitForInteraction(event, emit),
              signal: activeAbort.signal,
              model: selectedCodexModel,
              displayModel: effectiveCodexModel,
            })
            if (debateResult.outcome === 'reached') {
              const implementerGroup = catalog.groups.find(group =>
                group.providerId === 'implementer' && group.ready)
              const implementerOption = implementerGroup?.options[0]
              if (!implementerOption) {
                const unavailable = {
                  type: 'consensus',
                  phase: 'implementation_unavailable',
                  message: 'Nenhum modelo OmniRoute disponível para executar o plano acordado.',
                }
                emit(unavailable)
                await appendHistory(unavailable)
              } else {
                const planningSelection = selection
                transferSource = planningSelection
                const implementationSelection: TurnSelection = {
                  providerId: 'implementer',
                  modelId: implementerOption.modelId,
                  label: implementerOption.label,
                  providerLabel: providerProfiles.implementer.label,
                }
                transferSyncedThroughSeq = active.events.at(-1)?.seq ?? currentUserSeq
                targetLeg = legFor('implementer')
                handoffPrefix = `${buildHandoff({
                  events: active.events,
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
                turnProfile = providerProfiles.implementer
                requestedModel = implementationSelection.modelId
                requestedModelLabel = implementationSelection.label
                switchingProvider = previousProviderId !== 'implementer'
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
                await runClaudeRound(`${handoffPrefix}${AUTOMATIC_IMPLEMENTATION_PROMPT}`)
              }
            }
          } else if (consensusRequested && !codexStatus.available) {
            emit({
              type: 'consensus',
              phase: 'unavailable',
              message:
                codexStatus.status === 'checking'
                  ? 'A verificação do Codex ainda não terminou; esta rodada seguiu apenas com o Claude.'
                  : codexStatus.error,
            })
          }
          if (transferSettled) {
            const settled = legFor(selection.providerId)
            await saveLeg({
              providerId: selection.providerId,
              ...(selection.modelId ? { modelId: selection.modelId } : {}),
              ...(legSessionId ? { sessionId: legSessionId } : {}),
              createdAt: settled?.createdAt ?? Date.now(),
              lastUsedAt: Date.now(),
              syncedThroughSeq: active.events.at(-1)?.seq ?? currentUserSeq,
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
          const text = redactSecrets(error instanceof Error ? error.message : String(error))
          const implementerReady =
            providerState.profiles.find(profile => profile.id === 'implementer')?.ready === true
          const failure = {
            type: 'provider_failure',
            providerId: selection.providerId,
            modelId: selection.modelId,
            category: lastFailure?.category,
            message: text,
            canContinueWithImplementer: selection.providerId === 'primary' && implementerReady,
          }
          emit({ type: 'error', message: text })
          emit(failure)
          await appendHistory(failure, text).catch(() => undefined)
          if (switchingProvider && !transferSettled) {
            // Nothing reached the model: the leg, the cursor and the active
            // provider stay exactly where they were.
            const aborted = { type: 'provider_transfer_failed', to: selection.label, message: text }
            emit(aborted)
            await appendHistory(aborted, `Transferência não concluída: ${text}`).catch(() => undefined)
          }
        } finally {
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
