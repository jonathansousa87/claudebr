import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  KiroAdapter,
  type KiroAccess,
  type KiroAdapterClient,
  type KiroAdapterOptions,
  type KiroAgentEvent,
  type KiroPermissionRequest,
} from './kiro-adapter.js'
import { PORTUGUESE_RESPONSE_INSTRUCTIONS } from './translator.js'
import type {
  KiroAcpClientOptions,
  KiroEvent,
  KiroInitializeResult,
  KiroJsonObject,
  KiroPrompt,
  KiroRpcRequest,
  KiroNormalizedSessionUpdate,
  KiroSession,
  KiroShutdownResult,
} from './kiro-acp.js'

import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

type PromptCall = {
  sessionId: string
  text: KiroPrompt
}

type PromptScript = (
  call: PromptCall,
  cancelled: Promise<KiroEvent>,
) => AsyncIterable<KiroEvent>

function update(
  updateType: string,
  fields: KiroJsonObject = {},
  text?: string,
): KiroEvent {
  const payload: KiroJsonObject = {
    sessionUpdate: updateType,
    ...fields,
  }
  const normalized: KiroNormalizedSessionUpdate = {
    wireMethod: 'session/update',
    sessionId: 'session-1',
    updateType,
    ...(text === undefined ? {} : { text }),
    raw: {
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'session-1',
        update: payload,
      },
    },
  }
  return { type: 'session_update', update: normalized }
}

function end(stopReason = 'end_turn', response: KiroJsonObject = {}): KiroEvent {
  return {
    type: 'prompt_end',
    sessionId: 'session-1',
    promptField: 'prompt',
    stopReason,
    response,
  }
}

function scripted(...events: KiroEvent[]): PromptScript {
  return async function* () {
    for (const event of events) yield event
  }
}

function permissionRequest(
  toolCall: KiroJsonObject,
  options: KiroJsonObject[] = [
    { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'reject-once', name: 'Reject once', kind: 'reject_once' },
  ],
): KiroRpcRequest {
  return {
    jsonrpc: '2.0',
    id: 901,
    method: 'session/request_permission',
    params: {
      sessionId: 'session-1',
      toolCall,
      options,
    },
  }
}

function trustPermissionRequest(patterns: string[], title = 'Creating permission-probe.html'): KiroRpcRequest {
  return {
    jsonrpc: '2.0',
    id: 'permission-1',
    method: 'session/request_permission',
    params: {
      sessionId: 'session-1',
      toolCall: {
        toolCallId: 'tooluse-1',
        title,
      },
      options: [
        { optionId: 'allow_once', name: 'Yes', kind: 'allow_once' },
        { optionId: 'reject_once', name: 'No', kind: 'reject_once' },
      ],
      _meta: {
        trustOptions: [{ label: 'Specific paths', patterns }],
      },
    },
  }
}

class FakeKiroAcpClient implements KiroAdapterClient {
  initializeCalls = 0
  newSessionCalls: string[] = []
  promptCalls: PromptCall[] = []
  cancelCalls: string[] = []
  closeCalls = 0
  promptStarted: Promise<void>
  private resolvePromptStarted!: () => void
  private scripts: PromptScript[]
  private resolveCancellation: ((event: KiroEvent) => void) | undefined

  constructor(scripts: PromptScript | PromptScript[]) {
    this.scripts = Array.isArray(scripts) ? [...scripts] : [scripts]
    this.promptStarted = new Promise(resolve => {
      this.resolvePromptStarted = resolve
    })
  }

  async initialize(): Promise<KiroInitializeResult> {
    this.initializeCalls += 1
    return { protocolVersion: 1 }
  }

  async newSession(cwd: string): Promise<KiroSession> {
    this.newSessionCalls.push(cwd)
    return { sessionId: 'session-1' }
  }

  promptStream(sessionId: string, text: KiroPrompt): AsyncIterable<KiroEvent> {
    this.promptCalls.push({ sessionId, text })
    this.resolvePromptStarted()
    const cancelled = new Promise<KiroEvent>(resolve => {
      this.resolveCancellation = resolve
    })
    const script = this.scripts.shift() ?? scripted(end())
    return script({ sessionId, text }, cancelled)
  }

  cancel(sessionId: string): void {
    this.cancelCalls.push(sessionId)
    this.resolveCancellation?.(end('cancelled'))
    this.resolveCancellation = undefined
  }

  async close(): Promise<KiroShutdownResult> {
    this.closeCalls += 1
    return { code: 0, signal: null, escalation: 'eof' }
  }
}

function makeAdapter(
  fake: FakeKiroAcpClient,
  options: Pick<KiroAdapterOptions, 'access' | 'model' | 'onLog' | 'onPermissionRequest'> = {},
): { adapter: KiroAdapter; clientOptions: KiroAcpClientOptions | undefined } {
  return makeAdapterAt(fake, process.cwd(), options)
}

function makeAdapterAt(
  fake: FakeKiroAcpClient,
  cwd: string,
  options: Pick<KiroAdapterOptions, 'access' | 'model' | 'onLog' | 'onPermissionRequest'> = {},
): { adapter: KiroAdapter; clientOptions: KiroAcpClientOptions | undefined } {
  let clientOptions: KiroAcpClientOptions | undefined
  const adapter = new KiroAdapter({
    cwd,
    ...options,
    clientFactory: received => {
      clientOptions = received
      return fake
    },
  })
  return { adapter, clientOptions }
}

describe('Kiro adapter', () => {
  test('starts one ACP session, forwards the Portuguese instruction and maps text plus stopReason', async () => {
    const fake = new FakeKiroAcpClient(scripted(
      update('agent_message_chunk', {}, 'Olá, '),
      update('agent_message_chunk', {}, 'Kiro!'),
      update('TurnEnd'),
      end('end_turn'),
    ))
    const { adapter, clientOptions } = makeAdapter(fake, { model: 'claude-haiku-4.5' })
    const events: KiroAgentEvent[] = []

    await adapter.start()
    const result = await adapter.run({ prompt: 'Responda ao teste', onEvent: event => events.push(event) })

    assert.equal(fake.initializeCalls, 1)
    assert.deepEqual(fake.newSessionCalls, [process.cwd()])
    assert.equal(clientOptions?.model, 'claude-haiku-4.5')
    assert.equal(clientOptions?.agentEngine, 'v2')
    assert.equal(fake.promptCalls[0]?.text, `${PORTUGUESE_RESPONSE_INSTRUCTIONS}\n\nResponda ao teste`)
    assert.deepEqual(events, [
      { type: 'claude_delta', delta: 'Olá, ' },
      { type: 'claude_delta', delta: 'Kiro!' },
      { type: 'done', stopReason: 'end_turn' },
    ])
    assert.deepEqual(result, { text: 'Olá, Kiro!', stopReason: 'end_turn' })
  })

  test('forwards image and text attachments as ACP content blocks', async () => {
    const fake = new FakeKiroAcpClient(scripted(
      update('agent_message_chunk', {}, 'Imagem recebida.'),
      end(),
    ))
    const { adapter } = makeAdapter(fake)
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')
    const source = Buffer.from('const answer = 42\n', 'utf8').toString('base64')

    await adapter.run({
      prompt: 'Analise os anexos [Image #1].',
      attachments: [
        { name: 'captura.png', mediaType: 'image/png', data: image },
        { name: 'app.ts', mediaType: 'text/plain', data: source },
      ],
    })

    const content = fake.promptCalls[0]?.text
    assert.ok(Array.isArray(content))
    assert.deepEqual(content, [
      { type: 'image', data: image, mimeType: 'image/png' },
      {
        type: 'text',
        text: `${PORTUGUESE_RESPONSE_INSTRUCTIONS}\n\n` +
          'Imagens anexadas, na ordem dos blocos seguintes: captura.png\n\n' +
          'Arquivo de texto anexado "app.ts":\nconst answer = 42\n\n\n' +
          'Analise os anexos [Image #1].',
      },
    ])
  })

  test('does not silently drop a PDF that ACP Kiro 2.19.0 cannot receive', async () => {
    const fake = new FakeKiroAcpClient(scripted(end()))
    const { adapter } = makeAdapter(fake)

    await assert.rejects(
      adapter.run({
        prompt: 'Analise o documento.',
        attachments: [{ name: 'requisitos.pdf', mediaType: 'application/pdf', data: 'JVBERi0=' }],
      }),
      /não anuncia suporte ACP.*application\/pdf/,
    )
    assert.equal(fake.initializeCalls, 0)
  })

  test('reuses the same session across turns of one participant', async () => {
    const fake = new FakeKiroAcpClient([
      scripted(update('agent_message_chunk', {}, 'primeiro'), end()),
      scripted(update('agent_message_chunk', {}, 'segundo'), end()),
    ])
    const { adapter } = makeAdapter(fake)

    const first = await adapter.run({ prompt: 'primeira pergunta' })
    const second = await adapter.run({ prompt: 'segunda pergunta' })

    assert.equal(first.text, 'primeiro')
    assert.equal(second.text, 'segundo')
    assert.equal(fake.initializeCalls, 1)
    assert.deepEqual(fake.newSessionCalls, [process.cwd()])
    assert.deepEqual(fake.promptCalls.map(call => call.sessionId), ['session-1', 'session-1'])
  })

  test('maps ACP and Kiro tool updates to the existing activity event and waits for stopReason', async () => {
    const fake = new FakeKiroAcpClient(scripted(
      update('tool_call', {
        toolCallId: 'call-1',
        title: 'read_file',
        status: 'in_progress',
        rawInput: { path: 'README.md' },
      }),
      update('ToolCallUpdate', {
        toolCallId: 'call-1',
        title: 'read_file',
        status: 'completed',
      }),
      update('AgentMessageChunk', {}, 'resultado'),
      update('TurnEnd'),
      end('end_turn'),
    ))
    const { adapter } = makeAdapter(fake)
    const events: KiroAgentEvent[] = []

    const result = await adapter.run({ prompt: 'leia o arquivo', onEvent: event => events.push(event) })

    assert.deepEqual(events, [
      {
        type: 'activity',
        toolName: 'read_file',
        itemId: 'call-1',
        lifecycle: 'started',
        details: '{"path":"README.md"}',
      },
      {
        type: 'activity',
        toolName: 'read_file',
        itemId: 'call-1',
        lifecycle: 'completed',
      },
      { type: 'claude_delta', delta: 'resultado' },
      { type: 'done', stopReason: 'end_turn' },
    ])
    assert.equal(result.stopReason, 'end_turn')
  })

  test('keeps runtime usage when supplied and leaves it absent when unavailable', async () => {
    const usage: KiroJsonObject = { inputTokens: 10, outputTokens: 4 }
    const withUsage = new FakeKiroAcpClient(scripted(
      update('usage_update', { used: 14, ...usage }),
      update('agent_message_chunk', {}, 'com uso'),
      end('end_turn', { usage }),
    ))
    const { adapter: usedAdapter } = makeAdapter(withUsage)
    const usedEvents: KiroAgentEvent[] = []
    const used = await usedAdapter.run({ prompt: 'uso', onEvent: event => usedEvents.push(event) })

    assert.deepEqual(used.usage, usage)
    assert.deepEqual(usedEvents.at(-1), { type: 'done', stopReason: 'end_turn', usage })

    const withoutUsage = new FakeKiroAcpClient(scripted(
      update('agent_message_chunk', {}, 'sem uso'),
      update('TurnEnd'),
      end(),
    ))
    const { adapter: unavailableAdapter } = makeAdapter(withoutUsage)
    const unavailable = await unavailableAdapter.run({ prompt: 'sem uso' })

    assert.equal('usage' in unavailable, false)
  })

  test('propagates AbortSignal as session/cancel and returns the runtime cancellation reason', async () => {
    const fake = new FakeKiroAcpClient([
      (_call, cancelled) => (async function* () {
        yield update('agent_message_chunk', {}, 'parcial')
        yield await cancelled
      })(),
    ])
    const { adapter } = makeAdapter(fake)
    const controller = new AbortController()
    const running = adapter.run({ prompt: 'cancele', signal: controller.signal })

    await fake.promptStarted
    controller.abort()
    const result = await running

    assert.deepEqual(fake.cancelCalls, ['session-1'])
    assert.equal(result.stopReason, 'cancelled')
  })

  test('authorizes an allowlisted read only after the user decision', async () => {
    const fake = new FakeKiroAcpClient([])
    const logs: string[] = []
    const requests: KiroPermissionRequest[] = []
    const access: KiroAccess = 'repo-read'
    const { adapter, clientOptions } = makeAdapter(fake, {
      access,
      onLog: message => logs.push(message),
      onPermissionRequest: request => {
        requests.push(request)
        return 'allow'
      },
    })

    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')
    const request = permissionRequest({
      name: 'read_file',
      rawInput: { path: 'README.md' },
    })
    request.params = { ...(request.params as KiroJsonObject), kind: 'approval' }
    const result = await handler?.(request)

    assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.equal(requests.length, 1)
    assert.equal(requests[0]?.toolName, 'read_file')
    assert.deepEqual(requests[0]?.paths, ['README.md'])
    assert.match(logs.join('\n'), /permitida/i)
    await adapter.close()
  })

  test('does not auto-authorize an allowlisted read without a user decision', async () => {
    const fake = new FakeKiroAcpClient([])
    const logs: string[] = []
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-read',
      onLog: message => logs.push(message),
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const result = await handler?.(permissionRequest({
      title: 'read_file',
      kind: 'read',
      rawInput: { path: 'README.md' },
    }))

    assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.match(logs.join('\n'), /nenhuma decisão do usuário/i)
    await adapter.close()
  })

  test('allows Glob, Grep and directory listing only within the workspace', async () => {
    const fake = new FakeKiroAcpClient([])
    const approved: KiroPermissionRequest[] = []
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-read',
      onPermissionRequest: request => {
        approved.push(request)
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const glob = await handler?.(permissionRequest({
      title: 'glob',
      kind: 'search',
      rawInput: { pattern: 'src/**/*.ts' },
    }))
    const grep = await handler?.(permissionRequest({
      title: 'grep',
      kind: 'search',
      rawInput: { pattern: 'KiroAdapter', path: 'src' },
    }))
    const list = await handler?.(permissionRequest({
      title: 'list_directory',
      kind: 'read',
      rawInput: { path: 'src' },
    }))
    const outsideGlob = await handler?.(permissionRequest({
      title: 'glob',
      kind: 'search',
      rawInput: { pattern: '../*' },
    }))

    assert.deepEqual(glob, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.deepEqual(grep, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.deepEqual(list, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.deepEqual(outsideGlob, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.deepEqual(approved.map(request => request.operation), ['glob', 'grep', 'list-directory'])
    assert.deepEqual(approved[0]?.paths, ['src/**/*.ts'])
    assert.deepEqual(approved[1]?.paths, ['src'])
    assert.deepEqual(approved[2]?.paths, ['src'])
    await adapter.close()
  })

  test('denies writes, outside paths and unsupported commands without asking the user', async () => {
    const fake = new FakeKiroAcpClient([])
    const logs: string[] = []
    let decisions = 0
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-read',
      onLog: message => logs.push(message),
      onPermissionRequest: () => {
        decisions += 1
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const denied = await handler?.(permissionRequest({
      title: 'write_file',
      kind: 'edit',
      rawInput: { path: 'README.md' },
    }))
    const outside = await handler?.(permissionRequest({
      title: 'read_file',
      kind: 'read',
      rawInput: { path: '/tmp' },
    }))
    const command = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'git log --oneline', cwd: process.cwd() },
    }))

    assert.deepEqual(denied, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.deepEqual(outside, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.deepEqual(command, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.equal(decisions, 0)
    assert.match(logs.join('\n'), /negada/i)
    assert.match(logs.join('\n'), /workspace|somente leitura|allowlist/i)

    await adapter.run({ prompt: 'continue depois da negação' })
    await adapter.close()
  })

  test('allows git status and diff only inside the workspace', async () => {
    const fake = new FakeKiroAcpClient([])
    const approved: KiroPermissionRequest[] = []
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-read',
      onPermissionRequest: request => {
        approved.push(request)
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const status = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'git status --short', cwd: process.cwd() },
    }))
    const diff = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'git diff -- README.md', cwd: process.cwd() },
    }))
    const unsafeDiff = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'git diff -- /tmp', cwd: process.cwd() },
    }))

    assert.deepEqual(status, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.deepEqual(diff, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.deepEqual(unsafeDiff, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.deepEqual(approved.map(request => request.operation), ['git-status', 'git-diff'])
    await adapter.close()
  })

  test('allows repo-write only for workspace edits and the explicit project command allowlist', async () => {
    const fake = new FakeKiroAcpClient([])
    const approved: KiroPermissionRequest[] = []
    const logs: string[] = []
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-write',
      onLog: message => logs.push(message),
      onPermissionRequest: request => {
        approved.push(request)
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const write = await handler?.(permissionRequest({
      title: 'write_file',
      kind: 'edit',
      rawInput: { path: 'src/new-file.ts', content: 'export const value = 1' },
    }))
    const create = await handler?.(permissionRequest({
      title: 'create_file',
      kind: 'edit',
      rawInput: { file_path: 'src/created.ts', content: 'export const created = true' },
    }))
    const testCommand = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'npm test', cwd: process.cwd() },
    }))
    const buildCommand = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'npm run build', cwd: process.cwd() },
    }))
    const gitAdd = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'git add -- src/new-file.ts', cwd: process.cwd() },
    }))
    const gitCommit = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'git commit -m "spike"', cwd: process.cwd() },
    }))
    const unsafeCommand = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'npm run dev', cwd: process.cwd() },
    }))
    const destructive = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'git reset --hard', cwd: process.cwd() },
    }))
    const outsideWrite = await handler?.(permissionRequest({
      title: 'write_file',
      kind: 'edit',
      rawInput: { path: '/tmp/outside.ts', content: 'não' },
    }))

    for (const result of [write, create, testCommand, buildCommand, gitAdd, gitCommit]) {
      assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    }
    for (const result of [unsafeCommand, destructive, outsideWrite]) {
      assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    }
    assert.deepEqual(approved.map(request => request.operation), [
      'write',
      'write',
      'command',
      'command',
      'git-add',
      'git-commit',
    ])
    assert.deepEqual(approved.slice(0, 2).map(request => request.paths), [
      ['src/new-file.ts'],
      ['src/created.ts'],
    ])
    assert.match(logs.join('\n'), /allowlist|negada/i)
    await adapter.close()
  })

  test('recognizes Kiro natural-language creation labels as write requests', async () => {
    const fake = new FakeKiroAcpClient([])
    const approved: KiroPermissionRequest[] = []
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-write',
      onPermissionRequest: request => {
        approved.push(request)
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const result = await handler?.(permissionRequest({
      title: 'Creating index.html.',
      rawInput: { path: 'index.html', content: '<!doctype html>' },
    }))

    assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.deepEqual(approved.map(request => request.operation), ['write'])
    assert.equal(approved[0]?.toolName, 'Creating index.html.')
    assert.deepEqual(approved[0]?.paths, ['index.html'])
    await adapter.close()
  })

  test('parses the serialized rawInput used by Kiro write permissions', async () => {
    const fake = new FakeKiroAcpClient([])
    const approved: KiroPermissionRequest[] = []
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-write',
      onPermissionRequest: request => {
        approved.push(request)
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const path = join(process.cwd(), 'index.html')
    const result = await handler?.(permissionRequest({
      title: 'Creating index.html.',
      rawInput: JSON.stringify({
        __tool_use_purpose: 'Criar o arquivo index.html da página de login',
        command: 'create',
        path,
        content: '<!doctype html>',
      }),
    }))

    assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.deepEqual(approved.map(request => request.operation), ['write'])
    assert.deepEqual(approved[0]?.paths, [path])
    assert.deepEqual(approved[0]?.details, {
      __tool_use_purpose: 'Criar o arquivo index.html da página de login',
      command: 'create',
      path,
      content: '<!doctype html>',
    })
    await adapter.close()
  })

  test('uses Kiro trust option patterns when the permission request omits rawInput', async () => {
    const fake = new FakeKiroAcpClient([])
    const approved: KiroPermissionRequest[] = []
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-write',
      onPermissionRequest: request => {
        approved.push(request)
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const path = join(process.cwd(), 'permission-probe.html')
    const result = await handler?.(trustPermissionRequest([path]))

    assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'allow_once' } })
    assert.deepEqual(approved.map(request => request.operation), ['write'])
    assert.equal(approved[0]?.toolName, 'Creating permission-probe.html')
    assert.deepEqual(approved[0]?.paths, [path])
    assert.deepEqual(approved[0]?.details, {
      toolCallId: 'tooluse-1',
      title: 'Creating permission-probe.html',
      paths: [path],
    })
    await adapter.close()
  })

  test('rejects a Kiro trust option path outside the workspace without asking the user', async () => {
    const fake = new FakeKiroAcpClient([])
    let decisions = 0
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-write',
      onPermissionRequest: () => {
        decisions += 1
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const result = await handler?.(trustPermissionRequest(['/tmp/kiro-permission-probe.html']))

    assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'reject_once' } })
    assert.equal(decisions, 0)
    await adapter.close()
  })

  test('rejects malformed serialized rawInput without throwing', async () => {
    const fake = new FakeKiroAcpClient([])
    let decisions = 0
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-write',
      onPermissionRequest: () => {
        decisions += 1
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const result = await handler?.(permissionRequest({
      title: 'Creating malformed.html',
      rawInput: '{not valid json',
    }))

    assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.equal(decisions, 0)
    await adapter.close()
  })

  test('surfaces automatic policy denials as an activity during the active prompt', async () => {
    let handler: KiroAcpClientOptions['onServerRequest']
    const fake = new FakeKiroAcpClient(async function* () {
      const result = await handler?.(permissionRequest({
        title: 'Creating index.html.',
        rawInput: { path: '/tmp/index.html' },
      }))
      assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
      yield end()
    })
    const { adapter, clientOptions } = makeAdapter(fake, { access: 'repo-write' })
    handler = clientOptions?.onServerRequest
    const events: KiroAgentEvent[] = []

    await adapter.run({ prompt: 'teste', onEvent: event => events.push(event) })

    assert.deepEqual(events.find(event => event.type === 'activity'), {
      type: 'activity',
      toolName: 'Kiro: permissão negada',
      details: 'Creating index.html.: path fora do workspace do projeto',
      lifecycle: 'completed',
    })
    await adapter.close()
  })

  test('keeps repo-read operations in repo-write and confines command cwd to the workspace', async () => {
    const fake = new FakeKiroAcpClient([])
    let decisions = 0
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'repo-write',
      onPermissionRequest: () => {
        decisions += 1
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const read = await handler?.(permissionRequest({
      title: 'read_file',
      kind: 'read',
      rawInput: { path: 'README.md' },
    }))
    const outsideCommand = await handler?.(permissionRequest({
      title: 'execute',
      kind: 'execute',
      rawInput: { command: 'npm test', cwd: '/tmp' },
    }))

    assert.deepEqual(read, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
    assert.deepEqual(outsideCommand, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.equal(decisions, 1)
    await adapter.close()
  })

  test('rejects a symlink that resolves outside the workspace', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'kiro-workspace-'))
    const outside = await mkdtemp(join(tmpdir(), 'kiro-outside-'))
    try {
      await writeFile(join(outside, 'secret.txt'), 'segredo')
      await symlink(outside, join(workspace, 'linked'), 'dir')
      const fake = new FakeKiroAcpClient([])
      const decisions: KiroPermissionRequest[] = []
      const { adapter, clientOptions } = makeAdapterAt(fake, workspace, {
        access: 'repo-read',
        onPermissionRequest: request => {
          decisions.push(request)
          return 'allow'
        },
      })
      const handler = clientOptions?.onServerRequest
      assert.equal(typeof handler, 'function')

      const result = await handler?.(permissionRequest({
        title: 'read_file',
        kind: 'read',
        rawInput: { path: 'linked/secret.txt' },
      }))

      assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
      assert.equal(decisions.length, 0)
      await adapter.close()
    } finally {
      await rm(workspace, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })

  test('allows a path inside a workspace reached through a symlink', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'kiro-workspace-real-'))
    const linkParent = await mkdtemp(join(tmpdir(), 'kiro-workspace-link-'))
    const linkedWorkspace = join(linkParent, 'project')
    try {
      await writeFile(join(workspace, 'README.md'), 'workspace')
      await symlink(workspace, linkedWorkspace, 'dir')
      const fake = new FakeKiroAcpClient([])
      const approved: KiroPermissionRequest[] = []
      const { adapter, clientOptions } = makeAdapterAt(fake, linkedWorkspace, {
        access: 'repo-read',
        onPermissionRequest: request => {
          approved.push(request)
          return 'allow'
        },
      })
      const handler = clientOptions?.onServerRequest
      assert.equal(typeof handler, 'function')

      const result = await handler?.(permissionRequest({
        title: 'read_file',
        kind: 'read',
        rawInput: { path: 'README.md' },
      }))

      assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'allow-once' } })
      assert.equal(approved.length, 1)
      await adapter.close()
    } finally {
      await rm(linkParent, { recursive: true, force: true })
      await rm(workspace, { recursive: true, force: true })
    }
  })

  test('rejects a permission request when the workspace root cannot be canonicalized', async () => {
    const fake = new FakeKiroAcpClient([])
    const logs: string[] = []
    let decisions = 0
    const { adapter, clientOptions } = makeAdapterAt(fake, join(tmpdir(), 'kiro-missing-workspace'), {
      access: 'repo-read',
      onLog: message => logs.push(message),
      onPermissionRequest: () => {
        decisions += 1
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const result = await handler?.(permissionRequest({
      title: 'read_file',
      kind: 'read',
      rawInput: { path: 'README.md' },
    }))

    assert.deepEqual(result, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.equal(decisions, 0)
    assert.match(logs.join('\n'), /não pôde ser canonicalizado/i)
    await adapter.close()
  })

  test('keeps opinion deny-only and never auto-authorizes repo-write', async () => {
    const fake = new FakeKiroAcpClient([])
    let decisions = 0
    const { adapter, clientOptions } = makeAdapter(fake, {
      access: 'opinion',
      onPermissionRequest: () => {
        decisions += 1
        return 'allow'
      },
    })
    const handler = clientOptions?.onServerRequest
    assert.equal(typeof handler, 'function')

    const opinion = await handler?.(permissionRequest({
      title: 'read_file',
      kind: 'read',
      rawInput: { path: 'README.md' },
    }))
    assert.deepEqual(opinion, { outcome: { outcome: 'selected', optionId: 'reject-once' } })
    assert.equal(decisions, 0)

    const writeAccess: KiroAccess = 'repo-write'
    const writeAdapter = makeAdapter(new FakeKiroAcpClient([]), { access: writeAccess })
    const writeHandler = writeAdapter.clientOptions?.onServerRequest
    const write = await writeHandler?.(permissionRequest({
      title: 'read_file',
      kind: 'read',
      rawInput: { path: 'README.md' },
    }))
    assert.deepEqual(write, { outcome: { outcome: 'selected', optionId: 'reject-once' } })

    await adapter.close()
    await writeAdapter.adapter.close()
  })

  test('closes the underlying process once and installs the adapter permission policy', async () => {
    const fake = new FakeKiroAcpClient([])
    const { adapter, clientOptions } = makeAdapter(fake)

    await adapter.close()
    await adapter.close()

    assert.equal(fake.closeCalls, 1)
    assert.equal(typeof clientOptions?.onServerRequest, 'function')
  })
})
