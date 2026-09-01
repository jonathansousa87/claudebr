import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { PORTUGUESE_RESPONSE_INSTRUCTIONS } from './translator.js'
import {
  KiroAcpClient,
  KiroAcpProtocolError,
  type KiroAcpClientOptions,
  type KiroJsonObject,
  type KiroJsonValue,
  type KiroNormalizedSessionUpdate,
  type KiroPrompt,
  type KiroPromptContentBlock,
  type KiroPromptEndEvent,
  type KiroRpcRequest,
  type KiroSession,
  type KiroShutdownResult,
} from './kiro-acp.js'
import type { KiroAccess } from './kiro-access.js'

export type { KiroAccess } from './kiro-access.js'

/**
 * Events already understood by the chat stream. The adapter deliberately
 * reuses `claude_delta`, `activity` and `done`; the Kiro wire vocabulary stays
 * inside KiroAcpClient.
 */
export type KiroAgentEvent =
  | { type: 'claude_delta'; delta: string }
  | {
      type: 'activity'
      toolName: string
      details?: string
      itemId?: string
      lifecycle?: 'started' | 'completed'
    }
  | { type: 'done'; stopReason: string; usage?: KiroJsonObject }

/** The proven ACP surface consumed by the domain adapter. */
export type KiroAdapterClient = Pick<
  KiroAcpClient,
  'initialize' | 'newSession' | 'promptStream' | 'cancel' | 'close'
>

export type KiroAdapterClientFactory = (
  options: KiroAcpClientOptions,
) => KiroAdapterClient

export type KiroPermissionOperation =
  | 'read'
  | 'glob'
  | 'grep'
  | 'list-directory'
  | 'git-diff'
  | 'git-status'
  | 'write'
  | 'command'
  | 'git-add'
  | 'git-commit'

/** Context shown to the platform before a repo-read or repo-write permission is granted. */
export type KiroPermissionRequest = {
  request: KiroRpcRequest
  toolName: string
  operation: KiroPermissionOperation
  details?: KiroJsonObject
  paths: string[]
}

export type KiroPermissionDecision = 'allow' | 'deny'

export type KiroPermissionResolver = (
  request: KiroPermissionRequest,
) => KiroPermissionDecision | Promise<KiroPermissionDecision>

export type KiroAdapterOptions = {
  /** Workspace sent to `session/new` and used as the child process cwd. */
  cwd: string
  /** The only model selection mechanism: `--model` at process spawn. */
  model?: string
  /** Kiro's access policy; omitted participants remain opinion-only. */
  access?: KiroAccess
  /** Final permission decision supplied by platform policy or Manual interaction. */
  onPermissionRequest?: KiroPermissionResolver
  /** Receives policy decisions without exposing ACP internals to the server. */
  onLog?: (message: string) => void
  /** Test seam; production uses the real KiroAcpClient. */
  clientFactory?: KiroAdapterClientFactory
}

export type KiroAdapterRunInput = {
  prompt: string
  /** Attachments represented only by ACP v1 blocks proved by Kiro 2.19.0. */
  attachments?: KiroAdapterAttachment[]
  signal?: AbortSignal
  onEvent?: (event: KiroAgentEvent) => void
}

export type KiroAdapterAttachment = {
  name: string
  mediaType: string
  data: string
}

export type KiroAdapterRunResult = {
  text: string
  usage?: unknown
  stopReason: string
}

/** Minimal lifecycle surface the web server keeps per conversation seat. */
export type KiroAdapterPort = Pick<KiroAdapter, 'run' | 'close'>

const KIRO_AGENT_ENGINE = 'v2' as const
const KIRO_IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const TEXT_UPDATE_TYPES = new Set(['agent_message_chunk', 'AgentMessageChunk'])
const TOOL_UPDATE_TYPES = new Set([
  'tool_call',
  'tool_call_update',
  'ToolCall',
  'ToolCallUpdate',
])
const COMPLETED_TOOL_STATUSES = new Set(['completed', 'complete', 'failed', 'error', 'cancelled'])

function isJsonObject(value: unknown): value is KiroJsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function updatePayload(update: KiroNormalizedSessionUpdate): KiroJsonObject {
  const params = update.raw.params
  if (!isJsonObject(params)) return {}
  if (isJsonObject(params.update)) return params.update
  if (isJsonObject(params.notification)) return params.notification
  return params
}

function firstString(payload: KiroJsonObject, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = payload[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}

function activityDetails(payload: KiroJsonObject): string | undefined {
  const value = payload.rawInput ?? payload.input ?? payload.arguments ?? payload.details
  if (typeof value === 'string') return value
  if (value === undefined) return undefined
  return JSON.stringify(value)
}

function mapToolUpdate(update: KiroNormalizedSessionUpdate): KiroAgentEvent {
  const payload = updatePayload(update)
  const status = firstString(payload, 'status', 'state')?.toLowerCase()
  const itemId = firstString(payload, 'toolCallId', 'callId', 'itemId', 'id')
  const details = activityDetails(payload)
  return {
    type: 'activity',
    toolName: firstString(payload, 'toolName', 'name', 'title') ?? 'ferramenta',
    ...(itemId ? { itemId } : {}),
    ...(status ? { lifecycle: COMPLETED_TOOL_STATUSES.has(status) ? 'completed' as const : 'started' as const } : {}),
    ...(details === undefined ? {} : { details }),
  }
}

function mapUpdate(update: KiroNormalizedSessionUpdate): KiroAgentEvent | undefined {
  if (TEXT_UPDATE_TYPES.has(update.updateType)) {
    return update.text === undefined ? undefined : { type: 'claude_delta', delta: update.text }
  }
  if (TOOL_UPDATE_TYPES.has(update.updateType)) return mapToolUpdate(update)
  // `TurnEnd` is a Kiro extension, not the contract boundary. The response
  // carrying `stopReason` is the only event allowed to finish a prompt.
  return undefined
}

function responseUsage(response: KiroPromptEndEvent['response']): KiroJsonObject | undefined {
  return isJsonObject(response.usage) ? response.usage : undefined
}

function promptForInput(input: KiroAdapterRunInput): KiroPrompt {
  if (!input.attachments?.length) return `${PORTUGUESE_RESPONSE_INSTRUCTIONS}\n\n${input.prompt}`

  const images: KiroPromptContentBlock[] = []
  const textAttachments: string[] = []
  const imageNames: string[] = []
  for (const attachment of input.attachments) {
    if (KIRO_IMAGE_MEDIA_TYPES.has(attachment.mediaType)) {
      imageNames.push(attachment.name)
      images.push({ type: 'image', data: attachment.data, mimeType: attachment.mediaType })
      continue
    }
    if (attachment.mediaType === 'text/plain') {
      textAttachments.push(
        `Arquivo de texto anexado "${attachment.name}":\n${Buffer.from(attachment.data, 'base64').toString('utf8')}`,
      )
      continue
    }
    throw new KiroAcpProtocolError(
      `O Kiro 2.19.0 não anuncia suporte ACP para anexos do tipo ${attachment.mediaType} (${attachment.name}).`,
    )
  }
  const notes = [
    imageNames.length
      ? `Imagens anexadas, na ordem dos blocos seguintes: ${imageNames.join(', ')}`
      : '',
    ...textAttachments,
    input.prompt,
  ].filter(Boolean)
  return [
    ...images,
    { type: 'text', text: `${PORTUGUESE_RESPONSE_INSTRUCTIONS}\n\n${notes.join('\n\n')}` },
  ]
}

const READ_TOOL_OPERATIONS: ReadonlyMap<string, KiroPermissionOperation> = new Map([
  ['read', 'read'],
  ['read_file', 'read'],
  ['readfile', 'read'],
  ['readtextfile', 'read'],
  ['file_read', 'read'],
  ['file_read_text', 'read'],
  ['fs_read', 'read'],
  ['filesystem_read', 'read'],
  ['read_text_file', 'read'],
  ['glob', 'glob'],
  ['file_glob', 'glob'],
  ['fs_glob', 'glob'],
  ['grep', 'grep'],
  ['file_grep', 'grep'],
  ['fs_grep', 'grep'],
  ['search', 'grep'],
  ['file_search', 'grep'],
  ['search_files', 'grep'],
  ['list_directory', 'list-directory'],
  ['listdirectory', 'list-directory'],
  ['list_dir', 'list-directory'],
  ['listdir', 'list-directory'],
  ['list_files', 'list-directory'],
  ['listfiles', 'list-directory'],
  ['directory_list', 'list-directory'],
  ['directorylist', 'list-directory'],
  ['dir_list', 'list-directory'],
  ['fs_list_directory', 'list-directory'],
  ['git_diff', 'git-diff'],
  ['gitdiff', 'git-diff'],
  ['git_status', 'git-status'],
  ['gitstatus', 'git-status'],
])

const WRITE_TOOL_OPERATIONS: ReadonlyMap<string, KiroPermissionOperation> = new Map([
  ['write', 'write'],
  ['write_file', 'write'],
  ['writefile', 'write'],
  ['create_file', 'write'],
  ['createfile', 'write'],
  ['file_write', 'write'],
  ['file_create', 'write'],
  ['fs_write', 'write'],
  ['edit', 'write'],
  ['edit_file', 'write'],
  ['editfile', 'write'],
  ['file_edit', 'write'],
  ['fs_write_file', 'write'],
  ['fs_edit', 'write'],
  ['replace_in_file', 'write'],
  ['str_replace', 'write'],
  ['insert_edit_into_file', 'write'],
  ['apply_patch', 'write'],
  ['applypatch', 'write'],
  ['apply_diff', 'write'],
  ['patch', 'write'],
])

const COMMAND_TOOL_OPERATIONS: ReadonlyMap<string, KiroPermissionOperation> = new Map([
  ['command', 'command'],
  ['execute', 'command'],
  ['execute_command', 'command'],
  ['executecommand', 'command'],
  ['run_command', 'command'],
  ['runcommand', 'command'],
  ['shell', 'command'],
  ['execute_bash', 'command'],
  ['executebash', 'command'],
  ['execute_shell', 'command'],
  ['executeshell', 'command'],
  ['run_bash', 'command'],
  ['runbash', 'command'],
  ['run_shell', 'command'],
  ['runshell', 'command'],
  ['shell_command', 'command'],
  ['terminal', 'command'],
])

const PATH_KEYS = new Set([
  'path',
  'paths',
  'file',
  'files',
  'file_path',
  'file_paths',
  'filePath',
  'directory',
  'directoryPath',
  'directory_path',
  'dir',
  'root',
  'basePath',
  'base_path',
  'cwd',
  'workingDirectory',
  'working_directory',
])
const GLOB_PATTERN_KEYS = new Set(['pattern', 'patterns', 'globPattern', 'glob_pattern'])
const NESTED_INPUT_KEYS = new Set([
  'rawInput',
  'input',
  'arguments',
  'toolCall',
  'target',
  'resource',
  '_meta',
  'meta',
  'metadata',
  'trustOptions',
  'trust_options',
])
const TRUST_OPTION_KEYS = new Set(['trustOptions', 'trust_options'])
const COMMAND_KEYS = ['command', 'cmd', 'shellCommand', 'shell_command'] as const
const GLOB_MARKERS = /[*?[\]{}]/
const SHELL_CONTROL = /[;&|<>`$()\n\r]/
const SAFE_GIT_OPTIONS = new Set([
  '--short',
  '--porcelain',
  '--porcelain=v1',
  '--branch',
  '--show-stash',
  '--ahead-behind',
  '--ignored',
  '--untracked-files',
  '--untracked-files=all',
  '--stat',
  '--numstat',
  '--shortstat',
  '--name-only',
  '--name-status',
  '--check',
  '--no-color',
  '--color=never',
  '--no-ext-diff',
  '--relative',
  '--binary',
  '--minimal',
  '--patience',
  '--histogram',
])

function normalizedToolName(value: string): string {
  return value.trim().toLowerCase().replace(/[\s./:-]+/g, '_')
}

function stringValues(record: KiroJsonObject | undefined, ...keys: string[]): string[] {
  if (!record) return []
  return keys.flatMap(key => {
    const value = record[key]
    return typeof value === 'string' && value.trim() ? [value.trim()] : []
  })
}

function jsonObjectValue(value: KiroJsonValue | undefined): KiroJsonObject | undefined {
  if (isJsonObject(value)) return value
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    return isJsonObject(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function objectValue(record: KiroJsonObject | undefined, ...keys: string[]): KiroJsonObject | undefined {
  if (!record) return undefined
  for (const key of keys) {
    const value = jsonObjectValue(record[key])
    if (value) return value
  }
  return undefined
}

function arrayStringValues(value: KiroJsonValue | undefined): string[] {
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).map(item => item.trim())
}

function collectPathValues(
  value: KiroJsonValue | undefined,
  paths: string[],
  globPatterns: string[],
  depth = 0,
  inTrustOptions = false,
): void {
  if (depth > 3) return
  if (Array.isArray(value)) {
    for (const child of value) collectPathValues(child, paths, globPatterns, depth, inTrustOptions)
    return
  }
  const object = jsonObjectValue(value)
  if (!object) return
  for (const [key, child] of Object.entries(object)) {
    if (PATH_KEYS.has(key) || (inTrustOptions && key === 'patterns')) paths.push(...arrayStringValues(child))
    if (GLOB_PATTERN_KEYS.has(key) && !(inTrustOptions && key === 'patterns')) globPatterns.push(...arrayStringValues(child))
    if (NESTED_INPUT_KEYS.has(key)) {
      collectPathValues(child, paths, globPatterns, depth + 1, inTrustOptions || TRUST_OPTION_KEYS.has(key))
    }
  }
}

function permissionParts(request: KiroRpcRequest): {
  params: KiroJsonObject
  toolCall?: KiroJsonObject
  input?: KiroJsonObject
  toolName: string
  details?: KiroJsonObject
  paths: string[]
  globPatterns: string[]
} {
  const params = isJsonObject(request.params) ? request.params : {}
  const toolCall = objectValue(params, 'toolCall')
  const input = objectValue(toolCall, 'rawInput', 'input', 'arguments')
    ?? objectValue(params, 'rawInput', 'input', 'arguments')
  const toolNames = [
    ...stringValues(params, 'toolName', 'name', 'title', 'kind'),
    ...stringValues(toolCall, 'toolName', 'name', 'title', 'kind'),
    ...stringValues(input, 'toolName', 'name', 'title', 'kind'),
  ]
  const toolName = toolNames.find(candidate => operationFromName(candidate))
    ?? toolNames[0]
    ?? 'desconhecida'
  const paths: string[] = []
  const globPatterns: string[] = []
  collectPathValues(params, paths, globPatterns)
  return {
    params,
    ...(toolCall ? { toolCall } : {}),
    ...(input ? { input } : {}),
    toolName,
    details: input ?? toolCall,
    paths: [...new Set(paths)],
    globPatterns: [...new Set(globPatterns)],
  }
}

function operationFromName(value: string | undefined): KiroPermissionOperation | undefined {
  if (!value) return undefined
  const normalized = normalizedToolName(value)
  return READ_TOOL_OPERATIONS.get(normalized)
    ?? WRITE_TOOL_OPERATIONS.get(normalized)
    ?? COMMAND_TOOL_OPERATIONS.get(normalized)
    ?? naturalLanguageOperation(value)
}

/**
 * Kiro 2.19.0 uses a human-facing title for some permission requests instead
 * of the canonical tool name (for example, `Creating index.html.`). Keep this
 * deliberately narrow: only unambiguous write verbs are inferred, and the
 * path/workspace checks below still have to pass before the user is asked.
 */
function naturalLanguageOperation(value: string): KiroPermissionOperation | undefined {
  return /^(?:create|creating|write|writing|edit|editing|update|updating|modify|modifying|overwrite|overwriting)\b/i.test(value.trim())
    ? 'write'
    : undefined
}

function commandValue(parts: ReturnType<typeof permissionParts>): string | string[] | undefined {
  for (const source of [parts.input, parts.toolCall, parts.params]) {
    if (!source) continue
    for (const key of COMMAND_KEYS) {
      const value = source[key]
      if (typeof value === 'string' && value.trim()) return value.trim()
      if (Array.isArray(value)) {
        const args = value.filter((item): item is string => typeof item === 'string')
        if (args.length === value.length && args.length > 0) return args
      }
    }
  }
  return undefined
}

function commandArguments(value: string | string[]): string[] | undefined {
  if (Array.isArray(value)) {
    return value.length > 0 && value.every(argument => !SHELL_CONTROL.test(argument)) ? value : undefined
  }
  if (SHELL_CONTROL.test(value)) return undefined
  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | undefined
  const push = (): void => {
    if (!current) return
    args.push(current)
    current = ''
  }
  for (const character of value.trim()) {
    if (quote) {
      if (character === quote) quote = undefined
      else current += character
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (/\s/.test(character)) {
      push()
    } else {
      current += character
    }
  }
  if (quote) return undefined
  push()
  return args.length ? args : undefined
}

const ALLOWED_NPM_COMMANDS = new Set([
  'test',
  'run test',
  'run build',
  'run build:web',
  'run check',
])

function projectCommand(
  command: string | string[] | undefined,
): { operation: 'command'; paths: string[] } | undefined {
  const args = commandArguments(command ?? '')
  if (!args || args.length < 2 || basename(args[0] ?? '') !== 'npm') return undefined
  const invocation = args.slice(1).join(' ')
  if (!ALLOWED_NPM_COMMANDS.has(invocation)) return undefined
  return { operation: 'command', paths: [] }
}

function gitWriteOperation(
  command: string | string[] | undefined,
): { operation: 'git-add' | 'git-commit'; paths: string[] } | undefined {
  const args = commandArguments(command ?? '')
  if (!args || args.length < 2 || basename(args[0] ?? '') !== 'git') return undefined
  const subcommand = args[1]
  if (subcommand === 'add') {
    const paths = args.slice(2)
    if (paths[0] === '--') paths.shift()
    if (!paths.length || paths.some(path => !path || path.startsWith('-'))) return undefined
    return { operation: 'git-add', paths }
  }
  if (subcommand === 'commit') {
    if (args.length !== 4 || args[2] !== '-m' || !args[3]?.trim()) return undefined
    return { operation: 'git-commit', paths: [] }
  }
  return undefined
}

function gitOperation(
  command: string | string[] | undefined,
): { operation: 'git-diff' | 'git-status'; paths: string[] } | undefined {
  const args = commandArguments(command ?? '')
  if (!args || args.length < 2 || basename(args[0] ?? '') !== 'git') return undefined
  let index = 1
  const paths: string[] = []
  while (index < args.length && (args[index]?.startsWith('-') ?? false)) {
    const option = args[index]
    if (option === '-C') {
      const path = args[index + 1]
      if (!path) return undefined
      paths.push(path)
      index += 2
      continue
    }
    // A git-dir/work-tree/config or external diff can escape this policy even
    // when the visible command is `git diff`/`git status`.
    if (
      option === '--git-dir'
      || option?.startsWith('--git-dir=')
      || option === '--work-tree'
      || option?.startsWith('--work-tree=')
      || option === '-c'
      || option?.startsWith('-c')
      || option === '--ext-diff'
      || option?.startsWith('--output')
      || option === '-o'
    ) return undefined
    if (!SAFE_GIT_OPTIONS.has(option ?? '')) return undefined
    index += 1
  }
  const subcommand = args[index]
  if (subcommand !== 'diff' && subcommand !== 'status') return undefined
  index += 1
  for (; index < args.length; index += 1) {
    const argument = args[index]
    if (argument === '--') {
      paths.push(...args.slice(index + 1))
      break
    }
    if (argument?.startsWith('-')) {
      if (!SAFE_GIT_OPTIONS.has(argument)) return undefined
      continue
    }
    paths.push(argument ?? '')
  }
  return {
    operation: subcommand === 'diff' ? 'git-diff' : 'git-status',
    paths,
  }
}

function globBase(value: string): string {
  const marker = GLOB_MARKERS.exec(value)?.index
  if (marker === undefined) return value
  const prefix = value.slice(0, marker)
  const slash = Math.max(prefix.lastIndexOf('/'), prefix.lastIndexOf('\\'))
  return slash < 0 ? '.' : prefix.slice(0, slash) || '.'
}

function insideWorkspace(root: string, candidate: string): boolean {
  const distance = relative(root, candidate)
  return distance === '' || (distance !== '..' && !distance.startsWith(`..${sep}`) && !isAbsolute(distance))
}

async function canonicalPathWithin(
  root: string,
  value: string,
  allowMissingLeaf: boolean,
): Promise<boolean> {
  const trimmed = value.trim()
  if (!trimmed || trimmed.includes('\0')) return false
  let candidate = resolve(root, trimmed)
  try {
    return insideWorkspace(root, await realpath(candidate))
  } catch {
    if (!allowMissingLeaf) return false
    let parent = dirname(candidate)
    while (parent !== candidate) {
      try {
        return insideWorkspace(root, await realpath(parent))
      } catch {
        candidate = parent
        parent = dirname(candidate)
      }
    }
    return false
  }
}

async function pathsWithinWorkspace(
  root: string,
  paths: string[],
  allowMissingLeaf: boolean,
): Promise<boolean> {
  return Promise.all(paths.map(path => canonicalPathWithin(root, globBase(path), allowMissingLeaf)))
    .then(results => results.every(Boolean))
}

function optionIdOf(options: KiroJsonValue[], kind: string): string | undefined {
  const option = options.find(value => isJsonObject(value) && value.kind === kind)
  return isJsonObject(option) && typeof option.optionId === 'string' ? option.optionId : undefined
}

function permissionOptions(request: KiroRpcRequest): KiroJsonValue[] {
  const params = isJsonObject(request.params) ? request.params : undefined
  return params && Array.isArray(params.options) ? params.options : []
}

function permissionOutcome(request: KiroRpcRequest, kind: 'allow_once' | 'reject_once'): KiroJsonObject {
  const optionId = optionIdOf(permissionOptions(request), kind)
  if (optionId) return { outcome: 'selected', optionId }
  return { outcome: 'cancelled' }
}

function permissionContext(
  request: KiroRpcRequest,
  parts: ReturnType<typeof permissionParts>,
  operation: KiroPermissionOperation,
  paths: string[],
): KiroPermissionRequest {
  const detailPaths: string[] = []
  collectPathValues(parts.details, detailPaths, [])
  const details = parts.details
    ? detailPaths.length > 0 || paths.length === 0
      ? parts.details
      : { ...parts.details, paths: [...new Set(paths)] }
    : paths.length > 0
      ? { paths: [...new Set(paths)] }
      : undefined
  return {
    request,
    toolName: parts.toolName,
    operation,
    ...(details ? { details } : {}),
    paths,
  }
}

type PermissionAssessment =
  | { context: KiroPermissionRequest }
  | { reason: string }

async function assessPermission(
  access: KiroAccess,
  request: KiroRpcRequest,
  rootPromise: Promise<string | undefined>,
): Promise<PermissionAssessment> {
  if (request.method !== 'session/request_permission') {
    return { reason: `método não suportado: ${request.method}` }
  }
  if (access !== 'repo-read' && access !== 'repo-write') {
    return { reason: `o acesso ${access} não permite acesso ao repositório` }
  }

  const parts = permissionParts(request)
  const namedOperation = operationFromName(parts.toolName)
  // Kiro's natural-language write request may carry `command: "create"` in
  // its serialized rawInput. That field describes the write action; it is not
  // a shell command and must not enter the executor allowlist.
  const command = namedOperation === 'write' ? undefined : commandValue(parts)
  const git = gitOperation(command)
  const gitWrite = gitWriteOperation(command)
  const project = namedOperation === 'command' ? projectCommand(command) : undefined
  if (command !== undefined && namedOperation !== 'command') {
    return { reason: `a ferramenta não é um executor permitido: ${parts.toolName}` }
  }
  if (namedOperation === 'command' && !git && !gitWrite && !project) {
    return { reason: 'comando fora da allowlist do projeto' }
  }
  const operation = git?.operation ?? gitWrite?.operation ?? project?.operation ?? namedOperation
  if (!operation) return { reason: `ferramenta fora da allowlist: ${parts.toolName}` }
  if (access !== 'repo-write' && (operation === 'write' || operation === 'command' || operation === 'git-add' || operation === 'git-commit')) {
    return { reason: `o acesso ${access} não permite escrita ou comandos` }
  }

  const requestedPaths = [
    ...parts.paths,
    ...(operation === 'glob' ? parts.globPatterns : []),
    ...(git?.paths ?? []),
    ...(gitWrite?.paths ?? []),
  ]
  if (operation === 'read' && requestedPaths.length === 0) {
    return { reason: 'a ferramenta de leitura não informou um path' }
  }
  if (operation === 'write' && requestedPaths.length === 0) {
    return { reason: 'a ferramenta de escrita não informou um path' }
  }
  const paths = requestedPaths.length > 0 ? [...new Set(requestedPaths)] : ['.']
  const root = await rootPromise
  if (!root) return { reason: 'o cwd do projeto não pôde ser canonicalizado' }
  const inside = await pathsWithinWorkspace(
    root,
    paths,
    operation === 'write' || operation === 'git-add' || operation.startsWith('git-'),
  )
  if (!inside) return { reason: 'path fora do workspace do projeto' }

  return { context: permissionContext(request, parts, operation, requestedPaths) }
}

function cancelledError(): Error {
  return new Error('Turno do Kiro cancelado.')
}

/**
 * Domain adapter for one Kiro chat participant.
 *
 * It owns no JSON-RPC transport knowledge: initialize/session creation, stream
 * normalization and EOF shutdown remain in KiroAcpClient. The access policy
 * belongs here, at the domain boundary, and is forwarded as the ACP server
 * request handler without changing the transport contract.
 */
export class KiroAdapter {
  private readonly cwd: string
  private readonly access: KiroAccess
  private readonly rootPromise: Promise<string | undefined>
  private readonly onPermissionRequest: KiroPermissionResolver | undefined
  private readonly onLog: ((message: string) => void) | undefined
  private readonly client: KiroAdapterClient
  private sessionId: string | undefined
  private startPromise: Promise<void> | undefined
  private closePromise: Promise<void> | undefined
  private activeEventSink: ((event: KiroAgentEvent) => void) | undefined
  private closed = false

  constructor(options: KiroAdapterOptions) {
    this.cwd = options.cwd
    this.access = options.access ?? 'opinion'
    this.rootPromise = realpath(options.cwd).catch(() => undefined)
    this.onPermissionRequest = options.onPermissionRequest
    this.onLog = options.onLog ?? (message => console.warn(`[Kiro] ${message}`))
    const clientOptions: KiroAcpClientOptions = {
      cwd: options.cwd,
      agentEngine: KIRO_AGENT_ENGINE,
      ...(options.model === undefined ? {} : { model: options.model }),
      onServerRequest: request => this.handleServerRequest(request),
      ...(options.onLog ? { onLog: options.onLog } : {}),
    }
    this.client = options.clientFactory?.(clientOptions) ?? new KiroAcpClient(clientOptions)
  }

  /** Starts one child and one ACP session; repeated calls are idempotent. */
  async start(): Promise<void> {
    if (this.closed) throw new KiroAcpProtocolError('O adapter do Kiro já foi encerrado.')
    if (this.sessionId) return
    if (this.startPromise) return this.startPromise

    const started = this.openSession()
    this.startPromise = started
    try {
      await started
    } catch (error) {
      if (this.startPromise === started) this.startPromise = undefined
      throw error
    }
  }

  /** Runs one prompt in the participant's persistent session. */
  async run(input: KiroAdapterRunInput): Promise<KiroAdapterRunResult> {
    if (input.signal?.aborted) throw cancelledError()
    const prompt = promptForInput(input)
    await this.start()
    if (input.signal?.aborted) throw cancelledError()

    const sessionId = this.sessionId
    if (!sessionId) throw new KiroAcpProtocolError('O adapter do Kiro não tem uma sessão.')

    let text = ''
    let usage: KiroJsonObject | undefined
    let final: KiroPromptEndEvent | undefined
    let settled = false
    const previousEventSink = this.activeEventSink
    this.activeEventSink = input.onEvent
    const cancel = (): void => {
      if (settled) return
      this.client.cancel(sessionId)
    }
    input.signal?.addEventListener('abort', cancel, { once: true })

    try {
      for await (const event of this.client.promptStream(sessionId, prompt)) {
        if (event.type === 'session_update') {
          usage = event.update.usage ?? usage
          const mapped = mapUpdate(event.update)
          if (!mapped) continue
          if (mapped.type === 'claude_delta') text += mapped.delta
          input.onEvent?.(mapped)
          continue
        }

        final = event
        usage = responseUsage(event.response) ?? usage
        settled = true
        break
      }
    } finally {
      input.signal?.removeEventListener('abort', cancel)
      if (this.activeEventSink === input.onEvent) this.activeEventSink = previousEventSink
    }

    if (!final) throw new KiroAcpProtocolError('O prompt do Kiro terminou sem stopReason.')

    const done: KiroAgentEvent = {
      type: 'done',
      stopReason: final.stopReason,
      ...(usage === undefined ? {} : { usage }),
    }
    input.onEvent?.(done)
    return {
      text,
      stopReason: final.stopReason,
      ...(usage === undefined ? {} : { usage }),
    }
  }

  /** Delegates EOF/defensive signal shutdown to the ACP client. */
  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.closed = true
    this.closePromise = this.client.close().then((_result: KiroShutdownResult) => undefined)
    return this.closePromise
  }

  private async openSession(): Promise<void> {
    await this.client.initialize()
    if (this.closed) throw new KiroAcpProtocolError('O adapter do Kiro foi encerrado durante a inicialização.')
    const session: KiroSession = await this.client.newSession(this.cwd)
    this.sessionId = session.sessionId
  }

  private async handleServerRequest(request: KiroRpcRequest): Promise<KiroJsonValue> {
    const assessment = await assessPermission(this.access, request, this.rootPromise)
    if (!('context' in assessment)) {
      this.log(`Permissão Kiro negada: ${assessment.reason}.`)
      this.emitPolicyDenial(request, assessment.reason)
      return { outcome: permissionOutcome(request, 'reject_once') }
    }

    if (!this.onPermissionRequest) {
      this.log('Permissão Kiro negada: nenhuma decisão do usuário foi fornecida.')
      return { outcome: permissionOutcome(request, 'reject_once') }
    }

    let decision: KiroPermissionDecision
    try {
      decision = await this.onPermissionRequest(assessment.context)
    } catch {
      this.log('Permissão Kiro negada: a decisão do usuário falhou.')
      return { outcome: permissionOutcome(request, 'reject_once') }
    }
    if (decision !== 'allow') {
      this.log('Permissão Kiro negada pelo usuário.')
      return { outcome: permissionOutcome(request, 'reject_once') }
    }

    const outcome = permissionOutcome(request, 'allow_once')
    if (outcome.outcome !== 'selected') {
      this.log('Permissão Kiro negada: o runtime não ofereceu allow_once.')
      return { outcome }
    }
    this.log(`Permissão Kiro permitida pelo usuário: ${assessment.context.operation}.`)
    return { outcome }
  }

  private log(message: string): void {
    try {
      this.onLog?.(message)
    } catch {
      // A política não pode abortar uma sessão porque um logger falhou.
    }
  }

  private emitPolicyDenial(request: KiroRpcRequest, reason: string): void {
    if (!this.activeEventSink) return
    const toolName = permissionParts(request).toolName
    try {
      this.activeEventSink({
        type: 'activity',
        toolName: 'Kiro: permissão negada',
        details: `${toolName}: ${reason}`,
        lifecycle: 'completed',
      })
    } catch {
      // A transcript notification cannot turn a safe denial into a failed turn.
    }
  }
}
