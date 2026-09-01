import assert from 'node:assert/strict'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'

import {
  KiroAcpClient,
  type KiroAcpClientOptions,
  type KiroJsonObject,
  type KiroPrompt,
  type KiroRpcMessage,
  type KiroRpcRequest,
  type KiroRpcResponse,
  type KiroSpawnProcess,
} from './kiro-acp.js'

const fakeAgentPath = fileURLToPath(new URL('../spikes/kiro-acp/fake-agent.mjs', import.meta.url))
const projectCwd = process.cwd()
const testChildEnv = { ...process.env }
delete testChildEnv.NODE_TEST_CONTEXT

type Trace = {
  command?: string
  args?: string[]
  wire: KiroRpcMessage[]
}

function makeClient(
  trace: Trace,
  overrides: Omit<KiroAcpClientOptions, 'spawnProcess'> & {
    spawnProcess?: KiroSpawnProcess
  } = {},
): KiroAcpClient {
  const spawnProcess: KiroSpawnProcess = (command, args, options): ChildProcessWithoutNullStreams => {
    trace.command = command
    trace.args = [...args]
    return spawn(process.execPath, [fakeAgentPath], options)
  }

  return new KiroAcpClient({
    spawnProcess,
    requestTimeoutMs: 500,
    shutdownTimeoutMs: 250,
    killTimeoutMs: 250,
    ...overrides,
    env: { ...testChildEnv, ...(overrides.env ?? {}) },
    onWireMessage: message => {
      trace.wire.push(message)
      overrides.onWireMessage?.(message)
    },
  })
}

async function closeAfter(client: KiroAcpClient, action: () => Promise<void>): Promise<void> {
  try {
    await action()
  } finally {
    await client.close()
  }
}

describe('Kiro ACP client', () => {
  test('implements the proven lifecycle with prompt, session/update, stopReason and EOF', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace)

    await closeAfter(client, async () => {
      const initialize = await client.initialize()
      const session = await client.newSession(projectCwd)
      const result = await client.prompt(session.sessionId, 'responda ao teste')

      assert.equal(initialize.protocolVersion, 1)
      assert.equal(session.sessionId, 'fake-session-1')
      assert.equal(result.promptField, 'prompt')
      assert.equal(result.stopReason, 'end_turn')
      assert.equal(result.text, 'Olá, ACP!')
      assert.deepEqual(result.chunks, ['Olá, ', 'ACP!'])
      assert.equal(result.updates[0]?.wireMethod, 'session/update')
      assert.deepEqual(result.usage, { sessionUpdate: 'usage_update', used: 12, size: 100 })

      const requestMethods = trace.wire
        .filter((message): message is Extract<KiroRpcMessage, { method: string }> => 'method' in message)
        .map(message => message.method)
      assert.deepEqual(requestMethods, ['initialize', 'session/new', 'session/prompt'])
      assert.equal(requestMethods.includes('initialized'), false)
      assert.equal(requestMethods.includes('session/close'), false)
    })

    assert.equal(client.metrics.exitCode, 0)
    assert.equal(client.metrics.shutdownEscalation, 'eof')
  })

  test('preserves a proven ACP image block in session/prompt', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace)
    const image: KiroPrompt = [
      { type: 'text', text: 'Observe a imagem.' },
      { type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' },
    ]

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      await client.prompt(session.sessionId, image)

      const prompt = trace.wire.find(
        (message): message is KiroRpcRequest =>
          'method' in message && message.method === 'session/prompt',
      )
      assert.deepEqual(prompt?.params, {
        sessionId: 'fake-session-1',
        prompt: image,
      })
    })
  })

  test('exposes streaming events and finalizes the stream with stopReason', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, {
      env: { FAKE_ACP_STREAM_METHOD: 'session/notification' },
    })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const events = []
      for await (const event of client.promptStream(session.sessionId, 'stream')) events.push(event)

      const updates = events.filter(event => event.type === 'session_update')
      const end = events.at(-1)
      assert.equal(updates.length, 4)
      assert.equal(updates[0]?.update.wireMethod, 'session/notification')
      assert.equal(end?.type, 'prompt_end')
      if (end?.type === 'prompt_end') assert.equal(end.stopReason, 'end_turn')
    })
  })

  test('keeps prompt primary while retaining the validated content fallback and Kiro notifications', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, {
      env: {
        FAKE_ACP_PROMPT_FIELD: 'content',
        FAKE_ACP_STREAM_METHOD: 'session/notification',
      },
    })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const result = await client.prompt(session.sessionId, 'fallback')

      assert.equal(result.promptField, 'content')
      assert.equal(result.stopReason, 'end_turn')
      assert.equal(result.updates[0]?.updateType, 'AgentMessageChunk')
      const promptMessages = trace.wire.filter(
        (message): message is KiroRpcRequest =>
          'method' in message && message.method === 'session/prompt',
      )
      assert.deepEqual(promptMessages.map(message => Object.keys(message.params ?? {})), [
        ['sessionId', 'prompt'],
        ['sessionId', 'content'],
      ])
    })
  })

  test('denies permissions without auto-authorizing tools', async () => {
    const trace: Trace = { wire: [] }
    const logs: string[] = []
    const client = makeClient(trace, { env: { FAKE_ACP_SCENARIO: 'permission' }, onLog: message => logs.push(message) })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const result = await client.prompt(session.sessionId, 'permission')
      assert.equal(result.stopReason, 'end_turn')

      const permissionReply = trace.wire.find(
        (message): message is KiroRpcResponse =>
          'id' in message && message.id === 900 && 'result' in message,
      )
      assert.deepEqual(permissionReply?.result, {
        outcome: 'selected',
        optionId: 'reject-once',
      })
      assert.equal(logs.some(message => message.includes('denied')), true)
    })
  })

  test('selects the model only through --model at spawn', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, {
      env: { FAKE_ACP_SCENARIO: 'correlation' },
      model: 'claude-haiku-4.5',
      agentEngine: 'v2',
    })

    await closeAfter(client, async () => {
      const initialize = client.initialize()
      assert.equal(trace.command, 'kiro-cli')
      assert.deepEqual(trace.args, ['acp', '--model', 'claude-haiku-4.5', '--agent-engine', 'v2'])
      const first = client.request<KiroJsonObject>('test/one', { value: 1 })
      const second = client.request<KiroJsonObject>('test/two', { value: 2 })
      await initialize
      assert.deepEqual(await first, { reply: 'one' })
      assert.deepEqual(await second, { reply: 'two' })
    })
  })

  test('answers an unsupported Kiro server request with JSON-RPC -32601', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, { env: { FAKE_ACP_SCENARIO: 'unsupported-request' } })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const result = await client.prompt(session.sessionId, 'unsupported request')

      assert.equal(result.stopReason, 'end_turn')
      assert.equal(trace.wire.some(message => {
        return 'id' in message && message.id === 901 && 'error' in message && message.error?.code === -32601
      }), true)
    })
  })

  test('turns a synchronous server request handler failure into JSON-RPC -32603', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, {
      env: { FAKE_ACP_SCENARIO: 'unsupported-request' },
      onServerRequest: () => {
        throw new Error('synthetic handler failure')
      },
    })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const result = await client.prompt(session.sessionId, 'handler failure')

      assert.equal(result.stopReason, 'end_turn')
      assert.equal(trace.wire.some(message => {
        return 'id' in message && message.id === 901 && 'error' in message && message.error?.code === -32603
      }), true)
    })
  })

  test('preserves JSON-RPC errors and malformed stdout as diagnostics', async () => {
    const errorClient = makeClient({ wire: [] }, { env: { FAKE_ACP_SCENARIO: 'error' } })
    await closeAfter(errorClient, async () => {
      await errorClient.initialize()
      const session = await errorClient.newSession(projectCwd)
      await assert.rejects(
        errorClient.prompt(session.sessionId, 'rpc error'),
        error => error instanceof Error && error.name === 'KiroAcpRpcError' && error.message.includes('-32001'),
      )
    })

    const malformedClient = makeClient({ wire: [] }, { env: { FAKE_ACP_SCENARIO: 'invalid-json' } })
    await closeAfter(malformedClient, async () => {
      await malformedClient.initialize()
      const session = await malformedClient.newSession(projectCwd)
      const result = await malformedClient.prompt(session.sessionId, 'malformed output')
      assert.equal(result.text, 'Olá, ACP!')
      assert.equal(malformedClient.diagnostics.some(entry => entry.kind === 'invalid-json'), true)
    })
  })

  test('cancels a pending permission request without granting it', async () => {
    let resolvePermissionSeen: (() => void) | undefined
    const permissionSeen = new Promise<void>(resolve => {
      resolvePermissionSeen = resolve
    })
    const notifications: KiroRpcMessage[] = []
    const client = makeClient({ wire: [] }, {
      env: { FAKE_ACP_SCENARIO: 'permission' },
      onNotification: message => notifications.push(message),
      onServerRequest: request => {
        if (request.method === 'session/request_permission') {
          resolvePermissionSeen?.()
          return new Promise(() => undefined)
        }
        return { unsupported: true }
      },
    })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const prompt = client.prompt(session.sessionId, 'cancel permission')
      await permissionSeen
      client.cancel(session.sessionId)

      const result = await prompt
      assert.equal(result.stopReason, 'cancelled')
      assert.equal(notifications.some(message => 'method' in message && message.method === 'test/permission_decision'), true)
    })
  })

  test('uses SIGTERM only after EOF timeout', async () => {
    const client = makeClient({ wire: [] }, {
      env: { FAKE_ACP_HANG_ON_CLOSE: '1' },
      shutdownTimeoutMs: 10,
      killTimeoutMs: 100,
    })

    await client.initialize()
    const shutdown = await client.close()
    assert.equal(shutdown.escalation, 'sigterm')
    assert.equal(shutdown.signal, 'SIGTERM')
    assert.equal(client.metrics.shutdownEscalation, 'sigterm')
  })
})
