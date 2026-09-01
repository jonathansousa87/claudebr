import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, test } from 'node:test'
import {
  CODEX_TEST_EFFORT,
  CODEX_TEST_MODEL,
  CodexRpcError,
  CodexSpikeClient,
  type JsonObject,
  type SpawnCodexProcess,
} from './client.js'

type FakeMessage = {
  id?: number | string
  method?: string
  params?: JsonObject
  result?: unknown
}

type FakeProcess = ReturnType<typeof createFakeProcess>

function createFakeProcess(onRequest: (message: FakeMessage, child: FakeProcess) => void) {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough
    stdout: PassThrough
    stderr: PassThrough
    kill: (signal?: NodeJS.Signals) => boolean
    received: FakeMessage[]
    killed: NodeJS.Signals[]
  }
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.received = []
  child.killed = []
  child.kill = signal => {
    child.killed.push(signal ?? 'SIGTERM')
    queueMicrotask(() => child.emit('exit', null, signal ?? 'SIGTERM'))
    return true
  }
  let buffer = ''
  child.stdin.on('data', data => {
    buffer += String(data)
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      const message = JSON.parse(line) as FakeMessage
      child.received.push(message)
      queueMicrotask(() => onRequest(message, child))
    }
  })
  return child
}

function fakeSpawner(child: FakeProcess): SpawnCodexProcess {
  return (_command, _args, _options) => child as never
}

function reply(child: FakeProcess, message: unknown): void {
  child.stdout.write(`${JSON.stringify(message)}\n`)
}

function answerHandshake(message: FakeMessage, child: FakeProcess): void {
  if (message.method === 'initialize') reply(child, { id: message.id, result: { protocolVersion: 1 } })
  else if (message.method === 'account/read') reply(child, { id: message.id, result: { requiresOpenaiAuth: false } })
  else if (message.method === 'model/list') {
    reply(child, {
      id: message.id,
      result: {
        data: [{
          id: CODEX_TEST_MODEL,
          displayName: 'GPT-5.6-Luna',
          isDefault: false,
          supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
          defaultReasoningEffort: 'low',
        }],
      },
    })
  } else if (message.method === 'thread/start') reply(child, { id: message.id, result: { thread: { id: 'thread-test' } } })
  else if (message.method === 'thread/resume') reply(child, { id: message.id, result: { thread: { id: 'thread-resumed' } } })
}

function eventually<T>(promise: Promise<T>): Promise<T> {
  return promise
}

describe('Codex Phase 0 client', () => {
  test('uses the App Server handshake and reads account/models without credentials', async () => {
    const child = createFakeProcess(answerHandshake)
    const client = new CodexSpikeClient('/workspace', { spawnProcess: fakeSpawner(child) })

    const account = await client.accountRead()
    const models = await client.listModels()
    const thread = await client.startThread('read-only spike instructions')
    const resumed = await client.resumeThread('thread-test', 'read-only spike instructions')

    assert.deepEqual(account, { requiresOpenaiAuth: false })
    assert.deepEqual(models, [{
      id: CODEX_TEST_MODEL,
      displayName: 'GPT-5.6-Luna',
      isDefault: false,
      supportedEfforts: ['low'],
      defaultEffort: 'low',
    }])
    assert.equal(thread, 'thread-test')
    assert.equal(resumed, 'thread-resumed')
    assert.equal(child.received[0]?.method, 'initialize')
    assert.equal(child.received[1]?.method, 'initialized')
    assert.equal('jsonrpc' in (child.received[0] ?? {}), false)

    child.stdin.once('finish', () => child.emit('exit', 0, null))
    assert.equal((await client.close()).escalation, 'eof')
  })

  test('captures streamed messages, reasoning, completion and explicit Luna/low parameters', async () => {
    const updates: string[] = []
    const child = createFakeProcess((message, fake) => {
      if (answerHandshake(message, fake), message.method === 'turn/start') {
        reply(fake, { id: message.id, result: { turn: { id: 'turn-test' } } })
        reply(fake, {
          method: 'item/reasoning/summaryTextDelta',
          params: { threadId: 'thread-test', turnId: 'turn-test', delta: 'Raciocinando.' },
        })
        reply(fake, {
          method: 'item/agentMessage/delta',
          params: { threadId: 'thread-test', turnId: 'turn-test', itemId: 'item-1', delta: 'OK' },
        })
        reply(fake, {
          method: 'item/completed',
          params: {
            threadId: 'thread-test',
            turnId: 'turn-test',
            item: { type: 'agentMessage', id: 'item-1', text: 'OK' },
          },
        })
        reply(fake, {
          method: 'thread/tokenUsage/updated',
          params: {
            threadId: 'thread-test',
            turnId: 'turn-test',
            tokenUsage: { total: { inputTokens: 4, outputTokens: 1, totalTokens: 5 } },
          },
        })
        reply(fake, {
          method: 'turn/completed',
          params: { threadId: 'thread-test', turn: { id: 'turn-test', status: 'completed' } },
        })
      }
    })
    const client = new CodexSpikeClient('/workspace', { spawnProcess: fakeSpawner(child) })
    const thread = await client.startThread('read-only')
    const result = await client.runTurn(thread, 'Responda exatamente OK.', {
      model: CODEX_TEST_MODEL,
      effort: CODEX_TEST_EFFORT,
      onUpdate: message => updates.push(String(message.method)),
    })

    const turnStart = child.received.find(message => message.method === 'turn/start')
    assert.equal((turnStart?.params?.model), CODEX_TEST_MODEL)
    assert.equal((turnStart?.params?.effort), CODEX_TEST_EFFORT)
    assert.equal(result.status, 'completed')
    assert.equal(result.text, 'OK')
    assert.equal(result.reasoning, 'Raciocinando.')
    assert.deepEqual(result.usage, { total: { inputTokens: 4, outputTokens: 1, totalTokens: 5 } })
    assert.deepEqual(updates, [
      'item/reasoning/summaryTextDelta',
      'item/agentMessage/delta',
      'item/completed',
      'thread/tokenUsage/updated',
      'turn/completed',
    ])

    child.stdin.once('finish', () => child.emit('exit', 0, null))
    await client.close()
  })

  test('declines an approval request by default instead of authorizing a tool', async () => {
    let approvalReply: JsonObject | undefined
    const child = createFakeProcess((message, fake) => {
      if (answerHandshake(message, fake), message.method === 'turn/start') {
        reply(fake, { id: message.id, result: { turn: { id: 'turn-approval' } } })
        reply(fake, {
          id: 'server-request-1',
          method: 'item/commandExecution/requestApproval',
          params: { threadId: 'thread-test', turnId: 'turn-approval', command: ['touch', 'file'] },
        })
      } else if (message.id === 'server-request-1') {
        approvalReply = message.result as JsonObject
        reply(fake, {
          method: 'item/completed',
          params: { threadId: 'thread-test', item: { type: 'agentMessage', text: 'Sem ferramenta.' } },
        })
        reply(fake, {
          method: 'turn/completed',
          params: { threadId: 'thread-test', turn: { id: 'turn-approval', status: 'completed' } },
        })
      }
    })
    const client = new CodexSpikeClient('/workspace', { spawnProcess: fakeSpawner(child) })
    const thread = await client.startThread('read-only')
    const result = await eventually(client.runTurn(thread, 'Responda sem ferramentas.', {
      model: CODEX_TEST_MODEL,
      effort: CODEX_TEST_EFFORT,
    }))

    assert.deepEqual(approvalReply, { decision: 'decline' })
    assert.equal(result.text, 'Sem ferramenta.')
    child.stdin.once('finish', () => child.emit('exit', 0, null))
    await client.close()
  })

  test('interrupts an active turn when its AbortSignal is cancelled', async () => {
    let turnStarted = false
    const child = createFakeProcess((message, fake) => {
      if (answerHandshake(message, fake), message.method === 'turn/start') {
        turnStarted = true
        reply(fake, { id: message.id, result: { turn: { id: 'turn-cancel' } } })
      } else if (message.method === 'turn/interrupt') {
        reply(fake, { id: message.id, result: {} })
      }
    })
    const client = new CodexSpikeClient('/workspace', { spawnProcess: fakeSpawner(child) })
    const thread = await client.startThread('read-only')
    const controller = new AbortController()
    const pending = client.runTurn(thread, 'Aguarde.', {
      model: CODEX_TEST_MODEL,
      effort: CODEX_TEST_EFFORT,
      signal: controller.signal,
    })
    while (!turnStarted) await new Promise(resolve => setImmediate(resolve))
    controller.abort()
    await assert.rejects(pending, error => error instanceof Error && error.message.includes('aborted'))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(child.received.some(message => message.method === 'turn/interrupt'), true)

    child.stdin.once('finish', () => child.emit('exit', 0, null))
    await client.close()
  })

  test('reports an RPC error with method and code', async () => {
    const child = createFakeProcess((message, fake) => {
      if (message.method === 'initialize') reply(fake, { id: message.id, result: {} })
      else if (message.method === 'account/read') {
        reply(fake, { id: message.id, error: { code: -32000, message: 'Authentication required' } })
      }
    })
    const client = new CodexSpikeClient('/workspace', { spawnProcess: fakeSpawner(child) })
    await assert.rejects(client.accountRead(), error => {
      return error instanceof CodexRpcError && error.method === 'account/read' && error.code === -32000
    })
    child.stdin.once('finish', () => child.emit('exit', 0, null))
    await client.close()
  })
})
