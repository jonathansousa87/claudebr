import { mkdir, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { isAbsolute, resolve } from 'node:path'
import {
  CODEX_TEST_EFFORT,
  CODEX_TEST_MODEL,
  CodexRpcError,
  CodexSpikeClient,
  CodexTransportError,
  type JsonObject,
  type JsonValue,
  type WireDirection,
} from './client.js'

export const CODEX_PHASE_0_PROMPT =
  'Responda exatamente OK. Não use ferramentas, não leia arquivos e não altere nada.'

const DEFAULT_REQUEST_TIMEOUT_MS = 45_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000
const DEFAULT_LOG_DIR = 'spikes/codex-adapter/protocol-log'
const DEFAULT_CWD = resolve(process.cwd())

export type AppServerProbeResult = {
  surface: 'app-server'
  live: boolean
  status: 'success' | 'failure'
  protocolVersion: JsonValue | 'not-observed'
  authObservation: 'account/read did not report unauthenticated' | 'unauthenticated' | 'not-observed'
  models: Array<{
    id: string
    displayName: string
    isDefault: boolean
    supportedEfforts: string[]
    defaultEffort?: string
  }>
  threadStarted: boolean
  turn?: {
    model: string
    effort: string
    status: string
    text: string
    updateMethods: string[]
    usage: JsonObject | 'NOT EXPOSED'
  }
  shutdown?: {
    escalation: string
    code: number | null
    signal: string | null
    durationMs: number
  }
  error?: ErrorSnapshot
  logPath: string
}

export type ExecProbeResult = {
  surface: 'exec'
  live: boolean
  status: 'not-run' | 'success' | 'failure'
  model: string
  reasoningEffort: 'NOT EXPOSED'
  approvalPolicy: 'NOT EXPOSED'
  sandbox: 'read-only'
  exitCode: number | null
  signal: string | null
  outputLines: number
  logPath: string
  error?: ErrorSnapshot
}

type ErrorSnapshot = {
  kind: 'rpc' | 'transport' | 'error'
  message: string
  code?: number
  reason?: string
}

type ChildResult = {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isJsonValue)
  return isRecord(value) && Object.values(value).every(isJsonValue)
}

const SENSITIVE_KEY = /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|authorization|cookie|credential)/i

/** Redacts credential-shaped fields and local identity before a wire log is written. */
export function sanitizeForLog(value: unknown, workspaceRoot: string, key?: string): JsonValue {
  if (key === 'tokenUsage') {
    if (!isRecord(value)) return '<REDACTED>'
    return sanitizeForLog(value, workspaceRoot, undefined)
  }
  if (key && SENSITIVE_KEY.test(key)) return '<REDACTED>'
  if (key === 'account') return '<ACCOUNT_REDACTED>'
  if (typeof value === 'string') {
    return value
      .replaceAll(workspaceRoot, '<WORKSPACE>')
      .replace(/\/home\/[^/\s]+\/\.codex[^\s"']*/g, '<CODEX_HOME>')
      .slice(0, 8_000)
  }
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : '<REDACTED>'
  if (Array.isArray(value)) return value.map(item => sanitizeForLog(item, workspaceRoot))
  if (isRecord(value)) {
    const result: JsonObject = {}
    for (const [childKey, childValue] of Object.entries(value)) {
      result[childKey] = sanitizeForLog(childValue, workspaceRoot, childKey)
    }
    return result
  }
  return '<REDACTED>'
}

export function sanitizeWireMessage(
  direction: WireDirection,
  message: unknown,
  workspaceRoot: string,
): JsonObject {
  return {
    direction,
    message: sanitizeForLog(message, workspaceRoot),
  }
}

function errorSnapshot(error: unknown): ErrorSnapshot {
  if (error instanceof CodexRpcError) {
    return { kind: 'rpc', code: error.code, message: error.rpcMessage }
  }
  if (error instanceof CodexTransportError) {
    return { kind: 'transport', reason: error.reason, message: error.message }
  }
  return { kind: 'error', message: error instanceof Error ? error.message : String(error) }
}

async function writeWireLog(path: string, lines: readonly JsonObject[]): Promise<void> {
  await mkdir(resolve(path, '..'), { recursive: true })
  await writeFile(path, `${lines.map(line => JSON.stringify(line)).join('\n')}\n`, 'utf8')
}

function logPath(logDirectory: string, name: string): string {
  return resolve(logDirectory, name)
}

export async function runAppServerProbe(
  cwd = DEFAULT_CWD,
  live = false,
  outputPath = logPath(DEFAULT_LOG_DIR, live ? 'app-server-live-luna-20260830.jsonl' : 'app-server-discovery-20260830.jsonl'),
): Promise<AppServerProbeResult> {
  const wire: JsonObject[] = []
  const client = new CodexSpikeClient(cwd, {
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    shutdownTimeoutMs: DEFAULT_SHUTDOWN_TIMEOUT_MS,
    onWire: (direction, message) => wire.push(sanitizeWireMessage(direction, message, cwd)),
    onStderr: text => {
      if (text) wire.push(sanitizeWireMessage('incoming', { channel: 'stderr', text }, cwd))
    },
  })

  let status: AppServerProbeResult['status'] = 'success'
  let protocolVersion: JsonValue | 'not-observed' = 'not-observed'
  let authObservation: AppServerProbeResult['authObservation'] = 'not-observed'
  let models: AppServerProbeResult['models'] = []
  let threadStarted = false
  let turn: AppServerProbeResult['turn']
  let error: ErrorSnapshot | undefined
  let shutdown: AppServerProbeResult['shutdown']

  try {
    const initialize = await client.start()
    protocolVersion = isJsonValue(initialize.protocolVersion) ? initialize.protocolVersion : 'not-observed'
    const account = await client.accountRead()
    authObservation = account.requiresOpenaiAuth === true && !account.account
      ? 'unauthenticated'
      : 'account/read did not report unauthenticated'
    models = await client.listModels()
    const threadId = await client.startThread(
      'Phase 0 discovery thread. Read-only. Do not use tools or alter files.',
    )
    threadStarted = Boolean(threadId)

    if (live) {
      const result = await client.runTurn(threadId, CODEX_PHASE_0_PROMPT, {
        model: CODEX_TEST_MODEL,
        effort: CODEX_TEST_EFFORT,
      })
      turn = {
        model: CODEX_TEST_MODEL,
        effort: CODEX_TEST_EFFORT,
        status: result.status,
        text: result.text,
        updateMethods: result.updateMethods,
        usage: result.usage === 'unavailable' ? 'NOT EXPOSED' : result.usage,
      }
    }
  } catch (caught) {
    status = 'failure'
    error = errorSnapshot(caught)
  } finally {
    try {
      const result = await client.close()
      shutdown = {
        escalation: result.escalation,
        code: result.code,
        signal: result.signal,
        durationMs: result.durationMs,
      }
    } catch (caught) {
      status = 'failure'
      error ??= errorSnapshot(caught)
    }
    await writeWireLog(outputPath, wire)
  }

  return {
    surface: 'app-server',
    live,
    status,
    protocolVersion,
    authObservation,
    models,
    threadStarted,
    ...(turn ? { turn } : {}),
    ...(shutdown ? { shutdown } : {}),
    ...(error ? { error } : {}),
    logPath: outputPath,
  }
}

/** Builds the exact one-shot command used by the optional live exec probe. */
export function buildExecArgs(cwd: string): string[] {
  return [
    'exec',
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    '-C',
    cwd,
    '-m',
    CODEX_TEST_MODEL,
    '-s',
    'read-only',
    CODEX_PHASE_0_PROMPT,
  ]
}

async function runChild(command: string, args: readonly string[], cwd: string): Promise<ChildResult> {
  const child = spawn(command, args, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
  return new Promise((resolvePromise, rejectPromise) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    let killTimer: ReturnType<typeof setTimeout> | undefined
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), 1_000)
    }, DEFAULT_REQUEST_TIMEOUT_MS)
    const finish = (result: ChildResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      resolvePromise(result)
    }
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      rejectPromise(error)
    }
    child.stdout.on('data', chunk => { stdout += String(chunk) })
    child.stderr.on('data', chunk => { stderr += String(chunk) })
    child.on('error', fail)
    child.on('close', (code, signal) => finish({ code, signal, stdout, stderr }))
  })
}

export async function runExecProbe(
  cwd = DEFAULT_CWD,
  live = false,
  outputPath = logPath(DEFAULT_LOG_DIR, 'exec-live-luna-20260830.jsonl'),
): Promise<ExecProbeResult> {
  if (!live) {
    await writeWireLog(outputPath, [{
      surface: 'exec',
      status: 'not-run',
      model: CODEX_TEST_MODEL,
      reason: 'No model call is made without --exec-live.',
    }])
    return {
      surface: 'exec',
      live: false,
      status: 'not-run',
      model: CODEX_TEST_MODEL,
      reasoningEffort: 'NOT EXPOSED',
      approvalPolicy: 'NOT EXPOSED',
      sandbox: 'read-only',
      exitCode: null,
      signal: null,
      outputLines: 0,
      logPath: outputPath,
    }
  }

  let result: ChildResult
  try {
    result = await runChild('codex', buildExecArgs(cwd), cwd)
  } catch (caught) {
    const error = errorSnapshot(caught)
    await writeWireLog(outputPath, [{ surface: 'exec', error }])
    return {
      surface: 'exec',
      live: true,
      status: 'failure',
      model: CODEX_TEST_MODEL,
      reasoningEffort: 'NOT EXPOSED',
      approvalPolicy: 'NOT EXPOSED',
      sandbox: 'read-only',
      exitCode: null,
      signal: null,
      outputLines: 0,
      error,
      logPath: outputPath,
    }
  }

  const lines: JsonObject[] = []
  for (const line of result.stdout.split('\n').filter(Boolean)) {
    let message: unknown = line
    try {
      const parsed: unknown = JSON.parse(line)
      if (isJsonValue(parsed)) message = parsed
    } catch {
      // Keep non-JSON CLI output in the sanitized log as text.
    }
    lines.push(sanitizeWireMessage('incoming', message, cwd))
  }
  if (result.stderr.trim()) lines.push(sanitizeWireMessage('incoming', { channel: 'stderr', text: result.stderr }, cwd))
  await writeWireLog(outputPath, lines)
  return {
    surface: 'exec',
    live: true,
    status: result.code === 0 ? 'success' : 'failure',
    model: CODEX_TEST_MODEL,
    reasoningEffort: 'NOT EXPOSED',
    approvalPolicy: 'NOT EXPOSED',
    sandbox: 'read-only',
    exitCode: result.code,
    signal: result.signal,
    outputLines: lines.length,
    ...(result.code === 0 ? {} : { error: { kind: 'error' as const, message: 'codex exec exited unsuccessfully.' } }),
    logPath: outputPath,
  }
}

function argumentValue(args: readonly string[], name: string, fallback: string): string {
  const index = args.indexOf(name)
  const value = index >= 0 ? args[index + 1] : undefined
  return value && !value.startsWith('-') ? value : fallback
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const cwdInput = argumentValue(argv, '--cwd', DEFAULT_CWD)
  const cwd = isAbsolute(cwdInput) ? cwdInput : resolve(cwdInput)
  const logDirectory = argumentValue(argv, '--log-dir', DEFAULT_LOG_DIR)
  const live = argv.includes('--live')
  const execLive = argv.includes('--exec-live')
  if (execLive && !live) throw new Error('--exec-live requires --live and makes one additional Luna call.')

  const appServer = await runAppServerProbe(cwd, live, logPath(logDirectory, live
    ? 'app-server-live-luna-20260830.jsonl'
    : 'app-server-discovery-20260830.jsonl'))
  const exec = await runExecProbe(cwd, execLive, logPath(logDirectory, 'exec-live-luna-20260830.jsonl'))
  process.stdout.write(`${JSON.stringify({
    generatedAt: new Date().toISOString(),
    testModel: CODEX_TEST_MODEL,
    testEffort: CODEX_TEST_EFFORT,
    appServer,
    exec,
  }, null, 2)}\n`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
