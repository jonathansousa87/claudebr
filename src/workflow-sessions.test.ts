import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  MemoryWorkflowSessionStore,
  acceptedHandoff,
  buildHandoff,
  clampText,
  isSensitivePath,
  migrateLegacyConversation,
  newConversationRecord,
  redactSecrets,
  toolResultSummary,
  type WorkflowEvent,
} from './workflow-sessions.js'

function assistantMessage(overrides: Record<string, unknown> = {}): never {
  return {
    type: 'assistant',
    message: { model: 'claude-sonnet-5', content: [], usage: { output_tokens: 12 } },
    parent_tool_use_id: null,
    uuid: 'u',
    session_id: 's',
    ...overrides,
  } as never
}

function resultMessage(outputTokens: number): never {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'ok',
    usage: { output_tokens: outputTokens },
    uuid: 'u',
    session_id: 's',
  } as never
}

describe('handoff acceptance marker', () => {
  test('accepts an assistant message that generated tokens', () => {
    assert.equal(acceptedHandoff(assistantMessage()), true)
  })

  test('accepts max_output_tokens only when tokens were generated', () => {
    assert.equal(acceptedHandoff(assistantMessage({ error: 'max_output_tokens' })), true)
    assert.equal(
      acceptedHandoff(
        assistantMessage({
          error: 'max_output_tokens',
          message: { content: [], usage: { output_tokens: 0 } },
        }),
      ),
      false,
    )
  })

  test('refuses routing failures even when the process initialised', () => {
    for (const error of [
      'authentication_failed',
      'billing_error',
      'rate_limit',
      'overloaded',
      'invalid_request',
      'model_not_found',
      'server_error',
      'unknown',
    ]) {
      assert.equal(acceptedHandoff(assistantMessage({ error })), false, error)
    }
  })

  test('refuses an aborted message that produced no tokens', () => {
    assert.equal(
      acceptedHandoff(
        assistantMessage({ aborted: true, message: { content: [], usage: { output_tokens: 0 } } }),
      ),
      false,
    )
  })

  test('accepts result/success only when the model generated tokens', () => {
    assert.equal(acceptedHandoff(resultMessage(30)), true)
    assert.equal(acceptedHandoff(resultMessage(0)), false)
  })

  test('a local command followed by result/success with zero tokens never accepts', () => {
    const localCommand = {
      type: 'system',
      subtype: 'local_command_output',
      content: 'Uso atual…',
      uuid: 'u',
      session_id: 's',
    } as never
    const init = { type: 'system', subtype: 'init', uuid: 'u', session_id: 's' } as never

    assert.equal(acceptedHandoff(localCommand), false)
    assert.equal(acceptedHandoff(init), false)
    assert.equal(acceptedHandoff(resultMessage(0)), false)
  })
})

describe('secret handling', () => {
  test('redacts secret-shaped values without destroying the message', () => {
    const redacted = redactSecrets(
      'falhou com ANTHROPIC_AUTH_TOKEN=sentinela-1234567890 e Bearer sentinela-abcdefghij',
    )

    assert.equal(redacted.includes('sentinela-1234567890'), false)
    assert.equal(redacted.includes('sentinela-abcdefghij'), false)
    assert.match(redacted, /falhou com/)
  })

  test('removes private endpoints from error text', () => {
    const redacted = redactSecrets('OmniRoute respondeu 401 em http://localhost:20128/v1/messages')

    assert.equal(redacted.includes('localhost:20128'), false)
    assert.match(redacted, /endpoint privado removido/)
    assert.match(redacted, /401/)
  })

  test('recognises sensitive paths whose result must be suppressed', () => {
    for (const path of [
      '/home/u/.claudebr/profiles/implementer/settings.json',
      '/home/u/.claude/.credentials.json',
      '/project/.env',
      '/project/.env.local',
    ]) {
      assert.equal(isSensitivePath(path), true, path)
    }
    assert.equal(isSensitivePath('/project/src/index.ts'), false)
  })

  test('suppresses the tool result of a sensitive read instead of redacting it', () => {
    const suppressed = toolResultSummary({
      toolName: 'Read',
      input: { file_path: '/home/u/.claudebr/profiles/implementer/settings.json' },
      result: 'ANTHROPIC_AUTH_TOKEN=sentinela-1234567890',
    })

    assert.equal(suppressed.includes('sentinela-1234567890'), false)
    assert.match(suppressed, /suprimido/i)
  })

  test('truncates and redacts an ordinary tool result', () => {
    const summary = toolResultSummary({
      toolName: 'Bash',
      input: { command: 'env' },
      result: `ANTHROPIC_AUTH_TOKEN=sentinela-1234567890\n${'linha\n'.repeat(400)}`,
    })

    assert.equal(summary.includes('sentinela-1234567890'), false)
    assert.ok(summary.length < 2_500)
  })
})

describe('text clamping', () => {
  test('cuts on a line boundary and announces the omission', () => {
    const clamped = clampText('alpha\nbravo\ncharlie\ndelta', 14)

    assert.equal(clamped.includes('delta'), false)
    assert.match(clamped, /omitid/i)
  })

  test('never leaves a fenced block open', () => {
    const clamped = clampText('antes\n```ts\nconst a = 1\nconst b = 2\nconst c = 3\n```\n', 30)
    const fences = clamped.split('\n').filter(line => line.startsWith('```')).length

    assert.equal(fences % 2, 0)
  })

  test('returns the text untouched when it fits', () => {
    assert.equal(clampText('curto', 100), 'curto')
  })
})

function event(seq: number, payload: Record<string, unknown>, text?: string): WorkflowEvent {
  return {
    seq,
    visible: payload.type !== 'tool_result',
    payload,
    ...(text === undefined ? {} : { text }),
    createdAt: seq,
  }
}

const conversationEvents: WorkflowEvent[] = [
  event(1, { type: 'user', text: 'Implemente o seletor agrupado.' }, 'Implemente o seletor agrupado.'),
  event(2, { type: 'assistant', html: '<p>Plano</p>' }, 'Decidimos usar optgroup nativo.'),
  event(
    3,
    { type: 'activity', toolName: 'Edit', details: '{}', diff: { path: 'web/app.js' } },
    'Edit web/app.js',
  ),
  event(4, { type: 'tool_result', toolName: 'Edit', toolUseId: 't1' }, 'Edit aplicado em web/app.js'),
  event(5, { type: 'user', text: 'Continue.', attachments: [{ name: 'tela.png', mediaType: 'image/png' }] }, 'Continue.'),
  event(6, { type: 'assistant', html: '<p>Feito</p>' }, 'Segui com o plano acordado.'),
]

describe('handoff', () => {
  const base = {
    events: conversationEvents,
    from: { providerLabel: 'Assinatura Anthropic', modelLabel: 'Sonnet' },
    to: { providerLabel: 'Implementador econômico', modelLabel: 'DeepSeek' },
  }

  test('carries the original task, decisions, delta and re-inspection instruction', () => {
    const handoff = buildHandoff({ ...base, sinceSeq: 0, throughSeq: 6 })

    assert.match(handoff, /Implemente o seletor agrupado\./)
    assert.match(handoff, /Segui com o plano acordado\./)
    assert.match(handoff, /web\/app\.js/)
    assert.match(handoff, /git diff/)
    assert.match(handoff, /Assinatura Anthropic/)
    assert.match(handoff, /DeepSeek/)
  })

  test('sends only the delta when returning to a leg that already saw part of it', () => {
    const handoff = buildHandoff({ ...base, sinceSeq: 4, throughSeq: 6 })

    assert.match(handoff, /Segui com o plano acordado\./)
    assert.equal(handoff.includes('Decidimos usar optgroup nativo.'), false)
  })

  test('always keeps the original task even when the delta starts later', () => {
    const handoff = buildHandoff({ ...base, sinceSeq: 5, throughSeq: 6 })

    assert.match(handoff, /Implemente o seletor agrupado\./)
  })

  test('reports attachments that the new session cannot receive', () => {
    const handoff = buildHandoff({ ...base, sinceSeq: 0, throughSeq: 6 })

    assert.match(handoff, /tela\.png/)
    assert.match(handoff, /reanexe/i)
  })

  test('includes tool results captured as internal events', () => {
    const handoff = buildHandoff({ ...base, sinceSeq: 0, throughSeq: 6 })

    assert.match(handoff, /Edit aplicado em web\/app\.js/)
  })

  test('does not include the current prompt in the delta', () => {
    const handoff = buildHandoff({ ...base, sinceSeq: 4, throughSeq: 5 })

    assert.equal(handoff.includes('Segui com o plano acordado.'), false)
  })

  test('respects the budget and announces what was omitted', () => {
    const long = Array.from({ length: 60 }, (_value, index) =>
      event(index + 10, { type: 'assistant', html: '' }, `mensagem ${index} ${'x'.repeat(400)}`),
    )
    const handoff = buildHandoff({
      ...base,
      events: [...conversationEvents, ...long],
      sinceSeq: 0,
      throughSeq: 70,
      budget: 4_000,
    })

    assert.ok(handoff.length <= 4_600, `handoff com ${handoff.length} caracteres`)
    assert.match(handoff, /omitid/i)
  })

  test('preserves technical terms instead of retranslating them', () => {
    const handoff = buildHandoff({
      ...base,
      events: [event(1, { type: 'user', text: 'x' }, 'Use `settingSources: ["user"]` no query().')],
      sinceSeq: 0,
      throughSeq: 1,
    })

    assert.match(handoff, /settingSources/)
    assert.match(handoff, /query\(\)/)
  })

  test('redacts secrets that leaked into the transferred history', () => {
    const handoff = buildHandoff({
      ...base,
      events: [event(1, { type: 'user', text: 'x' }, 'ANTHROPIC_AUTH_TOKEN=sentinela-1234567890')],
      sinceSeq: 0,
      throughSeq: 1,
    })

    assert.equal(handoff.includes('sentinela-1234567890'), false)
  })

  test('never grants a tool or a permission', () => {
    const handoff = buildHandoff({ ...base, sinceSeq: 0, throughSeq: 6 })

    for (const forbidden of ['allowedTools', 'bypassPermissions', 'permitido usar', 'autorizo']) {
      assert.equal(handoff.includes(forbidden), false, forbidden)
    }
  })
})

describe('workflow session store', () => {
  test('persists a conversation, its legs and monotonic events', async () => {
    const store = new MemoryWorkflowSessionStore()
    const record = newConversationRecord('conv-1', 100)
    await store.saveConversation(record)
    await store.saveLeg('conv-1', {
      providerId: 'primary',
      sessionId: 'sess-primary',
      modelId: 'sonnet',
      createdAt: 100,
      lastUsedAt: 100,
      syncedThroughSeq: 0,
    })
    const first = await store.appendEvents('conv-1', [{ payload: { type: 'user' }, text: 'oi' }])
    const second = await store.appendEvents('conv-1', [{ payload: { type: 'assistant' } }])

    assert.deepEqual(first.map(entry => entry.seq), [1])
    assert.deepEqual(second.map(entry => entry.seq), [2])
    const state = await store.loadConversation('conv-1')
    assert.equal(state?.legs.length, 1)
    assert.equal(state?.events.length, 2)
  })

  test('finds the conversation of a technical session and keeps legs separate', async () => {
    const store = new MemoryWorkflowSessionStore()
    await store.saveConversation(newConversationRecord('conv-1', 100))
    await store.saveLeg('conv-1', {
      providerId: 'primary',
      sessionId: 'sess-primary',
      createdAt: 1,
      lastUsedAt: 1,
      syncedThroughSeq: 0,
    })
    await store.saveLeg('conv-1', {
      providerId: 'implementer',
      sessionId: 'sess-gateway',
      modelId: 'deepseek',
      createdAt: 2,
      lastUsedAt: 2,
      syncedThroughSeq: 3,
    })

    assert.equal(await store.findConversationBySessionId('sess-gateway'), 'conv-1')
    const state = await store.loadConversation('conv-1')
    const primary = state?.legs.find(leg => leg.providerId === 'primary')
    const gateway = state?.legs.find(leg => leg.providerId === 'implementer')
    assert.equal(primary?.sessionId, 'sess-primary')
    assert.equal(gateway?.sessionId, 'sess-gateway')
    assert.notEqual(primary?.sessionId, gateway?.sessionId)
  })

  test('commits a transfer as one unit and restores provider and model', async () => {
    const store = new MemoryWorkflowSessionStore()
    await store.saveConversation(newConversationRecord('conv-1', 100))
    await store.appendEvents('conv-1', [{ payload: { type: 'user' }, text: 'tarefa' }])

    await store.commitTransfer({
      conversationId: 'conv-1',
      leg: {
        providerId: 'implementer',
        modelId: 'deepseek',
        sessionId: 'sess-gateway',
        createdAt: 5,
        lastUsedAt: 5,
        syncedThroughSeq: 1,
      },
      activeProviderId: 'implementer',
      activeModelId: 'deepseek',
      events: [{ payload: { type: 'provider_transfer' }, text: 'transferido' }],
    })

    const state = await store.loadConversation('conv-1')
    assert.equal(state?.record.activeProviderId, 'implementer')
    assert.equal(state?.record.activeModelId, 'deepseek')
    assert.equal(state?.legs.find(leg => leg.providerId === 'implementer')?.syncedThroughSeq, 1)
    assert.equal(state?.events.at(-1)?.payload.type, 'provider_transfer')
  })

  test('does not advance the cursor when the transfer is not committed', async () => {
    const store = new MemoryWorkflowSessionStore()
    await store.saveConversation(newConversationRecord('conv-1', 100))
    await store.saveLeg('conv-1', {
      providerId: 'implementer',
      sessionId: 'sess-gateway',
      createdAt: 1,
      lastUsedAt: 1,
      syncedThroughSeq: 0,
    })
    await store.appendEvents('conv-1', [{ payload: { type: 'user' }, text: 'tarefa' }])
    await store.appendEvents('conv-1', [{ payload: { type: 'provider_transfer_failed' } }])

    const state = await store.loadConversation('conv-1')
    assert.equal(state?.legs[0]?.syncedThroughSeq, 0)
    assert.equal(state?.record.activeProviderId, undefined)
  })

  test('lists conversations most recent first', async () => {
    const store = new MemoryWorkflowSessionStore()
    await store.saveConversation({ ...newConversationRecord('old', 100), updatedAt: 100 })
    await store.saveConversation({ ...newConversationRecord('new', 200), updatedAt: 200 })

    const listed = await store.listConversations(10)
    assert.deepEqual(listed.map(entry => entry.conversationId), ['new', 'old'])
  })
})

describe('legacy migration', () => {
  test('turns an old session into one conversation with a single primary leg', () => {
    const migrated = migrateLegacyConversation({
      sessionId: 'sess-legacy',
      history: [{ type: 'user', text: 'tarefa antiga' }, { type: 'assistant', html: '<p>ok</p>' }],
      codexThreadId: 'codex-1',
      now: 500,
    })

    assert.equal(migrated.record.conversationId, 'sess-legacy')
    assert.equal(migrated.record.codexThreadId, 'codex-1')
    assert.equal(migrated.legs.length, 1)
    assert.equal(migrated.legs[0]?.providerId, 'primary')
    assert.equal(migrated.legs[0]?.sessionId, 'sess-legacy')
    assert.equal(migrated.events.length, 2)
  })

  test('does not invent a model for a legacy leg and has no implementer leg', () => {
    const migrated = migrateLegacyConversation({ sessionId: 'sess-legacy', history: [], now: 1 })

    assert.equal(migrated.legs[0]?.modelId, undefined)
    assert.equal(migrated.legs.some(leg => leg.providerId === 'implementer'), false)
  })

  test('starts the cursor past the imported history so nothing is resent to itself', () => {
    const migrated = migrateLegacyConversation({
      sessionId: 'sess-legacy',
      history: [{ type: 'user', text: 'a' }, { type: 'assistant', html: 'b' }],
      now: 1,
    })

    assert.equal(migrated.legs[0]?.syncedThroughSeq, 2)
  })

  test('produces a minimal conversation when there is no history at all', () => {
    const migrated = migrateLegacyConversation({ sessionId: 'sess-legacy', history: [], now: 1 })

    assert.equal(migrated.record.conversationId, 'sess-legacy')
    assert.deepEqual(migrated.events, [])
    assert.equal(migrated.legs[0]?.syncedThroughSeq, 0)
  })
})
