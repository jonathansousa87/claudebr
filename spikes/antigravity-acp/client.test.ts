import { strict as assert } from 'node:assert'
import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import {
  AcpClient,
  AcpRpcError,
  AcpServerRequestError,
  AcpTransportError,
  assessPermissionPaths,
  normalizePermissionRequest,
  type AcpClientOptions,
  type JsonObject,
  type PromptContentBlock,
  type RpcMessage,
} from './client.js'

const fakeAgentPath = resolve(process.cwd(), 'spikes/antigravity-acp/fake-agent.mjs')
const projectCwd = '/tmp/antigravity-acp-spike'

function fixture(env: Record<string, string> = {}, options: Partial<AcpClientOptions> = {}) {
  const notifications: unknown[] = []
  const outgoing: RpcMessage[] = []
  const childEnv = { ...process.env, ...env }
  delete childEnv.NODE_TEST_CONTEXT
  const client = new AcpClient({
    command: process.execPath,
    args: [fakeAgentPath],
    cwd: projectCwd,
    env: childEnv,
    requestTimeoutMs: 500,
    shutdownTimeoutMs: 100,
    killTimeoutMs: 100,
    onNotification: message => notifications.push(message),
    onWireMessage: message => outgoing.push(message),
    ...options,
  })
  return { client, notifications, outgoing }
}

async function withClosedClient<T>(client: AcpClient, action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } finally {
    await client.close()
  }
}

test('completes initialize, session/new, session/prompt and EOF shutdown', async () => {
  const { client } = fixture()

  await withClosedClient(client, async () => {
    const initialize = await client.initialize()
    const session = await client.newSession(projectCwd)
    const prompt = await client.prompt(session.sessionId, 'teste')

    assert.equal(initialize.protocolVersion, 1)
    assert.equal(session.sessionId, 'fake-session-1')
    assert.deepEqual(prompt.chunks, ['Olá, ', 'Antigravity!'])
    assert.equal(prompt.text, 'Olá, Antigravity!')
    assert.equal(prompt.stopReason, 'end_turn')
    assert.equal(prompt.promptField, 'prompt')
    assert.equal(client.metrics.streamChunkCount, 2)
    assert.equal(client.metrics.responseCharacters, 17)
    assert.ok((client.metrics.ttfbMs ?? -1) >= 0)
    assert.ok((client.metrics.promptDurationMs ?? -1) >= 0)
  })

  assert.equal(client.metrics.exitCode, 0)
  assert.equal(client.metrics.exitSignal, null)
  assert.equal(client.metrics.shutdownEscalation, 'eof')
})

test('sends the advertised authentication method id without client-side credentials', async () => {
  const { client, outgoing } = fixture()

  await withClosedClient(client, async () => {
    await client.start()
    const result = await client.authenticate('oauth-personal')

    assert.deepEqual(result, { authenticated: 'oauth-personal' })
  })

  const authentication = outgoing.find(message => 'method' in message && message.method === 'authenticate')
  assert.deepEqual((authentication as { params?: unknown } | undefined)?.params, { methodId: 'oauth-personal' })
  assert.doesNotMatch(JSON.stringify(outgoing), /authorization|cookie|password|secret|token/i)
})

test('normalizes the session/notification streaming variant and usage updates', async () => {
  const { client } = fixture({ FAKE_ACP_STREAM_METHOD: 'session/notification' })
  const updateTypes: string[] = []

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    const prompt = await client.prompt(session.sessionId, 'teste', {
      onUpdate: update => updateTypes.push(update.updateType),
    })

    assert.deepEqual(prompt.chunks, ['Olá, ', 'Antigravity!'])
    assert.equal(prompt.stopReason, 'end_turn')
    assert.equal(prompt.updates[0]?.wireMethod, 'session/notification')
    assert.deepEqual(updateTypes, ['AgentMessageChunk', 'AgentMessageChunk', 'usage_update', 'TurnEnd'])
    const usage = client.metrics.turns[0]?.usage
    assert.equal(typeof usage === 'object' && usage !== null && 'inputTokens' in usage, true)
  })
})

test('falls back from the ACP prompt field to content only on invalid params', async () => {
  const { client, outgoing } = fixture({ FAKE_ACP_PROMPT_FIELD: 'content' })

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    const prompt = await client.prompt(session.sessionId, 'teste')

    assert.equal(prompt.promptField, 'content')
    assert.equal(prompt.text, 'Olá, Antigravity!')
    const prompts = outgoing.filter(message => 'method' in message && message.method === 'session/prompt')
    assert.equal(prompts.length, 2)
    const firstParams = (prompts[0] as { params?: Record<string, unknown> }).params
    const secondParams = (prompts[1] as { params?: Record<string, unknown> }).params
    assert.equal(firstParams !== undefined && 'prompt' in firstParams, true)
    assert.equal(secondParams !== undefined && 'content' in secondParams, true)
  })
})

test('correlates out-of-order responses while dispatching notifications', async () => {
  const { client, notifications } = fixture({ FAKE_ACP_SCENARIO: 'correlation' })

  await withClosedClient(client, async () => {
    await client.start()
    const first = client.request<JsonObject>('test/one', { value: 1 })
    const second = client.request<JsonObject>('test/two', { value: 2 })

    assert.deepEqual(await first, { reply: 'one' })
    assert.deepEqual(await second, { reply: 'two' })
    assert.ok(notifications.some(message => (message as { method?: string }).method === 'test/notice'))
  })
})

test('denies a permission request without auto-approving the tool', async () => {
  const { client, outgoing } = fixture({ FAKE_ACP_SCENARIO: 'permission' })

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    const prompt = await client.prompt(session.sessionId, 'teste')

    assert.equal(prompt.stopReason, 'end_turn')
    const permissionResponse = outgoing.find(message => 'id' in message && message.id === 900 && 'result' in message)
    assert.deepEqual((permissionResponse as { result?: unknown } | undefined)?.result, {
      outcome: { outcome: 'selected', optionId: 'reject-once' },
    })
  })
})

test('passes normalized permission context only after workspace validation', async () => {
  const contexts: Array<{ kind: string; command: unknown; paths: string[] }> = []
  const { client } = fixture(
    { FAKE_ACP_SCENARIO: 'permission' },
    {
      permissionWorkspaceRoot: projectCwd,
      onPermissionRequest: request => {
        contexts.push({ kind: request.kind, command: request.command, paths: request.paths })
      },
    },
  )

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    await client.prompt(session.sessionId, 'teste')
  })

  assert.deepEqual(contexts, [{
    kind: 'write',
    command: 'create',
    paths: ['/tmp/antigravity-acp-spike/example.txt'],
  }])
})

test('observes a denied permission request without passing it to the approval callback', async () => {
  const observations: Array<{ allowed: boolean; reason?: string; paths: string[] }> = []
  let approvalCallbackCalled = false
  const { client } = fixture(
    {
      FAKE_ACP_SCENARIO: 'permission',
      FAKE_ACP_PERMISSION_PATH: '/tmp/antigravity-acp-outside/blocked.txt',
    },
    {
      permissionWorkspaceRoot: projectCwd,
      onPermissionRequestObserved: (request, assessment) => {
        observations.push({
          allowed: assessment?.allowed === true,
          ...(assessment?.reason ? { reason: assessment.reason } : {}),
          paths: request.paths,
        })
      },
      onPermissionRequest: () => { approvalCallbackCalled = true },
    },
  )

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    await client.prompt(session.sessionId, 'teste')
  })

  assert.deepEqual(observations, [{
    allowed: false,
    reason: 'permission path is outside the workspace',
    paths: ['/tmp/antigravity-acp-outside/blocked.txt'],
  }])
  assert.equal(approvalCallbackCalled, false)
})

test('answers an unsupported server request with a JSON-RPC error', async () => {
  const { client, outgoing } = fixture({ FAKE_ACP_SCENARIO: 'unsupported-request' })

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    const prompt = await client.prompt(session.sessionId, 'teste')

    assert.equal(prompt.stopReason, 'end_turn')
    const errorResponse = outgoing.find(message => 'id' in message && message.id === 901 && 'error' in message)
    assert.equal((errorResponse as { error?: { code?: number } } | undefined)?.error?.code, -32601)
  })
})

test('records invalid JSON and preserves a later valid response', async () => {
  const { client } = fixture({ FAKE_ACP_SCENARIO: 'invalid-json' })

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    const prompt = await client.prompt(session.sessionId, 'teste')

    assert.equal(prompt.stopReason, 'end_turn')
    assert.ok(client.diagnostics.some(entry => entry.kind === 'invalid-json'))
  })
})

test('surfaces JSON-RPC errors and distinguishes request timeout from process exit', async () => {
  const errorFixture = fixture({ FAKE_ACP_SCENARIO: 'error' })
  await withClosedClient(errorFixture.client, async () => {
    await errorFixture.client.initialize()
    const session = await errorFixture.client.newSession(projectCwd)
    await assert.rejects(
      errorFixture.client.prompt(session.sessionId, 'teste'),
      (error: unknown) => error instanceof AcpRpcError && error.code === -32001,
    )
  })

  const timeoutFixture = fixture({ FAKE_ACP_SCENARIO: 'timeout' }, { requestTimeoutMs: 40 })
  await withClosedClient(timeoutFixture.client, async () => {
    await timeoutFixture.client.start()
    await assert.rejects(
      timeoutFixture.client.request('test/timeout'),
      (error: unknown) => error instanceof AcpTransportError && error.reason === 'timeout',
    )
    assert.equal(timeoutFixture.client.metrics.exitCode, null)
  })
})

test('captures non-zero process exit separately from the logical protocol result', async () => {
  const { client } = fixture({ FAKE_ACP_SCENARIO: 'exit-nonzero' })

  await client.start()
  const startedAt = Date.now()
  while (client.metrics.exitCode === null && Date.now() - startedAt < 500) {
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.equal(client.metrics.exitCode, 7)
  assert.equal(client.metrics.exitSignal, null)
  await client.close()
})

test('uses SIGTERM only after EOF timeout', async () => {
  const { client } = fixture(
    { FAKE_ACP_HANG_ON_CLOSE: '1' },
    { shutdownTimeoutMs: 10, killTimeoutMs: 100 },
  )

  await client.start()
  const shutdown = await client.close()

  assert.equal(shutdown.escalation, 'sigterm')
  assert.equal(shutdown.signal, 'SIGTERM')
  assert.equal(client.metrics.shutdownEscalation, 'sigterm')
})

test('sends initialized only when the agent explicitly requires it', async () => {
  const { client } = fixture({ FAKE_ACP_REQUIRE_INITIALIZED: '1' })

  await withClosedClient(client, async () => {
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

test('cancels a pending permission request without authorizing it', async () => {
  let permissionSeen = false
  const { client } = fixture(
    { FAKE_ACP_SCENARIO: 'permission' },
    {
      onServerRequest: request => {
        if (request.method !== 'session/request_permission') return { ignored: true }
        permissionSeen = true
        return new Promise<JsonObject>(() => undefined)
      },
    },
  )

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    const prompt = client.prompt(session.sessionId, 'teste')
    const startedAt = Date.now()
    while (!permissionSeen && Date.now() - startedAt < 500) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    assert.equal(permissionSeen, true)
    client.cancel(session.sessionId)
    const result = await prompt
    assert.equal(result.stopReason, 'cancelled')
  })
})

test('preserves ordered ACP image and text blocks in session/prompt', async () => {
  const { client, outgoing } = fixture()
  const content: PromptContentBlock[] = [
    { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
    { type: 'text', text: 'descreva esta imagem' },
  ]

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    await client.prompt(session.sessionId, content)
  })

  const prompt = outgoing.find(message => 'method' in message && message.method === 'session/prompt')
  const params = (prompt as { params?: { prompt?: unknown } } | undefined)?.params
  assert.deepEqual(params?.prompt, content)
})

test('keeps model/configuration probing explicit and never sends credential-shaped fields', async () => {
  const { client, outgoing } = fixture()

  await withClosedClient(client, async () => {
    await client.start()
    assert.deepEqual(await client.request<JsonObject>('test/model', { model: 'gemini-test-model' }), {
      selected: 'gemini-test-model',
    })
    assert.deepEqual(await client.request<JsonObject>('session/set_config_option', {
      sessionId: 'fake-session-1',
      configId: 'model',
      value: 'gemini-test-model',
    }), {
      configOptions: [{ id: 'model', value: 'gemini-test-model' }],
    })
  })

  const wire = JSON.stringify(outgoing)
  assert.doesNotMatch(wire, /authorization|cookie|password|secret|token/i)
})

test('supports the official session load/list/resume and client fs/terminal request shapes', async () => {
  const { client, outgoing } = fixture()

  await withClosedClient(client, async () => {
    await client.start()
    assert.deepEqual(await client.listSessions(projectCwd), {
      sessions: [{ sessionId: 'fake-session-1', cwd: projectCwd }],
    })
    assert.deepEqual(await client.loadSession(projectCwd, 'fake-session-1', {
      additionalDirectories: [`${projectCwd}/extra`],
    }), { loaded: 'fake-session-1' })
    assert.deepEqual(await client.resumeSession(projectCwd, 'fake-session-1'), { resumed: 'fake-session-1' })
    assert.deepEqual(await client.readTextFile('fake-session-1', `${projectCwd}/README.md`, { line: 1, limit: 2 }), {
      content: 'fake file content',
    })
    assert.deepEqual(await client.writeTextFile('fake-session-1', `${projectCwd}/probe.txt`, 'PROBE'), {})
    assert.deepEqual(await client.createTerminal('fake-session-1', 'printf', {
      args: ['TERMINAL_PROBE'],
      cwd: projectCwd,
      outputByteLimit: 100,
    }), { terminalId: 'fake-terminal-1' })
    assert.deepEqual(await client.terminalOutput('fake-session-1', 'fake-terminal-1'), {
      output: 'FAKE_OUTPUT',
      truncated: false,
      exitStatus: { exitCode: 0, signal: null },
    })
    assert.deepEqual(await client.terminalWaitForExit('fake-session-1', 'fake-terminal-1'), { exitCode: 0, signal: null })
    assert.deepEqual(await client.terminalKill('fake-session-1', 'fake-terminal-1'), {})
    assert.deepEqual(await client.terminalRelease('fake-session-1', 'fake-terminal-1'), {})
  })

  const methods = outgoing.filter(message => 'method' in message).map(message => message.method)
  assert.deepEqual(methods, [
    'session/list',
    'session/load',
    'session/resume',
    'fs/read_text_file',
    'fs/write_text_file',
    'terminal/create',
    'terminal/output',
    'terminal/wait_for_exit',
    'terminal/kill',
    'terminal/release',
  ])
})

test('allows an isolated capability profile without changing the default minimal handshake', async () => {
  const { client, outgoing } = fixture({}, {
    clientCapabilities: {
      fs: { readTextFile: true, writeTextFile: true },
      terminal: true,
      auth: { terminal: false },
    },
  })

  await withClosedClient(client, async () => { await client.initialize() })

  const initialize = outgoing.find(message => 'method' in message && message.method === 'initialize')
  assert.deepEqual((initialize as { params?: { clientCapabilities?: unknown } } | undefined)?.params?.clientCapabilities, {
    fs: { readTextFile: true, writeTextFile: true },
    terminal: true,
    auth: { terminal: false },
  })
})

test('returns a controlled JSON-RPC error when an isolated server-request policy denies a request', async () => {
  const { client, outgoing } = fixture(
    { FAKE_ACP_SCENARIO: 'unsupported-request' },
    { onServerRequest: () => { throw new AcpServerRequestError(-32000, 'denied by isolated policy') } },
  )

  await withClosedClient(client, async () => {
    await client.initialize()
    const session = await client.newSession(projectCwd)
    const prompt = await client.prompt(session.sessionId, 'teste')
    assert.equal(prompt.stopReason, 'end_turn')
  })

  const response = outgoing.find(message => 'id' in message && message.id === 901 && 'error' in message)
  assert.deepEqual((response as { error?: unknown } | undefined)?.error, {
    code: -32000,
    message: 'denied by isolated policy',
  })
})

test('normalizes serialized rawInput, nested paths and command without exposing a policy decision', () => {
  const normalized = normalizePermissionRequest({
    toolCall: {
      kind: 'edit',
      title: 'Creating index.html',
      rawInput: JSON.stringify({
        command: 'create',
        path: '/tmp/antigravity-acp-spike/index.html',
        _meta: { trustOptions: { patterns: ['/tmp/antigravity-acp-spike'] } },
      }),
    },
  })

  assert.equal(normalized.kind, 'write')
  assert.equal(normalized.command, 'create')
  assert.deepEqual(normalized.paths, [
    '/tmp/antigravity-acp-spike/index.html',
    '/tmp/antigravity-acp-spike',
  ])
  assert.equal(normalized.toolName, 'edit')
  assert.ok(normalized.rawPayload.toolCall)
})

test('normalizes Antigravity edit payload paths from content, locations and TargetFile', () => {
  const normalized = normalizePermissionRequest({
    toolCall: {
      kind: 'edit',
      title: 'Run create_file?',
      content: [{ type: 'diff', newText: 'PERMISSION_PROBE', path: '/tmp/antigravity-acp-spike/permission-probe.txt' }],
      locations: [{ path: '/tmp/antigravity-acp-spike/permission-probe.txt' }],
      rawInput: {
        CodeContent: 'PERMISSION_PROBE',
        TargetFile: '/tmp/antigravity-acp-spike/permission-probe.txt',
      },
    },
  })

  assert.equal(normalized.kind, 'write')
  assert.deepEqual(normalized.paths, ['/tmp/antigravity-acp-spike/permission-probe.txt'])
})

test('normalizes Antigravity terminal command and working directory fields', () => {
  const normalized = normalizePermissionRequest({
    toolCall: {
      kind: 'execute',
      title: 'printf TERMINAL_PROBE',
      rawInput: {
        CommandLine: 'printf TERMINAL_PROBE',
        Cwd: '/tmp/antigravity-acp-spike',
      },
    },
  })

  assert.equal(normalized.kind, 'execute')
  assert.equal(normalized.command, 'printf TERMINAL_PROBE')
  assert.equal(normalized.workingDirectory, '/tmp/antigravity-acp-spike')
})

test('normalizes Antigravity read payload AbsolutePath', () => {
  const normalized = normalizePermissionRequest({
    toolCall: {
      kind: 'read',
      title: 'Running view_file',
      rawInput: { AbsolutePath: '/tmp/antigravity-acp-spike/README.md' },
    },
  })

  assert.equal(normalized.kind, 'read')
  assert.deepEqual(normalized.paths, ['/tmp/antigravity-acp-spike/README.md'])
})

test('keeps invalid serialized rawInput safe and records no invented path', () => {
  const normalized = normalizePermissionRequest({
    toolCall: { kind: 'edit', rawInput: '{not-json' },
  })

  assert.equal(normalized.kind, 'write')
  assert.equal(normalized.command, null)
  assert.deepEqual(normalized.paths, [])
  assert.equal(normalized.workingDirectory, null)
})

test('validates permission paths by canonical workspace containment, including missing leaves and symlinks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'antigravity-acp-workspace-'))
  const outside = await mkdtemp(join(tmpdir(), 'antigravity-acp-outside-'))
  try {
    await mkdir(join(root, 'src'))
    await symlink(outside, join(root, 'escape'))

    const inside = normalizePermissionRequest({
      toolCall: { kind: 'edit', rawInput: JSON.stringify({ path: join(root, 'src', 'new.ts') }) },
    })
    const outsidePath = normalizePermissionRequest({
      toolCall: { kind: 'edit', rawInput: JSON.stringify({ path: join(outside, 'secret.txt') }) },
    })
    const symlinkPath = normalizePermissionRequest({
      toolCall: { kind: 'edit', rawInput: JSON.stringify({ path: join(root, 'escape', 'secret.txt') }) },
    })

    assert.equal((await assessPermissionPaths(inside, root)).allowed, true)
    assert.equal((await assessPermissionPaths(outsidePath, root)).allowed, false)
    assert.match((await assessPermissionPaths(outsidePath, root)).reason ?? '', /workspace/i)
    assert.equal((await assessPermissionPaths(symlinkPath, root)).allowed, false)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})
