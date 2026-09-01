import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  CodexAdapter,
  type CodexAdapterTransport,
  type CodexAdapterRunInput,
} from './codex-adapter.js'
import {
  CodexTransportError,
  DEFAULT_CODEX_CHAT_INSTRUCTIONS,
  type CodexStreamEvent,
  type CodexTurnResult,
} from './codex-app-server.js'

type RunCall = {
  threadId: string
  prompt: string
  model?: string
  effort?: string
  instructions?: string
}

class FakeCodexTransport implements CodexAdapterTransport {
  probeCalls = 0
  readonly threadCalls: Array<{ threadId?: string; instructions?: string }> = []
  readonly runCalls: RunCall[] = []
  closeCalls = 0
  gracefulCloseCalls = 0
  private runNumber = 0
  private readonly runScripts: Array<(input: CodexAdapterRunInput, result: CodexTurnResult) => Promise<CodexTurnResult>>

  constructor(
    scripts: Array<(input: CodexAdapterRunInput, result: CodexTurnResult) => Promise<CodexTurnResult>> = [],
  ) {
    this.runScripts = scripts
  }

  async probe(): Promise<{ available: boolean; error?: string }> {
    this.probeCalls += 1
    return { available: true }
  }

  async listModels() {
    return [{ id: 'gpt-5.6-luna', displayName: 'GPT-5.6-Luna', isDefault: false, supportedEfforts: ['low'] }]
  }

  async startOrResumeThread(threadId?: string, _signal?: AbortSignal, instructions?: string): Promise<string> {
    this.threadCalls.push({ threadId, instructions })
    return threadId ?? 'thread-adapter-1'
  }

  async runTurn(
    threadId: string,
    prompt: string,
    onEvent: (event: CodexStreamEvent) => void,
    signal?: AbortSignal,
    model?: string,
    _onRequest?: unknown,
    effort?: string,
  ): Promise<CodexTurnResult> {
    this.runNumber += 1
    this.runCalls.push({ threadId, prompt, model, effort })
    const result: CodexTurnResult = {
      text: this.runNumber === 1 ? 'primeiro' : 'segundo',
      reasoning: '',
      rawReasoning: '',
      status: 'completed',
    }
    onEvent({ type: 'message_delta', delta: result.text, itemId: `message-${this.runNumber}` })
    onEvent({ type: 'message', text: result.text, itemId: `message-${this.runNumber}` })
    const script = this.runScripts.shift()
    return script ? script({ prompt, signal, onEvent }, result) : result
  }

  async startImplementationThread(): Promise<string> {
    return 'implementation-thread'
  }

  async startReviewThread(): Promise<string> {
    return 'review-thread'
  }

  async runImplementationTurn(): Promise<CodexTurnResult> {
    return { text: '', reasoning: '', rawReasoning: '', status: 'completed' }
  }

  close(): void {
    this.closeCalls += 1
  }

  async closeGracefully(): Promise<{ code: number | null; signal: NodeJS.Signals | null; escalation: 'eof' }> {
    this.gracefulCloseCalls += 1
    return { code: 0, signal: null, escalation: 'eof' }
  }
}

function makeAdapter(
  transport: FakeCodexTransport,
  options: Partial<ConstructorParameters<typeof CodexAdapter>[0]> = {},
): CodexAdapter {
  return new CodexAdapter({
    cwd: '/tmp/codex-adapter-test',
    model: 'gpt-5.6-luna',
    effort: 'low',
    transportFactory: () => transport,
    ...options,
  })
}

describe('CodexAdapter', () => {
  test('probes, creates one thread, streams and reuses it across two turns', async () => {
    const transport = new FakeCodexTransport()
    const adapter = makeAdapter(transport, { instructions: 'instruções do chat' })
    const events: CodexStreamEvent[] = []

    const first = await adapter.run({ prompt: 'primeira pergunta', onEvent: event => events.push(event) })
    const second = await adapter.run({ prompt: 'segunda pergunta', onEvent: event => events.push(event) })

    assert.equal(first.threadId, 'thread-adapter-1')
    assert.equal(second.threadId, first.threadId)
    assert.equal(adapter.threadId, first.threadId)
    assert.equal(transport.probeCalls, 1)
    assert.deepEqual(transport.threadCalls, [
      { threadId: undefined, instructions: 'instruções do chat' },
      { threadId: 'thread-adapter-1', instructions: 'instruções do chat' },
    ])
    assert.deepEqual(transport.runCalls, [
      { threadId: 'thread-adapter-1', prompt: 'primeira pergunta', model: 'gpt-5.6-luna', effort: 'low' },
      { threadId: 'thread-adapter-1', prompt: 'segunda pergunta', model: 'gpt-5.6-luna', effort: 'low' },
    ])
    assert.deepEqual(events.filter(event => event.type === 'message_delta').map(event => event.delta), [
      'primeiro',
      'segundo',
    ])
  })

  test('resumes a persisted thread and allows per-turn model and effort overrides', async () => {
    const transport = new FakeCodexTransport()
    const adapter = makeAdapter(transport, { threadId: 'persisted-thread' })

    const result = await adapter.run({
      prompt: 'continuar',
      model: 'gpt-5.6-luna',
      effort: 'high',
    })

    assert.equal(result.threadId, 'persisted-thread')
    assert.deepEqual(transport.threadCalls, [{ threadId: 'persisted-thread', instructions: DEFAULT_CODEX_CHAT_INSTRUCTIONS }])
    assert.deepEqual(transport.runCalls[0], {
      threadId: 'persisted-thread',
      prompt: 'continuar',
      model: 'gpt-5.6-luna',
      effort: 'high',
    })
  })

  test('keeps the thread after cancellation so the next run can recover it', async () => {
    const transport = new FakeCodexTransport([
      async ({ signal }) => {
        if (signal?.aborted) throw new CodexTransportError('aborted', 'cancelado')
        await new Promise<void>((resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new CodexTransportError('aborted', 'cancelado')), { once: true })
        })
        throw new Error('o turno cancelado não deveria concluir')
      },
    ])
    const adapter = makeAdapter(transport)
    const controller = new AbortController()
    const running = adapter.run({ prompt: 'turno longo', signal: controller.signal })
    await new Promise<void>(resolve => setImmediate(resolve))
    controller.abort()

    await assert.rejects(running, error => error instanceof CodexTransportError && error.reason === 'aborted')
    const recovered = await adapter.run({ prompt: 'continue depois do cancelamento' })

    assert.equal(recovered.threadId, 'thread-adapter-1')
    assert.deepEqual(transport.threadCalls.map(call => call.threadId), [undefined, 'thread-adapter-1'])
  })

  test('uses graceful App Server shutdown once and rejects new work after close', async () => {
    const transport = new FakeCodexTransport()
    const adapter = makeAdapter(transport)

    await adapter.run({ prompt: 'uma resposta' })
    await Promise.all([adapter.close(), adapter.close()])

    assert.equal(transport.gracefulCloseCalls, 1)
    assert.equal(transport.closeCalls, 0)
    assert.deepEqual(adapter.lastShutdown, { code: 0, signal: null, escalation: 'eof' })
    await assert.rejects(adapter.run({ prompt: 'não executar' }), /encerrado/i)
  })
})
