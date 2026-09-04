import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { join } from 'node:path'

import {
  type AcpClientOptions,
  type AcpEvent,
  type AuthenticateResult,
  type InitializeResult,
  type JsonObject,
  type JsonValue,
  type NewSessionResult,
  type PromptContentBlock,
  type RpcRequest,
  type SessionLoadOptions,
  type ShutdownResult,
  AcpRpcError,
} from './acp/acp-client.js'
import {
  AntigravityAdapter,
  AntigravityAuthError,
  AntigravityModelError,
  type AntigravityAdapterClient,
  type AntigravityContentBlock,
  type AntigravityAdapterOptions,
} from './antigravity-adapter.js'
import {
  discoverAntigravity,
  parseAntigravityModels,
  type AntigravityDiscoveryClient,
} from './antigravity-discovery.js'
import type { AntigravityPermissionContext } from './antigravity-permissions.js'
import type { FileAttachment } from './web-protocol.js'

const projectCwd = process.cwd()

type Trace = {
  wire: Array<{ method: string; params?: JsonValue }>
  command?: string
  args?: string[]
  client?: FakeAntigravityClient
}

type FakeScenario = 'normal' | 'permission' | 'permission-inside' | 'terminal' | 'compound-terminal' | 'pending-activity' | 'incomplete-stream' | 'incomplete-stream-once' | 'auth-failure' | 'model-failure'

class FakeAntigravityClient implements AntigravityAdapterClient {
  readonly calls: Trace['wire'] = []
  readonly permissionReplies: JsonValue[] = []
  readonly childPid: number | null = null
  readonly childAlive = false
  private readonly onServerRequest: AcpClientOptions['onServerRequest'] | undefined
  private readonly scenario: FakeScenario
  private readonly cwd: string

  constructor(options: AcpClientOptions, scenario: FakeScenario) {
    this.onServerRequest = options.onServerRequest
    this.scenario = scenario
    this.cwd = options.cwd ?? projectCwd
  }

  async initialize(): Promise<InitializeResult> {
    this.calls.push({ method: 'initialize' })
    return {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true },
      authMethods: [{ id: 'oauth-personal' }],
      agentInfo: { name: 'fake-antigravity', version: 'test' },
    }
  }

  async authenticate(methodId: string): Promise<AuthenticateResult> {
    this.calls.push({ method: 'authenticate', params: { methodId } })
    if (this.scenario === 'auth-failure') {
      throw new AcpRpcError('authenticate', 2, { code: -32001, message: 'oauth login required' })
    }
    return { authenticated: methodId }
  }

  async newSession(cwd: string): Promise<NewSessionResult> {
    this.calls.push({ method: 'session/new', params: { cwd } })
    return { sessionId: 'fake-session-1' }
  }

  async loadSession(cwd: string, sessionId: string, options: SessionLoadOptions = {}): Promise<JsonObject> {
    this.calls.push({ method: 'session/load', params: { cwd, sessionId, ...options } })
    return { loaded: sessionId }
  }

  async resumeSession(cwd: string, sessionId: string, options: SessionLoadOptions = {}): Promise<JsonObject> {
    this.calls.push({ method: 'session/resume', params: { cwd, sessionId, ...options } })
    return { resumed: sessionId }
  }

  async *promptStream(
    sessionId: string,
    input: string | readonly PromptContentBlock[],
  ): AsyncIterable<AcpEvent> {
    this.calls.push({
      method: 'session/prompt',
      params: {
        sessionId,
        prompt: typeof input === 'string' ? input : input as unknown as JsonValue,
      },
    })
    if (this.scenario === 'permission' || this.scenario === 'permission-inside') {
      const path = this.scenario === 'permission'
        ? '/tmp/antigravity-acp-spike/example.txt'
        : join(this.cwd, 'permission-probe.txt')
      const request: RpcRequest = {
        jsonrpc: '2.0',
        id: 900,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: {
            toolCallId: 'tool-1',
            kind: 'edit',
            status: 'pending',
            title: 'Creating example.txt',
            rawInput: JSON.stringify({ command: 'create', path }),
          },
          options: [
            { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'reject-once', name: 'Reject once', kind: 'reject_once' },
          ],
        },
      }
      const reply = await this.onServerRequest?.(request)
      if (reply !== undefined) this.permissionReplies.push(reply)
    }
    if (this.scenario === 'terminal') {
      const request: RpcRequest = {
        jsonrpc: '2.0',
        id: 901,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: {
            toolCallId: 'tool-terminal',
            kind: 'execute',
            title: 'printf TERMINAL_OK',
            rawInput: JSON.stringify({ CommandLine: 'printf TERMINAL_OK', Cwd: this.cwd }),
          },
          options: [
            { optionId: 'allow-terminal', name: 'Allow', kind: 'allow_once' },
            { optionId: 'reject-terminal', name: 'Deny', kind: 'reject_once' },
          ],
        },
      }
      const reply = await this.onServerRequest?.(request)
      if (reply !== undefined) this.permissionReplies.push(reply)
    }
    if (this.scenario === 'compound-terminal') {
      const request: RpcRequest = {
        jsonrpc: '2.0',
        id: 902,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: {
            toolCallId: 'tool-compound-terminal',
            kind: 'execute',
            title: 'npm test && ls -la .',
            rawInput: JSON.stringify({ CommandLine: 'npm test && ls -la .', Cwd: this.cwd }),
          },
          options: [
            { optionId: 'allow-compound', name: 'Allow', kind: 'allow_once' },
            { optionId: 'reject-compound', name: 'Deny', kind: 'reject_once' },
          ],
        },
      }
      const reply = await this.onServerRequest?.(request)
      if (reply !== undefined) this.permissionReplies.push(reply)
    }
    if (this.scenario === 'pending-activity') {
      yield {
        type: 'session_update',
        update: {
          wireMethod: 'session/update',
          sessionId,
          updateType: 'tool_call',
          raw: {
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId,
              update: {
                sessionUpdate: 'tool_call',
                kind: 'edit',
                status: 'pending',
              },
            },
          },
        },
      }
    }
    if (this.scenario === 'incomplete-stream' || (
      this.scenario === 'incomplete-stream-once'
      && this.calls.filter(message => message.method === 'session/prompt').length === 1
    )) {
      yield {
        type: 'session_update',
        update: {
          wireMethod: 'session/update',
          sessionId,
          updateType: 'agent_thought_chunk',
          text: 'validando',
          raw: {
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId,
              update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'validando' } },
            },
          },
        },
      }
      return
    }
    yield {
      type: 'session_update',
      update: {
        wireMethod: 'session/update',
        sessionId,
        updateType: 'agent_message_chunk',
        text: 'Olá, ',
        raw: {
          jsonrpc: '2.0',
          method: 'session/update',
          params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Olá, ' } } },
        },
      },
    }
    yield {
      type: 'session_update',
      update: {
        wireMethod: 'session/update',
        sessionId,
        updateType: 'agent_message_chunk',
        text: 'Antigravity!',
        raw: {
          jsonrpc: '2.0',
          method: 'session/update',
          params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Antigravity!' } } },
        },
      },
    }
    yield {
      type: 'prompt_end',
      sessionId,
      promptField: 'prompt',
      stopReason: 'end_turn',
      response: { stopReason: 'end_turn' },
    }
  }

  async request<T extends JsonValue = JsonValue>(method: string, params?: JsonValue): Promise<T> {
    this.calls.push({ method, ...(params === undefined ? {} : { params }) })
    if (this.scenario === 'model-failure' && method === 'session/set_config_option') {
      throw new AcpRpcError(method, 3, { code: -32602, message: 'unknown model' })
    }
    return {} as T
  }

  cancel(sessionId: string): void {
    this.calls.push({ method: 'session/cancel', params: { sessionId } })
  }

  async close(): Promise<ShutdownResult> {
    this.calls.push({ method: 'close' })
    return { code: 0, signal: null, escalation: 'eof' }
  }
}

function makeAdapter(
  trace: Trace,
  overrides: Partial<Omit<AntigravityAdapterOptions, 'clientFactory' | 'cwd'>> = {},
): AntigravityAdapter {
  trace.command = 'agy_acp_server.par'
  trace.args = ['--uid=']
  const clientFactory = (options: AcpClientOptions): AntigravityAdapterClient => {
    trace.command = options.command
    trace.args = [...(options.args ?? [])]
    const configuredScenario = options.env?.FAKE_ACP_SCENARIO
    const scenario: FakeScenario = configuredScenario === 'permission'
      || configuredScenario === 'permission-inside'
      || configuredScenario === 'terminal'
      || configuredScenario === 'compound-terminal'
      || configuredScenario === 'pending-activity'
      || configuredScenario === 'incomplete-stream'
      || configuredScenario === 'incomplete-stream-once'
      || configuredScenario === 'auth-failure'
      || configuredScenario === 'model-failure'
      ? configuredScenario
      : 'normal'
    const client = new FakeAntigravityClient(options, scenario)
    trace.client = client
    trace.wire = client.calls
    return client
  }
  return new AntigravityAdapter({
    cwd: projectCwd,
    command: 'agy_acp_server.par',
    args: ['--uid='],
    clientFactory,
    ...overrides,
  })
}

describe('AntigravityAdapter', { concurrency: 1 }, () => {
  test('autentica, cria sessão, transmite chunks e finaliza por stopReason', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const events: Array<Record<string, unknown>> = []
    const adapter = makeAdapter(trace)
    try {
      const first = await adapter.run({
        prompt: 'responda OK',
        onEvent: event => events.push(event),
      })

      assert.equal(first.text, 'Olá, Antigravity!')
      assert.equal(first.stopReason, 'end_turn')
      assert.deepEqual(events.filter(event => event.type === 'claude_delta').map(event => event.delta), [
        'Olá, ',
        'Antigravity!',
      ])
      assert.equal(events.at(-1)?.type, 'done')
      assert.equal(events.at(-1)?.stopReason, 'end_turn')
    } finally {
      await adapter.close()
    }

    assert.equal(trace.command, 'agy_acp_server.par')
    assert.deepEqual(trace.args, ['--uid='])
    assert.deepEqual(trace.wire.map(message => message.method), [
      'initialize',
      'authenticate',
      'session/new',
      'session/prompt',
      'close',
    ])
  })

  test('não trata proposta ACP pendente de edição como mutação concluída', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const events: Array<Record<string, unknown>> = []
    const adapter = makeAdapter(trace, { env: { FAKE_ACP_SCENARIO: 'pending-activity' } })
    try {
      await adapter.run({ prompt: 'proposta', onEvent: event => events.push(event) })
    } finally {
      await adapter.close()
    }

    const activity = events.find(event => event.type === 'activity')
    assert.equal(activity?.toolName, 'Antigravity: tool_call')
    assert.equal(activity?.lifecycle, 'started')
  })

  test('não transforma stream ACP sem resposta final em conclusão e informa o último update', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const events: Array<Record<string, unknown>> = []
    const adapter = makeAdapter(trace, { env: { FAKE_ACP_SCENARIO: 'incomplete-stream' } })
    try {
      await assert.rejects(
        adapter.run({ prompt: 'implemente o plano', onEvent: event => events.push(event) }),
        error => error instanceof Error
          && /sem resposta ACP.*stopReason/i.test(error.message)
          && /agent_thought_chunk/i.test(error.message),
      )
    } finally {
      await adapter.close()
    }

    assert.equal(events.some(event => event.type === 'done'), false)
  })

  test('retoma a mesma sessão depois de um prompt sem resposta final', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace, { env: { FAKE_ACP_SCENARIO: 'incomplete-stream-once' } })
    try {
      await assert.rejects(adapter.run({ prompt: 'primeira tentativa' }), /sem resposta ACP.*stopReason/i)
      const recovered = await adapter.run({ prompt: 'recuperação' })
      assert.equal(recovered.sessionId, 'fake-session-1')
    } finally {
      await adapter.close()
    }

    assert.deepEqual(trace.wire.map(message => message.method), [
      'initialize',
      'authenticate',
      'session/new',
      'session/prompt',
      'session/prompt',
      'close',
    ])
  })

  test('resolve o executável pelo manager antes de criar o cliente ACP', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    let requestedAgent = ''
    const adapter = makeAdapter(trace, {
      command: undefined,
      args: undefined,
      agentManager: {
        resolveExecutable: async agentId => {
          requestedAgent = agentId
          return {
            agentId,
            version: '1.0.0',
            platform: 'linux-x86_64',
            command: '/persistent/agy_acp_server.par',
            args: ['--uid='],
            source: 'managed-cache',
          }
        },
      },
    })
    try {
      await adapter.run({ prompt: 'manager' })
    } finally {
      await adapter.close()
    }

    assert.equal(requestedAgent, 'antigravity-acp')
    assert.equal(trace.command, '/persistent/agy_acp_server.par')
    assert.deepEqual(trace.args, ['--uid='])
  })

  test('reutiliza a mesma sessão sem recarregar o ciclo antes do segundo prompt', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace)
    try {
      await adapter.run({ prompt: 'primeiro' })
      await adapter.run({ prompt: 'segundo' })
      assert.equal(adapter.sessionId, 'fake-session-1')
    } finally {
      await adapter.close()
    }

    assert.deepEqual(trace.wire.map(message => message.method), [
      'initialize',
      'authenticate',
      'session/new',
      'session/prompt',
      'session/prompt',
      'close',
    ])
  })

  test('carrega a sessão persistida antes do primeiro prompt', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace, { sessionId: 'persisted-session' })
    try {
      const result = await adapter.run({ prompt: 'retomada' })
      assert.equal(result.sessionId, 'persisted-session')
      const followUp = await adapter.run({ prompt: 'continuação' })
      assert.equal(followUp.sessionId, 'persisted-session')
    } finally {
      await adapter.close()
    }

    assert.deepEqual(trace.wire.map(message => message.method), [
      'initialize',
      'authenticate',
      'session/load',
      'session/prompt',
      'session/prompt',
      'close',
    ])
  })

  test('seleciona o modelo pela configuração ACP oficial da sessão', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace, { model: 'gemini-3.7-flash-medium' })
    try {
      await adapter.run({ prompt: 'modelo' })
    } finally {
      await adapter.close()
    }

    const config = trace.wire.find(message => message.method === 'session/set_config_option')
    assert.deepEqual(config?.params, {
      sessionId: 'fake-session-1',
      configId: 'model',
      value: 'gemini-3.7-flash-medium',
    })
  })

  test('troca o modelo na sessão existente quando o esforço muda', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace, { model: 'gemini-3.7-flash-medium' })
    try {
      await adapter.run({ prompt: 'primeiro turno' })
      await adapter.setModel('gemini-3.7-flash-high')
      await adapter.run({ prompt: 'segundo turno' })
    } finally {
      await adapter.close()
    }

    assert.equal(trace.wire.filter(message => message.method === 'session/new').length, 1)
    assert.deepEqual(
      trace.wire
        .filter(message => message.method === 'session/set_config_option')
        .map(message => (message.params as { value?: string }).value),
      ['gemini-3.7-flash-medium', 'gemini-3.7-flash-high'],
    )
    assert.equal(trace.wire.filter(message => message.method === 'session/prompt').length, 2)
  })

  test('fecha o processo quando a autenticação falha e preserva o erro nomeado', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace, { env: { FAKE_ACP_SCENARIO: 'auth-failure' } })

    await assert.rejects(
      adapter.start(),
      error => error instanceof AntigravityAuthError && error.code === 'unauthenticated',
    )
    assert.deepEqual(trace.wire.map(message => message.method), ['initialize', 'authenticate', 'close'])
    await adapter.close()
  })

  test('nomeia a rejeição do modelo no config option oficial', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace, {
      model: 'modelo-inexistente',
      env: { FAKE_ACP_SCENARIO: 'model-failure' },
    })

    await assert.rejects(
      adapter.run({ prompt: 'teste' }),
      error => error instanceof AntigravityModelError && error.code === 'model',
    )
    await adapter.close()
    assert.deepEqual(trace.wire.map(message => message.method), [
      'initialize',
      'authenticate',
      'session/new',
      'session/set_config_option',
      'close',
    ])
  })

  test('nega pedido de ferramenta explicitamente e registra atividade', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const logs: string[] = []
    const events: Array<Record<string, unknown>> = []
    const adapter = makeAdapter(trace, {
      env: { FAKE_ACP_SCENARIO: 'permission' },
      onLog: message => logs.push(message),
    })
    try {
      const result = await adapter.run({ prompt: 'não edite', onEvent: event => events.push(event) })
      assert.equal(result.stopReason, 'end_turn')
    } finally {
      await adapter.close()
    }

    assert.equal(logs.some(message => message.includes('negada')), true)
    assert.equal(logs.some(message => message.includes('example.txt')), true)
    assert.equal(events.some(event => event.type === 'activity' && String(event.details).includes('Permissão')), true)
    assert.deepEqual(trace.client?.permissionReplies, [{ outcome: { outcome: 'selected', optionId: 'reject-once' } }])
  })

  test('encaminha pedido seguro para a ponte humana e devolve allow_once', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const permissions: AntigravityPermissionContext[] = []
    const adapter = makeAdapter(trace, {
      env: { FAKE_ACP_SCENARIO: 'permission-inside' },
      onPermissionRequest: permission => {
        permissions.push(permission)
        return 'allow'
      },
    })
    try {
      await adapter.run({ prompt: 'crie o arquivo' })
    } finally {
      await adapter.close()
    }

    assert.equal(permissions.length, 1)
    assert.equal(permissions[0]?.normalized.kind, 'write')
    assert.deepEqual(permissions[0]?.normalized.paths, [join(projectCwd, 'permission-probe.txt')])
    assert.equal('content' in (permissions[0]?.details ?? {}), false)
    assert.deepEqual(trace.client?.permissionReplies, [{ outcome: { outcome: 'selected', optionId: 'allow-once' } }])
  })

  test('emite autorização estruturada sem confundi-la com execução', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const events: Array<Record<string, unknown>> = []
    const adapter = makeAdapter(trace, {
      env: { FAKE_ACP_SCENARIO: 'permission-inside' },
      permissionMode: 'auto',
    })
    try {
      await adapter.run({ prompt: 'crie o arquivo', onEvent: event => events.push(event) })
    } finally {
      await adapter.close()
    }

    const permission = events.find(event => event.type === 'permission')
    assert.deepEqual(permission && {
      decision: permission.decision,
      operation: permission.operation,
      paths: permission.paths,
    }, {
      decision: 'allow',
      operation: 'write',
      paths: [join(projectCwd, 'permission-probe.txt')],
    })
    assert.equal(events.some(event => event.type === 'permission' && event.executionStatus === 'pending'), true)
  })

  test('modo automático permite terminal allowlisted sem abrir card', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    let callbackCalled = false
    const adapter = makeAdapter(trace, {
      permissionMode: 'auto',
      env: { FAKE_ACP_SCENARIO: 'terminal' },
      onPermissionRequest: () => {
        callbackCalled = true
        return 'deny'
      },
    })
    try {
      await adapter.run({ prompt: 'verifique o workspace' })
    } finally {
      await adapter.close()
    }

    assert.equal(callbackCalled, false)
    assert.deepEqual(trace.client?.permissionReplies, [{ outcome: { outcome: 'selected', optionId: 'allow-terminal' } }])
  })

  test('modo automático escala sequência segura composta para a ponte humana', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const permissions: AntigravityPermissionContext[] = []
    const events: Array<Record<string, unknown>> = []
    const adapter = makeAdapter(trace, {
      permissionMode: 'auto',
      env: { FAKE_ACP_SCENARIO: 'compound-terminal' },
      onPermissionRequest: permission => {
        permissions.push(permission)
        return 'allow'
      },
    })
    try {
      await adapter.run({ prompt: 'valide o workspace', onEvent: event => events.push(event) })
    } finally {
      await adapter.close()
    }

    assert.equal(permissions.length, 1)
    assert.equal(permissions[0]?.normalized.command, 'npm test && ls -la .')
    assert.equal(permissions[0]?.details.policy, 'automatic-human-review:allowlisted-command-sequence')
    assert.match(String(permissions[0]?.details.reason), /allowlist/i)
    assert.deepEqual(trace.client?.permissionReplies, [{ outcome: { outcome: 'selected', optionId: 'allow-compound' } }])
    assert.equal(events.some(event => event.type === 'permission' && event.executionStatus === 'pending'), true)
  })

  test('modo automático permite escrita segura sem abrir card', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    let callbackCalled = false
    const adapter = makeAdapter(trace, {
      permissionMode: 'auto',
      env: { FAKE_ACP_SCENARIO: 'permission-inside' },
      onPermissionRequest: () => {
        callbackCalled = true
        return 'allow'
      },
    })
    try {
      await adapter.run({ prompt: 'crie o arquivo sem parar' })
    } finally {
      await adapter.close()
    }

    assert.equal(callbackCalled, false)
    assert.deepEqual(trace.client?.permissionReplies, [{ outcome: { outcome: 'selected', optionId: 'allow-once' } }])
  })

  test('converte imagem, texto e PDF em blocos ACP comprovados', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace)
    const attachments: FileAttachment[] = [
      { name: 'image.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' },
      { name: 'notes.txt', mediaType: 'text/plain', data: Buffer.from('texto').toString('base64') },
      { name: 'doc.pdf', mediaType: 'application/pdf', data: Buffer.from('%PDF-1.7').toString('base64') },
    ]
    try {
      await adapter.run({ prompt: 'analise', attachments })
    } finally {
      await adapter.close()
    }

    const prompt = trace.wire.find(message => message.method === 'session/prompt')
    const params = prompt?.params as { prompt?: Array<Record<string, unknown>> } | undefined
    assert.deepEqual(params?.prompt?.map(block => block.type), ['image', 'resource', 'resource', 'text'])
    assert.equal((params?.prompt?.[1]?.resource as Record<string, unknown>)?.text, 'texto')
    assert.equal((params?.prompt?.[2]?.resource as Record<string, unknown>)?.blob, Buffer.from('%PDF-1.7').toString('base64'))
  })

  test('preserva as quatro formas ACP multimodais comprovadas na ordem recebida', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace)
    const blocks: AntigravityContentBlock[] = [
      { type: 'resource_link', name: 'notes.txt', uri: 'file:///tmp/notes.txt', mimeType: 'text/plain' },
      { type: 'resource', resource: { uri: 'file:///tmp/embedded.txt', mimeType: 'text/plain', text: 'texto' } },
      { type: 'resource', resource: { uri: 'file:///tmp/embedded.bin', mimeType: 'application/octet-stream', blob: 'YmluYXJ5' } },
      { type: 'audio', data: 'UklGRg==', mimeType: 'audio/wav' },
    ]
    try {
      await adapter.run({ prompt: 'analise', contentBlocks: blocks })
    } finally {
      await adapter.close()
    }

    const prompt = trace.wire.find(message => message.method === 'session/prompt')
    const params = prompt?.params as { prompt?: Array<Record<string, unknown>> } | undefined
    assert.deepEqual(params?.prompt?.map(block => block.type), ['resource_link', 'resource', 'resource', 'audio', 'text'])
  })

  test('rejeita um bloco ACP não comprovado com erro nomeado', { concurrency: false }, async () => {
    const trace: Trace = { wire: [] }
    const adapter = makeAdapter(trace)
    try {
      await assert.rejects(
        adapter.run({
          prompt: 'analise',
          contentBlocks: [{ type: 'video', data: 'AAAA' } as unknown as AntigravityContentBlock],
        }),
        /Formato de bloco ACP não suportado/i,
      )
    } finally {
      await adapter.close()
    }
  })

  test('parseia os modelos observados em session/new e remove duplicados', { concurrency: false }, () => {
    assert.deepEqual(parseAntigravityModels({
      models: {
        availableModels: [
          { modelId: 'gemini-3.7-flash-high', name: 'Gemini 3.7 Flash (High)' },
          { modelId: 'gemini-3.7-flash-medium', name: 'Gemini 3.7 Flash (Medium)' },
        ],
      },
      configOptions: [{
        id: 'model',
        options: [{ value: 'gemini-3.7-flash-high', name: 'duplicate' }],
      }],
    }), [
      { id: 'gemini-3.7-flash-high', displayName: 'Gemini 3.7 Flash (High)' },
      { id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash (Medium)' },
    ])
  })

  test('preserva modelos ACP futuros sem filtrar por nome ou provider', { concurrency: false }, () => {
    assert.deepEqual(parseAntigravityModels({
      models: {
        availableModels: [
          { modelId: 'claude-runtime-model', name: 'Claude Runtime Model', description: 'claude-runtime-model' },
          { modelId: 'gpt-oss-runtime-model', name: 'GPT-OSS Runtime Model', description: 'gpt-oss-runtime-model' },
        ],
      },
      configOptions: [{
        id: 'model',
        options: [
          { value: 'claude-runtime-model', name: 'Claude Runtime Model', description: 'duplicate' },
          { value: 'gpt-oss-runtime-model', name: 'GPT-OSS Runtime Model', description: 'duplicate' },
        ],
      }],
    }), [
      { id: 'claude-runtime-model', displayName: 'Claude Runtime Model' },
      { id: 'gpt-oss-runtime-model', displayName: 'GPT-OSS Runtime Model' },
    ])
  })

  test('faz discovery pelo initialize/authenticate/session/new oficiais', { concurrency: false }, async () => {
    const calls: string[] = []
    let resolvedCommand = ''
    let resolvedArgs: readonly string[] = []
    const client: AntigravityDiscoveryClient = {
      initialize: async () => {
        calls.push('initialize')
        return {
          protocolVersion: 1,
          authMethods: [{ id: 'oauth-personal' }],
          agentInfo: { version: 'test' },
        }
      },
      authenticate: async methodId => {
        calls.push(`authenticate:${methodId}`)
        return { authenticated: methodId }
      },
      newSession: async cwd => {
        calls.push(`session/new:${cwd}`)
        return { sessionId: 'fake-session-1' }
      },
      close: async () => {
        calls.push('close')
        return { code: 0, signal: null, escalation: 'eof' }
      },
    }
    const result = await discoverAntigravity({
      cwd: projectCwd,
      agentManager: {
        resolveExecutable: async agentId => ({
          agentId,
          version: '1.0.0',
          platform: 'linux-x86_64',
          command: '/persistent/agy_acp_server.par',
          args: ['--uid='],
          source: 'managed-cache',
        }),
      },
      createClient: options => {
        resolvedCommand = options.command
        resolvedArgs = options.args ?? []
        return client
      },
    })

    assert.equal(result.status, 'available')
    assert.equal(result.authenticated, true)
    assert.deepEqual(result.models, [])
    assert.equal(resolvedCommand, '/persistent/agy_acp_server.par')
    assert.deepEqual(resolvedArgs, ['--uid='])
    assert.deepEqual(calls, [
      'initialize',
      'authenticate:oauth-personal',
      `session/new:${projectCwd}`,
      'close',
    ])
  })
})
