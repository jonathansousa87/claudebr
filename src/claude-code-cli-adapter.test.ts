import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import {
  ClaudeCodeCliAdapter,
  ClaudeCodeCliAdapterError,
  type ClaudeCliTransportLike,
} from './claude-code-cli-adapter.js'
import { PlatformActionExecutor, type PlatformActionDecision } from './platform-actions.js'
import type {
  ClaudeCliTransportEvent,
  ClaudeCliTransportOptions,
  ClaudeCliTransportResult,
} from './claude-cli-transport.js'

function result(overrides: Partial<ClaudeCliTransportResult> = {}): ClaudeCliTransportResult {
  return {
    text: '',
    stopReason: 'end_turn',
    usage: {
      inputTokens: 10,
      outputTokens: 2,
      cacheReadTokens: 3,
      cacheWriteTokens: 1,
      raw: { input_tokens: 10, output_tokens: 2 },
    },
    modelTurns: 1,
    toolCalls: 0,
    eventCount: 1,
    eventTypes: { result: 1 },
    promptChars: 10,
    promptBytes: 10,
    stdoutBytes: 20,
    stderrBytes: 0,
    exitCode: 0,
    exitSignal: null,
    sessionAction: 'stateless',
    durationMs: 1,
    ...overrides,
  }
}

class FakeCliTransport implements ClaudeCliTransportLike {
  readonly calls: Array<{
    prompt: string
    history: readonly { role: 'system' | 'user' | 'assistant'; content: string }[] | undefined
  }> = []
  private readonly outputs: ClaudeCliTransportResult[]

  constructor(outputs: ClaudeCliTransportResult[]) {
    this.outputs = [...outputs]
  }

  async run(input: {
    prompt: string
    history?: readonly { role: 'system' | 'user' | 'assistant'; content: string }[]
    signal?: AbortSignal
    onEvent?: (event: ClaudeCliTransportEvent) => void
  }): Promise<ClaudeCliTransportResult> {
    this.calls.push({ prompt: input.prompt, history: input.history })
    if (input.signal?.aborted) throw new Error('aborted')
    const next = this.outputs.shift()
    if (!next) throw new Error('fake CLI output exhausted')
    input.onEvent?.({ type: 'result', stopReason: next.stopReason, usage: next.usage })
    return next
  }

  async close(): Promise<void> {}
}

function fakeFactory(
  transport: FakeCliTransport,
  observed?: ClaudeCliTransportOptions[],
): (options: ClaudeCliTransportOptions) => ClaudeCliTransportLike {
  return options => {
    observed?.push(options)
    return transport
  }
}

describe('ClaudeCodeCliAdapter', () => {
  test('executa uma ação e só conclui no turno final, carregando resultado bounded no próximo contexto', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'claudebr-cli-adapter-'))
    try {
      await writeFile(join(workspace, 'README.md'), 'evidência da plataforma')
      const transport = new FakeCliTransport([
        result({
          structuredOutput: { type: 'action', action: { kind: 'read_file', path: 'README.md' } },
          promptBytes: 100,
        }),
        result({
          text: 'implementação verificada',
          structuredOutput: { type: 'final', summary: 'implementação verificada' },
          promptBytes: 180,
          stdoutBytes: 40,
        }),
      ])
      const executor = new PlatformActionExecutor({ workspaceRoot: workspace, mode: 'auto' })
      const events: ClaudeCliTransportEvent[] = []
      const adapter = new ClaudeCodeCliAdapter({
        cwd: workspace,
        model: 'haiku',
        effort: 'low',
        mode: 'implementer',
        actionExecutor: executor,
        transportFactory: fakeFactory(transport),
      })

      const output = await adapter.run({ prompt: 'analise o arquivo e responda' })

      assert.equal(output.text, 'implementação verificada')
      assert.equal(output.stopReason, 'end_turn')
      assert.equal(output.actionCount, 1)
      assert.equal(output.processCount, 2)
      assert.deepEqual(output.promptBytesByTurn, [100, 180])
      assert.deepEqual(output.usage, {
        inputTokens: 20,
        outputTokens: 4,
        cacheReadTokens: 6,
        cacheWriteTokens: 2,
        raw: 'NOT EXPOSED',
      })
      assert.equal(transport.calls.length, 2)
      assert.equal(transport.calls[0]?.prompt, 'analise o arquivo e responda')
      assert.match(transport.calls[1]?.history?.at(-1)?.content ?? '', /evidência da plataforma/)
      assert.equal(events.length, 0)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  test('escrita passa pelo executor da plataforma e o revisor continua read-only', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'claudebr-cli-adapter-write-'))
    try {
      const target = join(workspace, 'answer.txt')
      await writeFile(target, 'antes')
      const transport = new FakeCliTransport([
        result({ structuredOutput: { type: 'action', action: { kind: 'write_file', path: 'answer.txt', content: 'depois' } } }),
        result({ text: 'arquivo atualizado', structuredOutput: { type: 'final', summary: 'arquivo atualizado' } }),
      ])
      const executor = new PlatformActionExecutor({
        workspaceRoot: workspace,
        mode: 'manual',
        decide: async (): Promise<PlatformActionDecision> => 'allow',
      })
      const adapter = new ClaudeCodeCliAdapter({
        cwd: workspace,
        model: 'sonnet',
        effort: 'medium',
        mode: 'implementer',
        actionExecutor: executor,
        transportFactory: fakeFactory(transport),
      })

      await adapter.run({ prompt: 'aplique a correção' })
      assert.equal(await readFile(target, 'utf8'), 'depois')

      const reviewTransport = new FakeCliTransport([
        result({ structuredOutput: { type: 'action', action: { kind: 'write_file', path: 'answer.txt', content: 'não pode' } } }),
        result({ text: 'revisão concluída', structuredOutput: { type: 'final', summary: 'revisão concluída' } }),
      ])
      const reviewer = new ClaudeCodeCliAdapter({
        cwd: workspace,
        model: 'haiku',
        effort: 'low',
        mode: 'reviewer',
        actionExecutor: new PlatformActionExecutor({ workspaceRoot: workspace, mode: 'review' }),
        transportFactory: fakeFactory(reviewTransport),
      })
      await reviewer.run({ prompt: 'revise sem alterar' })
      assert.equal(await readFile(target, 'utf8'), 'depois')
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  test('normaliza command com argv completo sem habilitar shell', async () => {
    const observed: Array<Record<string, unknown>> = []
    const transport = new FakeCliTransport([
      result({ structuredOutput: { type: 'action', action: { kind: 'run_command', command: 'printf ACTION_OK' } } }),
      result({ text: 'comando executado', structuredOutput: { type: 'final', summary: 'comando executado' } }),
    ])
    const adapter = new ClaudeCodeCliAdapter({
      cwd: '/tmp/claudebr-cli-adapter-command',
      model: 'haiku',
      effort: 'low',
      mode: 'implementer',
      actionExecutor: {
        execute: async action => {
          observed.push(action as unknown as Record<string, unknown>)
          return { ok: true, kind: 'run_command', stdout: 'ACTION_OK', stderr: '', exitCode: 0, canonicalCwd: '/tmp' }
        },
      },
      transportFactory: fakeFactory(transport),
    })

    await adapter.run({ prompt: 'execute a ação' })

    assert.deepEqual(observed, [{ kind: 'run_command', command: 'printf', args: ['ACTION_OK'] }])
  })

  test('configura schema, modelo, esforço e system prompt controlado sem habilitar tools', async () => {
    const observed: ClaudeCliTransportOptions[] = []
    const transport = new FakeCliTransport([
      result({ text: 'ok', structuredOutput: { type: 'final', summary: 'ok' } }),
    ])
    const adapter = new ClaudeCodeCliAdapter({
      cwd: '/tmp/claudebr-cli-adapter-config',
      model: 'haiku',
      effort: 'low',
      systemPrompt: 'MARCADOR_CONTROLADO',
      mode: 'implementer',
      actionExecutor: { execute: async () => ({ ok: false, kind: 'read_file', reason: 'não usado', canonicalPaths: [] }) },
      transportFactory: fakeFactory(transport, observed),
    })

    await adapter.run({ prompt: 'responda OK' })

    assert.equal(observed.length, 1)
    assert.equal(observed[0]?.model, 'haiku')
    assert.equal(observed[0]?.effort, 'low')
    assert.match(observed[0]?.systemPrompt ?? '', /MARCADOR_CONTROLADO/)
    assert.match(observed[0]?.systemPrompt ?? '', /preserve-os literalmente/i)
    assert.equal(typeof observed[0]?.outputSchema, 'object')
    const schema = observed[0]?.outputSchema as Record<string, unknown>
    assert.equal('oneOf' in schema, false)
    assert.deepEqual(
      (schema.properties as Record<string, unknown>).type,
      { enum: ['action', 'final'] },
    )
  })

  test('Chat puro permanece textual e não envia schema de ações', async () => {
    const observed: ClaudeCliTransportOptions[] = []
    const transport = new FakeCliTransport([
      result({ text: 'resposta textual', structuredOutput: undefined }),
    ])
    const adapter = new ClaudeCodeCliAdapter({
      cwd: '/tmp/claudebr-cli-adapter-chat',
      model: 'haiku',
      effort: 'low',
      mode: 'chat',
      transportFactory: fakeFactory(transport, observed),
    })

    const output = await adapter.run({ prompt: 'responda em texto' })

    assert.equal(output.text, 'resposta textual')
    assert.equal(observed[0]?.outputSchema, undefined)
    assert.match(observed[0]?.systemPrompt ?? '', /Responda diretamente/i)
    assert.doesNotMatch(observed[0]?.systemPrompt ?? '', /retorne uma proposta action/i)
  })

  test('não transforma end_turn de uma ação em conclusão e limita loop sem falsear sucesso', async () => {
    const transport = new FakeCliTransport([
      result({ structuredOutput: { type: 'action', action: { kind: 'read_file', path: 'x.txt' } } }),
      result({ structuredOutput: { type: 'action', action: { kind: 'read_file', path: 'x.txt' } } }),
    ])
    const adapter = new ClaudeCodeCliAdapter({
      cwd: '/tmp/claudebr-cli-adapter-loop',
      model: 'haiku',
      effort: 'low',
      mode: 'implementer',
      maxActionTurns: 1,
      actionExecutor: {
        execute: async () => ({ ok: false, kind: 'read_file', reason: 'não encontrado', canonicalPaths: [] }),
      },
      transportFactory: fakeFactory(transport),
    })

    await assert.rejects(
      adapter.run({ prompt: 'não conclua cedo' }),
      (error: unknown) => {
        if (!(error instanceof ClaudeCodeCliAdapterError)) return false
        return /limite/i.test(error.message)
      },
    )
  })

  test('mantém a sessão por turno de ação e envia somente o resultado incremental no resume', async () => {
    const transport = new FakeCliTransport([
      result({
        sessionId: 'session-1',
        sessionAction: 'new',
        structuredOutput: { type: 'action', action: { kind: 'read_file', path: 'README.md' } },
      }),
      result({
        sessionId: 'session-1',
        sessionAction: 'resume',
        text: 'feito',
        structuredOutput: { type: 'final', summary: 'feito' },
      }),
    ])
    const adapter = new ClaudeCodeCliAdapter({
      cwd: '/tmp/claudebr-cli-adapter-resume',
      model: 'haiku',
      effort: 'low',
      sessionMode: 'resume',
      mode: 'implementer',
      actionExecutor: {
        execute: async () => ({
          ok: true,
          kind: 'read_file',
          canonicalPath: '/tmp/claudebr-cli-adapter-resume/README.md',
          content: 'evidência',
        }),
      },
      transportFactory: fakeFactory(transport),
    })

    const output = await adapter.run({ prompt: 'leia o arquivo e conclua' })

    assert.equal(output.sessionId, 'session-1')
    assert.deepEqual(output.sessionActions, ['new', 'resume'])
    assert.equal(output.newSessions, 1)
    assert.equal(output.resumes, 1)
    assert.equal(output.resumeFallbacks, 0)
    assert.equal(output.contextBytesByTurn[0], 0)
    assert.equal(output.contextBytesByTurn[1], 0)
    assert.match(transport.calls[1]?.prompt ?? '', /RESULTADO DA AÇÃO DA PLATAFORMA/)
    assert.match(transport.calls[1]?.prompt ?? '', /evidência/)
  })
})
