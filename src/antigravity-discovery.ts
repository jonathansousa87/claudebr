import { AcpClient, AcpTransportError, type AcpClientOptions, type JsonObject, type JsonValue } from './acp/acp-client.js'
import { AcpAgentManager, ANTIGRAVITY_AGENT_ID, type AcpResolvedExecutable } from './acp/agent-manager.js'

const DEFAULT_COMMAND = 'agy_acp_server.par'
const DEFAULT_ARGS = ['--uid=']
const DEFAULT_AUTH_METHOD = 'oauth-personal'
const DEFAULT_TIMEOUT_MS = 20_000

export type AntigravityModelInfo = {
  id: string
  displayName: string
}

export type AntigravityDiscoveryIssue =
  | 'antigravity-cli-checking'
  | 'antigravity-cli-not-found'
  | 'antigravity-initialize-failed'
  | 'antigravity-auth-failed'
  | 'antigravity-models-empty'
  | 'antigravity-models-invalid'

export type AntigravityDiscovery = {
  status: 'checking' | 'available' | 'unavailable'
  available: boolean
  authenticated: boolean
  version?: string
  error?: string
  issue?: AntigravityDiscoveryIssue
  models: AntigravityModelInfo[]
}

export type AntigravityDiscoveryClient = Pick<
  AcpClient,
  'initialize' | 'authenticate' | 'newSession' | 'close'
>

export type AntigravityDiscoveryOptions = {
  cwd: string
  command?: string
  args?: readonly string[]
  agentManager?: Pick<AcpAgentManager, 'resolveExecutable'>
  authMethodId?: string
  timeoutMs?: number
  createClient?: (options: AcpClientOptions) => AntigravityDiscoveryClient
}

export function checkingAntigravityDiscovery(): AntigravityDiscovery {
  return {
    status: 'checking',
    available: false,
    authenticated: false,
    issue: 'antigravity-cli-checking',
    models: [],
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

function modelEntries(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value
  if (!isRecord(value)) return undefined
  for (const key of ['availableModels', 'models', 'options', 'data']) {
    const nested = value[key]
    const result = Array.isArray(nested) ? nested : modelEntries(nested)
    if (result) return result
  }
  return undefined
}

function parseModel(value: unknown): AntigravityModelInfo | undefined {
  if (typeof value === 'string') {
    const id = value.trim()
    return id ? { id, displayName: id } : undefined
  }
  if (!isRecord(value)) return undefined
  const id = stringField(value, ['modelId', 'model_id', 'id', 'value', 'name'])
  if (!id) return undefined
  return {
    id,
    displayName: stringField(value, ['name', 'displayName', 'display_name', 'label', 'description']) ?? id,
  }
}

/** Extracts only the model entries observed in session/new/configOptions. */
export function parseAntigravityModels(session: JsonObject): AntigravityModelInfo[] {
  const candidates: unknown[] = []
  if (session.models !== undefined) candidates.push(session.models)
  if (session.configOptions !== undefined) {
    const configOptions = Array.isArray(session.configOptions)
      ? session.configOptions
      : [session.configOptions]
    for (const option of configOptions) {
      if (!isRecord(option)) continue
      const id = stringField(option, ['id', 'configId', 'category'])?.toLowerCase()
      if (id !== 'model') continue
      if (option.options !== undefined) candidates.push(option.options)
    }
  }
  const models: AntigravityModelInfo[] = []
  const seen = new Set<string>()
  for (const candidate of candidates) {
    for (const entry of modelEntries(candidate) ?? []) {
      const model = parseModel(entry)
      if (!model || seen.has(model.id)) continue
      seen.add(model.id)
      models.push(model)
    }
  }
  return models
}

function authAdvertised(initialize: JsonObject, methodId: string): boolean {
  return Array.isArray(initialize.authMethods) && initialize.authMethods.some(method => {
    return isRecord(method) && method.id === methodId
  })
}

function versionOf(initialize: JsonObject): string | undefined {
  return isRecord(initialize.agentInfo) ? stringField(initialize.agentInfo, ['version']) : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isNotFound(error: unknown): boolean {
  return error instanceof AcpTransportError && error.reason === 'spawn' && /not found|enoent/i.test(error.message)
}

/**
 * Performs the official ACP probe. Authentication is delegated to the
 * runtime's `authenticate` method; this module never reads credentials or
 * attempts a private login flow.
 */
export async function discoverAntigravity(options: AntigravityDiscoveryOptions): Promise<AntigravityDiscovery> {
  const authMethodId = options.authMethodId ?? DEFAULT_AUTH_METHOD
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  let client: AntigravityDiscoveryClient | undefined
  try {
    let resolved: AcpResolvedExecutable | undefined
    // The injected client is a test seam. Production discovery always asks
    // the manager first, so a managed cache wins over PATH and no download is
    // triggered by this probe.
    if (options.command === undefined && options.args === undefined && (!options.createClient || options.agentManager)) {
      const manager = options.agentManager ?? new AcpAgentManager()
      resolved = await manager.resolveExecutable(ANTIGRAVITY_AGENT_ID)
      if (!resolved) {
        return {
          status: 'unavailable',
          available: false,
          authenticated: false,
          error: 'Antigravity não está instalado no cache gerenciado nem disponível no PATH. Use “Instalar Antigravity”.',
          issue: 'antigravity-cli-not-found',
          models: [],
        }
      }
    }
    const clientOptions: AcpClientOptions = {
      command: options.command ?? resolved?.command ?? DEFAULT_COMMAND,
      args: options.args ?? resolved?.args ?? DEFAULT_ARGS,
      cwd: options.cwd,
      requestTimeoutMs: timeoutMs,
      shutdownTimeoutMs: 1_000,
      killTimeoutMs: 500,
    }
    client = options.createClient?.(clientOptions) ?? new AcpClient(clientOptions)
    const initialize = await client.initialize()
    const initializeObject = initialize as JsonObject
    if (!authAdvertised(initializeObject, authMethodId)) {
      return {
        status: 'unavailable',
        available: false,
        authenticated: false,
        version: versionOf(initializeObject),
        error: `O método de autenticação ${authMethodId} não foi anunciado pelo Antigravity.`,
        issue: 'antigravity-auth-failed',
        models: [],
      }
    }
    await client.authenticate(authMethodId)
    const session = await client.newSession(options.cwd)
    const models = parseAntigravityModels(session as JsonObject)
    return {
      status: 'available',
      available: true,
      authenticated: true,
      ...(versionOf(initializeObject) ? { version: versionOf(initializeObject) } : {}),
      ...(models.length ? {} : {
        error: 'O Antigravity não anunciou modelos selecionáveis em session/new.',
        issue: 'antigravity-models-empty' as const,
      }),
      models,
    }
  } catch (error) {
    const notFound = isNotFound(error)
    const auth = /auth|login|oauth|credential|sign.?in/i.test(messageOf(error))
    return {
      status: 'unavailable',
      available: false,
      authenticated: false,
      error: notFound
        ? 'agy_acp_server.par não encontrado no PATH.'
        : messageOf(error),
      issue: notFound
        ? 'antigravity-cli-not-found'
        : auth
          ? 'antigravity-auth-failed'
          : 'antigravity-initialize-failed',
      models: [],
    }
  } finally {
    await client?.close().catch(() => undefined)
  }
}
