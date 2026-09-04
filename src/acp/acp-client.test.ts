import assert from 'node:assert/strict'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { PassThrough } from 'node:stream'

import {
  AcpClient,
  activeAcpChildCount,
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

  test('rastreia o filho no registro e o remove quando o processo fecha', async () => {
    const trace: Trace = { wire: [] }
    const baseline = activeAcpChildCount()
    const client = makeClient(trace)
    await client.initialize()
    assert.equal(activeAcpChildCount(), baseline + 1, 'o filho recém-spawnado deve estar registrado')
    await client.close()
    assert.equal(activeAcpChildCount(), baseline, 'o fechamento deve remover o filho do registro')
  })

  test('process.exit do pai encerra o filho ACP via hook de saída', async () => {
    // Processo pai descartável: cria o client, inicializa e sai com
    // process.exit sem fechar o client. O hook `process.on('exit')` do
    // acp-client deve SIGKILLar o filho — zero sobreviventes.
    const clientScript = `
      import { AcpClient } from ${JSON.stringify(agentManagerAwareClientUrl())};
      const client = new AcpClient({
        command: process.execPath,
        args: [${JSON.stringify(fakeAgentPath)}],
        requestTimeoutMs: 2000,
        shutdownTimeoutMs: 250,
        killTimeoutMs: 250,
      });
      await client.initialize();
      process.exit(0);
    `
    const { writeFileSync, mkdtempSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = mkdtempSync(join(tmpdir(), 'acp-exit-hook-'))
    const scriptPath = join(dir, 'parent.mjs')
    writeFileSync(scriptPath, clientScript)
    const result = await new Promise<{ code: number | null }>((resolve, reject) => {
      const child = spawn(process.execPath, [scriptPath], { stdio: 'ignore' })
      child.on('close', code => resolve({ code }))
      child.on('error', reject)
    })
    assert.equal(result.code, 0)
    // O filho do processo pai já morto deve ter sido encerrado: nenhum
    // fake-agent sobrevive com o marcador do diretório temporário único.
    await new Promise(resolve => setTimeout(resolve, 300))
    const { execFileSync } = await import('node:child_process')
    let survivors = ''
    try {
      survivors = execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' })
    } catch {
      survivors = ''
    }
    const fakeAgentSurvivors = survivors
      .split('\n')
      .filter(line => line.includes(fakeAgentPath) && !line.includes('ps -eo'))
    assert.equal(fakeAgentSurvivors.length, 0, fakeAgentSurvivors.join('\n'))
  })

  test('turno longo: wait threshold nao falha o turno e a response tardia com o mesmo requestId resolve (A/E)', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, {
      requestTimeoutMs: 400,
      env: {
        FAKE_ACP_SCENARIO: 'late-response',
        FAKE_ACP_LATE_UPDATE_MS: '300',
        FAKE_ACP_LATE_RESPONSE_MS: '1500',
      },
    })
    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const waitExpired: number[] = []
      const result = await client.prompt(session.sessionId, 'turno longo', {
        timeoutMs: 400,
        lifecycle: {
          initialWaitMs: 400,
          inactivityTimeoutMs: 800,
          cancelGraceMs: 300,
          maxTotalMs: 10_000,
          onWaitExpired: ({ afterMs }) => waitExpired.push(afterMs),
        },
      })
      assert.equal(result.stopReason, 'end_turn')
      assert.equal(waitExpired.length, 1)
      assert.ok(waitExpired[0]! >= 400, 'onWaitExpired disparou apos o threshold inicial')
      assert.ok(result.updates.length >= 2, 'updates tardios foram entregues durante o estado WAIT_EXPIRED_RUNTIME_ACTIVE')
      const kinds = client.diagnostics.map(diagnostic => diagnostic.kind)
      assert.equal(kinds.includes('unmatched-response'), false, 'zero unmatched/orphan')
      assert.equal(kinds.includes('late-prompt-response'), true, 'LATE_PROMPT_RESPONSE registrado como telemetria')
      const late = client.diagnostics.find(diagnostic => diagnostic.kind === 'late-prompt-response')
      assert.match(late!.message, /LATE_PROMPT_RESPONSE delayMs=\d+ stopReason=end_turn/)
    })
  })

  test('tool_call in_progress com update completed posterior nunca rejeita por stall (B)', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, {
      requestTimeoutMs: 400,
      env: {
        FAKE_ACP_SCENARIO: 'late-response',
        FAKE_ACP_LATE_UPDATE_MS: '300',
        FAKE_ACP_LATE_RESPONSE_MS: '1200',
      },
    })
    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const updates: string[] = []
      const result = await client.prompt(session.sessionId, 'tool longa', {
        timeoutMs: 400,
        lifecycle: { initialWaitMs: 400, inactivityTimeoutMs: 800, cancelGraceMs: 300, maxTotalMs: 10_000 },
        onUpdate: update => updates.push(update.updateType),
      })
      assert.equal(result.stopReason, 'end_turn')
      assert.equal(updates.includes('tool_call_update'), true, 'completed tardio recebido')
      assert.equal(client.diagnostics.some(diagnostic => diagnostic.kind === 'unmatched-response'), false)
    })
  })

  test('runtime trava: inatividade dispara session/cancel e a resposta cancelled encerra o turno (C)', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, {
      requestTimeoutMs: 300,
      env: { FAKE_ACP_SCENARIO: 'stall-cancel-ok' },
    })
    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      const result = await client.prompt(session.sessionId, 'stall', {
        timeoutMs: 300,
        lifecycle: { initialWaitMs: 300, inactivityTimeoutMs: 400, cancelGraceMs: 800, maxTotalMs: 10_000 },
      })
      assert.equal(result.stopReason, 'cancelled')
      const cancelSent = trace.wire.some(message => 'method' in message && message.method === 'session/cancel')
      assert.equal(cancelSent, true)
      assert.equal(client.diagnostics.some(diagnostic => diagnostic.kind === 'unmatched-response'), false)
    })
  })

  test('runtime ignora cancel: somente apos o cancel grace expira ACP_TURN_INCOMPLETE (D)', async () => {
    const trace: Trace = { wire: [] }
    const client = makeClient(trace, {
      requestTimeoutMs: 300,
      env: { FAKE_ACP_SCENARIO: 'stall-ignore-cancel' },
    })
    await closeAfter(client, async () => {
      await client.initialize()
      const session = await client.newSession(projectCwd)
      await assert.rejects(
        client.prompt(session.sessionId, 'stall', {
          timeoutMs: 300,
          lifecycle: { initialWaitMs: 300, inactivityTimeoutMs: 400, cancelGraceMs: 400, maxTotalMs: 10_000 },
        }),
        (error: unknown) => {
          assert.match((error as Error).message, /ACP_TURN_INCOMPLETE \(ACP_INACTIVITY_CANCEL_GRACE_EXCEEDED\)/)
          const cancelSent = trace.wire.some(message => 'method' in message && message.method === 'session/cancel')
          assert.equal(cancelSent, true, 'session/cancel foi enviado antes de declarar falha')
          return true
        },
      )
    })
  })
})

function agentManagerAwareClientUrl(): string {
  // O teste roda de .test-dist; resolve o acp-client.js compilado ao lado.
  return new URL('./acp-client.js', import.meta.url).href
}
