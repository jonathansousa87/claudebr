import type { JsonObject, RpcRequest } from './acp/acp-client.js'
import {
  containsParentTraversal,
  containsHomeExpansion,
  commandPathArguments,
  isAllowlistedCommand,
  isReadOnlyCommand,
  parseAllowlistedCommandSequence,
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

export type AntigravityPermissionDecision = 'allow' | 'deny'

/** Modes understood by the platform, deliberately smaller than SDK modes. */
export type AntigravityPermissionMode = 'manual' | 'auto'

export type AntigravityPermissionContext = {
  request: RpcRequest
  normalized: NormalizedPermissionRequest
  pathAssessment: PermissionPathAssessment
  /** Safe projection for the UI; rawPayload is intentionally not included. */
  details: JsonObject
}

export type AntigravityPermissionEscalation = 'allowlisted-command-sequence'

export type AntigravityPermissionEvaluation = AntigravityPermissionContext & {
  allowed: true
  automaticAllowed: boolean
} | {
  request: RpcRequest
  normalized: NormalizedPermissionRequest
  pathAssessment: PermissionPathAssessment
  details: JsonObject
  allowed: false
  automaticAllowed: false
  reason: string
  /** Automatic mode may ask the user about this bounded, otherwise-safe shape. */
  escalation?: AntigravityPermissionEscalation
}

function boundedString(value: string): string {
  return value.length > MAX_DETAIL_STRING ? `${value.slice(0, MAX_DETAIL_STRING)}…` : value
}

function boundedPaths(paths: string[]): string[] {
  return paths.slice(0, MAX_DETAIL_PATHS).map(boundedString)
}

/** Kept as a provider-specific compatibility export for existing callers. */
export const isAllowlistedAntigravityCommand = isAllowlistedCommand

function detailsFor(
  normalized: NormalizedPermissionRequest,
  pathAssessment: PermissionPathAssessment,
  extras: { reason?: string; escalation?: AntigravityPermissionEscalation } = {},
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
  if (extras.reason) details.reason = boundedString(extras.reason)
  if (extras.escalation) details.policy = `automatic-human-review:${extras.escalation}`
  return details
}

function denied(
  request: RpcRequest,
  normalized: NormalizedPermissionRequest,
  reason: string,
  options: {
    pathAssessment?: PermissionPathAssessment
    escalation?: AntigravityPermissionEscalation
  } = {},
): AntigravityPermissionEvaluation {
  const pathAssessment = options.pathAssessment ?? { allowed: false, canonicalPaths: [], reason }
  return {
    request,
    normalized,
    pathAssessment,
    details: detailsFor(normalized, pathAssessment, {
      reason,
      ...(options.escalation ? { escalation: options.escalation } : {}),
    }),
    allowed: false,
    automaticAllowed: false,
    reason,
    ...(options.escalation ? { escalation: options.escalation } : {}),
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
 * Evaluates only the information the Antigravity agent actually sent. A true
 * result means "safe to present to a human"; it is never an authorization.
 */
export async function assessAntigravityPermission(
  request: RpcRequest,
  workspaceRoot: string,
  options: { fileSystem?: PermissionFileSystem } = {},
): Promise<AntigravityPermissionEvaluation> {
  const normalized = normalizePermissionRequest(request.params ?? {})
  const derivedPaths = normalized.command === null ? [] : commandPathArguments(normalized.command)
  const guardedNormalized = derivedPaths.length
    ? { ...normalized, paths: [...new Set([...normalized.paths, ...derivedPaths])] }
    : normalized
  if (request.method !== PERMISSION_METHOD) {
    return denied(request, guardedNormalized, `método de permissão não suportado: ${request.method}`)
  }

  if (guardedNormalized.paths.some(containsParentTraversal) || (guardedNormalized.workingDirectory !== null && containsParentTraversal(guardedNormalized.workingDirectory))) {
    return denied(request, guardedNormalized, 'o pedido contém parent traversal (`..`)')
  }

  if (guardedNormalized.paths.some(containsHomeExpansion) || (guardedNormalized.workingDirectory !== null && containsHomeExpansion(guardedNormalized.workingDirectory))) {
    return denied(request, guardedNormalized, 'o pedido contém expansão de home (`~`)')
  }

  if (guardedNormalized.kind === 'unknown') {
    return denied(request, guardedNormalized, 'a ferramenta não informou uma operação reconhecida')
  }

  if (guardedNormalized.kind === 'read' && guardedNormalized.command !== null && !isReadOnlyCommand(guardedNormalized.command)) {
    return denied(request, guardedNormalized, 'a operação classificada como leitura contém um comando mutante ou não seguro')
  }

  const pathAssessment = await assessPermissionPaths(guardedNormalized, workspaceRoot, {
    allowMissingLeaf: guardedNormalized.kind === 'write',
    ...(options.fileSystem ? { fileSystem: options.fileSystem } : {}),
  })
  if (!pathAssessment.allowed) {
    return denied(request, guardedNormalized, permissionReason(pathAssessment), { pathAssessment })
  }

  if (guardedNormalized.kind === 'execute' && !isAllowlistedAntigravityCommand(guardedNormalized.command)) {
    const escalation = parseAllowlistedCommandSequence(guardedNormalized.command)
    return denied(request, guardedNormalized, 'o comando está fora da allowlist do Antigravity', {
      pathAssessment,
      ...(escalation ? { escalation: 'allowlisted-command-sequence' as const } : {}),
    })
  }

  return {
    request,
    normalized: guardedNormalized,
    pathAssessment,
    details: detailsFor(guardedNormalized, pathAssessment),
    allowed: true,
    // `automatic` is a platform policy, not a request to fall back to the
    // runtime's own permissions. Once the request has passed the same
    // workspace/realpath checks as Manual, safe writes are valid in Chat too.
    // Execute remains constrained by the allowlist above.
    automaticAllowed: guardedNormalized.kind === 'read'
      || guardedNormalized.kind === 'write'
      || guardedNormalized.kind === 'execute',
  }
}
