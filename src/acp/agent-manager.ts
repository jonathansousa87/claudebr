import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { constants as fsConstants, createReadStream, createWriteStream } from 'node:fs'
import {
  access,
  chmod,
  copyFile,
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

import {
  AcpAgentRegistry,
  type AcpAgentManifest,
  type AcpBinaryTarget,
  type AcpPlatform,
} from './agent-registry.js'

const execFileAsync = promisify(execFile)
const ANTIGRAVITY_AGENT_ID = 'antigravity-acp'
const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024 * 1024
const MAX_ARCHIVE_LIST_BYTES = 32 * 1024 * 1024

export type AcpArchiveDownloader = (url: string, destination: string) => Promise<void>
export type AcpArchiveExtractor = (
  archivePath: string,
  destination: string,
  target: AcpBinaryTarget,
) => Promise<void>

export type AcpInstallMetadata = {
  agentId: string
  version: string
  platform: AcpPlatform
  source: string
  sha256: string
  checksum: 'verified' | 'checksum unavailable'
  installedAt: string
  command: string
  args: string[]
  pinned: true
}

export type AcpResolvedExecutable = {
  agentId: string
  version?: string
  platform: AcpPlatform
  command: string
  args: string[]
  source: 'managed-cache' | 'path'
  installPath?: string
}

export type AcpInstalledVersion = {
  version: string
  platform: AcpPlatform
  path: string
  metadata: AcpInstallMetadata
}

export type AcpAgentAvailability =
  | 'not-installed'
  | 'available'
  | 'update-available'
  | 'unsupported'
  | 'unavailable'

export type AcpAgentStatus = {
  agentId: string
  name?: string
  platform?: AcpPlatform
  status: AcpAgentAvailability
  installed?: AcpInstalledVersion
  installedVersions: AcpInstalledVersion[]
  registryVersion?: string
  executable?: AcpResolvedExecutable
  error?: string
}

export type AcpAgentManagerPort = Pick<
  AcpAgentManager,
  'status' | 'install' | 'update' | 'remove' | 'resolveExecutable'
>

export type AcpAgentManagerOptions = {
  registry?: AcpAgentRegistry
  cacheRoot?: string
  /** Accepts an ACP platform id for tests or a Node platform name in production. */
  platform?: NodeJS.Platform | AcpPlatform | string
  arch?: string
  pathEnv?: string
  now?: () => Date
  downloadArchive?: AcpArchiveDownloader
  extractArchive?: AcpArchiveExtractor
  onDiagnostic?: (message: string) => void
}

export type AcpAgentManagerErrorCode =
  | 'platform-not-supported'
  | 'agent-not-found'
  | 'distribution-not-supported'
  | 'already-installed'
  | 'installation-invalid'
  | 'checksum-mismatch'

export class AcpAgentManagerError extends Error {
  readonly code: AcpAgentManagerErrorCode

  constructor(code: AcpAgentManagerErrorCode, message: string) {
    super(message)
    this.name = 'AcpAgentManagerError'
    this.code = code
  }
}

export function resolveAcpPlatform(
  platform: NodeJS.Platform | AcpPlatform | string = process.platform,
  arch: string = process.arch,
): AcpPlatform | undefined {
  if (
    platform === 'darwin-aarch64' ||
    platform === 'darwin-x86_64' ||
    platform === 'linux-aarch64' ||
    platform === 'linux-x86_64' ||
    platform === 'windows-aarch64' ||
    platform === 'windows-x86_64'
  ) return platform

  const normalizedArch = arch === 'amd64' ? 'x64' : arch
  const suffix = normalizedArch === 'arm64'
    ? 'aarch64'
    : normalizedArch === 'x64'
      ? 'x86_64'
      : undefined
  if (!suffix) return undefined
  if (platform === 'darwin') return `darwin-${suffix}`
  if (platform === 'linux') return `linux-${suffix}`
  if (platform === 'win32') return `windows-${suffix}`
  return undefined
}

export function defaultAcpAgentCacheRoot(): string {
  const dataRoot = process.env.XDG_DATA_HOME?.trim() || join(homedir(), '.local', 'share')
  return join(dataRoot, 'claudebr', 'agents')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function safeSegment(value: string, field: string): string {
  if (!value || value === '.' || value === '..' || value.includes('/') || value.includes('\\') || value.includes('\u0000')) {
    throw new AcpAgentManagerError('installation-invalid', `${field} inválido.`)
  }
  return value
}

function relativeCommand(command: string): string {
  const normalized = command.replaceAll('\\', '/')
  if (
    isAbsolute(normalized) ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.includes('\u0000') ||
    normalized.split('/').some(part => part === '..')
  ) {
    throw new AcpAgentManagerError('installation-invalid', 'O comando do agente não é um caminho relativo seguro.')
  }
  return normalized.replace(/^\.\//, '')
}

function within(root: string, candidate: string): boolean {
  const relativePath = relative(root, candidate)
  return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath))
}

function versionParts(version: string): Array<number | string> {
  return version.split(/[.+-]/u).map(part => /^\d+$/u.test(part) ? Number(part) : part)
}

function compareVersions(left: string, right: string): number {
  const a = versionParts(left)
  const b = versionParts(right)
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const first = a[index] ?? 0
    const second = b[index] ?? 0
    if (typeof first === 'number' && typeof second === 'number') {
      if (first !== second) return first > second ? 1 : -1
      continue
    }
    const firstText = String(first)
    const secondText = String(second)
    if (firstText !== secondText) return firstText > secondText ? 1 : -1
  }
  return 0
}

function pathSeparatorFor(platform: AcpPlatform): string {
  return platform.startsWith('windows-') ? ';' : ':'
}

function commandName(command: string): string {
  return basename(relativeCommand(command))
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    const details = await stat(path)
    if (!details.isFile()) return false
    await access(path, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

async function findOnPath(name: string, pathEnv: string, separator: string): Promise<string | undefined> {
  for (const entry of pathEnv.split(separator)) {
    const directory = entry || '.'
    const candidate = resolve(directory, name)
    if (await isExecutable(candidate)) return candidate
  }
  return undefined
}

async function readJsonFile(path: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch {
    return undefined
  }
}

function metadataFrom(value: unknown): AcpInstallMetadata | undefined {
  if (!isRecord(value)) return undefined
  if (
    typeof value.agentId !== 'string' ||
    typeof value.version !== 'string' ||
    typeof value.platform !== 'string' ||
    typeof value.source !== 'string' ||
    typeof value.sha256 !== 'string' ||
    (value.checksum !== 'verified' && value.checksum !== 'checksum unavailable') ||
    typeof value.installedAt !== 'string' ||
    typeof value.command !== 'string' ||
    !Array.isArray(value.args) ||
    value.args.some(arg => typeof arg !== 'string') ||
    value.pinned !== true
  ) return undefined
  if (!/^[0-9a-f]{64}$/u.test(value.sha256)) return undefined
  if (!/^[a-z0-9][a-z0-9._-]*$/u.test(value.agentId)) return undefined
  if (!value.version || !value.platform || !value.source || !value.installedAt) return undefined
  return {
    agentId: value.agentId,
    version: value.version,
    platform: value.platform as AcpPlatform,
    source: value.source,
    sha256: value.sha256,
    checksum: value.checksum,
    installedAt: value.installedAt,
    command: value.command,
    args: [...value.args],
    pinned: true,
  }
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function archiveKind(url: string): 'zip' | 'tar' | 'raw' {
  let pathname = url
  try {
    pathname = new URL(url).pathname
  } catch {
    // The Registry parser has already rejected malformed archive URLs.
  }
  const lower = pathname.toLowerCase()
  if (lower.endsWith('.zip')) return 'zip'
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz') || lower.endsWith('.tar.bz2') || lower.endsWith('.tbz2')) return 'tar'
  return 'raw'
}

function validateArchiveEntry(entry: string): void {
  const normalized = entry.replaceAll('\\', '/')
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.includes('\u0000') ||
    normalized.split('/').some(part => part === '..')
  ) throw new AcpAgentManagerError('installation-invalid', 'O arquivo do agente contém um caminho inseguro.')
}

async function listArchiveEntries(command: string, args: string[]): Promise<string[]> {
  const result = await execFileAsync(command, args, {
    shell: false,
    maxBuffer: MAX_ARCHIVE_LIST_BYTES,
    encoding: 'utf8',
  })
  return String(result.stdout).split(/\r?\n/u).map(line => line.trim()).filter(Boolean)
}

async function extractWithSystemTools(
  archivePath: string,
  destination: string,
  target: AcpBinaryTarget,
): Promise<void> {
  const kind = archiveKind(target.archive)
  if (kind === 'raw') {
    const targetPath = resolve(destination, relativeCommand(target.cmd))
    if (!within(resolve(destination), targetPath)) {
      throw new AcpAgentManagerError('installation-invalid', 'O comando do agente sai do diretório de extração.')
    }
    await mkdir(dirname(targetPath), { recursive: true })
    await copyFile(archivePath, targetPath)
    return
  }

  const entries = await listArchiveEntries(
    kind === 'zip' ? 'unzip' : 'tar',
    kind === 'zip' ? ['-Z1', archivePath] : ['-tf', archivePath],
  )
  entries.forEach(validateArchiveEntry)
  if (kind === 'zip') {
    await execFileAsync('unzip', ['-q', '-o', archivePath, '-d', destination], { shell: false })
  } else {
    await execFileAsync('tar', ['-xf', archivePath, '-C', destination, '--no-same-owner', '--no-same-permissions'], { shell: false })
  }
}

async function auditExtractedTree(root: string): Promise<void> {
  const rootPath = resolve(root)
  const rootReal = await realpath(rootPath)
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const candidate = join(directory, entry.name)
      const candidateReal = await realpath(candidate)
      if (!within(rootReal, candidateReal)) {
        throw new AcpAgentManagerError('installation-invalid', 'O arquivo extraído aponta para fora do cache.')
      }
      if (entry.isDirectory()) await visit(candidate)
    }
  }
  await visit(rootPath)
}

function resolveCommandPath(root: string, command: string): string {
  const commandPath = resolve(root, relativeCommand(command))
  if (!within(resolve(root), commandPath)) {
    throw new AcpAgentManagerError('installation-invalid', 'O comando do agente sai do diretório de instalação.')
  }
  return commandPath
}

async function defaultDownloadArchive(url: string, destination: string): Promise<void> {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:') throw new Error('O download do agente exige HTTPS.')
  const response = await fetch(parsed)
  if (!response.ok) throw new Error(`Download do agente falhou (${response.status}).`)
  if (!response.body) throw new Error('O download do agente não retornou um corpo de resposta.')

  let bytes = 0
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.byteLength
      if (bytes > MAX_ARCHIVE_BYTES) {
        callback(new Error('O arquivo do agente excede o limite de download.'))
        return
      }
      callback(null, chunk)
    },
  })
  await pipeline(
    Readable.fromWeb(response.body as any),
    limit,
    createWriteStream(destination, { flags: 'wx' }),
  )
}

export class AcpAgentManager {
  readonly cacheRoot: string
  readonly platform: AcpPlatform | undefined
  private readonly registry: AcpAgentRegistry
  private readonly pathEnv: string
  private readonly now: () => Date
  private readonly downloadArchive: AcpArchiveDownloader
  private readonly extractArchive: AcpArchiveExtractor
  private readonly onDiagnostic: ((message: string) => void) | undefined

  constructor(options: AcpAgentManagerOptions = {}) {
    this.cacheRoot = resolve(options.cacheRoot ?? defaultAcpAgentCacheRoot())
    this.platform = resolveAcpPlatform(options.platform ?? process.platform, options.arch ?? process.arch)
    this.registry = options.registry ?? new AcpAgentRegistry()
    this.pathEnv = options.pathEnv ?? process.env.PATH ?? ''
    this.now = options.now ?? (() => new Date())
    this.downloadArchive = options.downloadArchive ?? defaultDownloadArchive
    this.extractArchive = options.extractArchive ?? extractWithSystemTools
    this.onDiagnostic = options.onDiagnostic
  }

  async status(agentId: string): Promise<AcpAgentStatus> {
    const base: AcpAgentStatus = {
      agentId,
      ...(this.platform ? { platform: this.platform } : {}),
      status: this.platform ? 'not-installed' : 'unsupported',
      installedVersions: [],
    }
    if (!this.platform) return { ...base, error: 'A plataforma ou arquitetura do agente não é suportada.' }

    const installedVersions = await this.listInstalledVersions(agentId)
    const active = await this.readActiveInstallation(agentId)
    let agent: AcpAgentManifest | undefined
    let registryError: string | undefined
    try {
      agent = await this.registry.getAgent(agentId, { refresh: true })
    } catch (error) {
      registryError = error instanceof Error ? error.message : String(error)
    }
    if (!agent) {
      if (active) {
        return {
          ...base,
          status: 'available',
          installedVersions,
          installed: this.toInstalledVersion(active),
          executable: await this.managedExecutable(active),
          ...(registryError ? { error: registryError } : { error: `Agente ACP não encontrado no Registry: ${agentId}.` }),
        }
      }
      return { ...base, status: 'unavailable', installedVersions, error: registryError ?? `Agente ACP não encontrado no Registry: ${agentId}.` }
    }

    const target = agent.distribution.binary?.[this.platform]
    const managed = active ? await this.managedExecutable(active) : undefined
    const pathExecutable = !managed && target
      ? await this.pathExecutable(agentId, agent.version, target)
      : undefined
    const executable = managed ?? pathExecutable
    if (active) {
      return {
        ...base,
        name: agent.name,
        status: compareVersions(agent.version, active.metadata.version) > 0 ? 'update-available' : 'available',
        installedVersions,
        installed: this.toInstalledVersion(active),
        registryVersion: agent.version,
        ...(executable ? { executable } : {}),
        ...(target ? {} : { error: 'O Registry não possui distribuição binária para esta plataforma.' }),
      }
    }
    if (!target) {
      return {
        ...base,
        name: agent.name,
        status: 'unsupported',
        installedVersions,
        registryVersion: agent.version,
        error: 'O Registry não possui distribuição binária para esta plataforma.',
      }
    }
    return {
      ...base,
      name: agent.name,
      status: executable ? 'available' : 'not-installed',
      installedVersions,
      registryVersion: agent.version,
      ...(executable ? { executable } : {}),
      ...(registryError ? { error: registryError } : {}),
    }
  }

  async install(agentId: string): Promise<AcpAgentStatus> {
    const { agent, target, platform } = await this.registryTarget(agentId)
    const active = await this.readActiveInstallation(agentId)
    if (active) {
      if (active.metadata.version === agent.version) return this.status(agentId)
      throw new AcpAgentManagerError(
        'already-installed',
        `O agente ${agentId} está pinado em ${active.metadata.version}; use update para trocar explicitamente.`,
      )
    }
    await this.installTarget(agent, target, platform, true)
    return this.status(agentId)
  }

  async update(agentId: string): Promise<AcpAgentStatus> {
    const { agent, target, platform } = await this.registryTarget(agentId)
    const active = await this.readActiveInstallation(agentId)
    if (!active) throw new AcpAgentManagerError('installation-invalid', `O agente ${agentId} ainda não está instalado.`)
    if (compareVersions(agent.version, active.metadata.version) <= 0) return this.status(agentId)
    await this.installTarget(agent, target, platform, true)
    return this.status(agentId)
  }

  async remove(agentId: string, version?: string): Promise<AcpAgentStatus> {
    if (!this.platform) return this.status(agentId)
    const selectedVersion = version ?? (await this.readActiveInstallation(agentId))?.metadata.version
    if (selectedVersion) {
      safeSegment(agentId, 'agentId')
      safeSegment(selectedVersion, 'version')
      const installationPath = join(this.cacheRoot, agentId, selectedVersion, this.platform)
      await rm(installationPath, { recursive: true, force: true })
      const active = await this.readActivePointer(agentId)
      if (active?.version === selectedVersion && active.platform === this.platform) {
        await rm(join(this.cacheRoot, agentId, 'active.json'), { force: true })
      }
    }
    return this.status(agentId)
  }

  /** Managed cache wins; the PATH lookup is only reached when no valid cache is active. */
  async resolveExecutable(agentId: string): Promise<AcpResolvedExecutable | undefined> {
    if (!this.platform) return undefined
    const active = await this.readActiveInstallation(agentId)
    const managed = active ? await this.managedExecutable(active) : undefined
    if (managed) return managed

    let agent: AcpAgentManifest | undefined
    try {
      agent = await this.registry.getAgent(agentId)
    } catch {
      return undefined
    }
    const target = agent?.distribution.binary?.[this.platform]
    if (!agent || !target) return undefined
    return this.pathExecutable(agentId, agent.version, target)
  }

  private async registryTarget(agentId: string): Promise<{ agent: AcpAgentManifest; target: AcpBinaryTarget; platform: AcpPlatform }> {
    if (!this.platform) throw new AcpAgentManagerError('platform-not-supported', 'A plataforma ou arquitetura não é suportada pelo ACP Registry.')
    const agent = await this.registry.getAgent(agentId, { refresh: true })
    if (!agent) throw new AcpAgentManagerError('agent-not-found', `Agente ACP não encontrado no Registry: ${agentId}.`)
    const target = agent.distribution.binary?.[this.platform]
    if (!target) throw new AcpAgentManagerError('distribution-not-supported', `O agente ${agentId} não possui binário para ${this.platform}.`)
    return { agent, target, platform: this.platform }
  }

  private async installTarget(
    agent: AcpAgentManifest,
    target: AcpBinaryTarget,
    platform: AcpPlatform,
    activate: boolean,
  ): Promise<void> {
    safeSegment(agent.id, 'agentId')
    safeSegment(agent.version, 'version')
    const finalPath = join(this.cacheRoot, agent.id, agent.version, platform)
    const existing = await this.readInstallation(finalPath)
    if (existing) {
      if (activate) await this.writeActivePointer(agent.id, agent.version, platform)
      return
    }
    if (await pathExists(finalPath)) {
      throw new AcpAgentManagerError('installation-invalid', 'Já existe uma instalação incompleta para essa versão; ela não será sobrescrita automaticamente.')
    }

    await mkdir(this.cacheRoot, { recursive: true })
    const staging = await mkdtemp(join(this.cacheRoot, '.staging-'))
    try {
      const archivePath = join(staging, 'archive.download')
      const packagePath = join(staging, 'package')
      await mkdir(packagePath, { recursive: true })
      await this.downloadArchive(target.archive, archivePath)
      const observedSha256 = await sha256File(archivePath)
      if (target.sha256 && observedSha256 !== target.sha256.toLowerCase()) {
        this.diagnostic('checksum mismatch')
        throw new AcpAgentManagerError('checksum-mismatch', 'O checksum sha256 do agente não confere com o Registry.')
      }
      const checksum: AcpInstallMetadata['checksum'] = target.sha256 ? 'verified' : 'checksum unavailable'
      if (!target.sha256) this.diagnostic('checksum unavailable')
      await this.extractArchive(archivePath, packagePath, target)
      await auditExtractedTree(packagePath)
      const commandPath = resolveCommandPath(packagePath, target.cmd)
      const commandDetails = await stat(commandPath).catch(() => undefined)
      if (!commandDetails?.isFile()) {
        throw new AcpAgentManagerError('installation-invalid', 'O comando anunciado pelo Registry não foi encontrado após a extração.')
      }
      if (!platform.startsWith('windows-')) await chmod(commandPath, 0o755)

      const metadata: AcpInstallMetadata = {
        agentId: agent.id,
        version: agent.version,
        platform,
        source: target.archive,
        sha256: observedSha256,
        checksum,
        installedAt: this.now().toISOString(),
        command: target.cmd,
        args: [...(target.args ?? [])],
        pinned: true,
      }
      await writeFile(join(packagePath, 'install.json'), `${JSON.stringify(metadata, null, 2)}\n`, { flag: 'wx' })
      await mkdir(dirname(finalPath), { recursive: true })
      await rename(packagePath, finalPath)
      if (activate) await this.writeActivePointer(agent.id, agent.version, platform)
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async readActivePointer(agentId: string): Promise<{ agentId: string; version: string; platform: AcpPlatform } | undefined> {
    safeSegment(agentId, 'agentId')
    const value = await readJsonFile(join(this.cacheRoot, agentId, 'active.json'))
    if (!isRecord(value) || value.agentId !== agentId || typeof value.version !== 'string' || typeof value.platform !== 'string') return undefined
    if (!value.version || !value.platform) return undefined
    return { agentId, version: value.version, platform: value.platform as AcpPlatform }
  }

  private async readInstallation(path: string): Promise<{ metadata: AcpInstallMetadata; path: string } | undefined> {
    const value = metadataFrom(await readJsonFile(join(path, 'install.json')))
    if (!value) return undefined
    if (value.platform !== this.platform) return undefined
    return { metadata: value, path }
  }

  private async readActiveInstallation(agentId: string): Promise<{ metadata: AcpInstallMetadata; path: string } | undefined> {
    if (!this.platform) return undefined
    const pointer = await this.readActivePointer(agentId)
    if (!pointer || pointer.platform !== this.platform) return undefined
    const installationPath = join(this.cacheRoot, agentId, pointer.version, this.platform)
    const installation = await this.readInstallation(installationPath)
    if (!installation || installation.metadata.agentId !== agentId || installation.metadata.version !== pointer.version) return undefined
    return installation
  }

  private async listInstalledVersions(agentId: string): Promise<AcpInstalledVersion[]> {
    if (!this.platform) return []
    safeSegment(agentId, 'agentId')
    const agentRoot = join(this.cacheRoot, agentId)
    let entries
    try {
      entries = await readdir(agentRoot, { withFileTypes: true })
    } catch {
      return []
    }
    const versions: AcpInstalledVersion[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const path = join(agentRoot, entry.name, this.platform)
      const installation = await this.readInstallation(path)
      if (!installation || installation.metadata.agentId !== agentId) continue
      versions.push({
        version: installation.metadata.version,
        platform: this.platform,
        path,
        metadata: installation.metadata,
      })
    }
    return versions.sort((left, right) => compareVersions(right.version, left.version))
  }

  private toInstalledVersion(installation: { metadata: AcpInstallMetadata; path: string }): AcpInstalledVersion {
    return {
      version: installation.metadata.version,
      platform: installation.metadata.platform,
      path: installation.path,
      metadata: installation.metadata,
    }
  }

  private async managedExecutable(installation: { metadata: AcpInstallMetadata; path: string }): Promise<AcpResolvedExecutable | undefined> {
    const command = resolveCommandPath(installation.path, installation.metadata.command)
    if (!await isExecutable(command)) return undefined
    return {
      agentId: installation.metadata.agentId,
      version: installation.metadata.version,
      platform: installation.metadata.platform,
      command,
      args: [...installation.metadata.args],
      source: 'managed-cache',
      installPath: installation.path,
    }
  }

  private async pathExecutable(agentId: string, version: string, target: AcpBinaryTarget): Promise<AcpResolvedExecutable | undefined> {
    if (!this.platform) return undefined
    const command = await findOnPath(commandName(target.cmd), this.pathEnv, pathSeparatorFor(this.platform))
    if (!command) return undefined
    return {
      agentId,
      version,
      platform: this.platform,
      command,
      args: [...(target.args ?? [])],
      source: 'path',
    }
  }

  private async writeActivePointer(agentId: string, version: string, platform: AcpPlatform): Promise<void> {
    const agentRoot = join(this.cacheRoot, agentId)
    await mkdir(agentRoot, { recursive: true })
    const temporaryPath = join(agentRoot, `.active-${process.pid}-${Date.now()}.json`)
    await writeFile(temporaryPath, `${JSON.stringify({ agentId, version, platform }, null, 2)}\n`, { flag: 'wx' })
    try {
      await rename(temporaryPath, join(agentRoot, 'active.json'))
    } finally {
      await rm(temporaryPath, { force: true }).catch(() => undefined)
    }
  }

  private diagnostic(message: string): void {
    try {
      this.onDiagnostic?.(message)
    } catch {
      // Diagnostics cannot break an otherwise safe installation.
    }
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

export { ANTIGRAVITY_AGENT_ID }
