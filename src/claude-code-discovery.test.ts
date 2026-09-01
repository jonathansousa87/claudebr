import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { AcpClientOptions, InitializeResult, JsonObject, NewSessionResult } from './acp/acp-client.js'
import {
  checkingClaudeCodeDiscovery,
  discoverClaudeCode,
  parseClaudeCodeCatalog,
  type ClaudeCodeDiscoveryClient,
} from './claude-code-discovery.js'

const session = {
  sessionId: 'catalog-session',
  configOptions: [
    {
      id: 'model',
      options: [
        { value: 'default', name: 'Default' },
        { value: 'sonnet', name: 'Sonnet' },
        { value: 'haiku', name: 'Haiku' },
      ],
    },
    {
      id: 'effort',
      options: [
        { value: 'default', name: 'Default' },
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
      ],
    },
  ],
} satisfies NewSessionResult

class FakeDiscoveryClient implements ClaudeCodeDiscoveryClient {
  readonly authenticated: string[] = []
  closed = false

  initialize(): Promise<InitializeResult> {
    return Promise.resolve({
      protocolVersion: 1,
      agentInfo: { name: 'fake-claude-code', version: '0.70.0' },
      authMethods: [],
    })
  }

  authenticate(methodId: string): Promise<JsonObject> {
    this.authenticated.push(methodId)
    return Promise.resolve({ ok: true })
  }

  newSession(_cwd: string): Promise<NewSessionResult> {
    return Promise.resolve(session)
  }

  close(): Promise<{ code: number | null; signal: string | null; escalation: 'eof' }> {
    this.closed = true
    return Promise.resolve({ code: 0, signal: null, escalation: 'eof' })
  }
}

describe('Claude Code discovery', () => {
  test('parses only model and effort options announced by session/new', () => {
    const parsed = parseClaudeCodeCatalog(session)

    assert.deepEqual(parsed.effortLevels, ['low', 'medium'])
    assert.deepEqual(parsed.models, [
      { id: 'default', displayName: 'Default', supportedEfforts: ['low', 'medium'] },
      { id: 'sonnet', displayName: 'Sonnet', supportedEfforts: ['low', 'medium'] },
      { id: 'haiku', displayName: 'Haiku', supportedEfforts: ['low', 'medium'] },
    ])
  })

  test('keeps malformed and empty runtime catalogs unavailable', () => {
    assert.equal(parseClaudeCodeCatalog({ sessionId: 'x' }).issue, 'claude-code-models-invalid')
    assert.equal(
      parseClaudeCodeCatalog({ sessionId: 'x', configOptions: [{ id: 'model', options: [] }] }).issue,
      'claude-code-models-empty',
    )
    assert.deepEqual(checkingClaudeCodeDiscovery(), {
      status: 'checking',
      available: false,
      authenticated: false,
      issue: 'claude-code-checking',
      models: [],
      effortLevels: [],
    })
  })

  test('probes the official command and does not authenticate implicitly', async () => {
    let received: AcpClientOptions | undefined
    const client = new FakeDiscoveryClient()
    const result = await discoverClaudeCode({
      cwd: '/tmp/claude-code-discovery-test',
      createClient: options => {
        received = options
        return client
      },
    })

    assert.equal(result.available, true)
    assert.equal(result.authenticated, true)
    assert.deepEqual(client.authenticated, [])
    assert.equal(received?.command, process.platform === 'win32' ? 'npx.cmd' : 'npx')
    assert.deepEqual(received?.args, ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0'])
    assert.equal(client.closed, true)
  })

  test('uses only an explicitly supplied auth method when the runtime announces it', async () => {
    const client = new FakeDiscoveryClient()
    client.initialize = () => Promise.resolve({
      protocolVersion: 1,
      authMethods: [{ id: 'oauth-personal', name: 'OAuth Personal' }],
    })

    const result = await discoverClaudeCode({
      cwd: '/tmp/claude-code-discovery-test',
      authMethodId: 'oauth-personal',
      createClient: () => client,
    })

    assert.equal(result.available, true)
    assert.deepEqual(client.authenticated, ['oauth-personal'])
  })
})
