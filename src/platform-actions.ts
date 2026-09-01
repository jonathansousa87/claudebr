import { execFile } from 'node:child_process'
import { mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import {
  assessPermissionPaths,
  normalizePermissionRequest,
  type NormalizedPermissionRequest,
  type PermissionKind,
  type PermissionPathAssessment,
} from './acp/permission-normalizer.js'
import { containsParentTraversal, isAllowlistedCommand } from './acp/permission-policy.js'
import type { JsonObject, JsonValue } from './acp/acp-client.js'

const execFileAsync = promisify(execFile)
const DEFAULT_DECISION_TIMEOUT_MS = 5 * 60 * 1_000
const MAX_FILE_CONTENT_CHARS = 1_000_000
const MAX_OUTPUT_CHARS = 16_000

export type PlatformAction =
  | { kind: 'read_file'; path: string }
  | { kind: 'write_file'; path: string; content: string }
  | { kind: 'run_command'; command: string; args?: readonly string[]; cwd?: string }

export type PlatformActionKind = PlatformAction['kind']
export type PlatformActionDecision = 'allow' | 'deny' | 'cancel'
export type PlatformActionMode = 'manual' | 'auto' | 'review'

/** Safe projection used by InteractionCard/transcript; write content is never included. */
export type PlatformActionSummary = {
  kind: PlatformActionKind
  path?: string
  cwd?: string
  command?: string
  args?: string[]
  contentBytes?: number
}

export type PlatformActionRequest = {
  action: PlatformActionSummary
  operation: PermissionKind
  paths: string[]
  canonicalPaths: string[]
  details: JsonObject
}

export type PlatformActionDenial = {
  action: PlatformActionSummary
  operation: PermissionKind
  reason: string
  timestamp: string
}

export type PlatformActionEvent =
  | { type: 'proposed'; action: PlatformActionSummary; operation: PermissionKind }
  | { type: 'executed'; action: PlatformActionSummary; operation: PermissionKind; outputBytes: number }
  | { type: 'failed'; action: PlatformActionSummary; operation: PermissionKind; reason: string; outputBytes: number }
  | { type: 'denied'; action: PlatformActionSummary; operation: PermissionKind; reason: string }

export type PlatformActionSuccess =
  | { ok: true; kind: 'read_file'; content: string; canonicalPath: string }
  | { ok: true; kind: 'write_file'; bytesWritten: number; canonicalPath: string }
  | { ok: true; kind: 'run_command'; stdout: string; stderr: string; exitCode: number; canonicalCwd: string }

export type PlatformActionFailure = {
  ok: false
  kind: PlatformActionKind
  reason: string
  canonicalPaths: string[]
  /** True when the platform authorized and started a process which failed. */
  executed?: boolean
  exitCode?: number | null
  stdout?: string
  stderr?: string
}

export type PlatformActionResult = PlatformActionSuccess | PlatformActionFailure

export type PlatformActionExecutorOptions = {
  workspaceRoot: string
  mode: PlatformActionMode
  /** Optional capability subset for read-only stages such as chat/review. */
  allowedKinds?: readonly PlatformActionKind[]
  decide?: (request: PlatformActionRequest, signal?: AbortSignal) => PlatformActionDecision | Promise<PlatformActionDecision>
  decisionTimeoutMs?: number
  onDenied?: (denial: PlatformActionDenial) => void | Promise<void>
  onEvent?: (event: PlatformActionEvent) => void | Promise<void>
}

type ActionAssessment = {
  operation: PermissionKind
  normalized: NormalizedPermissionRequest
  pathAssessment: PermissionPathAssessment
  request: PlatformActionRequest
  summary: PlatformActionSummary
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function bounded(value: string): string {
  return value.length > MAX_OUTPUT_CHARS ? `${value.slice(0, MAX_OUTPUT_CHARS)}…` : value
}

function summaryFor(action: PlatformAction): PlatformActionSummary {
  if (action.kind === 'read_file') return { kind: action.kind, path: action.path }
  if (action.kind === 'write_file') {
    return {
      kind: action.kind,
      path: action.path,
      contentBytes: Buffer.byteLength(action.content, 'utf8'),
    }
  }
  return {
    kind: action.kind,
    command: action.command,
    ...(action.args ? { args: [...action.args] } : {}),
    ...(action.cwd ? { cwd: action.cwd } : {}),
  }
}

function jsonRequestFor(action: PlatformAction): JsonObject {
  if (action.kind === 'read_file') {
    return { operation: 'read', path: action.path }
  }
  if (action.kind === 'write_file') {
    return { operation: 'write', path: action.path }
  }
  return {
    operation: 'execute',
    command: [action.command, ...(action.args ? [...action.args] : [])],
    ...(action.cwd ? { workingDirectory: action.cwd } : {}),
  }
}

function actionWorkingDirectory(action: PlatformAction): string | null {
  return action.kind === 'run_command' ? action.cwd ?? null : null
}

function permissionReason(assessment: PermissionPathAssessment): string {
  return assessment.reason ?? 'o path não pôde ser validado pelo Consenso'
}

function invalidActionReason(action: PlatformAction): string | undefined {
  if (action.kind === 'read_file' || action.kind === 'write_file') {
    if (!action.path.trim()) return 'o path não pode ser vazio'
    if (containsParentTraversal(action.path)) return 'o pedido contém parent traversal (`..`)'
    if (action.kind === 'write_file' && action.content.length > MAX_FILE_CONTENT_CHARS) {
      return 'o conteúdo excede o limite de segurança'
    }
    return undefined
  }
  if (!action.command.trim()) return 'o comando não pode ser vazio'
  const args = action.args ? [...action.args] : []
  if (args.some(argument => typeof argument !== 'string')) return 'os argumentos do comando são inválidos'
  if (action.cwd && containsParentTraversal(action.cwd)) return 'o diretório de trabalho contém parent traversal (`..`)'
  if (!isAllowlistedCommand([action.command, ...args])) return 'o comando está fora da allowlist do Consenso'
  return undefined
}

function decisionReason(decision: PlatformActionDecision): string {
  if (decision === 'cancel') return 'a ação foi cancelada pela plataforma'
  return 'a ação foi negada pela decisão humana'
}

async function atomicWrite(target: string, content: string): Promise<void> {
  const temporaryDirectory = await mkdtemp(join(dirname(target), '.claudebr-platform-action-'))
  const temporaryFile = join(temporaryDirectory, 'payload')
  try {
    await writeFile(temporaryFile, content, { encoding: 'utf8', flag: 'wx' })
    await rename(temporaryFile, target)
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
}

function outputBytes(stdout: string, stderr: string): number {
  return Buffer.byteLength(stdout, 'utf8') + Buffer.byteLength(stderr, 'utf8')
}

function errorReason(error: unknown): string {
  if (isRecord(error) && typeof error.message === 'string') return bounded(error.message)
  return 'a execução do comando falhou'
}

function errorOutput(error: unknown, key: 'stdout' | 'stderr'): string {
  if (!isRecord(error) || typeof error[key] !== 'string') return ''
  return bounded(error[key] as string)
}

function errorExitCode(error: unknown): number | null {
  if (!isRecord(error)) return null
  return typeof error.code === 'number' && Number.isInteger(error.code) ? error.code : null
}

export class PlatformActionExecutor {
  private readonly workspaceRoot: string
  private readonly mode: PlatformActionMode
  private readonly allowedKinds: ReadonlySet<PlatformActionKind> | undefined
  private readonly decide: PlatformActionExecutorOptions['decide']
  private readonly decisionTimeoutMs: number
  private readonly onDenied: PlatformActionExecutorOptions['onDenied']
  private readonly onEvent: PlatformActionExecutorOptions['onEvent']

  constructor(options: PlatformActionExecutorOptions) {
    if (!isAbsolute(options.workspaceRoot)) throw new Error('O workspace das ações precisa ser absoluto.')
    if (!Number.isFinite(options.decisionTimeoutMs ?? DEFAULT_DECISION_TIMEOUT_MS)
      || (options.decisionTimeoutMs ?? DEFAULT_DECISION_TIMEOUT_MS) <= 0) {
      throw new Error('O timeout de decisão da ação é inválido.')
    }
    this.workspaceRoot = options.workspaceRoot
    this.mode = options.mode
    this.allowedKinds = options.allowedKinds ? new Set(options.allowedKinds) : undefined
    this.decide = options.decide
    this.decisionTimeoutMs = options.decisionTimeoutMs ?? DEFAULT_DECISION_TIMEOUT_MS
    this.onDenied = options.onDenied
    this.onEvent = options.onEvent
  }

  async execute(action: PlatformAction, options: { signal?: AbortSignal } = {}): Promise<PlatformActionResult> {
    const summary = summaryFor(action)
    const invalidReason = invalidActionReason(action)
    const operation = action.kind === 'read_file' ? 'read' : action.kind === 'write_file' ? 'write' : 'execute'
    await this.emit({ type: 'proposed', action: summary, operation })
    if (invalidReason) return this.deny(action, summary, operation, invalidReason)
    if (this.allowedKinds && !this.allowedKinds.has(action.kind)) {
      return this.deny(action, summary, operation, 'a ação não é permitida nesta etapa da plataforma')
    }
    if (options.signal?.aborted) return this.deny(action, summary, operation, 'a ação foi cancelada antes da validação')

    const assessment = await this.assess(action, summary, operation)
    if (!assessment.pathAssessment.allowed) {
      return this.deny(action, summary, operation, permissionReason(assessment.pathAssessment), assessment.pathAssessment.canonicalPaths)
    }
    if (this.mode === 'review' && action.kind === 'write_file') {
      return this.deny(action, summary, operation, 'o modo revisor é read-only e não permite escrita', assessment.pathAssessment.canonicalPaths)
    }

    const decision = await this.authorization(assessment, options.signal)
    if (decision.decision !== 'allow') return this.deny(action, summary, operation, decision.reason, assessment.pathAssessment.canonicalPaths)

    // Revalidate immediately before the effect. A user decision never bypasses
    // the path/allowlist checks and cannot authorize a path that changed later.
    const finalAssessment = await this.assess(action, summary, operation)
    if (!finalAssessment.pathAssessment.allowed) {
      return this.deny(action, summary, operation, permissionReason(finalAssessment.pathAssessment), finalAssessment.pathAssessment.canonicalPaths)
    }
    try {
      const result = await this.perform(action, finalAssessment.pathAssessment.canonicalPaths, options.signal)
      const bytes = result.ok
        ? result.kind === 'read_file'
          ? Buffer.byteLength(result.content, 'utf8')
          : result.kind === 'write_file'
            ? result.bytesWritten
            : outputBytes(result.stdout, result.stderr)
        : 0
      await this.emit({ type: 'executed', action: summary, operation, outputBytes: bytes })
      return result
    } catch (error) {
      const reason = `a execução falhou: ${errorReason(error)}`
      const stdout = errorOutput(error, 'stdout')
      const stderr = errorOutput(error, 'stderr')
      await this.emit({
        type: 'failed',
        action: summary,
        operation,
        reason,
        outputBytes: outputBytes(stdout, stderr),
      })
      return {
        ok: false,
        kind: action.kind,
        reason,
        canonicalPaths: [...finalAssessment.pathAssessment.canonicalPaths],
        ...(action.kind === 'run_command'
          ? {
              executed: true,
              exitCode: errorExitCode(error),
              ...(stdout ? { stdout } : {}),
              ...(stderr ? { stderr } : {}),
            }
          : {}),
      }
    }
  }

  private async assess(action: PlatformAction, summary: PlatformActionSummary, operation: PermissionKind): Promise<ActionAssessment> {
    const normalized = normalizePermissionRequest({
      ...jsonRequestFor(action),
      ...(actionWorkingDirectory(action) !== null ? { workingDirectory: actionWorkingDirectory(action) } : {}),
    } as JsonValue)
    const command = action.kind === 'run_command' ? [action.command, ...(action.args ? [...action.args] : [])] : null
    if (operation === 'execute' && !isAllowlistedCommand(command)) {
      const pathAssessment: PermissionPathAssessment = { allowed: false, canonicalPaths: [], reason: 'o comando está fora da allowlist do Consenso' }
      return {
        operation,
        normalized,
        pathAssessment,
        summary,
        request: this.requestFor(summary, normalized, pathAssessment),
      }
    }
    const pathAssessment = await assessPermissionPaths(normalized, this.workspaceRoot, {
      allowMissingLeaf: operation === 'write',
    })
    return {
      operation,
      normalized,
      pathAssessment,
      summary,
      request: this.requestFor(summary, normalized, pathAssessment),
    }
  }

  private requestFor(
    summary: PlatformActionSummary,
    normalized: NormalizedPermissionRequest,
    pathAssessment: PermissionPathAssessment,
  ): PlatformActionRequest {
    return {
      action: summary,
      operation: normalized.kind,
      paths: [...normalized.paths],
      canonicalPaths: [...pathAssessment.canonicalPaths],
      details: {
        operation: normalized.kind,
        paths: [...normalized.paths].slice(0, 20),
        canonicalPaths: [...pathAssessment.canonicalPaths].slice(0, 20),
        ...(summary.command ? { command: summary.command } : {}),
        ...(summary.args ? { args: summary.args.slice(0, 32) } : {}),
        ...(summary.contentBytes !== undefined ? { contentBytes: summary.contentBytes } : {}),
      },
    }
  }

  private async authorization(
    assessment: ActionAssessment,
    signal: AbortSignal | undefined,
  ): Promise<{ decision: 'allow' } | { decision: 'deny'; reason: string }> {
    const safeAutomatic = this.mode === 'auto'
      && (assessment.operation === 'read' || assessment.operation === 'execute')
    const safeReview = this.mode === 'review'
      && (assessment.operation === 'read' || assessment.operation === 'execute')
    if (safeAutomatic || safeReview) return { decision: 'allow' }
    if (signal?.aborted) return { decision: 'deny', reason: 'a ação foi cancelada antes da decisão' }
    if (!this.decide) return { decision: 'deny', reason: 'a ação exige decisão humana e nenhum decisor está disponível' }

    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    try {
      const decisionPromise = Promise.resolve(this.decide(assessment.request, signal))
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('decision timeout')), this.decisionTimeoutMs)
      })
      const abortPromise = signal
        ? new Promise<never>((_, reject) => {
            onAbort = () => reject(new Error('decision cancelled'))
            signal.addEventListener('abort', onAbort, { once: true })
          })
        : undefined
      const decision = await Promise.race([decisionPromise, timeoutPromise, ...(abortPromise ? [abortPromise] : [])])
      if (decision === 'allow') return { decision: 'allow' }
      return { decision: 'deny', reason: decisionReason(decision) }
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message === 'decision timeout') return { decision: 'deny', reason: 'o timeout da interação expirou; a ação foi negada' }
      if (signal?.aborted || message === 'decision cancelled') return { decision: 'deny', reason: 'a ação foi cancelada durante a decisão' }
      return { decision: 'deny', reason: 'o decisor da plataforma falhou; a ação foi negada' }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
      if (onAbort && signal) signal.removeEventListener('abort', onAbort)
    }
  }

  private async perform(
    action: PlatformAction,
    canonicalPaths: string[],
    signal: AbortSignal | undefined,
  ): Promise<PlatformActionSuccess> {
    if (signal?.aborted) throw new Error('a ação foi cancelada antes da execução')
    if (action.kind === 'read_file') {
      const canonicalPath = canonicalPaths[0]
      if (!canonicalPath) throw new Error('o path canonicalizado não foi encontrado')
      const content = await readFile(canonicalPath, { encoding: 'utf8' })
      return { ok: true, kind: action.kind, content, canonicalPath }
    }
    if (action.kind === 'write_file') {
      const canonicalPath = canonicalPaths[0]
      if (!canonicalPath) throw new Error('o path canonicalizado não foi encontrado')
      await atomicWrite(canonicalPath, action.content)
      return {
        ok: true,
        kind: action.kind,
        bytesWritten: Buffer.byteLength(action.content, 'utf8'),
        canonicalPath,
      }
    }
    const workspaceRoot = await realpath(this.workspaceRoot)
    const requestedCwd = action.cwd ? resolve(workspaceRoot, action.cwd) : workspaceRoot
    const canonicalCwd = await realpath(requestedCwd)
    const args = action.args ? [...action.args] : []
    const result = await execFileAsync(action.command, args, {
      cwd: canonicalCwd,
      shell: false,
      windowsHide: true,
      maxBuffer: MAX_OUTPUT_CHARS * 4,
      ...(signal ? { signal } : {}),
    })
    return {
      ok: true,
      kind: action.kind,
      stdout: bounded(String(result.stdout)),
      stderr: bounded(String(result.stderr)),
      exitCode: 0,
      canonicalCwd,
    }
  }

  private async deny(
    action: PlatformAction,
    summary: PlatformActionSummary,
    operation: PermissionKind,
    reason: string,
    canonicalPaths: string[] = [],
  ): Promise<PlatformActionFailure> {
    await this.emit({ type: 'denied', action: summary, operation, reason })
    await this.onDenied?.({ action: summary, operation, reason, timestamp: new Date().toISOString() })
    return { ok: false, kind: action.kind, reason, canonicalPaths: [...canonicalPaths] }
  }

  private async emit(event: PlatformActionEvent): Promise<void> {
    await this.onEvent?.(event)
  }
}
