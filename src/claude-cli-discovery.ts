import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { isAbsolute } from 'node:path'

const DEFAULT_COMMAND = process.platform === 'win32' ? 'claude.cmd' : 'claude'
const DEFAULT_TIMEOUT_MS = 5_000
const MAX_DIAGNOSTIC_CHARS = 400

export type ClaudeCliModelInfo = {
  id: string
  displayName: string
  supportedEfforts?: string[]
}

export type ClaudeCliDiscovery = {
  status: 'available' | 'unavailable'
  available: boolean
  /** Authentication is intentionally deferred to the real CLI turn. */
  authenticated: false
  version?: string
  error?: string
  issue?: 'claude-code-not-found' | 'claude-code-session-failed'
  models: ClaudeCliModelInfo[]
  effortLevels: string[]
}

export type ClaudeCliDiscoverySpawnOptions = SpawnOptions & {
  stdio: ['ignore', 'pipe', 'pipe']
}

export type ClaudeCliDiscoverySpawnProcess = (
  command: string,
  args: string[],
  options: ClaudeCliDiscoverySpawnOptions,
) => ChildProcess

export type ClaudeCliDiscoveryOptions = {
  cwd: string
  command?: string
  timeoutMs?: number
  /** Models already known by the current platform catalog. */
  models?: readonly ClaudeCliModelInfo[]
  /** Test seam; production invokes the official `claude` executable. */
  spawnProcess?: ClaudeCliDiscoverySpawnProcess
}

function cloneModels(models: readonly ClaudeCliModelInfo[] | undefined): ClaudeCliModelInfo[] {
  return (models ?? []).flatMap(model => {
    const id = model.id.trim()
    const displayName = model.displayName.trim()
    if (!id || !displayName) return []
    const efforts = model.supportedEfforts?.filter(level => Boolean(level.trim()))
    return [{
      id,
      displayName,
      ...(efforts?.length ? { supportedEfforts: [...new Set(efforts)] } : {}),
    }]
  })
}

function effortLevels(models: readonly ClaudeCliModelInfo[]): string[] {
  return [...new Set(models.flatMap(model => model.supportedEfforts ?? []))]
}

function versionFrom(output: string): string | undefined {
  return output.match(/\b\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?\b/)?.[0]
}

function safeDiagnostic(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_DIAGNOSTIC_CHARS)
}

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const value = (error as { code?: unknown }).code
  return typeof value === 'string' ? value : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function unavailable(
  issue: ClaudeCliDiscovery['issue'],
  error: string,
  models: ClaudeCliModelInfo[],
): ClaudeCliDiscovery {
  return {
    status: 'unavailable',
    available: false,
    authenticated: false,
    error,
    ...(issue ? { issue } : {}),
    models,
    effortLevels: effortLevels(models),
  }
}

type ProbeResult = {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  timedOut: boolean
  error?: unknown
}

async function probeProcess(
  spawnProcess: ClaudeCliDiscoverySpawnProcess,
  command: string,
  cwd: string,
  timeoutMs: number,
): Promise<ProbeResult> {
  let child: ChildProcess
  try {
    child = spawnProcess(command, ['--version'], {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    return { code: null, signal: null, stdout: '', stderr: '', timedOut: false, error }
  }

  return await new Promise<ProbeResult>(resolve => {
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (result: ProbeResult): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      resolve(result)
    }
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string | Buffer) => {
      stdout = `${stdout}${String(chunk)}`.slice(-MAX_DIAGNOSTIC_CHARS)
    })
    child.stderr?.on('data', (chunk: string | Buffer) => {
      stderr = `${stderr}${String(chunk)}`.slice(-MAX_DIAGNOSTIC_CHARS)
    })
    child.once('error', (error: Error) => finish({ code: null, signal: null, stdout, stderr, timedOut, error }))
    child.once('close', (code: number | null, signal: NodeJS.Signals | null) => finish({ code, signal, stdout, stderr, timedOut }))
    timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, timeoutMs)
  })
}

/**
 * Production discovery for the Claude CLI. It only checks the executable's
 * version; authentication is owned by the CLI and is confirmed on the first
 * real turn. No ACP process, SDK query or credential file is read here.
 */
export async function discoverClaudeCli(options: ClaudeCliDiscoveryOptions): Promise<ClaudeCliDiscovery> {
  const models = cloneModels(options.models)
  if (!isAbsolute(options.cwd)) {
    return unavailable('claude-code-session-failed', 'O cwd do Claude Code CLI precisa ser absoluto.', models)
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return unavailable('claude-code-session-failed', 'O timeout da descoberta do Claude Code CLI é inválido.', models)
  }

  const result = await probeProcess(
    options.spawnProcess ?? ((command, args, spawnOptions) => spawn(command, args, spawnOptions)),
    options.command ?? DEFAULT_COMMAND,
    options.cwd,
    timeoutMs,
  )
  if (result.error) {
    if (errorCode(result.error) === 'ENOENT' || /enoent|not found/i.test(messageOf(result.error))) {
      return unavailable('claude-code-not-found', 'O binário oficial claude não foi encontrado no PATH.', models)
    }
    return unavailable('claude-code-session-failed', 'Não foi possível verificar o binário oficial claude.', models)
  }
  if (result.timedOut) {
    return unavailable('claude-code-session-failed', 'A verificação do Claude Code CLI excedeu o tempo limite.', models)
  }
  if (result.code !== 0) {
    const diagnostic = safeDiagnostic(result.stderr)
    return unavailable(
      'claude-code-session-failed',
      diagnostic ? `Não foi possível verificar o binário oficial claude: ${diagnostic}` : 'Não foi possível verificar o binário oficial claude.',
      models,
    )
  }
  const version = versionFrom(`${result.stdout}\n${result.stderr}`)
  return {
    status: 'available',
    available: true,
    authenticated: false,
    ...(version ? { version } : {}),
    models,
    effortLevels: effortLevels(models),
  }
}
