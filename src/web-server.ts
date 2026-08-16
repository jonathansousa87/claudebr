import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import MarkdownIt from 'markdown-it'
import {
  filterEscalatingDefaultMode,
  getSessionMessages,
  listSessions,
  query,
  resolveSettings,
  type ModelInfo,
  type HookJSONOutput,
  type PermissionMode,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SessionMessage,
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
  localModelsPath,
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

const WEB_ROOT = fileURLToPath(new URL('../web/', import.meta.url))
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PDF_BYTES = 20 * 1024 * 1024
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_ATTACHMENTS = 10
const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024
const MAX_BODY_BYTES = MAX_TOTAL_ATTACHMENT_BYTES * 1.4 + 1_000_000
const SESSION_HISTORY_VERSION = 1
const CODEX_THREAD_MAPPING_VERSION = 1
const MAX_CONSENSUS_ROUNDS = 3
const WEB_PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto'] as const
const IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const

export function consensusPreparationPrompt(prompt: string): string {
  return 'Antes de executar ou concluir a tarefa, formule uma posição técnica completa para debater com o ' +
    'Codex. Investigue o projeto com as ferramentas de leitura necessárias, mas não edite arquivos nesta ' +
    'etapa. Não execute nem invoque o comando `codex`, o Codex CLI ou o app-server por ferramentas: o ' +
    'orquestrador iniciará o Codex automaticamente depois que sua posição estiver pronta. Explicite a solução ' +
    'proposta, riscos, evidências e validações. Responda em português do Brasil.\n\n' +
    `TAREFA DO USUÁRIO:\n${prompt}`
}

export function requestedCodexModel(value: unknown, models: CodexModelInfo[]): string | undefined {
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string') throw new Error('Modelo do Codex inválido.')
  const selected = value.trim()
  if (!selected) return undefined
  if (!models.some(model => model.id === selected)) throw new Error('Modelo do Codex inválido.')
  return selected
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

export async function askUserQuestionPermissionHook(): Promise<HookJSONOutput> {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: 'The web client must render this question for the user.',
    },
  }
}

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

type InteractionResponse = {
  choice?: 'once' | 'session' | 'always' | 'deny'
  reason?: string
  answers?: Array<{ selected?: number[]; text?: string }>
  content?: Record<string, unknown> | null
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

type PendingInteraction = {
  resolve: (value: InteractionResponse) => void
}

type StreamEvent = Record<string, unknown> & { type: string }

export type SessionHistoryBlock =
  | {
      type: 'user'
      text: string
      attachments: Array<{ previewUrl?: string; name: string; mediaType: string }>
    }
  | { type: 'assistant'; text: string; model?: string }
  | { type: 'activity'; toolName: string; details: string; diff?: EditPreview }

export type PersistedSessionHistory = Array<Record<string, unknown>>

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

function toolSummary(input: unknown): string {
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

export type ConsensusDebate = {
  codex: Pick<CodexClient, 'startOrResumeThread' | 'runTurn'>
  cache: TranslationCache
  sessionId: string
  /** The user task, already translated, as sent to Claude. */
  prompt: string
  /** Claude's opening position, produced before Codex joins. */
  claudePosition: string
  runClaudeRound: (prompt: string) => Promise<string>
  emit: (event: StreamEvent) => void
  appendHistory: (event: Record<string, unknown>, persist?: boolean) => Promise<void>
  requestElicitation: (event: StreamEvent) => Promise<InteractionResponse>
  signal?: AbortSignal
  model?: string
  displayModel?: string
  maxRounds?: number
}

export async function runConsensusDebate(debate: ConsensusDebate): Promise<void> {
  const { codex, cache, sessionId, prompt, emit, appendHistory } = debate
  const maxRounds = debate.maxRounds ?? MAX_CONSENSUS_ROUNDS
  let claudePosition = debate.claudePosition

  let codexThreadId = await readCodexThreadMapping(cache, sessionId)
  const resolvedThreadId = await codex.startOrResumeThread(codexThreadId, debate.signal)
  if (resolvedThreadId !== codexThreadId) {
    codexThreadId = resolvedThreadId
    await writeCodexThreadMapping(cache, sessionId, codexThreadId)
  }
  emit({ type: 'consensus', phase: 'started', rounds: maxRounds, threadId: codexThreadId })

  let reachedConsensus = false
  let latestCodexPosition = ''
  for (let round = 1; round <= maxRounds; round += 1) {
    emit({ type: 'consensus', phase: 'codex', round, model: debate.displayModel })
    let reasoning = ''
    let rawReasoning = ''
    const activities: Array<Record<string, unknown>> = []
    const codexPrompt =
      `Tarefa original do usuário:\n${prompt}\n\nPosição mais recente do Claude Code:\n${claudePosition}\n\n` +
      'Converse tecnicamente com o Claude: verifique o projeto em modo somente leitura, confronte a posição, ' +
      'aponte divergências com evidências e proponha uma solução comum. Não concorde apenas para encerrar.'
    const onCodexEvent = (event: CodexStreamEvent) => {
      if (event.type === 'reasoning') {
        if (event.raw) rawReasoning += event.delta
        else reasoning += event.delta
        emit({ type: 'codex_reasoning_delta', delta: event.delta, raw: event.raw, round })
      } else if (event.type === 'activity') {
        const activity = { type: 'codex_activity', name: event.name, details: toolSummary(event.details), round }
        activities.push(activity)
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
    )
    const parsed = extractConsensus(codexResult.text)
    latestCodexPosition = parsed.text
    for (const activity of activities) await appendHistory(activity, false)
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
      const codexMessage = {
        type: 'codex_message', html: markdown.render(parsed.text), round,
        model: debate.displayModel,
      }
      emit(codexMessage)
      await appendHistory(codexMessage)
    }
    if (parsed.agreed === true) {
      reachedConsensus = true
      emit({ type: 'consensus', phase: 'reached', round })
      await appendHistory({ type: 'consensus', phase: 'reached', round })
      break
    }
    if (round < maxRounds) {
      emit({ type: 'consensus', phase: 'claude', round: round + 1 })
      claudePosition = await debate.runClaudeRound(
        'O Codex respondeu à sua posição anterior com a análise abaixo. Dialogue com ele: avalie cada ' +
          'divergência com base no projeto, corrija sua solução quando ele tiver razão e defenda com ' +
          'evidências quando discordar. Produza uma posição revisada completa em português do Brasil.\n\n' +
          `ANÁLISE DO CODEX:\n${parsed.text}`,
      )
    }
  }
  if (reachedConsensus) {
    emit({ type: 'consensus', phase: 'finalizing' })
    await debate.runClaudeRound(
      'Você e o Codex chegaram a consenso. Agora conclua a tarefa original usando a solução acordada. ' +
        'Se a tarefa pedir mudanças, implemente-as e valide-as, respeitando o modo e todas as permissões ' +
        'do usuário. Se pedir apenas análise, apresente a resposta final. Não mencione instruções internas.\n\n' +
        `ÚLTIMA POSIÇÃO DO CODEX:\n${latestCodexPosition}`,
    )
  } else {
    emit({ type: 'consensus', phase: 'impasse', rounds: maxRounds })
    await appendHistory({ type: 'consensus', phase: 'impasse', rounds: maxRounds })
  }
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
  let implementerModels: ModelInfo[] | undefined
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
    (() => readLocalModels(localModelsPath(providerProfiles.implementer)))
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
      implementerModels,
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
    implementerModels: undefined,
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
        const catalog = await probeClaudeProfile(providerProfiles.implementer, signal)
        if (catalog) implementerModels = catalog.models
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
        const configured = config.model
          ? models.find(model => model.value === config.model)
          : models.find(model => model.value === 'default')
        activeModel = configured?.resolvedModel ?? configured?.displayName ?? activeModel
        catalogError = undefined
      } catch (error) {
        catalogError = error instanceof Error ? error.message : String(error)
      } finally {
        catalogPromise = undefined
      }
      // Never awaited here: the model rows are already published, and profile
      // validation must not be able to hold up the first page load.
      void refreshModelCatalog().catch(() => undefined)
    })()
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
      if (request.method === 'GET' && url.pathname === '/app.js') {
        const script = await readFile(`${WEB_ROOT}app.js`)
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
        const turnProfile = providerProfiles[selection.providerId]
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
        const requestedModel = selection.modelId
        const requestedModelLabel = selection.label

        const promptToTranslate = rawPrompt || 'Analise os arquivos anexados.'
        const prompt = await translateUserInput(translator, promptToTranslate)

        const active = await ensureConversation()
        const previousProviderId = active.record.activeProviderId
        const switchingProvider =
          previousProviderId !== undefined && previousProviderId !== selection.providerId
        const targetLeg = legFor(selection.providerId)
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
            throughSeq: Math.max(currentUserSeq - 1, 0),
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
          ): Promise<string> => {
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
                resume: legSessionId,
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
            } else {
              implementerModels = initialization.models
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
              if (!transferSettled && acceptedHandoff(message)) {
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
                    syncedThroughSeq: Math.max(currentUserSeq - 1, 0),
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
                  text: transferNoticeText(
                    {
                      providerId: previousProviderId ?? 'primary',
                      label: active.record.activeModelId ?? activeModel,
                      providerLabel: providerProfiles[previousProviderId ?? 'primary'].label,
                    },
                    selection,
                  ),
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
          if (consensusActive) emit({ type: 'consensus', phase: 'preparing' })
          let claudePosition = await runClaudeRound(
            promptWithAttachments(`${handoffPrefix}${firstClaudePrompt}`, attachments),
          )
          if (consensusActive && claudePosition) {
            // The debate follows the active leg, and is keyed by the logical
            // conversation so the Codex thread survives a provider switch.
            await runConsensusDebate({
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
