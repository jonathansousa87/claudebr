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
  DEFAULT_TRANSLATION_MODEL,
  ModelTranslator,
  translationModel,
} from './model-translator.js'
import { createTranslationCache, type TranslationCache } from './translation-cache.js'

const WEB_ROOT = fileURLToPath(new URL('../web/', import.meta.url))
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PDF_BYTES = 20 * 1024 * 1024
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_ATTACHMENTS = 10
const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024
const MAX_BODY_BYTES = MAX_TOTAL_ATTACHMENT_BYTES * 1.4 + 1_000_000
const SESSION_HISTORY_VERSION = 1
const WEB_PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto'] as const
const IMAGE_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const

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

type WebConfig = {
  cwd: string
  model?: string
  translationModel?: string
  translationCacheUrl?: string
  translate: boolean
}

type InteractionResponse = {
  choice?: 'once' | 'session' | 'always' | 'deny'
  reason?: string
  answers?: Array<{ selected?: number[]; text?: string }>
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

export function createWebServer(config: WebConfig) {
  const pending = new Map<string, PendingInteraction>()
  const translators = new Map<string, ModelTranslator>()
  const translationCache = createTranslationCache(config.translationCacheUrl)
  const translatorFor = (model: string): ModelTranslator => {
    const existing = translators.get(model)
    if (existing) return existing
    const translator = new ModelTranslator(
      config.cwd,
      model,
      config.translate,
      undefined,
      translationCache,
    )
    translators.set(model, translator)
    return translator
  }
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
  let activeHistorySessionId: string | undefined
  let activeHistory: PersistedSessionHistory = []

  const activateHistory = async (requestedSessionId: string): Promise<void> => {
    if (activeHistorySessionId === requestedSessionId) return
    activeHistory = (await readPersistedSessionHistory(translationCache, requestedSessionId)) ?? []
    activeHistorySessionId = requestedSessionId
  }

  const appendHistory = async (
    event: Record<string, unknown>,
    persist = true,
  ): Promise<void> => {
    if (!sessionId) return
    await activateHistory(sessionId)
    activeHistory.push(event)
    if (persist) {
      await writePersistedSessionHistory(translationCache, sessionId, activeHistory)
    }
  }

  const loadCatalog = (): Promise<void> => {
    if (models.length) return Promise.resolve()
    if (catalogPromise) return catalogPromise
    catalogPromise = (async () => {
      async function* emptyPrompt() {}
      const catalogQuery = query({
        prompt: emptyPrompt(),
        options: { cwd: config.cwd, model: config.model },
      })
      try {
        try {
          const resolved = await resolveSettings({ cwd: config.cwd })
          const effective = filterEscalatingDefaultMode(resolved)
          activePermissionMode = webPermissionMode(effective.permissions?.defaultMode) ?? 'default'
        } catch {
          activePermissionMode = 'default'
        }
        const initialization = await catalogQuery.initializationResult()
        commands = initialization.commands
        models = initialization.models
        const configured = config.model
          ? models.find(model => model.value === config.model)
          : models.find(model => model.value === 'default')
        activeModel = configured?.resolvedModel ?? configured?.displayName ?? activeModel
        catalogError = undefined
      } catch (error) {
        catalogError = error instanceof Error ? error.message : String(error)
      } finally {
        catalogQuery.close()
        catalogPromise = undefined
      }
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
        await loadCatalog()
        sendJson(response, 200, {
          cwd: config.cwd,
          activeModel,
          permissionMode: activePermissionMode,
          commands,
          models,
          translationModel: config.translationModel ?? DEFAULT_TRANSLATION_MODEL,
          busy,
          sessionId,
          catalogError,
        })
        return
      }
      if (request.method === 'GET' && url.pathname === '/api/sessions') {
        const sessions = await listSessions({
          dir: config.cwd,
          limit: 50,
          includeProgrammatic: true,
        })
        sendJson(response, 200, { sessions, activeSessionId: sessionId })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/sessions/new') {
        if (busy) {
          sendJson(response, 409, { error: 'Claude is already processing a message' })
          return
        }
        sessionId = undefined
        activeHistorySessionId = undefined
        activeHistory = []
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/sessions/resume') {
        if (busy) {
          sendJson(response, 409, { error: 'Claude is already processing a message' })
          return
        }
        const body = await readJson(request)
        const selectedTranslationModel =
          body.translationModel === undefined
            ? config.translationModel ?? DEFAULT_TRANSLATION_MODEL
            : translationModel(body.translationModel)
        if (!selectedTranslationModel) {
          sendJson(response, 400, { error: 'Invalid translation model' })
          return
        }
        const translator = translatorFor(selectedTranslationModel)
        let translationWarning: string | undefined
        translator.setFailureHandler(failure => {
          translationWarning = failure.message
        })
        const requestedSessionId =
          typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
        const sessions = await listSessions({
          dir: config.cwd,
          limit: 500,
          includeProgrammatic: true,
        })
        const selected = sessions.find(session => session.sessionId === requestedSessionId)
        if (!selected) {
          sendJson(response, 404, { error: 'Session not found for this project' })
          return
        }

        let history = await readPersistedSessionHistory(translationCache, requestedSessionId)
        let untranslatedHistoryBlocks = 0
        if (!history) {
          history = []
          const transcript = await getSessionMessages(requestedSessionId, { dir: config.cwd })
          for (const block of sessionHistoryBlocks(transcript)) {
            if (block.type === 'activity') {
              history.push(block)
              continue
            }
            const cached = await translator.translationFromCache(block.text, 'auto', 'pt')
            const translated = cached ?? block.text
            if (cached === undefined) untranslatedHistoryBlocks += 1
            history.push(
              block.type === 'assistant'
                ? {
                    type: 'assistant',
                    html: markdown.render(translated),
                    model: block.model,
                  }
                : { type: 'user', text: translated, attachments: block.attachments },
            )
          }
          await writePersistedSessionHistory(translationCache, requestedSessionId, history)
        }
        const historyWarning =
          untranslatedHistoryBlocks > 0
            ? `${untranslatedHistoryBlocks} trecho(s) antigo(s) ainda não estavam no cache e ` +
              'foram exibidos no idioma original para evitar consumo de tokens.'
            : undefined
        sessionId = requestedSessionId
        activeHistorySessionId = requestedSessionId
        activeHistory = history
        translator.setFailureHandler()
        sendJson(response, 200, {
          session: selected,
          history,
          preferSnapshot: false,
          translationWarning,
          historyWarning,
          translationModel: selectedTranslationModel,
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
        const selectedTranslationModel =
          body.translationModel === undefined
            ? config.translationModel ?? DEFAULT_TRANSLATION_MODEL
            : translationModel(body.translationModel)
        if (!selectedTranslationModel) {
          sendJson(response, 400, { error: 'Invalid translation model' })
          return
        }
        const translator = translatorFor(selectedTranslationModel)
        const promptToTranslate = rawPrompt || 'Analise os arquivos anexados.'
        let prompt = promptToTranslate
        if (promptToTranslate.startsWith('/')) {
          const match = /^(\/\S+)(?:\s+([\s\S]+))?$/.exec(promptToTranslate)
          if (match?.[2]) {
            prompt = `${match[1]} ${await translator.translate(match[2], 'pt', 'en')}`
          }
        } else {
          prompt = await translator.translate(promptToTranslate, 'pt', 'en')
        }
        await translator.rememberTranslation(prompt, 'auto', 'pt', promptToTranslate)
        await activeQuery.streamInput(promptWithAttachments(prompt, attachments, 'now'))
        await appendHistory({
          type: 'user',
          text: promptToTranslate,
          attachments: attachments.map(attachment => ({
            name: attachment.name,
            mediaType: attachment.mediaType,
          })),
        })
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method === 'POST' && url.pathname === '/api/turn') {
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
        const selectedTranslationModel =
          body.translationModel === undefined
            ? config.translationModel ?? DEFAULT_TRANSLATION_MODEL
            : translationModel(body.translationModel)
        if (!selectedTranslationModel) {
          sendJson(response, 400, { error: 'Invalid translation model' })
          return
        }
        const translator = translatorFor(selectedTranslationModel)

        busy = true
        activeAbort = new AbortController()
        response.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        })
        const emit = (event: StreamEvent) => response.write(`${JSON.stringify(event)}\n`)
        translator.setFailureHandler(failure => {
          emit({
            type: 'translation_warning',
            model: selectedTranslationModel,
            message: failure.message,
          })
        })
        const requestedModel =
          typeof body.model === 'string' && body.model.trim() ? body.model.trim() : config.model
        const requestedModelLabel =
          models.find(model => model.value === (requestedModel ?? 'default'))?.resolvedModel ??
          requestedModel ??
          'default'

        const promptToTranslate = rawPrompt || 'Analise os arquivos anexados.'
        let prompt = promptToTranslate
        if (promptToTranslate.startsWith('/')) {
          const match = /^(\/\S+)(?:\s+([\s\S]+))?$/.exec(promptToTranslate)
          if (match?.[2]) {
            prompt = `${match[1]} ${await translator.translate(match[2], 'pt', 'en')}`
          }
        } else {
          prompt = await translator.translate(promptToTranslate, 'pt', 'en')
        }
        await translator.rememberTranslation(prompt, 'auto', 'pt', promptToTranslate)

        const userHistoryEvent = {
          type: 'user',
          text: promptToTranslate,
          attachments: attachments.map(attachment => ({
            name: attachment.name,
            mediaType: attachment.mediaType,
          })),
        }
        let userHistoryPersisted = false
        if (sessionId) {
          await appendHistory(userHistoryEvent)
          userHistoryPersisted = true
        }

        let printed = false
        try {
          const claudeQuery = query({
            prompt: promptWithAttachments(prompt, attachments),
            options: {
              abortController: activeAbort,
              cwd: config.cwd,
              model: requestedModel,
              permissionMode: requestedPermissionMode,
              resume: sessionId,
              hooks: {
                PreToolUse: [
                  {
                    matcher: 'AskUserQuestion',
                    hooks: [askUserQuestionPermissionHook],
                  },
                ],
              },
              canUseTool: async (toolName, input, context): Promise<PermissionResult> => {
                if (toolName === 'AskUserQuestion') {
                  const rawQuestions = Array.isArray(input.questions) ? input.questions : []
                  const questions = await Promise.all(
                    rawQuestions.map(async raw => {
                      const question = raw as {
                        question?: string
                        header?: string
                        multiSelect?: boolean
                        options?: Array<{ label: string; description?: string }>
                      }
                      return {
                        header: question.header,
                        question: await translator.translate(question.question ?? '', 'auto', 'pt'),
                        multiSelect: question.multiSelect ?? false,
                        options: await Promise.all(
                          (question.options ?? []).map(async option => ({
                            label: await translator.translate(option.label, 'auto', 'pt'),
                            description: await translator.translate(
                              option.description ?? '',
                              'auto',
                              'pt',
                            ),
                          })),
                        ),
                      }
                    }),
                  )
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
                    if (answer?.text?.trim()) {
                      answers[original.question] = await translator.translate(
                        answer.text.trim(),
                        'pt',
                        'en',
                      )
                    } else {
                      answers[original.question] = (answer?.selected ?? [])
                        .map(optionIndex => original.options?.[optionIndex]?.label)
                        .filter((label): label is string => Boolean(label))
                        .join(', ')
                    }
                  }
                  return { behavior: 'allow', updatedInput: { ...input, answers } }
                }

                const shown = { ...input }
                if (typeof shown.description === 'string') {
                  shown.description = await translator.translate(shown.description, 'auto', 'pt')
                }
                const presentation = permissionPresentation(toolName, shown)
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
                  return {
                    behavior: 'allow',
                    updatedInput: input,
                    updatedPermissions: rules.session,
                  }
                }
                if (reply.choice === 'always' && rules.persistent.length) {
                  return {
                    behavior: 'allow',
                    updatedInput: input,
                    updatedPermissions: rules.persistent,
                  }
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
          commands = initialization.commands
          models = initialization.models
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
              sessionId = message.session_id
              if (!userHistoryPersisted) {
                await appendHistory(userHistoryEvent)
                userHistoryPersisted = true
              }
            }
            if (message.type === 'system' && message.subtype === 'init') {
              activeModel = message.model
              activePermissionMode = message.permissionMode
              emit({
                type: 'metadata',
                model: activeModel,
                permissionMode: activePermissionMode,
                commands,
                models,
                cwd: message.cwd,
                claudeVersion: message.claude_code_version,
              })
            }
            if (message.type === 'system' && message.subtype === 'api_retry') {
              emit({
                type: 'status',
                text: `Reconectando (${message.attempt}/${message.max_retries})…`,
              })
            }
            if (message.type === 'system' && message.subtype === 'status') {
              if (message.permissionMode) {
                activePermissionMode = message.permissionMode
                emit({ type: 'permission_mode', permissionMode: activePermissionMode })
              }
              if (message.status === 'compacting') {
                emit({ type: 'compaction', phase: 'started' })
              }
              if (message.compact_result) {
                emit({
                  type: 'compaction',
                  phase: message.compact_result === 'success' ? 'completed' : 'failed',
                  error: message.compact_error,
                })
              }
            }
            if (message.type === 'system' && message.subtype === 'compact_boundary') {
              emit({
                type: 'compaction',
                phase: 'completed',
                trigger: message.compact_metadata.trigger,
                preTokens: message.compact_metadata.pre_tokens,
                postTokens: message.compact_metadata.post_tokens,
                durationMs: message.compact_metadata.duration_ms,
              })
            }
            if (message.type === 'system' && message.subtype === 'local_command_output') {
              const translated = await translator.translate(message.content, 'auto', 'pt')
              emit({ type: 'message', role: 'assistant', html: markdown.render(translated) })
              await appendHistory({
                type: 'assistant',
                html: markdown.render(translated),
                model: activeModel,
              })
              printed = true
            }
            if (message.type === 'assistant') {
              for (const block of message.message.content) {
                if (block.type === 'text') {
                  const translated = await translator.translate(block.text, 'auto', 'pt')
                  emit({
                    type: 'message',
                    role: 'assistant',
                    html: markdown.render(translated),
                    model: message.message.model,
                    requestedModel: requestedModelLabel,
                  })
                  await appendHistory({
                    type: 'assistant',
                    html: markdown.render(translated),
                    model: message.message.model,
                  })
                  printed = true
                } else if (block.type === 'tool_use' && block.name !== 'AskUserQuestion') {
                  const activity = {
                    type: 'activity',
                    toolName: block.name,
                    details: toolSummary(block.input),
                    diff: editPreview(block.name, block.input),
                  }
                  emit(activity)
                  await appendHistory(activity, false)
                }
              }
            }
            if (message.type === 'result' && message.subtype === 'success' && !printed) {
              const fallback = visibleResultFallback(message.result)
              if (fallback) {
                const translated = await translator.translate(fallback, 'auto', 'pt')
                emit({
                  type: 'message',
                  role: 'assistant',
                  html: markdown.render(translated),
                  model: activeModel,
                  requestedModel: requestedModelLabel,
                })
                await appendHistory({
                  type: 'assistant',
                  html: markdown.render(translated),
                  model: activeModel,
                })
              }
            }
            if (message.type === 'result' && message.subtype !== 'success') {
              emit({ type: 'error', message: message.errors.join('\n') })
            }
          }
          if (sessionId) {
            await activateHistory(sessionId)
            await writePersistedSessionHistory(translationCache, sessionId, activeHistory)
          }
          emit({ type: 'done', sessionId, permissionMode: activePermissionMode })
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error)
          emit({ type: 'error', message: text })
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

  server.on('close', () => void translationCache.close?.())
  return server
}
