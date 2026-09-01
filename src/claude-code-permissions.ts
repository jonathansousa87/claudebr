import type { JsonObject, RpcRequest } from './acp/acp-client.js'
import {
  containsParentTraversal,
  isAllowlistedCommand,
} from './acp/permission-policy.js'
import {
  assessPermissionPaths,
  normalizePermissionRequest,
  type NormalizedPermissionRequest,
  type PermissionFileSystem,
  type PermissionPathAssessment,
} from './acp/permission-normalizer.js'

const PERMISSION_METHOD = 'session/request_permission'
const MAX_DETAIL_STRING = 2_000
const MAX_DETAIL_PATHS = 20

/** Decisions the Claude ACP bridge can turn into an ACP option. */
export type ClaudeCodePermissionDecision = 'allow' | 'deny'

/** Platform-level mode; this is deliberately not Claude's internal mode enum. */
export type ClaudeCodePermissionMode = 'manual' | 'auto'

export type ClaudeCodePermissionContext = {
  request: RpcRequest
  normalized: NormalizedPermissionRequest
  pathAssessment: PermissionPathAssessment
  /** Bounded projection for the InteractionCard; never includes raw file content. */
  details: JsonObject
}

export type ClaudeCodePermissionEvaluation = ClaudeCodePermissionContext & {
  allowed: true
  /** True only for read/allowlisted execute; it is not an authorization. */
  automaticAllowed: boolean
} | {
  request: RpcRequest
  normalized: NormalizedPermissionRequest
  pathAssessment: PermissionPathAssessment
  allowed: false
  automaticAllowed: false
  reason: string
}

function boundedString(value: string): string {
  return value.length > MAX_DETAIL_STRING ? `${value.slice(0, MAX_DETAIL_STRING)}…` : value
}

function boundedPaths(paths: string[]): string[] {
  return paths.slice(0, MAX_DETAIL_PATHS).map(boundedString)
}

function detailsFor(
  normalized: NormalizedPermissionRequest,
  pathAssessment: PermissionPathAssessment,
): JsonObject {
  const details: JsonObject = {
    operation: normalized.kind,
    toolName: normalized.toolName ?? 'unknown',
    paths: boundedPaths(normalized.paths),
  }
  if (pathAssessment.canonicalPaths.length) {
    details.canonicalPaths = boundedPaths(pathAssessment.canonicalPaths)
  }
  if (normalized.command !== null) {
    details.command = Array.isArray(normalized.command)
      ? normalized.command.slice(0, 32).map(boundedString)
      : boundedString(normalized.command)
  }
  if (normalized.workingDirectory !== null) {
    details.workingDirectory = boundedString(normalized.workingDirectory)
  }
  return details
}

function denied(
  request: RpcRequest,
  normalized: NormalizedPermissionRequest,
  reason: string,
): ClaudeCodePermissionEvaluation {
  return {
    request,
    normalized,
    pathAssessment: { allowed: false, canonicalPaths: [], reason },
    allowed: false,
    automaticAllowed: false,
    reason,
  }
}

function permissionReason(pathAssessment: PermissionPathAssessment): string {
  switch (pathAssessment.reason) {
    case 'workspace root is invalid':
      return 'o workspace do projeto não pôde ser canonicalizado'
    case 'working directory is outside the workspace':
      return 'o diretório de trabalho está fora do workspace'
    case 'permission request did not contain a path':
      return 'o pedido de permissão não informou um path'
    case 'permission request contained an invalid path':
      return 'o pedido de permissão informou um path inválido'
    case 'permission path is outside the workspace':
      return 'o path está fora do workspace ou aponta para um symlink externo'
    default:
      return pathAssessment.reason ?? 'o path não pôde ser validado'
  }
}

/**
 * Evaluates only data sent by the official Claude ACP permission request.
 * `allowed` means the request is safe enough to reach the platform decision;
 * it never means that Claude or this function has granted access.
 */
export async function assessClaudeCodePermission(
  request: RpcRequest,
  workspaceRoot: string,
  options: { fileSystem?: PermissionFileSystem } = {},
): Promise<ClaudeCodePermissionEvaluation> {
  const normalized = normalizePermissionRequest(request.params ?? {})
  if (request.method !== PERMISSION_METHOD) {
    return denied(request, normalized, `método de permissão não suportado: ${request.method}`)
  }

  if (
    normalized.paths.some(containsParentTraversal)
    || (normalized.workingDirectory !== null && containsParentTraversal(normalized.workingDirectory))
  ) {
    return denied(request, normalized, 'o pedido contém parent traversal (`..`)')
  }

  if (normalized.kind === 'unknown') {
    return denied(request, normalized, 'a ferramenta não informou uma operação reconhecida')
  }

  if (normalized.kind === 'execute' && !isAllowlistedCommand(normalized.command)) {
    return denied(request, normalized, 'o comando está fora da allowlist do Consenso')
  }

  const pathAssessment = await assessPermissionPaths(normalized, workspaceRoot, {
    allowMissingLeaf: normalized.kind === 'write',
    ...(options.fileSystem ? { fileSystem: options.fileSystem } : {}),
  })
  if (!pathAssessment.allowed) {
    return denied(request, normalized, permissionReason(pathAssessment))
  }

  return {
    request,
    normalized,
    pathAssessment,
    details: detailsFor(normalized, pathAssessment),
    allowed: true,
    automaticAllowed: normalized.kind === 'read' || normalized.kind === 'execute',
  }
}
