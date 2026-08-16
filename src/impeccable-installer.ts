import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { join } from 'node:path'

const IMPECCABLE_VERSION = '3.5.0'

export type ImpeccableStatus = {
  installed: boolean
  claude: boolean
  codex: boolean
}

export type ImpeccableOutput = {
  stream: 'stdout' | 'stderr'
  text: string
}

export type ImpeccableChild = {
  stdout: NodeJS.ReadableStream
  stderr: NodeJS.ReadableStream
  kill(): boolean
  on(event: 'error', listener: (error: Error) => void): ImpeccableChild
  on(event: 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): ImpeccableChild
}

type SpawnOptions = {
  cwd: string
  shell: false
  windowsHide: true
  stdio: ['ignore', 'pipe', 'pipe']
}

type SpawnProcess = (command: string, args: string[], options: SpawnOptions) => ImpeccableChild

export type InstallOptions = {
  onOutput?: (event: ImpeccableOutput) => void
  platform?: NodeJS.Platform | string
  signal?: AbortSignal
  spawnProcess?: SpawnProcess
}

export function impeccableInvocation(platform: NodeJS.Platform | string = process.platform): {
  command: string
  args: string[]
} {
  const args = [
    '--yes',
    `impeccable@${IMPECCABLE_VERSION}`,
    'install',
    '-y',
    '--providers=claude,codex',
    '--scope=project',
  ]
  if (platform === 'win32') {
    // Node cannot execute .cmd files directly. Spawning cmd.exe explicitly is
    // the documented Windows path and keeps every argument fixed by us.
    // Source: https://nodejs.org/api/child_process.html#spawning-bat-and-cmd-files-on-windows
    return { command: 'cmd.exe', args: ['/d', '/s', '/c', 'npx.cmd', ...args] }
  }
  return {
    command: 'npx',
    args,
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

export async function detectImpeccable(cwd: string): Promise<ImpeccableStatus> {
  const [claude, codex] = await Promise.all([
    exists(join(cwd, '.claude', 'skills', 'impeccable', 'SKILL.md')),
    exists(join(cwd, '.agents', 'skills', 'impeccable', 'SKILL.md')),
  ])
  return { installed: claude && codex, claude, codex }
}

export function installImpeccable(cwd: string, options: InstallOptions = {}): Promise<void> {
  const invocation = impeccableInvocation(options.platform)
  const spawnProcess: SpawnProcess = options.spawnProcess ?? ((command, args, spawnOptions) =>
    spawn(command, args, spawnOptions) as unknown as ImpeccableChild)

  if (options.signal?.aborted) {
    return Promise.reject(new Error('Instalação do Impeccable cancelada.'))
  }

  return new Promise((resolve, reject) => {
    let settled = false
    let child: ImpeccableChild
    const finish = (apply: () => void) => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', onAbort)
      apply()
    }
    const onAbort = () => {
      child.kill()
      finish(() => reject(new Error('Instalação do Impeccable cancelada.')))
    }

    try {
      child = spawnProcess(invocation.command, invocation.args, {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      finish(() => reject(error))
      return
    }

    child.stdout.on('data', chunk => {
      options.onOutput?.({ stream: 'stdout', text: String(chunk) })
    })
    child.stderr.on('data', chunk => {
      options.onOutput?.({ stream: 'stderr', text: String(chunk) })
    })
    child.on('error', error => finish(() => reject(error)))
    child.on('close', code => {
      if (code === 0) finish(resolve)
      else finish(() => reject(new Error(`Instalação do Impeccable terminou com código ${code ?? 'desconhecido'}.`)))
    })
    options.signal?.addEventListener('abort', onAbort, { once: true })
  })
}
