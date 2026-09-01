import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import {
  AcpClient,
  AcpProtocolError,
  AcpRpcError,
  AcpTransportError,
  type JsonObject,
  type RpcMessage,
} from './client.js'
import { runSpike } from './run.js'

const fakeAgentPath = fileURLToPath(new URL('../fake-agent.mjs', import.meta.url))
const projectCwd = process.cwd()
const testChildEnv = { ...process.env }
delete testChildEnv.NODE_TEST_CONTEXT

type ClientFixture = {
  client: AcpClient
  notifications: RpcMessage[]
  logs: string[]
  outgoing: RpcMessage[]
}

function fixture(
  environment: Record<string, string> = {},
  options: Partial<ConstructorParameters<typeof AcpClient>[0]> = {},
): ClientFixture {
  const notifications: RpcMessage[] = []
  const logs: string[] = []
  const outgoing: RpcMessage[] = []
  const client = new AcpClient({
    ...options,
    command: process.execPath,
    args: [fakeAgentPath],
    env: { ...testChildEnv, ...environment, ...(options.env ?? {}) },
    requestTimeoutMs: 500,
    shutdownTimeoutMs: 250,
    killTimeoutMs: 250,
    onNotification: message => notifications.push(message),
    onLog: message => logs.push(message),
    onWireMessage: message => outgoing.push(message),
  })
  return { client, notifications, logs, outgoing }
}

async function closeAfter<T>(client: AcpClient, action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } finally {
    await client.close()
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 500): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started >= timeoutMs) {
      throw new Error('timed out waiting for test state')
    }
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

describe('ACP transport', () => {
  test('completes the lifecycle with fragmented stdout and ACP v1 streaming', async () => {
    const { client, logs, outgoing } = fixture({ FAKE_ACP_STREAM_METHOD: 'session/update' })

    await closeAfter(client, async () => {
      const initialized = await client.initialize()
      const session = await client.newSession(projectCwd)
      const prompt = await client.prompt(session.sessionId, 'responda sem usar ferramentas')

      assert.equal(initialized.protocolVersion, 1)
      assert.equal(session.sessionId, 'fake-session-1')
      assert.deepEqual(prompt.chunks, ['Olá, ', 'ACP!'])
      assert.equal(prompt.text, 'Olá, ACP!')
      assert.equal(prompt.stopReason, 'end_turn')
      assert.deepEqual(prompt.usage, { sessionUpdate: 'usage_update', used: 12, size: 100 })
      assert.equal(client.metrics.streamChunkCount, 2)
      assert.equal(client.metrics.responseCharacters, 9)
      assert.ok((client.metrics.ttfbMs ?? -1) >= 0)
      assert.ok((client.metrics.promptDurationMs ?? -1) >= 0)
      assert.equal(logs.length, 0)

      const wire = JSON.stringify(outgoing)
      assert.doesNotMatch(wire, /authorization|cookie|password|secret|token/i)
      assert.equal(outgoing.some(message => 'method' in message && message.method === 'session/cancel'), false)
    })

    assert.equal(client.metrics.exitCode, 0)
    assert.equal(client.metrics.exitSignal, null)
    assert.equal(client.metrics.shutdownEscalation, 'eof')
  })

  test('normalizes Kiro session/notification AgentMessageChunk updates', async () => {
    const { client } = fixture({ FAKE_ACP_STREAM_METHOD: 'session/notification' })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const prompt = await client.prompt(session.sessionId, 'teste')

      assert.deepEqual(prompt.chunks, ['Olá, ', 'ACP!'])
      assert.equal(prompt.text, 'Olá, ACP!')
      assert.equal(prompt.stopReason, 'end_turn')
      assert.equal(client.metrics.streamChunkCount, 2)
    })
  })

  test('correlates out-of-order responses and dispatches notifications', async () => {
    const { client, notifications } = fixture({ FAKE_ACP_SCENARIO: 'correlation' })

    await closeAfter(client, async () => {
      await client.start()
      const first = client.request<JsonObject>('test/one', { value: 1 })
      const second = client.request<JsonObject>('test/two', { value: 2 })

      assert.deepEqual(await first, { reply: 'one' })
      assert.deepEqual(await second, { reply: 'two' })
      assert.ok(notifications.some(message => 'method' in message && message.method === 'test/notice'))
    })
  })

  test('requires an explicit initialized notification only when the agent asks for it', async () => {
    const { client } = fixture({ FAKE_ACP_REQUIRE_INITIALIZED: '1' })

    await closeAfter(client, async () => {
      await client.initialize()
      await assert.rejects(
        client.newSession(projectCwd),
        (error: unknown) => error instanceof AcpRpcError && error.code === -32002,
      )

      client.sendNotification('initialized')
      const session = await client.newSession(projectCwd)
      assert.equal(session.sessionId, 'fake-session-1')
    })
  })

  test('rejects a non-object JSON-RPC result as a protocol error', async () => {
    const { client } = fixture({ FAKE_ACP_SCENARIO: 'invalid-result' })

    await closeAfter(client, async () => {
      await assert.rejects(
        client.initialize(),
        (error: unknown) => error instanceof AcpProtocolError && error.message.includes('initialize result'),
      )
    })
  })

  test('tries the prompt field first and permits an explicit content fallback', async () => {
    const { client } = fixture({ FAKE_ACP_PROMPT_FIELD: 'content' })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      await assert.rejects(
        client.prompt(session.sessionId, 'teste'),
        (error: unknown) => error instanceof AcpRpcError && error.code === -32602,
      )

      const prompt = await client.prompt(session.sessionId, 'teste', { field: 'content' })
      assert.equal(prompt.promptField, 'content')
      assert.equal(prompt.text, 'Olá, ACP!')
    })
  })

  test('denies permission requests without auto-approval', async () => {
    const { client, logs, notifications } = fixture({ FAKE_ACP_SCENARIO: 'permission' })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const prompt = await client.prompt(session.sessionId, 'teste')

      assert.equal(prompt.stopReason, 'end_turn')
      assert.ok(logs.some(message => message.includes('reject_once')))
      assert.ok(notifications.some(message => {
        return 'method' in message && message.method === 'test/permission_decision'
      }))
    })
  })

  test('answers unsupported server requests with a JSON-RPC error', async () => {
    const { client, outgoing } = fixture({ FAKE_ACP_SCENARIO: 'unsupported-request' })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const prompt = await client.prompt(session.sessionId, 'teste')

      assert.equal(prompt.stopReason, 'end_turn')
      assert.ok(outgoing.some(message => {
        return 'id' in message && message.id === 901 && 'error' in message && message.error?.code === -32601
      }))
    })
  })

  test('turns a synchronous server request handler failure into a JSON-RPC error', async () => {
    const { client, outgoing } = fixture(
      { FAKE_ACP_SCENARIO: 'unsupported-request' },
      { onServerRequest: () => { throw new Error('synthetic handler failure') } },
    )

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const prompt = await client.prompt(session.sessionId, 'teste')

      assert.equal(prompt.stopReason, 'end_turn')
      assert.ok(outgoing.some(message => {
        return 'id' in message && message.id === 901 && 'error' in message && message.error?.code === -32603
      }))
    })
  })

  test('answers pending permission requests with cancelled on cancellation', async () => {
    let resolveRequestSeen: (() => void) | undefined
    const requestSeen = new Promise<void>(resolve => {
      resolveRequestSeen = resolve
    })
    const { client, notifications } = fixture(
      { FAKE_ACP_SCENARIO: 'permission' },
      {
        onServerRequest: request => {
          if (request.method === 'session/request_permission') {
            resolveRequestSeen?.()
            return new Promise<JsonObject>(() => undefined)
          }
          return { unsupported: true }
        },
      },
    )

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const prompt = client.prompt(session.sessionId, 'teste')
      await requestSeen
      client.cancel(session.sessionId)

      const result = await prompt
      assert.equal(result.stopReason, 'cancelled')
      assert.ok(notifications.some(message => 'method' in message && message.method === 'test/permission_decision'))
    })
  })

  test('records malformed JSON and continues reading the stream', async () => {
    const { client } = fixture({ FAKE_ACP_SCENARIO: 'invalid-json' })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const prompt = await client.prompt(session.sessionId, 'teste')

      assert.equal(prompt.text, 'Olá, ACP!')
      assert.ok(client.diagnostics.some(entry => entry.kind === 'invalid-json'))
    })
  })

  test('records an error response without an id without matching it to a request', async () => {
    const { client } = fixture({ FAKE_ACP_SCENARIO: 'notification-error' })

    await closeAfter(client, async () => {
      await client.initialize()
      assert.ok(client.diagnostics.some(entry => entry.kind === 'invalid-message' && entry.code === -32601))
    })
  })

  test('surfaces JSON-RPC errors with code and message', async () => {
    const { client } = fixture({ FAKE_ACP_SCENARIO: 'error' })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      await assert.rejects(
        client.prompt(session.sessionId, 'teste'),
        (error: unknown) => {
          return error instanceof AcpRpcError && error.code === -32001 && error.rpcMessage === 'synthetic prompt error'
        },
      )
    })
  })

  test('times out a request without confusing timeout with process exit', async () => {
    const { client } = fixture({ FAKE_ACP_SCENARIO: 'timeout' }, { requestTimeoutMs: 40 })

    await closeAfter(client, async () => {
      await client.start()
      await assert.rejects(
        client.request('test/timeout'),
        (error: unknown) => error instanceof AcpTransportError && error.reason === 'timeout',
      )
      assert.equal(client.metrics.exitCode, null)
    })
  })

  test('reports a global timeout against the active protocol phase', async () => {
    const report = await runSpike({
      command: process.execPath,
      args: [fakeAgentPath],
      cwd: projectCwd,
      env: { ...testChildEnv, FAKE_ACP_SCENARIO: 'timeout' },
      requestTimeoutMs: 500,
      globalTimeoutMs: 80,
    })

    assert.equal(report.attempts.length, 1)
    assert.equal(report.attempts[0]?.failurePhase, 'session/prompt')
  })

  test('captures a non-zero exit separately from the logical protocol result', async () => {
    const { client } = fixture({ FAKE_ACP_SCENARIO: 'exit-nonzero' })

    await client.start()
    await waitFor(() => client.metrics.exitCode !== null)
    assert.equal(client.metrics.exitCode, 7)
    assert.equal(client.metrics.exitSignal, null)
    await client.close()
  })

  test('uses SIGTERM only after EOF timeout and records the escalation', async () => {
    const { client } = fixture(
      { FAKE_ACP_HANG_ON_CLOSE: '1' },
      { shutdownTimeoutMs: 10, killTimeoutMs: 100 },
    )

    await client.start()
    const shutdown = await client.close()

    assert.equal(shutdown.escalation, 'sigterm')
    assert.equal(shutdown.code, null)
    assert.equal(shutdown.signal, 'SIGTERM')
    assert.equal(client.metrics.shutdownEscalation, 'sigterm')
  })
})
