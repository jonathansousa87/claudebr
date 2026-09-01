import assert from 'node:assert/strict'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'

import {
  ClaudeAcpSpikeClient,
  type ClaudeAcpSpikeClientOptions,
  type RpcMessage,
  type RpcResponse,
  type SpawnAcpProcess,
} from './client.js'

const fakeAgentPath = fileURLToPath(new URL('../fake-agent.mjs', import.meta.url))
const testChildEnv = { ...process.env }
delete testChildEnv.NODE_TEST_CONTEXT

type Trace = {
  command?: string
  args?: string[]
  wire: RpcMessage[]
}

function makeClient(
  trace: Trace,
  overrides: Omit<ClaudeAcpSpikeClientOptions, 'spawnProcess'> & {
    spawnProcess?: SpawnAcpProcess
  } = {},
): ClaudeAcpSpikeClient {
  const spawnProcess: SpawnAcpProcess = (command, args, options): ChildProcessWithoutNullStreams => {
    trace.command = command
    trace.args = [...args]
    return spawn(process.execPath, [fakeAgentPath], options)
  }

  return new ClaudeAcpSpikeClient({
    command: 'npx',
    args: ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0'],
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

async function closeAfter(client: ClaudeAcpSpikeClient, action: () => Promise<void>): Promise<void> {
  try {
    await action()
  } finally {
    await client.close()
  }
}

describe('Claude ACP phase 0 client', () => {
  test('covers initialize, official auth, session/new, prompt streaming and EOF', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace)

    await closeAfter(client, async () => {
      const initialize = await client.initialize()
      const authentication = await client.authenticate('oauth-personal')
      const session = await client.newSession(process.cwd())
      const result = await client.prompt(session.sessionId, 'responda OK')

      assert.equal(initialize.protocolVersion, 1)
      assert.deepEqual(authentication, { authenticated: 'oauth-personal' })
      assert.equal(session.sessionId, 'fake-claude-session')
      assert.equal(result.promptField, 'prompt')
      assert.equal(result.stopReason, 'end_turn')
      assert.equal(result.text, 'OK')
      assert.deepEqual(result.chunks, ['O', 'K'])
      assert.equal(result.updates.length, 2)
      assert.equal(result.updates[0]?.wireMethod, 'session/update')
      assert.equal(result.updates[0]?.updateType, 'agent_message_chunk')
    })

    assert.equal(trace.command, 'npx')
    assert.deepEqual(trace.args, ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0'])
    assert.equal(client.metrics.shutdownEscalation, 'eof')
    assert.deepEqual(
      trace.wire
        .filter(message => 'method' in message && 'id' in message)
        .map(message => message.method),
      ['initialize', 'authenticate', 'session/new', 'session/prompt'],
    )
  })

  test('does not approve a permission request implicitly', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, { env: { FAKE_ACP_SCENARIO: 'permission' } })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(process.cwd())
      const result = await client.prompt(session.sessionId, 'permission probe')
      assert.equal(result.stopReason, 'end_turn')
    })

    const permissionReply = trace.wire.find(
      (message): message is RpcResponse =>
        'id' in message && message.id === 900 && 'result' in message,
    )
    assert.deepEqual(permissionReply?.result, {
      outcome: { outcome: 'selected', optionId: 'reject_once' },
    })
  })

  test('surfaces an ACP error without treating it as a transport failure', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, { env: { FAKE_ACP_SCENARIO: 'session-error' } })

    await assert.rejects(
      async () => {
        await client.initialize()
        await client.newSession(process.cwd())
      },
      error => {
        assert.equal(error instanceof Error, true)
        assert.match((error as Error).message, /session\/new failed/i)
        return true
      },
    )
    await client.close()
  })
})
