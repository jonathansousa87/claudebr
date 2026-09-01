import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, test } from 'node:test'

import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  buildClaudeCliArgs,
  ClaudeCliTransport,
  ClaudeCliTransportCancelledError,
  composeClaudeCliPrompt,
  type ClaudeCliSpawnOptions,
} from './claude-cli-transport.js'

class FakeCliProcess extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly kills: string[] = []
  private closed = false

  kill(signal: string = 'SIGTERM'): boolean {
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

function asChild(process: FakeCliProcess): ChildProcessWithoutNullStreams {
  return process as unknown as ChildProcessWithoutNullStreams
}

function emitJson(process: FakeCliProcess, ...events: Array<Record<string, unknown>>): void {
  for (const event of events) process.stdout.write(`${JSON.stringify(event)}\n`)
  process.stdout.end()
  process.finish()
}

function successfulProcess(
  process: FakeCliProcess,
  text = 'CLI_OK',
  sessionId = 'cli-session-not-persisted',
): void {
  queueMicrotask(() => emitJson(
    process,
    {
      type: 'stream_event',
      event: {
        type: 'content_block_delta',
        delta: { type: 'text_delta', text },
      },
    },
    {
      type: 'assistant',
      message: { content: [{ type: 'text', text }] },
    },
    {
      type: 'result',
      subtype: 'success',
      result: text,
      stop_reason: 'end_turn',
      session_id: sessionId,
      num_turns: 1,
      usage: {
        input_tokens: 11,
        output_tokens: 3,
        cache_read_input_tokens: 7,
        cache_creation_input_tokens: 5,
      },
    },
  ))
}

function spawnFactory(
  processes: FakeCliProcess[],
  onSpawn?: (process: FakeCliProcess, args: string[]) => void,
): (command: string, args: string[], options: ClaudeCliSpawnOptions) => ChildProcessWithoutNullStreams {
  return (command, args) => {
    assert.equal(command, 'claude')
    const process = processes.shift()
    if (!process) throw new Error('fake process exhausted')
    onSpawn?.(process, args)
    return asChild(process)
  }
}

describe('ClaudeCliTransport', () => {
  test('encaminha somente o schema oficial solicitado e captura structured_output', async () => {
    const process = new FakeCliProcess()
    const schema = {
      type: 'object',
      properties: { type: { type: 'string' } },
      required: ['type'],
      additionalProperties: false,
    }
    const transport = new ClaudeCliTransport({
      cwd: '/tmp/claude-cli-transport-test',
      model: 'haiku',
      effort: 'low',
      outputSchema: schema,
      spawnProcess: (command, args, options) => {
        assert.equal(command, 'claude')
        assert.equal(args[args.indexOf('--json-schema') + 1], JSON.stringify(schema))
        assert.equal(options.shell, false)
        queueMicrotask(() => emitJson(
          process,
          {
            type: 'result',
            result: 'FINAL_TEXT',
            structured_output: { type: 'final' },
            stop_reason: 'end_turn',
            num_turns: 1,
          },
        ))
        return asChild(process)
      },
    })

    const result = await transport.run({ prompt: 'retorne uma decisão' })

    assert.equal(result.text, 'FINAL_TEXT')
    assert.deepEqual(result.structuredOutput, { type: 'final' })
  })

  test('constrói o comando mínimo sem tools, MCP ou persistência e captura stream/usage', async () => {
    const process = new FakeCliProcess()
    const calls: Array<{ command: string; args: string[]; options: ClaudeCliSpawnOptions }> = []
    const transport = new ClaudeCliTransport({
      cwd: '/tmp/claude-cli-transport-test',
      model: 'sonnet',
      effort: 'low',
      systemPrompt: 'SYSTEM_MINIMUM',
      spawnProcess: (command, args, options) => {
        calls.push({ command, args, options })
        successfulProcess(process)
        return asChild(process)
      },
    })
    const deltas: string[] = []
    const result = await transport.run({
      prompt: 'responda CLI_OK',
      onEvent: event => {
        if (event.type === 'text_delta') deltas.push(event.text)
      },
    })

    assert.deepEqual(calls[0]?.args, [
      '-p', '--safe-mode', '--tools', '', '--no-session-persistence',
      '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--system-prompt', 'SYSTEM_MINIMUM', '--model', 'sonnet', '--effort', 'low',
      'responda CLI_OK',
    ])
    assert.equal(calls[0]?.options.shell, false)
    assert.equal(calls[0]?.options.stdio?.[0], 'ignore')
    assert.equal(result.text, 'CLI_OK')
    assert.equal(result.stopReason, 'end_turn')
    assert.equal(result.sessionId, 'cli-session-not-persisted')
    assert.deepEqual(result.usage, {
      inputTokens: 11,
      outputTokens: 3,
      cacheReadTokens: 7,
      cacheWriteTokens: 5,
      raw: {
        input_tokens: 11,
        output_tokens: 3,
        cache_read_input_tokens: 7,
        cache_creation_input_tokens: 5,
      },
    })
    assert.deepEqual(deltas, ['CLI_OK'])
    assert.equal(result.modelTurns, 1)
    assert.equal(result.toolCalls, 0)
    assert.equal(result.eventTypes.stream_event, 1)
    assert.equal(result.eventTypes.result, 1)
    assert.equal(result.exitCode, 0)
    assert.equal(result.exitSignal, null)
  })

  test('mantém histórico no prompt seguinte e inicia outro processo sem sessão Claude', async () => {
    const firstProcess = new FakeCliProcess()
    const secondProcess = new FakeCliProcess()
    const args: string[][] = []
    const transport = new ClaudeCliTransport({
      cwd: '/tmp/claude-cli-transport-test',
      model: 'haiku',
      effort: 'low',
      spawnProcess: spawnFactory([firstProcess, secondProcess], (process, nextArgs) => {
        args.push(nextArgs)
        successfulProcess(process, args.length === 1 ? 'FIRST_OK' : 'SECOND_OK')
      }),
    })

    const first = await transport.run({ prompt: 'primeiro turno' })
    const second = await transport.run({
      prompt: 'segundo turno',
      history: [
        { role: 'user', content: 'primeiro turno' },
        { role: 'assistant', content: first.text },
      ],
    })

    assert.equal(first.text, 'FIRST_OK')
    assert.equal(second.text, 'SECOND_OK')
    assert.equal(args.length, 2)
    assert.equal(args[0]?.includes('--continue'), false)
    assert.equal(args[0]?.includes('--resume'), false)
    assert.equal(args[1]?.includes('--continue'), false)
    assert.equal(args[1]?.includes('--resume'), false)
    const secondPrompt = args[1]?.at(-1) ?? ''
    assert.match(secondPrompt, /CONTEXTO EXPLÍCITO DO CONSENSO/)
    assert.match(secondPrompt, /primeiro turno/)
    assert.match(secondPrompt, /FIRST_OK/)
    assert.match(secondPrompt, /segundo turno/)
    assert.equal(args[0]?.includes('--no-session-persistence'), true)
    assert.equal(args[1]?.includes('--no-session-persistence'), true)
  })

  test('cria sessão persistente no primeiro turno e usa resume sem retransmitir histórico', async () => {
    const firstProcess = new FakeCliProcess()
    const secondProcess = new FakeCliProcess()
    const args: string[][] = []
    const transport = new ClaudeCliTransport({
      cwd: '/tmp/claude-cli-transport-test',
      model: 'haiku',
      effort: 'low',
      sessionMode: 'resume',
      spawnProcess: spawnFactory([firstProcess, secondProcess], (process, nextArgs) => {
        args.push(nextArgs)
        successfulProcess(process, args.length === 1 ? 'FIRST_OK' : 'SECOND_OK', 'persistent-session')
      }),
    })

    const first = await transport.run({ prompt: 'primeiro turno' })
    const second = await transport.run({
      prompt: 'segundo turno',
      history: [
        { role: 'user', content: 'primeiro turno' },
        { role: 'assistant', content: first.text },
      ],
    })

    assert.equal(first.sessionAction, 'new')
    assert.equal(second.sessionAction, 'resume')
    assert.equal(first.sessionId, 'persistent-session')
    assert.equal(second.sessionId, 'persistent-session')
    assert.equal(args[0]?.includes('--no-session-persistence'), false)
    assert.equal(args[0]?.includes('--resume'), false)
    assert.equal(args[1]?.includes('--no-session-persistence'), false)
    assert.deepEqual(args[1]?.slice(-1), ['segundo turno'])
    assert.equal(second.manualHistoryBytes, 0)
  })

  test('faz somente um fallback controlado quando resume falha e reconstrói o contexto recebido', async () => {
    const firstProcess = new FakeCliProcess()
    const resumeProcess = new FakeCliProcess()
    const fallbackProcess = new FakeCliProcess()
    const args: string[][] = []
    const transport = new ClaudeCliTransport({
      cwd: '/tmp/claude-cli-transport-test',
      model: 'haiku',
      effort: 'low',
      sessionMode: 'resume',
      spawnProcess: spawnFactory([firstProcess, resumeProcess, fallbackProcess], (process, nextArgs) => {
        args.push(nextArgs)
        if (args.length === 1) {
          successfulProcess(process, 'FIRST_OK', 'session-before-fallback')
          return
        }
        if (args.length === 2) {
          queueMicrotask(() => emitJson(
            process,
            {
              type: 'result',
              is_error: true,
              result: 'resume rejeitado pelo CLI',
            },
          ))
          process.finish(1)
          return
        }
        successfulProcess(process, 'FALLBACK_OK', 'session-after-fallback')
      }),
    })

    await transport.run({ prompt: 'primeiro turno' })
    const fallback = await transport.run({
      prompt: 'segundo turno',
      history: [
        { role: 'user', content: 'primeiro turno' },
        { role: 'assistant', content: 'FIRST_OK' },
      ],
    })

    assert.equal(args.length, 3)
    assert.equal(args[1]?.includes('--resume'), true)
    assert.equal(args[2]?.includes('--resume'), false)
    assert.equal(args[2]?.includes('--no-session-persistence'), false)
    assert.match(args[2]?.at(-1) ?? '', /CONTEXTO EXPLÍCITO DO CONSENSO/)
    assert.match(args[2]?.at(-1) ?? '', /primeiro turno/)
    assert.equal(fallback.sessionAction, 'resume_fallback')
    assert.equal(fallback.sessionId, 'session-after-fallback')
    assert.match(fallback.resumeFallbackReason ?? '', /resume rejeitado/i)
    assert.equal((fallback.manualHistoryBytes ?? 0) > 0, true)
  })

  test('encerra o subprocesso com SIGTERM e rejeita com cancelamento', async () => {
    const process = new FakeCliProcess()
    const transport = new ClaudeCliTransport({
      cwd: '/tmp/claude-cli-transport-test',
      model: 'sonnet',
      effort: 'low',
      spawnProcess: () => asChild(process),
    })
    const controller = new AbortController()
    const running = transport.run({ prompt: 'aguarde', signal: controller.signal })
    await new Promise<void>(resolve => setImmediate(resolve))
    controller.abort()

    await assert.rejects(running, error => error instanceof ClaudeCliTransportCancelledError)
    assert.deepEqual(process.kills, ['SIGTERM'])
    await transport.close()
  })

  test('preserva o diagnóstico do result quando o CLI encerra com erro sem stderr', async () => {
    const process = new FakeCliProcess()
    const transport = new ClaudeCliTransport({
      cwd: '/tmp/claude-cli-transport-test',
      model: 'haiku',
      effort: 'low',
      spawnProcess: () => {
        queueMicrotask(() => {
          process.stdout.write(`${JSON.stringify({
            type: 'result',
            subtype: 'success',
            is_error: true,
            api_error_status: 429,
            result: 'limite externo sanitizado',
          })}\n`)
          process.stdout.end()
          process.finish(1)
        })
        return asChild(process)
      },
    })

    await assert.rejects(
      transport.run({ prompt: 'falhe' }),
      /limite externo sanitizado/,
    )
  })

  test('renderiza contexto explícito sem transformá-lo em sessão persistida', () => {
    assert.equal(composeClaudeCliPrompt('atual'), 'atual')
    assert.match(
      composeClaudeCliPrompt('atual', [{ role: 'assistant', content: 'anterior' }]),
      /CONTEXTO EXPLÍCITO DO CONSENSO[\s\S]*ASSISTANT[\s\S]*anterior[\s\S]*NOVA MENSAGEM[\s\S]*atual/,
    )
  })

  test('rejeita cwd, modelo, effort e prompt inválidos antes de executar', () => {
    assert.throws(
      () => new ClaudeCliTransport({ cwd: 'relative', model: 'sonnet', effort: 'low' }),
      /cwd.*absoluto/i,
    )
    assert.throws(
      () => new ClaudeCliTransport({ cwd: '/tmp', model: '', effort: 'low' }),
      /modelo.*vazio/i,
    )
    assert.throws(
      () => buildClaudeCliArgs({ model: 'sonnet', effort: 'low' }, '   '),
      /prompt.*vazio/i,
    )
    assert.throws(
      () => buildClaudeCliArgs({ model: 'sonnet', effort: 'low' }, 'x'.repeat(1_000_001)),
      /limite/i,
    )
  })
})
