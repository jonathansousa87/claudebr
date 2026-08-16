import { access, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export type ClaudeProviderProfile = {
  id: 'primary' | 'implementer'
  role: 'subscription' | 'gateway'
  configDir: string
  label: string
}

export type ClaudeProviderProfiles = Record<ClaudeProviderProfile['id'], ClaudeProviderProfile>

export type ProviderProfileIssue =
  | 'missing-config'
  | 'directory-collision'
  | 'credential-collision'
  | 'route-collision'
  | 'unavailable'

export type ProviderProfileStatus = {
  id: ClaudeProviderProfile['id']
  ready: boolean
  issue?: ProviderProfileIssue
}

export type ProviderProfileStatuses = Record<ClaudeProviderProfile['id'], ProviderProfileStatus>

export type PublicProviderProfile = {
  id: ClaudeProviderProfile['id']
  role: ClaudeProviderProfile['role']
  label: string
  ready: boolean
  issue?: ProviderProfileIssue
}

export type ProviderDiscoverySnapshot = {
  status: 'checking' | 'settled'
  profiles: PublicProviderProfile[]
}

export type ProfileFileAccess = {
  exists(path: string): Promise<boolean>
  readText(path: string): Promise<string>
}

const ISOLATED_PROVIDER_VARIABLES = new Set([
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
])

export function defaultClaudeProviderProfiles(
  homeDirectory: string = homedir(),
): ClaudeProviderProfiles {
  return {
    primary: {
      id: 'primary',
      role: 'subscription',
      configDir: join(homeDirectory, '.claude'),
      label: 'Assinatura Anthropic',
    },
    implementer: {
      id: 'implementer',
      role: 'gateway',
      configDir: join(homeDirectory, '.claudebr', 'profiles', 'implementer'),
      label: 'Implementador econômico',
    },
  }
}

function isProviderVariable(name: string): boolean {
  const normalized = name.toUpperCase()
  return normalized.startsWith('ANTHROPIC_') || ISOLATED_PROVIDER_VARIABLES.has(normalized)
}

export function buildClaudeEnvironment(input: {
  inherited: NodeJS.ProcessEnv
  profile: ClaudeProviderProfile
}): NodeJS.ProcessEnv {
  const environment = Object.fromEntries(
    Object.entries(input.inherited).filter(([name]) => !isProviderVariable(name)),
  )
  if (input.profile.role === 'gateway') {
    environment.CLAUDE_CONFIG_DIR = input.profile.configDir
  }
  return environment
}

export function claudeProfileSdkOptions(
  profile: ClaudeProviderProfile,
  inherited: NodeJS.ProcessEnv = process.env,
): {
  env: NodeJS.ProcessEnv
  settingSources: ['user', 'project', 'local']
} {
  return {
    env: buildClaudeEnvironment({ inherited, profile }),
    settingSources: ['user', 'project', 'local'],
  }
}

const PROFILE_ISSUE_MESSAGES: Record<ProviderProfileIssue, string> = {
  'missing-config': 'não possui uma configuração de gateway completa',
  'directory-collision': 'usa o mesmo diretório de configuração de outro perfil',
  'credential-collision': 'contém credenciais da assinatura Anthropic',
  'route-collision': 'contém uma rota de provedor incompatível com seu papel',
  unavailable: 'possui uma configuração inválida ou indisponível',
}

export function assertProviderProfileReady(status: ProviderProfileStatus): void {
  if (status.ready) return
  const label = status.id === 'primary' ? 'Assinatura Anthropic' : 'Implementador econômico'
  const detail = status.issue ? PROFILE_ISSUE_MESSAGES[status.issue] : 'não está disponível'
  throw new Error(`${label}: ${detail}. Revise o perfil local antes de continuar.`)
}

const nodeProfileFiles: ProfileFileAccess = {
  async exists(path) {
    try {
      await access(path)
      return true
    } catch {
      return false
    }
  },
  readText: path => readFile(path, 'utf8'),
}

function comparablePath(path: string): string {
  const absolute = resolve(path)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

function settingsEnvironment(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const env = (parsed as { env?: unknown }).env
  return env && typeof env === 'object' && !Array.isArray(env)
    ? (env as Record<string, unknown>)
    : {}
}

function hasValue(environment: Record<string, unknown>, name: string): boolean {
  const value = environment[name]
  return typeof value === 'string' ? value.trim().length > 0 : value !== undefined
}

export async function validateClaudeProviderProfiles(
  profiles: ClaudeProviderProfiles,
  files: ProfileFileAccess = nodeProfileFiles,
): Promise<ProviderProfileStatuses> {
  if (comparablePath(profiles.primary.configDir) === comparablePath(profiles.implementer.configDir)) {
    return {
      primary: { id: 'primary', ready: false, issue: 'directory-collision' },
      implementer: { id: 'implementer', ready: false, issue: 'directory-collision' },
    }
  }

  const primary = await validatePrimaryProfile(profiles.primary, files)
  const implementer = await validateImplementerProfile(profiles.implementer, files)
  return { primary, implementer }
}

function publicProviderProfiles(
  profiles: ClaudeProviderProfiles,
  statuses?: ProviderProfileStatuses,
): PublicProviderProfile[] {
  return (['primary', 'implementer'] as const).map(id => ({
    id,
    role: profiles[id].role,
    label: profiles[id].label,
    ready: statuses?.[id].ready ?? false,
    ...(statuses?.[id].issue ? { issue: statuses[id].issue } : {}),
  }))
}

export function checkingProviderDiscovery(
  profiles: ClaudeProviderProfiles,
): ProviderDiscoverySnapshot {
  return { status: 'checking', profiles: publicProviderProfiles(profiles) }
}

export function unavailableProviderDiscovery(
  profiles: ClaudeProviderProfiles,
): ProviderDiscoverySnapshot {
  return {
    status: 'settled',
    profiles: publicProviderProfiles(profiles, {
      primary: { id: 'primary', ready: false, issue: 'unavailable' },
      implementer: { id: 'implementer', ready: false, issue: 'unavailable' },
    }),
  }
}

export async function discoverClaudeProviderProfiles(input: {
  profiles: ClaudeProviderProfiles
  statuses: ProviderProfileStatuses
  probeImplementer: (signal: AbortSignal) => Promise<void>
  signal: AbortSignal
  timeoutMs: number
}): Promise<ProviderDiscoverySnapshot> {
  let implementer = input.statuses.implementer
  if (implementer.ready) {
    try {
      await probeWithTimeout(input.probeImplementer, input.timeoutMs, input.signal)
    } catch {
      implementer = { id: 'implementer', ready: false, issue: 'unavailable' }
    }
  }
  return {
    status: 'settled',
    profiles: publicProviderProfiles(input.profiles, {
      primary: input.statuses.primary,
      implementer,
    }),
  }
}

async function probeWithTimeout(
  probe: (signal: AbortSignal) => Promise<void>,
  timeoutMs: number,
  parentSignal: AbortSignal,
): Promise<void> {
  if (parentSignal.aborted) throw new Error('A verificação do perfil foi cancelada.')
  const controller = new AbortController()
  const abort = () => controller.abort()
  parentSignal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, timeoutMs)
  const aborted = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener(
      'abort',
      () => reject(new Error('A verificação do perfil excedeu o tempo limite.')),
      { once: true },
    )
  })
  try {
    await Promise.race([probe(controller.signal), aborted])
  } finally {
    clearTimeout(timer)
    parentSignal.removeEventListener('abort', abort)
  }
}

async function validatePrimaryProfile(
  profile: ClaudeProviderProfile,
  files: ProfileFileAccess,
): Promise<ProviderProfileStatus> {
  const settingsPath = join(profile.configDir, 'settings.json')
  if (!(await files.exists(settingsPath))) return { id: 'primary', ready: true }
  try {
    const environment = settingsEnvironment(await files.readText(settingsPath))
    const hasExternalRoute = [
      'ANTHROPIC_BASE_URL',
      'ANTHROPIC_AUTH_TOKEN',
      'ANTHROPIC_API_KEY',
      'CLAUDE_CODE_USE_BEDROCK',
      'CLAUDE_CODE_USE_VERTEX',
      'CLAUDE_CODE_USE_FOUNDRY',
    ].some(name => hasValue(environment, name))
    return hasExternalRoute
      ? { id: 'primary', ready: false, issue: 'route-collision' }
      : { id: 'primary', ready: true }
  } catch {
    return { id: 'primary', ready: false, issue: 'unavailable' }
  }
}

async function validateImplementerProfile(
  profile: ClaudeProviderProfile,
  files: ProfileFileAccess,
): Promise<ProviderProfileStatus> {
  if (await files.exists(join(profile.configDir, '.credentials.json'))) {
    return { id: 'implementer', ready: false, issue: 'credential-collision' }
  }
  const settingsPath = join(profile.configDir, 'settings.json')
  if (!(await files.exists(settingsPath))) {
    return { id: 'implementer', ready: false, issue: 'missing-config' }
  }
  try {
    const environment = settingsEnvironment(await files.readText(settingsPath))
    const hasRoute = hasValue(environment, 'ANTHROPIC_BASE_URL')
    const hasAuthentication =
      hasValue(environment, 'ANTHROPIC_AUTH_TOKEN') || hasValue(environment, 'ANTHROPIC_API_KEY')
    return hasRoute && hasAuthentication
      ? { id: 'implementer', ready: true }
      : { id: 'implementer', ready: false, issue: 'missing-config' }
  } catch {
    return { id: 'implementer', ready: false, issue: 'unavailable' }
  }
}
