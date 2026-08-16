import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, test } from 'node:test'
import {
  detectImpeccable,
  impeccableInvocation,
  installImpeccable,
  type ImpeccableChild,
} from './impeccable-installer.js'

function fakeChild(): ImpeccableChild & {
  stdout: PassThrough
  stderr: PassThrough
  killed: boolean
  finish: (code: number) => void
} {
  const events = new EventEmitter()
  const child = events as unknown as ImpeccableChild & {
    stdout: PassThrough
    stderr: PassThrough
    killed: boolean
    finish: (code: number) => void
  }
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.killed = false
  child.kill = () => {
    child.killed = true
    return true
  }
  child.finish = code => events.emit('close', code, null)
  return child
}

describe('Impeccable project installer', () => {
  test('uses the pinned non-interactive project command without a shell', () => {
    assert.deepEqual(impeccableInvocation('linux'), {
      command: 'npx',
      args: [
        '--yes',
        'impeccable@3.5.0',
        'install',
        '-y',
        '--providers=claude,codex',
        '--scope=project',
      ],
    })
    assert.deepEqual(impeccableInvocation('win32'), {
      command: 'cmd.exe',
      args: [
        '/d',
        '/s',
        '/c',
        'npx.cmd',
        '--yes',
        'impeccable@3.5.0',
        'install',
        '-y',
        '--providers=claude,codex',
        '--scope=project',
      ],
    })
  })

  test('detects Claude and Codex installations independently', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'claudebr-impeccable-'))
    await mkdir(join(cwd, '.claude', 'skills', 'impeccable'), { recursive: true })
    await writeFile(join(cwd, '.claude', 'skills', 'impeccable', 'SKILL.md'), '# Impeccable')

    assert.deepEqual(await detectImpeccable(cwd), {
      installed: false,
      claude: true,
      codex: false,
    })

    await mkdir(join(cwd, '.agents', 'skills', 'impeccable'), { recursive: true })
    await writeFile(join(cwd, '.agents', 'skills', 'impeccable', 'SKILL.md'), '# Impeccable')
    assert.deepEqual(await detectImpeccable(cwd), {
      installed: true,
      claude: true,
      codex: true,
    })
  })

  test('streams stdout and stderr and resolves only after a successful exit', async () => {
    const child = fakeChild()
    const output: Array<{ stream: string; text: string }> = []
    const running = installImpeccable('/workspace/project', {
      spawnProcess: (command, args, options) => {
        assert.equal(command, 'npx')
        assert.equal(args.at(1), 'impeccable@3.5.0')
        assert.equal(options.cwd, '/workspace/project')
        assert.equal(options.shell, false)
        return child
      },
      onOutput: event => output.push(event),
      platform: 'linux',
    })

    child.stdout.write('Installing Claude\n')
    child.stderr.write('Downloading bundle\n')
    child.finish(0)

    await running
    assert.deepEqual(output, [
      { stream: 'stdout', text: 'Installing Claude\n' },
      { stream: 'stderr', text: 'Downloading bundle\n' },
    ])
  })

  test('rejects a failed installation with its exit code', async () => {
    const child = fakeChild()
    const running = installImpeccable('/workspace/project', {
      spawnProcess: () => child,
      platform: 'linux',
    })
    child.finish(1)
    await assert.rejects(running, /código 1/)
  })

  test('kills the installer when the user cancels it', async () => {
    const child = fakeChild()
    const controller = new AbortController()
    const running = installImpeccable('/workspace/project', {
      spawnProcess: () => child,
      signal: controller.signal,
      platform: 'linux',
    })

    controller.abort()

    await assert.rejects(running, /cancelada/i)
    assert.equal(child.killed, true)
  })
})
