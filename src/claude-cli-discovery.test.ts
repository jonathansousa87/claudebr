import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, test } from 'node:test'

import type { ChildProcess } from 'node:child_process'
import {
  discoverClaudeCli,
} from './claude-cli-discovery.js'

class FakeVersionProcess extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly kills: string[] = []
  private closed = false

  kill(signal = 'SIGTERM'): boolean {
    this.kills.push(signal)
    if (!this.closed) {
      this.closed = true
      queueMicrotask(() => this.emit('close', null, signal))
    }
    return true
  }

  finish(code = 0): void {
    if (this.closed) return
    this.closed = true
    queueMicrotask(() => this.emit('close', code, null))
  }
}

function asChild(process: FakeVersionProcess): ChildProcess {
  return process as unknown as ChildProcess
}

describe('Claude CLI discovery', () => {
  test('detecta o binário oficial sem iniciar ACP nem autenticar implicitamente', async () => {
    const child = new FakeVersionProcess()
    let command = ''
    let args: string[] = []
    const result = await discoverClaudeCli({
      cwd: '/tmp/claudebr-cli-discovery',
      spawnProcess: (nextCommand, nextArgs, _options) => {
        command = nextCommand
        args = nextArgs
        queueMicrotask(() => {
          child.stdout.end('2.1.251 (Claude Code)\n')
          child.finish()
        })
        return asChild(child)
      },
      models: [{ id: 'sonnet', displayName: 'Sonnet', supportedEfforts: ['low', 'medium'] }],
    })

    assert.equal(command, process.platform === 'win32' ? 'claude.cmd' : 'claude')
    assert.deepEqual(args, ['--version'])
    assert.deepEqual(result, {
      status: 'available',
      available: true,
      authenticated: false,
      version: '2.1.251',
      models: [{ id: 'sonnet', displayName: 'Sonnet', supportedEfforts: ['low', 'medium'] }],
      effortLevels: ['low', 'medium'],
    })
  })

  test('classifica binário ausente sem vazar stderr ou caminho', async () => {
    const result = await discoverClaudeCli({
      cwd: '/tmp/claudebr-cli-discovery',
      spawnProcess: () => {
        const error = new Error('spawn claude ENOENT') as Error & { code?: string }
        error.code = 'ENOENT'
        throw error
      },
    })

    assert.deepEqual(result, {
      status: 'unavailable',
      available: false,
      authenticated: false,
      error: 'O binário oficial claude não foi encontrado no PATH.',
      issue: 'claude-code-not-found',
      models: [],
      effortLevels: [],
    })
  })

  test('encerra probe que não responde e não publica catálogo como autenticado', async () => {
    const child = new FakeVersionProcess()
    const result = await discoverClaudeCli({
      cwd: '/tmp/claudebr-cli-discovery',
      timeoutMs: 5,
      spawnProcess: (_command, _args, _options) => asChild(child),
    })

    assert.equal(result.available, false)
    assert.equal(result.authenticated, false)
    assert.equal(result.issue, 'claude-code-session-failed')
    assert.match(result.error ?? '', /tempo|respondeu|verificar/i)
    assert.deepEqual(child.kills, ['SIGTERM'])
  })
})
