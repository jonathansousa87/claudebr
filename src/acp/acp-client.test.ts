import assert from 'node:assert/strict'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { PassThrough } from 'node:stream'

import {
  AcpClient,
  type AcpClientOptions,
  type RpcMessage,
  type RpcResponse,
  type SpawnAcpProcess,
} from './acp-client.js'

const fakeAgentPath = fileURLToPath(new URL('../../spikes/antigravity-acp/fake-agent.mjs', import.meta.url))
const projectCwd = process.cwd()
const testChildEnv = { ...process.env }
delete testChildEnv.NODE_TEST_CONTEXT

type Trace = {
  command?: string
  args?: string[]
  wire: RpcMessage[]
}

function makeClient(
  trace: Trace,
  overrides: Omit<AcpClientOptions, 'command' | 'spawnProcess'> & { spawnProcess?: SpawnAcpProcess } = {},
): AcpClient {
  const spawnProcess: SpawnAcpProcess = (command, args, options): ChildProcessWithoutNullStreams => {
    trace.command = command
    trace.args = [...args]
    return spawn(process.execPath, [fakeAgentPath], options)
  }

  return new AcpClient({
    command: 'agy_acp_server.par',
    args: ['--uid='],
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

async function closeAfter(client: AcpClient, action: () => Promise<void>): Promise<void> {
  try {
    await action()
  } finally {
    await client.close()
  }
}

/** Emits a response after the client has already rejected the request timeout. */
function delayedResponseProcess(delayMs: number): ChildProcessWithoutNullStreams {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough
    stdout: PassThrough
    stderr: PassThrough
    kill: () => boolean
  }
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.stdin.on('data', chunk => {
    const line = String(chunk).trim()
    if (!line) return
    const message = JSON.parse(line) as { id?: string | number | null }
    setTimeout(() => {
      child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { late: true } }) + '\n')
    }, delayMs)
  })
  child.stdin.once('finish', () => {
    setImmediate(() => child.emit('close', null, null))
  })
  child.stdin.resume()
  child.kill = () => {
    child.emit('close', null, 'SIGTERM')
    return true
  }
  return child as unknown as ChildProcessWithoutNullStreams
}

/** Sends a second response after the first response already settled the request. */
function duplicateResponseProcess(delayMs: number): ChildProcessWithoutNullStreams {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough
    stdout: PassThrough
    stderr: PassThrough
    kill: () => boolean
  }
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.stdin.on('data', chunk => {
    const line = String(chunk).trim()
    if (!line) return
    const message = JSON.parse(line) as { id?: string | number | null }
    const response = JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { ok: true } }) + '\n'
    child.stdout.write(response)
    setTimeout(() => child.stdout.write(response), delayMs)
  })
  child.stdin.once('finish', () => {
    setImmediate(() => child.emit('close', null, null))
  })
  child.stdin.resume()
  child.kill = () => {
    child.emit('close', null, 'SIGTERM')
    return true
  }
  return child as unknown as ChildProcessWithoutNullStreams
}

describe('ACP client compartilhado', () => {
  test('preserves auth, session lifecycle, prompt streaming and configured arguments', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace)

    await closeAfter(client, async () => {
      const initialize = await client.initialize()
      const authentication = await client.authenticate('oauth-personal')
      const session = await client.newSession(projectCwd)
      const configured = await client.request('session/set_config_option', {
        sessionId: session.sessionId,
        configId: 'model',
        value: 'gemini-test-model',
      })
      const loaded = await client.loadSession(projectCwd, session.sessionId)
      const resumed = await client.resumeSession(projectCwd, session.sessionId)
      const result = await client.prompt(session.sessionId, 'responda OK')

      assert.equal(initialize.protocolVersion, 1)
      assert.deepEqual(authentication, { authenticated: 'oauth-personal' })
      assert.deepEqual(configured, { configOptions: [{ id: 'model', value: 'gemini-test-model' }] })
      assert.deepEqual(loaded, { loaded: session.sessionId })
      assert.deepEqual(resumed, { resumed: session.sessionId })
      assert.equal(result.stopReason, 'end_turn')
      assert.equal(result.text, 'Olá, Antigravity!')
      assert.deepEqual(result.chunks, ['Olá, ', 'Antigravity!'])
      assert.equal(result.updates[0]?.wireMethod, 'session/update')
      assert.deepEqual(result.usage, { sessionUpdate: 'usage_update', inputTokens: 3, outputTokens: 2 })
    })

    assert.equal(trace.command, 'agy_acp_server.par')
    assert.deepEqual(trace.args, ['--uid='])
    assert.equal(client.metrics.shutdownEscalation, 'eof')
    const methods = trace.wire
      .filter((message): message is Extract<RpcMessage, { method: string }> => 'method' in message && 'id' in message)
      .map(message => message.method)
    assert.deepEqual(methods, [
      'initialize',
      'authenticate',
      'session/new',
      'session/set_config_option',
      'session/load',
      'session/resume',
      'session/prompt',
    ])
  })

  test('keeps prompt primary, falls back to content and accepts notification streaming', async () => {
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
      assert.equal(result.updates[0]?.wireMethod, 'session/notification')
      assert.equal(result.updates[0]?.updateType, 'AgentMessageChunk')
      assert.equal(result.stopReason, 'end_turn')
    })

    const prompts = trace.wire.filter(
      (message): message is Extract<RpcMessage, { method: string }> =>
        'method' in message && message.method === 'session/prompt',
    )
    assert.deepEqual(prompts.map(message => Object.keys(message.params ?? {})), [
      ['sessionId', 'prompt'],
      ['sessionId', 'content'],
    ])
  })

  test('answers permission requests with an explicit ACP denial', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, { env: { FAKE_ACP_SCENARIO: 'permission' } })

    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const result = await client.prompt(session.sessionId, 'permission')
      assert.equal(result.stopReason, 'end_turn')
    })

    const permissionReply = trace.wire.find(
      (message): message is RpcResponse =>
        'id' in message && message.id === 900 && 'result' in message,
    )
    assert.deepEqual(permissionReply?.result, {
      outcome: { outcome: 'selected', optionId: 'reject-once' },
    })
  })

  test('does not report a timed-out response as an unmatched ACP response', async () => {
    const client = new AcpClient({
      command: 'fake-acp',
      spawnProcess: () => delayedResponseProcess(30),
      requestTimeoutMs: 5,
      shutdownTimeoutMs: 20,
      killTimeoutMs: 20,
    })
    await client.start()
    await assert.rejects(client.request('test/late-response', {}, 5), /timed out/i)
    await new Promise(resolve => setTimeout(resolve, 60))

    assert.equal(client.diagnostics.some(diagnostic => diagnostic.kind === 'unmatched-response'), false)
    await client.close()
  })

  test('does not report a duplicate settled response as an unmatched ACP response', async () => {
    const client = new AcpClient({
      command: 'fake-acp',
      spawnProcess: () => duplicateResponseProcess(30),
      requestTimeoutMs: 100,
      shutdownTimeoutMs: 20,
      killTimeoutMs: 20,
    })
    await client.start()
    assert.deepEqual(await client.request('test/duplicate-response', {}), { ok: true })
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.equal(client.diagnostics.some(diagnostic => diagnostic.kind === 'unmatched-response'), false)
    await client.close()
  })

  test('does not turn a late response after a missing stopReason into an orphan diagnostic', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, { env: { FAKE_ACP_SCENARIO: 'missing-stop' } })
    try {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      await assert.rejects(client.prompt(session.sessionId, 'missing stop'), /stopReason/i)
      await new Promise(resolve => setTimeout(resolve, 60))
      assert.equal(client.diagnostics.some(diagnostic => diagnostic.kind === 'unmatched-response'), false)
    } finally {
      await client.close()
    }
  })
})
