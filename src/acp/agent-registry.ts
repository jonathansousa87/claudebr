import { URL } from 'node:url'

export const ACP_REGISTRY_URL = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json'
const REGISTRY_FETCH_TIMEOUT_MS = 10_000

export const ACP_PLATFORMS = [
  'darwin-aarch64',
  'darwin-x86_64',
  'linux-aarch64',
  'linux-x86_64',
  'windows-aarch64',
  'windows-x86_64',
] as const

export type AcpPlatform = (typeof ACP_PLATFORMS)[number]

export type AcpBinaryTarget = {
  archive: string
  cmd: string
  args?: string[]
  sha256?: string
  /** Kept in memory only when supplied by the Registry; never persisted by the manager. */
  env?: Record<string, string>
}

export type AcpPackageDistribution = {
  package?: string
  version?: string
  args?: string[]
}

export type AcpAgentDistribution = {
  binary?: Partial<Record<AcpPlatform, AcpBinaryTarget>>
  npx?: AcpPackageDistribution
  uvx?: AcpPackageDistribution
}

export type AcpAgentManifest = {
  id: string
  name: string
  version: string
  description?: string
  distribution: AcpAgentDistribution
}

export type AcpRegistryDocument = {
  version: string
  agents: AcpAgentManifest[]
}

export type AcpRegistryFetchJson = (url: string) => Promise<unknown>

export type AcpAgentRegistryOptions = {
  indexUrl?: string
  fetchJson?: AcpRegistryFetchJson
}

export class AcpAgentRegistryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AcpAgentRegistryError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AcpAgentRegistryError(`Campo obrigatório inválido no Registry: ${field}.`)
  }
  return value.trim()
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  return requiredString(value, field)
}

function assertHttpsUrl(value: string, field: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new AcpAgentRegistryError(`URL inválida no Registry: ${field}.`)
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || [...parsed.searchParams.keys()].some(key => /token|secret|password|credential|oauth|api[_-]?key/i.test(key))) {
    throw new AcpAgentRegistryError(`A URL do Registry precisa usar HTTPS: ${field}.`)
  }
  return parsed.toString()
}

function safeCommand(value: string): string {
  const normalized = value.replaceAll('\\', '/')
  const segments = normalized.split('/')
  if (
    normalized.startsWith('/') ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.includes('\u0000') ||
    segments.some(segment => segment === '..') ||
    !/^\.?\/?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*$/.test(normalized)
  ) {
    throw new AcpAgentRegistryError('O comando do Registry precisa ser um caminho relativo seguro.')
  }
  return normalized
}

function stringArray(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new AcpAgentRegistryError(`Lista inválida no Registry: ${field}.`)
  }
  return value.map(item => item.trim())
}

function parsePackageDistribution(value: unknown, field: string): AcpPackageDistribution {
  if (!isRecord(value)) throw new AcpAgentRegistryError(`Distribuição inválida no Registry: ${field}.`)
  const packageName = value.package === undefined ? undefined : requiredString(value.package, `${field}.package`)
  const version = value.version === undefined ? undefined : requiredString(value.version, `${field}.version`)
  const args = stringArray(value.args, `${field}.args`)
  // Only public package metadata is interpreted. In particular, env/token
  // fields from a future distribution are intentionally not copied.
  return {
    ...(packageName ? { package: packageName } : {}),
    ...(version ? { version } : {}),
    ...(args ? { args } : {}),
  }
}

function parseBinaryTarget(value: unknown, platform: AcpPlatform): AcpBinaryTarget {
  if (!isRecord(value)) throw new AcpAgentRegistryError(`Alvo binário inválido no Registry: ${platform}.`)
  const archive = assertHttpsUrl(requiredString(value.archive, `${platform}.archive`), `${platform}.archive`)
  const cmd = safeCommand(requiredString(value.cmd, `${platform}.cmd`))
  const args = stringArray(value.args, `${platform}.args`)
  const sha256 = value.sha256 === undefined ? undefined : requiredString(value.sha256, `${platform}.sha256`).toLowerCase()
  if (sha256 !== undefined && !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new AcpAgentRegistryError(`Checksum sha256 inválido no Registry: ${platform}.`)
  }

  const env: Record<string, string> = {}
  if (isRecord(value.env)) {
    // Environment values are not persisted in install.json. Keeping only
    // non-sensitive public values in memory leaves room for future Registry
    // distributions without allowing credentials into the cache metadata.
    for (const [key, candidate] of Object.entries(value.env)) {
      if (!/^[A-Z][A-Z0-9_]*$/.test(key) || typeof candidate !== 'string') continue
      if (/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|OAUTH|API[_-]?KEY)/i.test(key)) continue
      env[key] = candidate
    }
  }

  return {
    archive,
    cmd,
    ...(args ? { args } : {}),
    ...(sha256 ? { sha256 } : {}),
    ...(Object.keys(env).length ? { env } : {}),
  }
}

function parseAgent(value: unknown, index: number): AcpAgentManifest {
  if (!isRecord(value)) throw new AcpAgentRegistryError(`Agente inválido no Registry na posição ${index}.`)
  const id = requiredString(value.id, `agents[${index}].id`)
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(id)) {
    throw new AcpAgentRegistryError(`Identificador de agente inválido no Registry: ${id}.`)
  }
  const name = requiredString(value.name, `agents[${index}].name`)
  const version = requiredString(value.version, `agents[${index}].version`)
  if (!isRecord(value.distribution)) {
    throw new AcpAgentRegistryError(`Distribuição ausente para o agente ${id}.`)
  }

  const distribution: AcpAgentDistribution = {}
  if (value.distribution.binary !== undefined) {
    if (!isRecord(value.distribution.binary)) {
      throw new AcpAgentRegistryError(`Distribuição binária inválida para o agente ${id}.`)
    }
    const binary: Partial<Record<AcpPlatform, AcpBinaryTarget>> = {}
    for (const platform of ACP_PLATFORMS) {
      if (value.distribution.binary[platform] !== undefined) {
        binary[platform] = parseBinaryTarget(value.distribution.binary[platform], platform)
      }
    }
    if (!Object.keys(binary).length) {
      throw new AcpAgentRegistryError(`A distribuição binária do agente ${id} não possui alvos suportados.`)
    }
    distribution.binary = binary
  }
  if (value.distribution.npx !== undefined) {
    distribution.npx = parsePackageDistribution(value.distribution.npx, `${id}.distribution.npx`)
  }
  if (value.distribution.uvx !== undefined) {
    distribution.uvx = parsePackageDistribution(value.distribution.uvx, `${id}.distribution.uvx`)
  }
  if (!distribution.binary && !distribution.npx && !distribution.uvx) {
    throw new AcpAgentRegistryError(`O agente ${id} não possui distribuição suportada.`)
  }

  const description = optionalString(value.description, `agents[${index}].description`)
  return {
    id,
    name,
    version,
    ...(description ? { description } : {}),
    distribution,
  }
}

/** Validates and projects the official Registry document into public data. */
export function parseAcpRegistry(value: unknown): AcpRegistryDocument {
  if (!isRecord(value)) throw new AcpAgentRegistryError('O manifesto do Registry não é um objeto JSON.')
  const version = requiredString(value.version, 'version')
  if (!Array.isArray(value.agents)) throw new AcpAgentRegistryError('O manifesto do Registry não possui agents.')
  const agents = value.agents.map((agent, index) => parseAgent(agent, index))
  const ids = new Set<string>()
  for (const agent of agents) {
    if (ids.has(agent.id)) throw new AcpAgentRegistryError(`Agente duplicado no Registry: ${agent.id}.`)
    ids.add(agent.id)
  }
  return { version, agents }
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(REGISTRY_FETCH_TIMEOUT_MS) })
  if (!response.ok) throw new AcpAgentRegistryError(`Não foi possível consultar o ACP Registry (${response.status}).`)
  return response.json()
}

/** Read-only client for the official ACP Registry index. */
export class AcpAgentRegistry {
  private readonly indexUrl: string
  private readonly fetchJson: AcpRegistryFetchJson
  private documentPromise: Promise<AcpRegistryDocument> | undefined

  constructor(options: AcpAgentRegistryOptions = {}) {
    this.indexUrl = options.indexUrl ?? ACP_REGISTRY_URL
    this.fetchJson = options.fetchJson ?? defaultFetchJson
  }

  async getDocument(options: { refresh?: boolean } = {}): Promise<AcpRegistryDocument> {
    if (options.refresh) this.documentPromise = undefined
    if (!this.documentPromise) {
      this.documentPromise = this.fetchJson(this.indexUrl).then(parseAcpRegistry)
    }
    return this.documentPromise
  }

  async getAgent(agentId: string, options: { refresh?: boolean } = {}): Promise<AcpAgentManifest | undefined> {
    const document = await this.getDocument(options)
    return document.agents.find(agent => agent.id === agentId)
  }

  async getBinaryTarget(agentId: string, platform: AcpPlatform, options: { refresh?: boolean } = {}): Promise<AcpBinaryTarget | undefined> {
    const agent = await this.getAgent(agentId, options)
    return agent?.distribution.binary?.[platform]
  }
}
