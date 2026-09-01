import {
  assessPermissionPaths,
  normalizePermissionRequest,
  type NormalizedPermissionRequest,
  type PermissionFileSystem,
  type PermissionKind,
  type PermissionPathAssessment,
} from './acp/permission-normalizer.js'
import {
  commandPathArguments,
  commandRepresentationsMatch,
  containsHomeExpansion,
  containsParentTraversal,
  hasShellControl,
  isAllowlistedCommand,
  isAutomaticallySafeCommand,
  isReadOnlyCommand,
} from './acp/permission-policy.js'
import type { JsonValue } from './acp/acp-client.js'
import type { CodexServerRequest, JsonObject } from './codex-app-server.js'

const COMMAND_APPROVAL_METHODS = new Set([
  'item/commandExecution/requestApproval',
  'execCommandApproval',
])
const FILE_APPROVAL_METHODS = new Set([
  'item/fileChange/requestApproval',
  'applyPatchApproval',
])
const PERMISSIONS_APPROVAL_METHOD = 'item/permissions/requestApproval'
const MAX_DETAIL_STRING = 2_000
const MAX_DETAIL_PATHS = 40
const DEFAULT_DECISION_TIMEOUT_MS = 5 * 60 * 1_000

export type CodexPermissionDecision = 'allow' | 'deny' | 'cancel'

type CodexPermissionDecisionOutcome = {
  decision: CodexPermissionDecision
  reason?: string
}

export type CodexPermissionContext = {
  request: CodexServerRequest
  normalized: NormalizedPermissionRequest
  operation: PermissionKind
  pathAssessment: PermissionPathAssessment
  details: JsonObject
}

export type CodexPermissionEvaluation = CodexPermissionContext & ({
  allowed: true
  /** Safe reads and existing command allowlist entries need no human prompt. */
  automaticAllowed: boolean
  requestedPermissions?: CodexRequestedPermissions
} | {
  allowed: false
  automaticAllowed: false
  reason: string
})

export type CodexRequestedPermissions = {
  readPaths: string[]
  writePaths: string[]
  network: boolean
}

export type CodexPermissionDenial = {
  method: string
  operation: PermissionKind | 'unknown'
  resource: {
    paths: string[]
    command: string | string[] | null
    cwd: string | null
    host?: string
  }
  decision: 'deny' | 'cancel'
  reason: string
  origin: 'codex-app-server'
  timestamp: string
  threadId?: string
  turnId?: string
  itemId?: string
}

export type CodexPermissionDecisionProvider = (
  context: CodexPermissionContext,
  signal?: AbortSignal,
) => Promise<CodexPermissionDecision>

export type CodexPermissionBridgeOptions = {
  workspaceRoot: string
  decide?: CodexPermissionDecisionProvider
  /** Explicit platform modes can allow a validated workspace write silently. */
  automaticWorkspaceWrites?: boolean
  /** Network is disabled unless the effective Consenso policy opts in. */
  allowNetwork?: boolean
  decisionTimeoutMs?: number
  fileSystem?: PermissionFileSystem
  onDenied?: (denial: CodexPermissionDenial) => void | Promise<void>
}

type PermissionProfile = CodexRequestedPermissions & { unsupported: boolean }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function boundedString(value: string): string {
  return value.length > MAX_DETAIL_STRING ? `${value.slice(0, MAX_DETAIL_STRING)}…` : value
}

function boundedPaths(paths: string[]): string[] {
  return paths.slice(0, MAX_DETAIL_PATHS).map(boundedString)
}

function safeText(value: string): string {
  return boundedString(value)
    .replace(
      /(authorization|token|password|secret|api[_-]?key)(\s*[:=]\s*['"]?\s*bearer\s+)\S+/gi,
      '$1$2[REDACTED]',
    )
    .replace(
      /(authorization|token|password|secret|api[_-]?key)(\s*[:=]\s*['"]?)\S+/gi,
      '$1$2[REDACTED]',
    )
    .replace(/\bbearer\s+\S+/gi, 'Bearer [REDACTED]')
}

function safeCommand(command: string | string[] | null): string | string[] | null {
  if (Array.isArray(command)) return command.slice(0, 32).map(safeText)
  return command === null ? null : safeText(command)
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

function pathValue(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (!isRecord(value)) return undefined
  if (value.type === 'path' && typeof value.path === 'string' && value.path.trim()) return value.path.trim()
  if (value.type === 'glob_pattern' && typeof value.pattern === 'string' && value.pattern.trim()) return value.pattern.trim()
  return undefined
}

function requestedProfile(payload: JsonObject): PermissionProfile | undefined {
  const source = isRecord(payload.permissions)
    ? payload.permissions
    : isRecord(payload.additionalPermissions)
      ? payload.additionalPermissions
      : undefined
  if (!source) return undefined

  const fileSystem = isRecord(source.fileSystem) ? source.fileSystem : undefined
  const readPaths = stringArray(fileSystem?.read)
  const writePaths = stringArray(fileSystem?.write)
  let unsupported = false
  for (const entry of Array.isArray(fileSystem?.entries) ? fileSystem.entries : []) {
    if (!isRecord(entry) || (entry.access !== 'read' && entry.access !== 'write')) {
      unsupported = true
      continue
    }
    const path = pathValue(entry.path)
    if (!path) {
      unsupported = true
      continue
    }
    if (entry.access === 'read') readPaths.push(path)
    else writePaths.push(path)
  }
  const network = isRecord(source.network) && source.network.enabled === true
  if (fileSystem === undefined && !network) return undefined
  return {
    readPaths: [...new Set(readPaths)],
    writePaths: [...new Set(writePaths)],
    network,
    unsupported,
  }
}

function commandActionCommands(payload: JsonObject): Array<string | string[]> {
  if (!Array.isArray(payload.commandActions)) return []
  return payload.commandActions
    .filter(isRecord)
    .map(action => action.command)
    .filter((command): command is string | string[] =>
      typeof command === 'string' || (Array.isArray(command) && command.every(item => typeof item === 'string')))
}

function isWriteStdinApproval(payload: JsonObject): boolean {
  return payload.kind === 'writeStdin' || payload.kind === 'write_stdin'
}

function effectiveCommand(payload: JsonObject, fallback: string | string[] | null): string | string[] | null {
  const commands = commandActionCommands(payload)
  if (commands.length === 1) return commands[0] ?? fallback
  if (commands.length > 1) return null
  return fallback
}

function operationFor(
  method: string,
  normalized: NormalizedPermissionRequest,
  profile: PermissionProfile | undefined,
): PermissionKind {
  if (FILE_APPROVAL_METHODS.has(method)) return 'write'
  if (method === PERMISSIONS_APPROVAL_METHOD) {
    if (profile?.writePaths.length) return 'write'
    if (profile?.readPaths.length) return 'read'
    if (profile?.network) return 'network'
    return 'unknown'
  }
  if (COMMAND_APPROVAL_METHODS.has(method)) {
    if ((normalized.networkRequested || normalized.networkHost || profile?.network) && normalized.command !== null) return 'execute'
    if (normalized.networkRequested || normalized.networkHost || profile?.network) return 'network'
    return normalized.kind
  }
  return 'unknown'
}

function mergeNormalized(
  request: CodexServerRequest,
): NormalizedPermissionRequest {
  const fromParams = normalizePermissionRequest(request.params as unknown as JsonValue)
  const fromItem = request.item
    ? normalizePermissionRequest(request.item as unknown as JsonValue)
    : undefined
  const paths = [...new Set([...(fromParams.paths), ...(fromItem?.paths ?? [])])]
  return {
    ...fromParams,
    paths,
    ...(fromParams.command === null && fromItem !== undefined && fromItem.command !== null ? { command: fromItem.command } : {}),
    ...(fromParams.workingDirectory === null && fromItem !== undefined && fromItem.workingDirectory !== null
      ? { workingDirectory: fromItem.workingDirectory }
      : {}),
    ...(fromParams.toolName === null && fromItem !== undefined && fromItem.toolName !== null ? { toolName: fromItem.toolName } : {}),
    ...(fromParams.reason === undefined && fromItem !== undefined && fromItem.reason !== undefined ? { reason: fromItem.reason } : {}),
  }
}

function permissionReason(assessment: PermissionPathAssessment): string {
  switch (assessment.reason) {
    case 'workspace root is invalid':
      return 'o workspace do projeto não pôde ser canonicalizado'
    case 'working directory is outside the workspace':
      return 'o diretório de trabalho está fora do workspace'
    case 'permission request did not contain a path':
      return 'o pedido de permissão não informou um path'
    case 'permission request contained an invalid path':
      return 'o pedido de permissão informou um path inválido'
    case 'permission path contains parent traversal':
      return 'o pedido contém parent traversal (`..`)'
    case 'permission path is outside the workspace':
      return 'o path está fora do workspace ou aponta para um symlink externo'
    default:
      return assessment.reason ?? 'o path não pôde ser validado'
  }
}

function detailsFor(
  request: CodexServerRequest,
  normalized: NormalizedPermissionRequest,
  operation: PermissionKind,
  assessment: PermissionPathAssessment,
  profile?: PermissionProfile,
): JsonObject {
  const details: JsonObject = {
    operation,
    method: request.method,
    toolName: normalized.toolName ?? request.method,
    paths: boundedPaths(normalized.paths),
  }
  if (assessment.canonicalPaths.length) details.canonicalPaths = boundedPaths(assessment.canonicalPaths)
  if (normalized.command !== null) details.command = safeCommand(normalized.command)
  if (normalized.workingDirectory !== null) details.workingDirectory = safeText(normalized.workingDirectory)
  if (normalized.reason) details.reason = safeText(normalized.reason)
  if (normalized.networkHost) details.networkHost = safeText(normalized.networkHost)
  if (normalized.networkProtocol) details.networkProtocol = safeText(normalized.networkProtocol)
  if (profile) {
    details.requestedPermissions = {
      readPaths: boundedPaths(profile.readPaths),
      writePaths: boundedPaths(profile.writePaths),
      network: profile.network,
    }
  }
  const itemId = request.params.itemId
  if (typeof itemId === 'string') details.itemId = itemId
  return details
}

function denied(
  request: CodexServerRequest,
  normalized: NormalizedPermissionRequest,
  operation: PermissionKind,
  assessment: PermissionPathAssessment,
  reason: string,
  profile?: PermissionProfile,
): CodexPermissionEvaluation {
  return {
    request,
    normalized,
    operation,
    pathAssessment: assessment,
    details: detailsFor(request, normalized, operation, assessment, profile),
    allowed: false,
    automaticAllowed: false,
    reason,
  }
}

function combinedAssessment(assessments: PermissionPathAssessment[]): PermissionPathAssessment {
  const failed = assessments.find(assessment => !assessment.allowed)
  if (failed) return failed
  return {
    allowed: true,
    canonicalPaths: [...new Set(assessments.flatMap(assessment => assessment.canonicalPaths))],
  }
}

/**
 * Evaluates the actual approval request emitted by the official App Server.
 * This function only authorizes a response; it never performs the operation.
 */
export async function assessCodexPermission(
  request: CodexServerRequest,
  workspaceRoot: string,
  options: { fileSystem?: PermissionFileSystem; allowNetwork?: boolean } = {},
): Promise<CodexPermissionEvaluation> {
  const normalized = mergeNormalized(request)
  const profile = requestedProfile(request.params)
  const operation = operationFor(request.method, normalized, profile)
  const assessmentOptions = {
    allowMissingLeaf: operation === 'write',
    ...(options.fileSystem ? { fileSystem: options.fileSystem } : {}),
  }

  if (!COMMAND_APPROVAL_METHODS.has(request.method)
    && !FILE_APPROVAL_METHODS.has(request.method)
    && request.method !== PERMISSIONS_APPROVAL_METHOD) {
    return denied(request, normalized, 'unknown', { allowed: false, canonicalPaths: [] }, `método de permissão não suportado: ${request.method}`)
  }
  if (profile?.unsupported) {
    return denied(request, normalized, operation, { allowed: false, canonicalPaths: [] }, 'o perfil de permissões contém uma forma não suportada', profile)
  }
  if (operation === 'unknown') {
    return denied(request, normalized, operation, { allowed: false, canonicalPaths: [] }, 'o pedido não informou uma operação reconhecida', profile)
  }
  if (options.allowNetwork !== true && (normalized.networkRequested || normalized.networkHost !== undefined || profile?.network === true || operation === 'network')) {
    return denied(request, normalized, operation, { allowed: false, canonicalPaths: [] }, 'a rede não está autorizada pela política efetiva do Consenso', profile)
  }
  if (
    normalized.paths.some(containsParentTraversal)
    || (normalized.workingDirectory !== null && containsParentTraversal(normalized.workingDirectory))
  ) {
    return denied(request, normalized, operation, { allowed: false, canonicalPaths: [] }, 'o pedido contém parent traversal (`..`)', profile)
  }

  if (
    normalized.paths.some(containsHomeExpansion)
    || (normalized.workingDirectory !== null && containsHomeExpansion(normalized.workingDirectory))
  ) {
    return denied(request, normalized, operation, { allowed: false, canonicalPaths: [] }, 'o pedido contém expansão de home (~)', profile)
  }

  const actionCommands = commandActionCommands(request.params)
  const effective = effectiveCommand(request.params, normalized.command)
  const commandNormalized = effective === normalized.command ? normalized : { ...normalized, command: effective }
  if (COMMAND_APPROVAL_METHODS.has(request.method)
    && actionCommands.length === 1
    && normalized.command !== null
    && !commandRepresentationsMatch(normalized.command, actionCommands[0]!)) {
    return denied(
      request,
      commandNormalized,
      operation,
      { allowed: false, canonicalPaths: [] },
      'as representações command e commandActions divergem',
      profile,
    )
  }
  if (COMMAND_APPROVAL_METHODS.has(request.method) && isWriteStdinApproval(request.params)) {
    return denied(
      request,
      commandNormalized,
      operation,
      { allowed: false, canonicalPaths: [] },
      'a escrita em stdin de um processo existente não é autorizada pela bridge',
      profile,
    )
  }
  if (COMMAND_APPROVAL_METHODS.has(request.method) && hasShellControl(effective)) {
    return denied(
      request,
      commandNormalized,
      operation,
      { allowed: false, canonicalPaths: [] },
      'o comando contém controle de shell ou redirecionamento',
      profile,
    )
  }
  if (COMMAND_APPROVAL_METHODS.has(request.method) && normalized.kind === 'read' && !isReadOnlyCommand(effective)) {
    return denied(
      request,
      commandNormalized,
      operation,
      { allowed: false, canonicalPaths: [] },
      'o comando classificado como leitura não é comprovadamente somente leitura',
      profile,
    )
  }
  if (operation === 'execute' && !isAllowlistedCommand(effective)) {
    return denied(
      request,
      commandNormalized,
      operation,
      { allowed: false, canonicalPaths: [] },
      'o comando está fora da allowlist do Consenso',
      profile,
    )
  }

  const derivedPaths = COMMAND_APPROVAL_METHODS.has(request.method)
    && (normalized.kind === 'read' || normalized.kind === 'write' || normalized.kind === 'delete')
    ? commandPathArguments(effective)
    : []
  const guardedNormalized = derivedPaths.length
    ? { ...commandNormalized, paths: [...new Set([...commandNormalized.paths, ...derivedPaths])] }
    : commandNormalized
  if (guardedNormalized.paths.some(containsParentTraversal)) {
    return denied(request, guardedNormalized, operation, { allowed: false, canonicalPaths: [] }, 'o pedido contém parent traversal (`..`)', profile)
  }

  if (guardedNormalized.paths.some(containsHomeExpansion)) {
    return denied(request, guardedNormalized, operation, { allowed: false, canonicalPaths: [] }, 'o comando contém expansão de home (~)', profile)
  }

  let assessment: PermissionPathAssessment
  if (request.method === PERMISSIONS_APPROVAL_METHOD && profile) {
    const parts: PermissionPathAssessment[] = []
    if (profile.readPaths.length) {
      parts.push(await assessPermissionPaths({ ...guardedNormalized, kind: 'read', paths: profile.readPaths }, workspaceRoot, {
        ...assessmentOptions,
        allowMissingLeaf: false,
      }))
    }
    if (profile.writePaths.length) {
      parts.push(await assessPermissionPaths({ ...guardedNormalized, kind: 'write', paths: profile.writePaths }, workspaceRoot, assessmentOptions))
    }
    if (profile.network && !parts.length) {
      parts.push(await assessPermissionPaths({ ...guardedNormalized, kind: 'network', paths: [] }, workspaceRoot, assessmentOptions))
    }
    assessment = combinedAssessment(parts)
  } else {
    assessment = await assessPermissionPaths({ ...guardedNormalized, kind: operation }, workspaceRoot, assessmentOptions)
  }
  if (!assessment.allowed) {
    return denied(request, guardedNormalized, operation, assessment, permissionReason(assessment), profile)
  }

  const automaticAllowed = (operation === 'read' && !profile && !normalized.networkRequested && isReadOnlyCommand(effective))
    || (operation === 'execute' && isAutomaticallySafeCommand(effective) && !profile && !normalized.networkRequested)
  return {
    request,
    normalized: guardedNormalized,
    operation,
    pathAssessment: assessment,
    details: detailsFor(request, guardedNormalized, operation, assessment, profile),
    allowed: true,
    automaticAllowed,
    ...(profile ? { requestedPermissions: profile } : {}),
  }
}

function commandOrFileResponse(method: string, decision: CodexPermissionDecision): JsonObject {
  if (decision === 'allow') return { decision: 'accept' }
  return { decision: decision === 'cancel' ? 'cancel' : 'decline' }
}

function permissionsResponse(
  evaluation: Extract<CodexPermissionEvaluation, { allowed: true }>,
): JsonObject {
  const requested = evaluation.requestedPermissions
  if (!requested) return { permissions: {}, scope: 'turn' }
  const canonical = evaluation.pathAssessment.canonicalPaths
  const fileSystem: JsonObject = {}
  if (requested.readPaths.length) fileSystem.read = canonical.slice(0, requested.readPaths.length)
  if (requested.writePaths.length) {
    const offset = requested.readPaths.length
    fileSystem.write = canonical.slice(offset, offset + requested.writePaths.length)
  }
  const permissions: JsonObject = {}
  if (Object.keys(fileSystem).length) permissions.fileSystem = fileSystem
  if (requested.network) permissions.network = { enabled: true }
  return { permissions, scope: 'turn' }
}

function responseFor(
  evaluation: Extract<CodexPermissionEvaluation, { allowed: true }>,
  decision: CodexPermissionDecision,
): JsonObject {
  if (evaluation.request.method === PERMISSIONS_APPROVAL_METHOD) {
    return decision === 'allow' ? permissionsResponse(evaluation) : { permissions: {}, scope: 'turn' }
  }
  return commandOrFileResponse(evaluation.request.method, decision)
}

export class CodexPermissionBridge {
  private readonly options: Required<Pick<CodexPermissionBridgeOptions, 'workspaceRoot' | 'decisionTimeoutMs'>>

  constructor(options: CodexPermissionBridgeOptions) {
    this.options = {
      workspaceRoot: options.workspaceRoot,
      decisionTimeoutMs: options.decisionTimeoutMs ?? DEFAULT_DECISION_TIMEOUT_MS,
    }
    this.decide = options.decide
    this.automaticWorkspaceWrites = options.automaticWorkspaceWrites ?? false
    this.allowNetwork = options.allowNetwork ?? false
    this.fileSystem = options.fileSystem
    this.onDenied = options.onDenied
  }

  private readonly decide?: CodexPermissionDecisionProvider
  private readonly automaticWorkspaceWrites: boolean
  private readonly allowNetwork: boolean
  private readonly fileSystem?: PermissionFileSystem
  private readonly onDenied?: CodexPermissionBridgeOptions['onDenied']

  async handle(request: CodexServerRequest, signal?: AbortSignal): Promise<JsonObject> {
    const evaluation = await assessCodexPermission(request, this.options.workspaceRoot, {
      ...(this.fileSystem ? { fileSystem: this.fileSystem } : {}),
      allowNetwork: this.allowNetwork,
    })
    if (!evaluation.allowed) {
      await this.recordDenial(request, evaluation, 'deny', evaluation.reason)
      return this.deniedResponse(request.method, 'deny')
    }

    const automaticWrite = evaluation.operation === 'write'
      && this.automaticWorkspaceWrites
      && !evaluation.requestedPermissions?.network
      && !evaluation.normalized.networkRequested
    if (evaluation.automaticAllowed || automaticWrite) return responseFor(evaluation, 'allow')
    if (!this.decide) {
      await this.recordDenial(request, evaluation, 'deny', 'não existe decisor do Consenso conectado')
      return this.deniedResponse(request.method, 'deny')
    }

    const outcome = await this.decisionWithTimeout(evaluation, signal)
    const decision = outcome.decision
    if (decision === 'allow') return responseFor(evaluation, decision)
    const reason = outcome.reason ?? (decision === 'cancel'
      ? 'o turno foi cancelado durante a aprovação'
      : 'a permissão foi negada pelo Consenso')
    await this.recordDenial(request, evaluation, decision, reason)
    return this.deniedResponse(request.method, decision)
  }

  private async decisionWithTimeout(
    evaluation: Extract<CodexPermissionEvaluation, { allowed: true }>,
    signal?: AbortSignal,
  ): Promise<CodexPermissionDecisionOutcome> {
    if (signal?.aborted) return { decision: 'cancel', reason: 'o turno foi cancelado antes da aprovação' }
    const controller = new AbortController()
    let abortListener: (() => void) | undefined
    const decisionSignal = controller.signal
    const aborted = new Promise<CodexPermissionDecisionOutcome>(resolve => {
      if (!signal) return
      abortListener = () => {
        controller.abort()
        resolve({ decision: 'cancel', reason: 'o turno foi cancelado durante a aprovação' })
      }
      signal.addEventListener('abort', abortListener, { once: true })
      if (signal.aborted) abortListener()
    })
    const decisionPromise = Promise.resolve(this.decide!(evaluation, decisionSignal)).then(value => {
      if (value === 'allow' || value === 'cancel') return { decision: value }
      return { decision: 'deny' as const }
    }).catch(() => ({ decision: 'deny' as const }))
    void decisionPromise.catch(() => undefined)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<CodexPermissionDecisionOutcome>(resolve => {
      timer = setTimeout(() => {
        controller.abort()
        resolve({ decision: 'deny', reason: 'o timeout da aprovação expirou' })
      }, this.options.decisionTimeoutMs)
    })
    try {
      return await Promise.race([decisionPromise, timeout, aborted])
    } finally {
      if (timer) clearTimeout(timer)
      if (abortListener && signal) signal.removeEventListener('abort', abortListener)
    }
  }

  private deniedResponse(method: string, decision: CodexPermissionDecision): JsonObject {
    if (method === PERMISSIONS_APPROVAL_METHOD) return { permissions: {}, scope: 'turn' }
    if (COMMAND_APPROVAL_METHODS.has(method) || FILE_APPROVAL_METHODS.has(method)) {
      return commandOrFileResponse(method, decision)
    }
    return {}
  }

  private async recordDenial(
    request: CodexServerRequest,
    evaluation: CodexPermissionEvaluation,
    decision: 'deny' | 'cancel',
    reason: string,
  ): Promise<void> {
    const params = request.params
    const denial: CodexPermissionDenial = {
      method: request.method,
      operation: evaluation.operation,
      resource: {
        paths: boundedPaths(evaluation.normalized.paths),
        command: safeCommand(evaluation.normalized.command),
        cwd: evaluation.normalized.workingDirectory
          ? safeText(evaluation.normalized.workingDirectory)
          : null,
        ...(evaluation.normalized.networkHost ? { host: safeText(evaluation.normalized.networkHost) } : {}),
      },
      decision,
      reason: safeText(reason),
      origin: 'codex-app-server',
      timestamp: new Date().toISOString(),
      ...(typeof params.threadId === 'string' ? { threadId: params.threadId } : {}),
      ...(typeof params.turnId === 'string' ? { turnId: params.turnId } : {}),
      ...(typeof params.itemId === 'string' ? { itemId: params.itemId } : {}),
    }
    try {
      await this.onDenied?.(denial)
    } catch {
      // Audit sinks cannot turn a deny into an allow or break the transport.
    }
  }
}

export const CODEX_PERMISSION_METHODS = [
  ...COMMAND_APPROVAL_METHODS,
  ...FILE_APPROVAL_METHODS,
  PERMISSIONS_APPROVAL_METHOD,
] as const
