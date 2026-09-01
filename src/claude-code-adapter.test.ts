import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type {
  AcpServerRequestHandler,
  AcpEvent,
  AcpPromptEndEvent,
  AcpSessionUpdateEvent,
  AcpClientOptions,
  JsonObject,
  JsonValue,
  NewSessionOptions,
  RpcRequest,
  InitializeResult,
} from './acp/acp-client.js'
import {
  ClaudeCodeAdapter,
  ClaudeCodeAdapterCancelledError,
  type ClaudeCodeAdapterClient,
} from './claude-code-adapter.js'

class FakeClaudeCodeClient implements ClaudeCodeAdapterClient {
  readonly calls: Array<{ method: string; params?: unknown }> = []
  readonly events: Array<{ type: 'delta' | 'done'; value: string }> = []
  serverRequestHandler: AcpServerRequestHandler | undefined
  private promptCount = 0
  private cancelResolver: (() => void) | undefined
  private waitForCancel = false
  private permissionRequest: RpcRequest | undefined

  initialize(): Promise<InitializeResult> {
    this.calls.push({ method: 'initialize' })
    return Promise.resolve({ protocolVersion: 1 })
  }

  newSession(cwd: string, options: NewSessionOptions = {}): Promise<{ sessionId: string }> {
    this.calls.push({ method: 'session/new', params: { cwd, mcpServers: options.mcpServers ?? [], ...options } })
    return Promise.resolve({ sessionId: 'fake-claude-code-session' })
  }

  loadSession(cwd: string, sessionId: string): Promise<JsonObject> {
    this.calls.push({ method: 'session/load', params: { cwd, sessionId } })
    return Promise.resolve({})
  }

  resumeSession(cwd: string, sessionId: string): Promise<JsonObject> {
    this.calls.push({ method: 'session/resume', params: { cwd, sessionId } })
    return Promise.resolve({})
  }

  request<T extends JsonValue = JsonValue>(method: string, params?: JsonValue, _timeoutMs?: number): Promise<T> {
    this.calls.push({ method, params })
    return Promise.resolve({} as T)
  }

  cancel(sessionId: string): void {
    this.calls.push({ method: 'session/cancel', params: { sessionId } })
    this.cancelResolver?.()
  }

  async *promptStream(
    sessionId: string,
    input: string | readonly { type: string }[],
    _options?: { onUpdate?: (update: never) => void },
  ): AsyncIterable<AcpEvent> {
    this.calls.push({ method: 'session/prompt', params: { sessionId, input } })
    this.promptCount += 1
    const update: AcpSessionUpdateEvent = {
      type: 'session_update',
      update: {
        wireMethod: 'session/update',
        sessionId,
        updateType: 'agent_message_chunk',
        text: this.promptCount === 1 ? 'OK' : ' SEGUNDO',
        raw: { jsonrpc: '2.0', method: 'session/update', params: {} },
      },
    }
    this.events.push({ type: 'delta', value: update.update.text ?? '' })
    yield update
    if (this.permissionRequest && this.serverRequestHandler) {
      await this.serverRequestHandler(this.permissionRequest)
      this.permissionRequest = undefined
    }
    if (this.waitForCancel) {
      await new Promise<void>(resolve => { this.cancelResolver = resolve })
      this.cancelResolver = undefined
    }
    const end: AcpPromptEndEvent = {
      type: 'prompt_end',
      sessionId,
      promptField: 'prompt',
      stopReason: this.waitForCancel ? 'cancelled' : 'end_turn',
      response: { stopReason: this.waitForCancel ? 'cancelled' : 'end_turn' },
    }
    this.events.push({ type: 'done', value: end.stopReason })
    yield end
  }

  close(): Promise<{ code: number | null; signal: string | null; escalation: 'eof' }> {
    this.calls.push({ method: 'close' })
    return Promise.resolve({ code: 0, signal: null, escalation: 'eof' })
  }

  enableCancellation(): void {
    this.waitForCancel = true
  }

  queuePermission(request: RpcRequest): void {
    this.permissionRequest = request
  }
}

function makeAdapter(client: FakeClaudeCodeClient, options: Partial<ConstructorParameters<typeof ClaudeCodeAdapter>[0]> = {}) {
  return new ClaudeCodeAdapter({
    cwd: '/tmp/claude-code-adapter-test',
    model: 'haiku',
    effort: 'low',
    systemPrompt: 'Use somente o contexto da tarefa.',
    clientFactory: (clientOptions: AcpClientOptions) => {
      client.serverRequestHandler = clientOptions.onServerRequest
      return client
    },
    ...options,
  })
}

describe('ClaudeCodeAdapter', () => {
  test('initializes, configures model/effort, streams and reuses one session', async () => {
    const client = new FakeClaudeCodeClient()
    const adapter = makeAdapter(client)
    const streamed: string[] = []

    const first = await adapter.run({
      prompt: 'responda OK',
      onEvent: event => {
        if (event.type === 'claude_delta') streamed.push(event.delta)
      },
    })
    const second = await adapter.run({ prompt: 'responda a segunda mensagem' })

    assert.equal(first.sessionId, 'fake-claude-code-session')
    assert.equal(first.text, 'OK')
    assert.equal(first.stopReason, 'end_turn')
    assert.equal(second.sessionId, first.sessionId)
    assert.equal(second.text, ' SEGUNDO')
    assert.deepEqual(streamed, ['OK'])
    assert.deepEqual(
      client.calls.map(call => call.method),
      ['initialize', 'session/new', 'session/set_config_option', 'session/set_config_option', 'session/prompt', 'session/resume', 'session/prompt'],
    )
    assert.deepEqual(client.calls[2]?.params, {
      sessionId: first.sessionId,
      configId: 'model',
      value: 'haiku',
    })
    assert.deepEqual(client.calls[3]?.params, {
      sessionId: first.sessionId,
      configId: 'effort',
      value: 'low',
    })
    assert.deepEqual(client.calls[1]?.params, {
      cwd: '/tmp/claude-code-adapter-test',
      mcpServers: [],
      meta: {
        claudeCode: { options: { systemPrompt: 'Use somente o contexto da tarefa.' } },
      },
    })

    await adapter.close()
    assert.equal(client.calls.at(-1)?.method, 'close')
  })

  test('loads a persisted session before the first prompt and never creates another one', async () => {
    const client = new FakeClaudeCodeClient()
    const adapter = makeAdapter(client, { sessionId: 'persisted-session' })

    await adapter.run({ prompt: 'primeiro turno' })
    await adapter.run({ prompt: 'segundo turno' })

    assert.equal(client.calls.filter(call => call.method === 'session/new').length, 0)
    assert.equal(client.calls.filter(call => call.method === 'session/load').length, 1)
    assert.equal(client.calls.filter(call => call.method === 'session/resume').length, 1)
    await adapter.close()
  })

  test('sends session/cancel and reports cancellation from an aborted prompt', async () => {
    const client = new FakeClaudeCodeClient()
    client.enableCancellation()
    const adapter = makeAdapter(client)
    const abort = new AbortController()
    const running = adapter.run({ prompt: 'aguarde', signal: abort.signal })
    await new Promise<void>(resolve => setImmediate(resolve))
    abort.abort()

    await assert.rejects(running, error => error instanceof ClaudeCodeAdapterCancelledError)
    assert.equal(client.calls.some(call => call.method === 'session/cancel'), true)
    await adapter.close()
  })

  test('routes the official permission request through the platform callback and pins runtime mode to default', async () => {
    const client = new FakeClaudeCodeClient()
    const workspace = '/tmp'
    const permissions: string[] = []
    const denied: string[] = []
    const adapter = makeAdapter(client, {
      cwd: workspace,
      permissionMode: 'manual',
      onPermissionRequest: permission => {
        permissions.push(permission.normalized.kind)
        return { decision: 'allow' }
      },
      onPermissionDenied: (_request, reason) => {
        denied.push(reason)
      },
    })

    await adapter.run({ prompt: 'responda OK' })
    assert.ok(client.serverRequestHandler)

    const response = await client.serverRequestHandler!({
      jsonrpc: '2.0',
      id: 'permission-1',
      method: 'session/request_permission',
      params: {
        sessionId: 'fake-claude-code-session',
        toolCall: {
          toolCallId: 'tool-1',
          title: 'Write index.html',
          kind: 'edit',
          rawInput: { file_path: `${workspace}/claude-code-adapter-index.html`, content: '<h1>OK</h1>' },
        },
        options: [
          { kind: 'reject_once', name: 'Deny', optionId: 'reject' },
          { kind: 'allow_once', name: 'Allow Once', optionId: 'allow' },
        ],
      },
    })
    assert.deepEqual(response, { outcome: { outcome: 'selected', optionId: 'allow' } })
    assert.deepEqual(permissions, ['write'])
    assert.deepEqual(denied, [])
    assert.deepEqual(
      client.calls.filter(call => call.method === 'session/set_config_option').at(-1)?.params,
      { sessionId: 'fake-claude-code-session', configId: 'mode', value: 'default' },
    )

    const deniedResponse = await client.serverRequestHandler!({
      jsonrpc: '2.0',
      id: 'permission-2',
      method: 'session/request_permission',
      params: {
        sessionId: 'fake-claude-code-session',
        toolCall: {
          toolCallId: 'tool-2',
          title: 'Bash',
          kind: 'execute',
          rawInput: { command: 'rm -f marker.txt' },
        },
        options: [{ kind: 'reject_once', name: 'Deny', optionId: 'reject' }],
      },
    })
    assert.deepEqual(deniedResponse, { outcome: { outcome: 'selected', optionId: 'reject' } })
    assert.match(denied[0] ?? '', /allowlist/i)
    await adapter.close()
  })

  test('automatic mode only answers safe read/execute requests and still delegates writes', async () => {
    const client = new FakeClaudeCodeClient()
    const callbackKinds: string[] = []
    const adapter = makeAdapter(client, {
      cwd: '/tmp',
      permissionMode: 'auto',
      onPermissionRequest: permission => {
        callbackKinds.push(permission.normalized.kind)
        return 'deny'
      },
    })
    await adapter.start()
    const handler = client.serverRequestHandler
    assert.ok(handler)

    const readResponse = await handler!({
      jsonrpc: '2.0',
      id: 'permission-read',
      method: 'session/request_permission',
      params: {
        sessionId: 'fake-claude-code-session',
        toolCall: {
          title: 'Read README.md',
          kind: 'read',
          rawInput: { file_path: '/tmp' },
        },
        options: [{ kind: 'allow_once', name: 'Allow Once', optionId: 'allow' }],
      },
    })
    assert.deepEqual(readResponse, { outcome: { outcome: 'selected', optionId: 'allow' } })
    assert.deepEqual(callbackKinds, [])

    const writeResponse = await handler!({
      jsonrpc: '2.0',
      id: 'permission-write',
      method: 'session/request_permission',
      params: {
        sessionId: 'fake-claude-code-session',
        toolCall: {
          title: 'Write new.txt',
          kind: 'edit',
          rawInput: { file_path: '/tmp/claude-code-adapter-new.txt', content: 'x' },
        },
        options: [{ kind: 'reject_once', name: 'Deny', optionId: 'reject' }],
      },
    })
    assert.deepEqual(writeResponse, { outcome: { outcome: 'selected', optionId: 'reject' } })
    assert.deepEqual(callbackKinds, ['write'])
    await adapter.close()
  })

  test('aborting a turn settles a pending permission callback and sends session/cancel', async () => {
    const client = new FakeClaudeCodeClient()
    client.queuePermission({
      jsonrpc: '2.0',
      id: 'permission-cancel',
      method: 'session/request_permission',
      params: {
        sessionId: 'fake-claude-code-session',
        toolCall: {
          title: 'Write cancel.txt',
          kind: 'edit',
          rawInput: { file_path: '/tmp/claude-code-adapter-cancel.txt', content: 'x' },
        },
        options: [
          { kind: 'reject_once', name: 'Deny', optionId: 'reject' },
          { kind: 'allow_once', name: 'Allow Once', optionId: 'allow' },
        ],
      },
    })
    const adapter = makeAdapter(client, {
      permissionMode: 'manual',
      onPermissionRequest: (_permission, signal) => new Promise(resolve => {
        signal?.addEventListener('abort', () => {
          resolve({ decision: 'deny', reason: 'turno cancelado' })
        }, { once: true })
      }),
    })
    const abort = new AbortController()
    const running = adapter.run({ prompt: 'aguarde a permissão', signal: abort.signal })
    await new Promise<void>(resolve => setImmediate(resolve))
    abort.abort()

    await assert.rejects(running, error => error instanceof ClaudeCodeAdapterCancelledError)
    assert.equal(client.calls.some(call => call.method === 'session/cancel'), true)
    await adapter.close()
  })
})
