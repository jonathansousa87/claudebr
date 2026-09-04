import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

/** Opt-in flag: without it, production behavior is byte-for-byte unchanged. */
export const ANTIGRAVITY_CAPTURE_ENV = 'ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION'
/** Short TTL so a preserved broken session can never leak indefinitely. */
export const ANTIGRAVITY_CAPTURE_TTL_ENV = 'ANTIGRAVITY_CAPTURE_TTL_MS'
export const ANTIGRAVITY_CAPTURE_DIR_ENV = 'ANTIGRAVITY_CAPTURE_DIR'
export const DEFAULT_CAPTURE_TTL_MS = 5 * 60 * 1000
export const DEFAULT_CAPTURE_DIR = 'docs/antigravity-incomplete-captures'

export function antigravityCaptureEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ANTIGRAVITY_CAPTURE_ENV] === '1'
}

export function antigravityCaptureTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env[ANTIGRAVITY_CAPTURE_TTL_ENV])
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CAPTURE_TTL_MS
}

export function antigravityCaptureDir(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env[ANTIGRAVITY_CAPTURE_DIR_ENV] ?? DEFAULT_CAPTURE_DIR)
}

type CaptureActivity = {
  toolName?: unknown
  details?: unknown
  lifecycle?: unknown
}

/** Activities arrive as generic stream events; only diagnostic fields are read. */
export type CaptureActivityInput = readonly (CaptureActivity | Record<string, unknown>)[]

export type AntigravityToolState = {
  lastSessionUpdateType: string | null
  lastToolCallId: string | null
  lastToolKind: string | null
  lastToolStatus: string | null
  lastToolTitle: string | null
  lastUpdateTimestamp: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Derives the last tool state from platform activities without storing prompts. */
export function antigravityToolStateFromActivities(activities: CaptureActivityInput): AntigravityToolState {
  const state: AntigravityToolState = {
    lastSessionUpdateType: null,
    lastToolCallId: null,
    lastToolKind: null,
    lastToolStatus: null,
    lastToolTitle: null,
    lastUpdateTimestamp: null,
  }
  for (const raw of activities) {
    const activity = raw as CaptureActivity
    if (typeof activity.toolName !== 'string' || !activity.toolName.startsWith('Antigravity: ')) continue
    const updateType = activity.toolName.slice('Antigravity: '.length)
    state.lastSessionUpdateType = updateType
    state.lastUpdateTimestamp = new Date().toISOString()
    let update: Record<string, unknown> = {}
    try {
      const parsed: unknown = JSON.parse(typeof activity.details === 'string' ? activity.details : '')
      if (isRecord(parsed) && isRecord(parsed.update)) update = parsed.update
    } catch {
      // details não-JSON: apenas o tipo do update é registrado
    }
    if (typeof update.toolCallId === 'string') state.lastToolCallId = update.toolCallId
    if (typeof update.kind === 'string') state.lastToolKind = update.kind
    if (typeof update.status === 'string') state.lastToolStatus = update.status
    if (typeof update.title === 'string') state.lastToolTitle = update.title
  }
  return state
}

/** Canonical paths touched by the attempt, bounded and de-duplicated. */
export function antigravityRelevantPaths(activities: CaptureActivityInput, limit = 8): string[] {
  const paths: string[] = []
  for (const raw of activities) {
    const activity = raw as CaptureActivity
    if (typeof activity.toolName !== 'string' || !activity.toolName.startsWith('Antigravity: ')) continue
    let update: Record<string, unknown> = {}
    try {
      const parsed: unknown = JSON.parse(typeof activity.details === 'string' ? activity.details : '')
      if (isRecord(parsed) && isRecord(parsed.update)) update = parsed.update
    } catch {
      continue
    }
    for (const candidate of [update.path, update.filePath, ...(Array.isArray(update.paths) ? update.paths : [])]) {
      if (typeof candidate === 'string' && candidate && !paths.includes(candidate)) paths.push(candidate)
      if (paths.length >= limit) return paths
    }
  }
  return paths
}

export async function hashExistingPaths(workspace: string, paths: readonly string[]): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {}
  for (const relative of paths) {
    const absolute = resolve(workspace, relative)
    if (!absolute.startsWith(resolve(workspace))) continue
    try {
      const content = await readFile(absolute)
      hashes[relative] = createHash('sha256').update(content).digest('hex')
    } catch {
      // arquivo ainda não existe / não é legível: omitido do mapa
    }
  }
  return hashes
}

export type AntigravityIncompleteCapture = {
  captureId: string
  timestamp: string
  conversationId: string | null
  attemptId: string
  sessionId: string
  pid: number | null
  childAlive: boolean
  modelId: string | null
  requestId: string | null
  failureClass: 'ACP_TURN_INCOMPLETE'
  failureSubclass: 'ACP_TOOL_STALLED' | 'ACP_RESPONSE_MISSING' | 'ACP_PROCESS_EXITED'
  lastSessionUpdateType: string | null
  lastToolCallId: string | null
  lastToolKind: string | null
  lastToolStatus: string | null
  lastToolTitle: string | null
  lastUpdateTimestamp: string | null
  workspace: string
  relevantPaths: string[]
  fileHashesBefore: Record<string, string>
  fileHashesAfter: Record<string, string>
  confirmedEvidence: string
  authorizedOperations: number
  executedOperations: number
  stderrTail: string | null
  ttlMs: number
}

export function failureSubclassFor(toolState: AntigravityToolState, childAlive: boolean): AntigravityIncompleteCapture['failureSubclass'] {
  if (!childAlive) return 'ACP_PROCESS_EXITED'
  if (toolState.lastSessionUpdateType === 'tool_call' && toolState.lastToolStatus !== 'completed' && toolState.lastToolStatus !== 'failed') {
    return 'ACP_TOOL_STALLED'
  }
  return 'ACP_RESPONSE_MISSING'
}

export function buildIncompleteCapture(input: {
  captureId?: string
  timestamp?: Date
  conversationId: string | null
  attemptId: string
  sessionId: string
  pid: number | null
  childAlive: boolean
  modelId: string | null
  workspace: string
  activities: CaptureActivityInput
  confirmedEvidence: string
  stderrTail?: string
  ttlMs: number
  fileHashesAfter?: Record<string, string>
}): AntigravityIncompleteCapture {
  const toolState = antigravityToolStateFromActivities(input.activities)
  const relevantPaths = antigravityRelevantPaths(input.activities)
  return {
    captureId: input.captureId ?? `capture-${(input.timestamp ?? new Date()).toISOString().replace(/[:.]/g, '-')}-${createHash('sha256').update(`${input.sessionId}:${input.attemptId}`).digest('hex').slice(0, 8)}`,
    timestamp: (input.timestamp ?? new Date()).toISOString(),
    conversationId: input.conversationId,
    attemptId: input.attemptId,
    sessionId: input.sessionId,
    pid: input.pid,
    childAlive: input.childAlive,
    modelId: input.modelId,
    // O requestId do session/prompt não é exposto pelo adapter; fica nulo
    // explícito em vez de inventar um identificador.
    requestId: null,
    failureClass: 'ACP_TURN_INCOMPLETE',
    failureSubclass: failureSubclassFor(toolState, input.childAlive),
    lastSessionUpdateType: toolState.lastSessionUpdateType,
    lastToolCallId: toolState.lastToolCallId,
    lastToolKind: toolState.lastToolKind,
    lastToolStatus: toolState.lastToolStatus,
    lastToolTitle: toolState.lastToolTitle,
    lastUpdateTimestamp: toolState.lastUpdateTimestamp,
    workspace: input.workspace,
    relevantPaths,
    // O hash "antes" não é observável retroativamente: fica vazio de forma
    // honesta; o "depois" é o estado real do disco no momento da captura.
    fileHashesBefore: {},
    fileHashesAfter: input.fileHashesAfter ?? {},
    confirmedEvidence: input.confirmedEvidence,
    authorizedOperations: input.activities.filter(activity => (activity as CaptureActivity).toolName === 'permission').length,
    executedOperations: input.activities.filter(activity => {
      const entry = activity as CaptureActivity
      return typeof entry.toolName === 'string' && entry.toolName.startsWith('Antigravity: tool_call_update') && entry.lifecycle === 'completed'
    }).length,
    stderrTail: input.stderrTail ?? null,
    ttlMs: input.ttlMs,
  }
}

const CAPTURE_KEYS = new Set(Object.keys({
  captureId: 0,
  timestamp: 0,
  conversationId: 0,
  attemptId: 0,
  sessionId: 0,
  pid: 0,
  childAlive: 0,
  modelId: 0,
  requestId: 0,
  failureClass: 0,
  failureSubclass: 0,
  lastSessionUpdateType: 0,
  lastToolCallId: 0,
  lastToolKind: 0,
  lastToolStatus: 0,
  lastToolTitle: 0,
  lastUpdateTimestamp: 0,
  workspace: 0,
  relevantPaths: 0,
  fileHashesBefore: 0,
  fileHashesAfter: 0,
  confirmedEvidence: 0,
  authorizedOperations: 0,
  executedOperations: 0,
  stderrTail: 0,
  ttlMs: 0,
}))

/** Defense in depth: only whitelisted diagnostic keys ever reach the disk. */
export function sanitizeCapture(value: unknown): AntigravityIncompleteCapture {
  if (!isRecord(value)) throw new Error('captura inválida: não é um objeto')
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (CAPTURE_KEYS.has(key)) out[key] = item
  }
  return out as unknown as AntigravityIncompleteCapture
}

export async function writeIncompleteCapture(dir: string, capture: AntigravityIncompleteCapture): Promise<string> {
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${capture.captureId}.json`)
  await writeFile(path, `${JSON.stringify(sanitizeCapture(capture), null, 2)}\n`, 'utf8')
  return path
}

export async function listIncompleteCaptures(dir: string): Promise<Array<AntigravityIncompleteCapture & { file: string }>> {
  let entries: string[] = []
  try {
    entries = (await readdir(dir)).filter(entry => entry.endsWith('.json')).sort()
  } catch {
    return []
  }
  const captures: Array<AntigravityIncompleteCapture & { file: string }> = []
  for (const entry of entries) {
    const file = join(dir, entry)
    try {
      captures.push({ ...sanitizeCapture(JSON.parse(await readFile(file, 'utf8'))), file })
    } catch {
      // arquivo corrompido é ignorado, não quebra a listagem
    }
  }
  return captures
}

/**
 * Opt-in diagnostic terminal (ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION=1): a
 * broken ACP_TURN_INCOMPLETE session was captured for the resume-recovery
 * spike. Distinguishable from success, from a provider failure and from a
 * permanent block — the turn ends with a capture status, never with
 * `provider_failure`, and no recovery is attempted on the preserved session.
 */
export class AntigravityIncompleteCaptureDiagnostic extends Error {
  readonly captureId: string

  constructor(captureId: string) {
    super(`ANTIGRAVITY_INCOMPLETE_CAPTURED captureId=${captureId} session preserved for diagnostic resume test`)
    this.name = 'AntigravityIncompleteCaptureDiagnostic'
    this.captureId = captureId
  }
}
