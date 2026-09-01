import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { JsonObject, JsonValue } from './acp-client.js'

export type PermissionKind = 'read' | 'write' | 'delete' | 'execute' | 'network' | 'unknown'

export type NormalizedPermissionRequest = {
  kind: PermissionKind
  command: string | string[] | null
  paths: string[]
  workingDirectory: string | null
  toolName: string | null
  /** Optional fields exposed by transports that carry approval context. */
  reason?: string | null
  networkHost?: string | null
  networkProtocol?: string | null
  /** True when the transport explicitly asks for network access. */
  networkRequested?: boolean
  rawPayload: JsonObject
}

export type PermissionFileSystem = {
  realpath: (path: string) => Promise<string>
  /** Optional in-memory-test seam; the real filesystem uses it to reject dangling symlinks. */
  lstat?: (path: string) => Promise<{ isSymbolicLink: () => boolean }>
}

export type PermissionPathAssessment = {
  allowed: boolean
  canonicalPaths: string[]
  reason?: string
}

const MAX_EMBEDDED_INPUT_CHARS = 1_000_000
const MAX_SANITIZED_STRING_CHARS = 4_000
const MAX_SANITIZED_ARRAY_ITEMS = 80
const MAX_SANITIZED_OBJECT_KEYS = 120
const PATH_KEYS = new Set([
  'path', 'paths', 'file', 'files', 'filePath', 'file_path', 'filePaths', 'file_paths',
  'directory', 'directoryPath', 'directory_path', 'dir', 'root', 'basePath', 'base_path',
  'grantRoot', 'imagePath', 'image_paths',
  'targetFile', 'TargetFile', 'target_file', 'AbsolutePath', 'absolutePath', 'absolute_path',
])
const TRUST_PATH_KEYS = new Set(['patterns', 'pattern'])
const COMMAND_KEYS = new Set(['command', 'cmd', 'shellCommand', 'shell_command', 'commandLine', 'CommandLine'])
const WORKING_DIRECTORY_KEYS = new Set(['cwd', 'Cwd', 'workingDirectory', 'working_directory'])
const NAME_KEYS = new Set(['toolName', 'name', 'title', 'kind', 'operation', 'type'])
const NESTED_INPUT_KEYS = new Set([
  'rawInput', 'input', 'arguments', 'toolCall', 'target', 'resource', '_meta', 'meta', 'metadata',
  'trustOptions', 'trust_options', 'operations', 'operation', 'details', 'options', 'content', 'locations',
  'commandActions', 'parsedCmd', 'fileChanges', 'changes', 'item', 'permissions', 'additionalPermissions',
  'fileSystem', 'network', 'networkApprovalContext', 'entries', 'path',
])
const REASON_KEYS = new Set(['reason', 'message', 'context'])

const SENSITIVE_PAYLOAD_KEYS = /(?:token|secret|password|credential|authorization|cookie|api.?key)/i
const SENSITIVE_CONTENT_KEYS = new Set([
  'content', 'text', 'diff', 'patch', 'unifiedDiff', 'unified_diff', 'aggregatedOutput',
  'stdout', 'stderr', 'stdin', 'summary',
])
const INLINE_SECRET_PATTERN = /((?:authorization|token|password|secret|api[_-]?key)\s*[:=]\s*['"]?\s*(?:bearer\s+)?)[^\s'"]+/gi

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(item => isJsonValue(item))
  return isRecord(value) && Object.values(value).every(item => isJsonValue(item))
}

function sanitizedValue(value: JsonValue, key = '', depth = 0): JsonValue {
  if (SENSITIVE_PAYLOAD_KEYS.test(key)) return '[REDACTED]'
  if (typeof value === 'string') {
    if (SENSITIVE_CONTENT_KEYS.has(key)) {
      return { redacted: true, length: value.length }
    }
    const sanitized = value
      .replace(INLINE_SECRET_PATTERN, '$1[REDACTED]')
      .replace(/\bbearer\s+\S+/gi, 'Bearer [REDACTED]')
    return sanitized.length > MAX_SANITIZED_STRING_CHARS
      ? sanitized.slice(0, MAX_SANITIZED_STRING_CHARS) + '…'
      : sanitized
  }
  if (depth >= 8) return '[TRUNCATED]'
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_SANITIZED_ARRAY_ITEMS).map(item => sanitizedValue(item, key, depth + 1))
    if (value.length > items.length) items.push('[TRUNCATED]')
    return items
  }
  if (!isRecord(value)) return value
  const entries = Object.entries(value)
  const output: Record<string, JsonValue> = {}
  for (const [childKey, childValue] of entries.slice(0, MAX_SANITIZED_OBJECT_KEYS)) {
    if (isJsonValue(childValue)) output[childKey] = sanitizedValue(childValue, childKey, depth + 1)
  }
  if (entries.length > MAX_SANITIZED_OBJECT_KEYS) output.__truncated = true
  return output
}

/**
 * Keeps the protocol shape useful for auditing while removing file contents,
 * command output and credential-shaped fields before they reach a UI/log.
 */
export function sanitizePermissionPayload(payload: JsonValue): JsonObject {
  if (!isRecord(payload) || !isJsonValue(payload)) return {}
  const sanitized = sanitizedValue(payload)
  return isRecord(sanitized) ? sanitized : {}
}

function parseEmbeddedJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_EMBEDDED_INPUT_CHARS) return value
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return value
  try { return JSON.parse(trimmed) as unknown } catch { return value }
}

function stringValues(value: unknown): string[] {
  const parsed = parseEmbeddedJson(value)
  if (typeof parsed === 'string') return parsed.trim() ? [parsed.trim()] : []
  if (!Array.isArray(parsed)) return []
  return parsed
    .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
    .map(item => item.trim())
}

function normalizedName(value: string): string {
  return value.trim().toLowerCase().replace(/[\s./:-]+/g, '_')
}

function hasOperationToken(values: string[], tokens: readonly string[]): boolean {
  return values.some(value => value.split('_').some(token => tokens.includes(token)))
}

function permissionKind(
  names: string[],
  command: string | string[] | null,
  networkRequested: boolean,
  writeAccessRequested: boolean,
  specificKinds: string[],
): PermissionKind {
  const values = names.map(normalizedName)
  const specificValues = specificKinds.map(normalizedName)
  if (hasOperationToken(values, ['delete', 'remove', 'erase', 'unlink', 'destroy'])) return 'delete'
  if (writeAccessRequested) return 'write'
  if (hasOperationToken(specificValues, ['delete', 'remove', 'erase', 'unlink', 'destroy'])) return 'delete'
  if (hasOperationToken(specificValues, ['write', 'create', 'edit', 'update', 'modify', 'overwrite', 'patch'])) return 'write'
  if (hasOperationToken(specificValues, ['read', 'view', 'list', 'search', 'glob', 'grep', 'find'])) return 'read'
  if (hasOperationToken(specificValues, ['execute', 'command', 'terminal', 'shell', 'run', 'bash', 'script'])) return 'execute'
  if (hasOperationToken(values, ['write', 'create', 'edit', 'update', 'modify', 'overwrite', 'patch'])) return 'write'
  if (hasOperationToken(values, ['execute', 'command', 'terminal', 'shell', 'run', 'bash', 'script'])) return 'execute'
  if (hasOperationToken(values, ['read', 'view', 'list', 'search', 'glob', 'grep', 'find'])) return 'read'
  if (networkRequested) return 'network'
  if (command !== null) return 'execute'
  return 'unknown'
}

type PermissionParts = {
  names: string[]
  commands: Array<string | string[]>
  paths: string[]
  workingDirectories: string[]
  reasons: string[]
  networkHosts: string[]
  networkProtocols: string[]
  networkRequested: boolean
  writeAccessRequested: boolean
  specificKinds: string[]
}

function collectPermissionParts(
  value: unknown,
  parts: PermissionParts,
  depth = 0,
  inTrustOptions = false,
  inPermissionProfile = false,
  inNetworkContext = false,
  inCommandAction = false,
): void {
  if (depth > 6) return
  const parsed = parseEmbeddedJson(value)
  if (Array.isArray(parsed)) {
    for (const child of parsed) {
      collectPermissionParts(child, parts, depth, inTrustOptions, inPermissionProfile, inNetworkContext, inCommandAction)
    }
    return
  }
  if (!isRecord(parsed)) return
  for (const [key, child] of Object.entries(parsed)) {
    if (NAME_KEYS.has(key)) {
      const values = stringValues(child)
      parts.names.push(...values)
      if (inCommandAction && key === 'type') parts.specificKinds.push(...values)
    }
    if (COMMAND_KEYS.has(key)) {
      const values = stringValues(child)
      if (values.length === 1 && typeof child === 'string') parts.commands.push(values[0]!)
      else if (values.length > 0) parts.commands.push(values)
    }
    if (PATH_KEYS.has(key) || (inTrustOptions && TRUST_PATH_KEYS.has(key)) || (inPermissionProfile && TRUST_PATH_KEYS.has(key))) {
      parts.paths.push(...stringValues(child))
      if (isRecord(child)) collectPermissionParts(child, parts, depth + 1, inTrustOptions, inPermissionProfile, inNetworkContext)
    }
    if (WORKING_DIRECTORY_KEYS.has(key)) parts.workingDirectories.push(...stringValues(child))
    if (REASON_KEYS.has(key)) parts.reasons.push(...stringValues(child))
    if (inNetworkContext && key === 'host') parts.networkHosts.push(...stringValues(child))
    if (inNetworkContext && key === 'protocol') parts.networkProtocols.push(...stringValues(child))
    if (inPermissionProfile && (key === 'read' || key === 'write')) {
      const accessPaths = stringValues(child)
      parts.paths.push(...accessPaths)
      if (key === 'write' && accessPaths.length > 0) parts.writeAccessRequested = true
    }
    if (key === 'fileChanges' && isRecord(child)) parts.paths.push(...Object.keys(child))
    if (key === 'networkApprovalContext') parts.networkRequested = true
    if (key === 'network' && isRecord(child) && child.enabled === true) parts.networkRequested = true
    if (key === 'additionalPermissions' || key === 'permissions' || key === 'fileSystem') {
      if (isRecord(child)) {
        const network = child.network
        if (isRecord(network) && network.enabled === true) parts.networkRequested = true
      }
    }
    if (NESTED_INPUT_KEYS.has(key)) {
      collectPermissionParts(
        child,
        parts,
        depth + 1,
        inTrustOptions || key === 'trustOptions' || key === 'trust_options',
        inPermissionProfile || key === 'permissions' || key === 'additionalPermissions' || key === 'fileSystem',
        inNetworkContext || key === 'networkApprovalContext',
        inCommandAction || key === 'commandActions',
      )
    }
  }
}

export function normalizePermissionRequest(payload: JsonValue): NormalizedPermissionRequest {
  const rawPayload = sanitizePermissionPayload(payload)
  const parts: PermissionParts = {
    names: [],
    commands: [],
    paths: [],
    workingDirectories: [],
    reasons: [],
    networkHosts: [],
    networkProtocols: [],
    networkRequested: false,
    writeAccessRequested: false,
    specificKinds: [],
  }
  collectPermissionParts(rawPayload, parts)
  const command = parts.commands[0] ?? null
  return {
    kind: permissionKind(parts.names, command, parts.networkRequested, parts.writeAccessRequested, parts.specificKinds),
    command,
    paths: [...new Set(parts.paths)],
    workingDirectory: parts.workingDirectories[0] ?? null,
    toolName: parts.names[0] ?? null,
    ...(parts.reasons[0] ? { reason: parts.reasons[0] } : {}),
    ...(parts.networkHosts[0] ? { networkHost: parts.networkHosts[0] } : {}),
    ...(parts.networkProtocols[0] ? { networkProtocol: parts.networkProtocols[0] } : {}),
    ...(parts.networkRequested ? { networkRequested: true } : {}),
    rawPayload,
  }
}

function isWithinWorkspace(root: string, candidate: string): boolean {
  const distance = relative(root, candidate)
  return distance === '' || (distance !== '..' && !distance.startsWith(`..${sep}`) && !isAbsolute(distance))
}

function globBase(value: string): string {
  const marker = /[*?\[\]{}]/.exec(value)?.index
  if (marker === undefined) return value
  const prefix = value.slice(0, marker)
  const slash = Math.max(prefix.lastIndexOf('/'), prefix.lastIndexOf('\\'))
  return slash < 0 ? '.' : prefix.slice(0, slash) || '.'
}

async function canonicalPath(
  candidate: string,
  fileSystem: PermissionFileSystem,
  allowMissingLeaf: boolean,
): Promise<string | undefined> {
  let current = resolve(candidate)
  const suffix: string[] = []
  while (true) {
    try {
      const existing = await fileSystem.realpath(current)
      return suffix.reduceRight((parent, child) => join(parent, child), existing)
    } catch (error) {
      if (!allowMissingLeaf || !(error instanceof Error && 'code' in error && error.code === 'ENOENT')) return undefined
      // `realpath` reports a dangling symlink as ENOENT. Treating that path as
      // an ordinary missing leaf would allow a later write to follow the link
      // outside the workspace. lstat observes the link itself without
      // resolving its target, so the platform can deny it before any effect.
      if (fileSystem.lstat) {
        try {
          if ((await fileSystem.lstat(current)).isSymbolicLink()) return undefined
        } catch (lstatError) {
          if (!(lstatError instanceof Error && 'code' in lstatError && lstatError.code === 'ENOENT')) return undefined
        }
      }
      const parent = dirname(current)
      if (parent === current) return undefined
      suffix.push(basename(current))
      current = parent
    }
  }
}

export async function assessPermissionPaths(
  request: NormalizedPermissionRequest,
  workspaceRoot: string,
  options: { allowMissingLeaf?: boolean; fileSystem?: PermissionFileSystem } = {},
): Promise<PermissionPathAssessment> {
  const fileSystem = options.fileSystem ?? { realpath, lstat }
  const root = await canonicalPath(workspaceRoot, fileSystem, false)
  if (!root) return { allowed: false, canonicalPaths: [], reason: 'workspace root is invalid' }

  const base = request.workingDirectory ? resolve(root, request.workingDirectory) : root
  if (request.workingDirectory) {
    if (request.workingDirectory.split(/[\\/]+/).some(segment => segment === '..')) {
      return { allowed: false, canonicalPaths: [], reason: 'permission path contains parent traversal' }
    }
    const canonicalWorkingDirectory = await canonicalPath(base, fileSystem, false)
    if (!canonicalWorkingDirectory || !isWithinWorkspace(root, canonicalWorkingDirectory)) {
      return { allowed: false, canonicalPaths: [], reason: 'working directory is outside the workspace' }
    }
  }

  if (request.paths.length === 0) {
    if (request.kind === 'execute' || request.kind === 'network') {
      return { allowed: true, canonicalPaths: [] }
    }
    return { allowed: false, canonicalPaths: [], reason: 'permission request did not contain a path' }
  }

  const canonicalPaths: string[] = []
  for (const rawPath of request.paths) {
    if (rawPath.split(/[\\/]+/).some(segment => segment === '..')) {
      return { allowed: false, canonicalPaths: [], reason: 'permission path contains parent traversal' }
    }
    const trimmed = globBase(rawPath.trim())
    if (!trimmed || trimmed.includes('\0')) {
      return { allowed: false, canonicalPaths: [], reason: 'permission request contained an invalid path' }
    }
    const candidate = isAbsolute(trimmed) ? trimmed : resolve(base, trimmed)
    const canonical = await canonicalPath(candidate, fileSystem, options.allowMissingLeaf ?? true)
    if (!canonical || !isWithinWorkspace(root, canonical)) {
      return { allowed: false, canonicalPaths: [], reason: 'permission path is outside the workspace' }
    }
    canonicalPaths.push(canonical)
  }
  return { allowed: true, canonicalPaths: [...new Set(canonicalPaths)] }
}
