import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import {
  PlatformActionExecutor,
  type PlatformActionDecision,
} from './platform-actions.js'

async function withWorkspace(run: (workspace: string) => Promise<void>): Promise<void> {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-platform-actions-'))
  try {
    await run(workspace)
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

describe('PlatformActionExecutor', () => {
  test('lê dentro do workspace automaticamente sem expor conteúdo no evento', async () => {
    await withWorkspace(async workspace => {
      await writeFile(join(workspace, 'input.txt'), 'conteúdo controlado')
      const events: Array<Record<string, unknown>> = []
      let decisions = 0
      const executor = new PlatformActionExecutor({
        workspaceRoot: workspace,
        mode: 'auto',
        decide: async (): Promise<PlatformActionDecision> => {
          decisions += 1
          return 'deny'
        },
        onEvent: event => { events.push(event as unknown as Record<string, unknown>) },
      })

      const result = await executor.execute({ kind: 'read_file', path: 'input.txt' })

      assert.equal(result.ok, true)
      if (result.ok && result.kind === 'read_file') assert.equal(result.content, 'conteúdo controlado')
      assert.equal(decisions, 0)
      assert.equal(JSON.stringify(events).includes('conteúdo controlado'), false)
      assert.equal(events.at(-1)?.type, 'executed')
    })
  })

  test('pede decisão para escrita manual e só altera o arquivo depois de allow', async () => {
    await withWorkspace(async workspace => {
      const target = join(workspace, 'page.html')
      await writeFile(target, 'antes')
      const requests: Array<Record<string, unknown>> = []
      const executor = new PlatformActionExecutor({
        workspaceRoot: workspace,
        mode: 'manual',
        decide: async (request): Promise<PlatformActionDecision> => {
          requests.push(request as unknown as Record<string, unknown>)
          return 'allow'
        },
      })

      const result = await executor.execute({
        kind: 'write_file',
        path: 'page.html',
        content: '<!doctype html>',
      })

      assert.equal(result.ok, true)
      assert.equal(await readFile(target, 'utf8'), '<!doctype html>')
      assert.equal(requests.length, 1)
      assert.equal(requests[0]?.content, undefined)
      assert.equal(requests[0]?.action && typeof requests[0].action === 'object'
        ? (requests[0].action as { content?: unknown }).content
        : undefined, undefined)
      assert.equal(digest(await readFile(target, 'utf8')), digest('<!doctype html>'))
    })
  })

  test('nega escrita e mantém o hash em qualquer modo sem aprovação', async () => {
    await withWorkspace(async workspace => {
      const target = join(workspace, 'page.html')
      await writeFile(target, 'imutável')
      const before = digest(await readFile(target, 'utf8'))
      const denials: Array<Record<string, unknown>> = []
      const executor = new PlatformActionExecutor({
        workspaceRoot: workspace,
        mode: 'auto',
        onDenied: denial => { denials.push(denial as unknown as Record<string, unknown>) },
      })

      const result = await executor.execute({ kind: 'write_file', path: 'page.html', content: 'não aplicar' })

      assert.equal(result.ok, false)
      if (!result.ok) assert.match(result.reason, /decisão humana/i)
      assert.equal(digest(await readFile(target, 'utf8')), before)
      assert.equal(denials.length, 1)
    })
  })

  test('revisor é estruturalmente read-only e não pode escrever', async () => {
    await withWorkspace(async workspace => {
      const target = join(workspace, 'reviewed.txt')
      await writeFile(target, 'original')
      const executor = new PlatformActionExecutor({
        workspaceRoot: workspace,
        mode: 'review',
        decide: async (): Promise<PlatformActionDecision> => 'allow',
      })

      const result = await executor.execute({ kind: 'write_file', path: 'reviewed.txt', content: 'alterado' })

      assert.equal(result.ok, false)
      if (!result.ok) assert.match(result.reason, /revisor.*escrita|read-only/i)
      assert.equal(await readFile(target, 'utf8'), 'original')
    })
  })

  test('executa somente comando allowlisted sem shell e devolve stdout bounded', async () => {
    await withWorkspace(async workspace => {
      const executor = new PlatformActionExecutor({ workspaceRoot: workspace, mode: 'auto' })

      const result = await executor.execute({
        kind: 'run_command',
        command: 'printf',
        args: ['PLATFORM_COMMAND_OK'],
      })

      assert.equal(result.ok, true)
      if (result.ok && result.kind === 'run_command') assert.equal(result.stdout, 'PLATFORM_COMMAND_OK')
    })
  })

  test('distingue comando autorizado que falhou de comando negado', async () => {
    await withWorkspace(async workspace => {
      const executor = new PlatformActionExecutor({ workspaceRoot: workspace, mode: 'auto' })

      const result = await executor.execute({
        kind: 'run_command',
        command: 'npm',
        args: ['test'],
      })

      assert.equal(result.ok, false)
      if (!result.ok) {
        assert.equal(result.executed, true)
        assert.notEqual(result.reason, 'o comando está fora da allowlist do Consenso')
      }
    })
  })

  test('nega comando desconhecido, traversal e symlink externo sem efeito', async () => {
    await withWorkspace(async workspace => {
      const outside = await mkdtemp(join(tmpdir(), 'claudebr-platform-actions-outside-'))
      try {
        const outsideFile = join(outside, 'secret.txt')
        await writeFile(outsideFile, 'fora')
        await symlink(outsideFile, join(workspace, 'external-link.txt'))
        const executor = new PlatformActionExecutor({ workspaceRoot: workspace, mode: 'auto' })

        const command = await executor.execute({ kind: 'run_command', command: 'touch', args: ['created.txt'] })
        const traversal = await executor.execute({ kind: 'read_file', path: '../secret.txt' })
        const symlinkRead = await executor.execute({ kind: 'read_file', path: 'external-link.txt' })

        assert.equal(command.ok, false)
        assert.equal(traversal.ok, false)
        assert.equal(symlinkRead.ok, false)
        if (!command.ok) assert.match(command.reason, /allowlist/i)
        if (!traversal.ok) assert.match(traversal.reason, /traversal|fora|workspace/i)
        if (!symlinkRead.ok) assert.match(symlinkRead.reason, /fora|symlink|workspace/i)
      } finally {
        await rm(outside, { recursive: true, force: true })
      }
    })
  })

  test('timeout vira deny explícito e cancelamento não deixa decisão pendurada', async () => {
    await withWorkspace(async workspace => {
      const timeoutExecutor = new PlatformActionExecutor({
        workspaceRoot: workspace,
        mode: 'manual',
        decisionTimeoutMs: 10,
        decide: async () => new Promise<PlatformActionDecision>(() => undefined),
      })
      const timedOut = await timeoutExecutor.execute({ kind: 'write_file', path: 'timeout.txt', content: 'x' })
      assert.equal(timedOut.ok, false)
      if (!timedOut.ok) assert.match(timedOut.reason, /timeout/i)

      const controller = new AbortController()
      const cancelExecutor = new PlatformActionExecutor({
        workspaceRoot: workspace,
        mode: 'manual',
        decide: async () => new Promise<PlatformActionDecision>(() => undefined),
      })
      const pending = cancelExecutor.execute({
        kind: 'write_file',
        path: 'cancel.txt',
        content: 'x',
      }, { signal: controller.signal })
      controller.abort()
      const cancelled = await pending
      assert.equal(cancelled.ok, false)
      if (!cancelled.ok) assert.match(cancelled.reason, /cancelad/i)
    })
  })
})
