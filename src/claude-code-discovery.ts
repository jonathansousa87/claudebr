import {
  AcpClient,
  AcpTransportError,
  type AcpClientOptions,
  type InitializeResult,
  type JsonObject,
} from './acp/acp-client.js'

const DEFAULT_COMMAND = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const DEFAULT_ARGS = ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0']
const DEFAULT_TIMEOUT_MS = 20_000

export type ClaudeCodeModelInfo = {
  id: string
  displayName: string
  supportedEfforts?: string[]
}

export type ClaudeCodeDiscoveryIssue =
  | 'claude-code-checking'
  | 'claude-code-not-found'
  | 'claude-code-initialize-failed'
  | 'claude-code-auth-failed'
  | 'claude-code-session-failed'
  | 'claude-code-models-invalid'
  | 'claude-code-models-empty'

export type ClaudeCodeDiscovery = {
  status: 'checking' | 'available' | 'unavailable'
  available: boolean
  authenticated: boolean
  version?: string
  error?: string
  issue?: ClaudeCodeDiscoveryIssue
  models: ClaudeCodeModelInfo[]
  effortLevels: string[]
}

export type ClaudeCodeDiscoveryClient = Pick<
  AcpClient,
  'initialize' | 'authenticate' | 'newSession' | 'close'
>

export type ClaudeCodeDiscoveryOptions = {
  cwd: string
  command?: string
  args?: readonly string[]
  authMethodId?: string
  timeoutMs?: number
  createClient?: (options: AcpClientOptions) => ClaudeCodeDiscoveryClient
}

export function checkingClaudeCodeDiscovery(): ClaudeCodeDiscovery {
  return {
    status: 'checking',
    available: false,
    authenticated: false,
    issue: 'claude-code-checking',
    models: [],
    effortLevels: [],
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringField(value: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const candidate = value[key]
    if (typeof candidate !== 'string') continue
    const result = candidate.trim()
    if (result) return result
  }
  return undefined
}

function optionEntries(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (!isRecord(value)) return []
  for (const key of ['options', 'availableModels', 'models', 'data']) {
    if (value[key] !== undefined) return optionEntries(value[key])
  }
  return []
}

function optionId(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (!isRecord(value)) return undefined
  return stringField(value, ['value', 'id', 'modelId', 'model_id', 'name'])
}

function optionLabel(value: unknown, fallback: string): string {
  if (!isRecord(value)) return fallback
  return stringField(value, ['name', 'displayName', 'display_name', 'label']) ?? fallback
}

function configOption(session: JsonObject, id: string): Record<string, unknown> | undefined {
  if (!Array.isArray(session.configOptions)) return undefined
  return session.configOptions.find(value => {
    if (!isRecord(value)) return false
    return stringField(value, ['id', 'configId', 'category'])?.toLowerCase() === id
  }) as Record<string, unknown> | undefined
}

/** Reads only model and effort options announced by the real `session/new`. */
export function parseClaudeCodeCatalog(session: JsonObject): {
  models: ClaudeCodeModelInfo[]
  effortLevels: string[]
  issue?: Extract<ClaudeCodeDiscoveryIssue, `claude-code-models-${string}`>
} {
  const modelOption = configOption(session, 'model')
  const effortOption = configOption(session, 'effort')
  if (!modelOption || !Array.isArray(modelOption.options)) {
    return { models: [], effortLevels: [], issue: 'claude-code-models-invalid' }
  }

  const effortLevels = [...new Set(optionEntries(effortOption?.options)
    .map(optionId)
    .filter((value): value is string => Boolean(value) && value !== 'default'))]
  const models: ClaudeCodeModelInfo[] = []
  const seen = new Set<string>()
  for (const entry of optionEntries(modelOption.options)) {
    const id = optionId(entry)
    if (!id || seen.has(id)) continue
    seen.add(id)
    models.push({
      id,
      displayName: optionLabel(entry, id),
      ...(effortLevels.length ? { supportedEfforts: [...effortLevels] } : {}),
    })
  }
  return models.length
    ? { models, effortLevels }
    : { models: [], effortLevels, issue: 'claude-code-models-empty' }
}

function initializeVersion(result: InitializeResult): string | undefined {
  if (!isRecord(result.agentInfo)) return undefined
  return stringField(result.agentInfo, ['version'])
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function notFound(error: unknown): boolean {
  return error instanceof AcpTransportError && error.reason === 'spawn' && /enoent|not found/i.test(error.message)
}

function authMethodAdvertised(result: InitializeResult, methodId: string): boolean {
  return Array.isArray(result.authMethods) && result.authMethods.some(value => (
    isRecord(value) && value.id === methodId
  ))
}

/**
 * Probes the official Claude ACP distribution. It never reads credentials and
 * never chooses an authentication method implicitly; when a caller supplies a
 * method id it is checked against `initialize.authMethods` first.
 */
export async function discoverClaudeCode(options: ClaudeCodeDiscoveryOptions): Promise<ClaudeCodeDiscovery> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  let client: ClaudeCodeDiscoveryClient | undefined
  try {
    client = options.createClient?.({
      command: options.command ?? DEFAULT_COMMAND,
      args: options.args ?? DEFAULT_ARGS,
      cwd: options.cwd,
      requestTimeoutMs: timeoutMs,
      shutdownTimeoutMs: 1_000,
      killTimeoutMs: 500,
    }) ?? new AcpClient({
      command: options.command ?? DEFAULT_COMMAND,
      args: options.args ?? DEFAULT_ARGS,
      cwd: options.cwd,
      requestTimeoutMs: timeoutMs,
      shutdownTimeoutMs: 1_000,
      killTimeoutMs: 500,
    })
    const initialize = await client.initialize()
    if (options.authMethodId !== undefined) {
      if (!authMethodAdvertised(initialize, options.authMethodId)) {
        return {
          status: 'unavailable',
          available: false,
          authenticated: false,
          version: initializeVersion(initialize),
          error: `O método de autenticação ${options.authMethodId} não foi anunciado pelo Claude Code.`,
          issue: 'claude-code-auth-failed',
          models: [],
          effortLevels: [],
        }
      }
      await client.authenticate(options.authMethodId)
    }
    const session = await client.newSession(options.cwd)
    const catalog = parseClaudeCodeCatalog(session)
    return {
      status: catalog.models.length ? 'available' : 'unavailable',
      available: catalog.models.length > 0,
      authenticated: true,
      version: initializeVersion(initialize),
      ...(catalog.issue ? { error: catalog.issue === 'claude-code-models-empty' ? 'O Claude Code não anunciou modelos.' : 'O Claude Code retornou um catálogo inválido.' } : {}),
      ...(catalog.issue ? { issue: catalog.issue } : {}),
      models: catalog.models,
      effortLevels: catalog.effortLevels,
    }
  } catch (error) {
    return {
      status: 'unavailable',
      available: false,
      authenticated: false,
      error: messageOf(error),
      issue: notFound(error) ? 'claude-code-not-found' : 'claude-code-session-failed',
      models: [],
      effortLevels: [],
    }
  } finally {
    await client?.close().catch(() => undefined)
  }
}
