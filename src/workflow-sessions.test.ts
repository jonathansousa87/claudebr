import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MemoryWorkflowSessionStore,
  SqliteWorkflowSessionStore,
  type ContextEntryInput,
  type TaskTelemetry,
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

function resultMessage(
  outputTokens: number,
  subtype = 'success',
): never {
  return {
    type: 'result',
    subtype,
    is_error: subtype !== 'success',
    result: 'ok',
    usage: { output_tokens: outputTokens },
    uuid: 'u',
    session_id: 's',
  } as never
}

describe('handoff acceptance marker', () => {
  // The cursor may only advance once the round actually ended. Accepting a
  // streaming assistant message meant a round that produced tokens and was then
  // aborted still moved the cursor, and the facts in that gap were never resent
  // to anyone. Only a terminal result proves the round concluded.
  test('a streaming assistant message never settles the cursor on its own', () => {
    assert.equal(acceptedHandoff(assistantMessage()), false)
    assert.equal(acceptedHandoff(assistantMessage({ error: 'max_output_tokens' })), false)
  })

  test('accepts the endings the server itself planned', () => {
    // A policy cap is a planned ending: the model consumed the handoff and its
    // text is kept, so resending the same span would only cost money again.
    for (const subtype of ['success', 'error_max_turns', 'error_max_budget_usd']) {
      assert.equal(acceptedHandoff(resultMessage(30, subtype)), true, subtype)
      assert.equal(acceptedHandoff(resultMessage(0, subtype)), false, subtype)
    }
  })

  test('refuses every ending the server did not plan', () => {
    // Cancellation, abort, transport, authentication and executor failures all
    // arrive as a result the server never asked for. Losing a handoff is
    // permanent; resending one merely duplicates context.
    for (const subtype of [
      'error_during_execution',
      'error_max_structured_output_retries',
      'error_cancelled',
      'error_timeout',
      'error_authentication',
    ]) {
      assert.equal(acceptedHandoff(resultMessage(30, subtype)), false, subtype)
    }
  })

  test('a local command or an init message never settles the cursor', () => {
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

  // The one structured artefact the whole debate exists to produce, and the
  // handoff could not see it: a `consensus_plan` carries its text in `plan`,
  // and the renderer read only `text`/`html`, so the event yielded an empty
  // string and was dropped in silence. It survived by accident, inside
  // whatever assistant message happened to quote the block. Meanwhile the
  // implementer's own prompt has always carried the plan in a reserved block,
  // deliberately outside this budget — the precaution was taken on one path
  // and not the other.
  test('carries the agreed plan, which used to cross only by accident', () => {
    const handoff = buildHandoff({
      ...base,
      events: [
        event(1, { type: 'user', text: 'Implemente o seletor.' }, 'Implemente o seletor.'),
        event(2, { type: 'consensus_plan', plan: 'PASSO ÚNICO: editar web/index.html.', round: 2 }),
      ],
      sinceSeq: 0,
      throughSeq: 2,
    })

    assert.match(handoff, /PASSO ÚNICO: editar web\/index\.html\./)
    // Named for what it is, not by the event type the log happens to use, and
    // in its own reserved section rather than inside the delta.
    assert.match(handoff, /## Plano acordado/)
  })

  // Rendering it was necessary and not enough. Measured on two real debates on
  // this project: 87 of 147 events fell outside the budget, and 221 of 281
  // across two chained tasks — the delta keeps the newest, and the plan is
  // among the oldest by construction, agreed before any of the work it
  // describes. So it gets its own reserved section, as the implementer's
  // prompt has always given it.
  test('the agreed plan survives a conversation far past the budget', () => {
    const noise = Array.from({ length: 200 }, (_, index) =>
      event(index + 3, { type: 'assistant', html: '<p>x</p>' }, `Passo ${index} `.repeat(40)),
    )
    const handoff = buildHandoff({
      ...base,
      events: [
        event(1, { type: 'user', text: 'Implemente o seletor.' }, 'Implemente o seletor.'),
        event(2, { type: 'consensus_plan', plan: 'PASSO ÚNICO: editar web/index.html.', round: 2 }),
        ...noise,
      ],
      sinceSeq: 0,
      throughSeq: 203,
    })

    assert.match(handoff, /PASSO ÚNICO: editar web\/index\.html\./)
    // Reserved, not merely lucky: the delta did overflow.
    assert.match(handoff, /omitido por limite de tamanho/)
  })

  // An impasse hands over a draft instead, and it is the same artefact for this
  // purpose: the only written record of what the debate settled on.
  test('a non-consensus draft is reserved just the same', () => {
    const handoff = buildHandoff({
      ...base,
      events: [
        event(1, { type: 'user', text: 'Implemente.' }, 'Implemente.'),
        event(2, { type: 'consensus_draft', plan: 'RASCUNHO: trocar o parser.', roundOfOrigin: 3 }),
      ],
      sinceSeq: 0,
      throughSeq: 2,
    })

    assert.match(handoff, /RASCUNHO: trocar o parser\./)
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

  // A chain of thought is the most verbose thing the log holds and the least
  // useful thing to hand to a new session: what the next model needs is the
  // conclusion the debate reached, not how each side got there. Left in, it won
  // the budget by being both bulky and recent, and pushed the conclusion out.
  test('never transfers the reasoning a model produced along the way', () => {
    const handoff = buildHandoff({
      ...base,
      events: [
        event(1, { type: 'user', text: 'Implemente o seletor.' }, 'Implemente o seletor.'),
        event(2, {
          type: 'codex_reasoning',
          text: 'Primeiro considerei um datalist, depois descartei porque não agrupa.',
          rawText: 'rascunho interno do raciocínio',
          round: 1,
        }),
        event(3, { type: 'codex_message', html: '<p>x</p>' }, 'Use optgroup nativo.'),
      ],
      sinceSeq: 0,
      throughSeq: 3,
    })

    assert.equal(handoff.includes('datalist'), false)
    assert.equal(handoff.includes('rascunho interno'), false)
    assert.match(handoff, /Use optgroup nativo\./)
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
  // A file the Codex changed reached the log as an activity whose `details` is
  // a summary string, so "Arquivos alterados até aqui" listed only what Claude
  // had edited. The next executor was told nothing about the Codex's work.
  test('lists the files a Codex implementation changed', () => {
    const withCodex = [
      ...conversationEvents,
      event(
        7,
        {
          type: 'codex_activity',
          name: 'fileChange',
          itemId: 'exec-9',
          lifecycle: 'completed',
          details: 'fileChange',
          paths: ['src/web-server.ts', 'src/consensus-debate.ts'],
        },
        'fileChange: src/web-server.ts',
      ),
    ]

    const handoff = buildHandoff({ ...base, events: withCodex, sinceSeq: 0, throughSeq: 7 })

    assert.match(handoff, /- src\/web-server\.ts/)
    assert.match(handoff, /- src\/consensus-debate\.ts/)
  })

  test('uses covered live context in the handoff and excludes superseded entries', () => {
    const handoff = buildHandoff({
      ...base,
      events: [
        event(1, { type: 'user', text: 'Implemente.' }, 'Implemente.'),
        event(2, { type: 'assistant', text: 'Raciocínio bruto que não deve ser o handoff.' }, 'Raciocínio bruto que não deve ser o handoff.'),
      ],
      contextEntries: [
        {
          id: 'old',
          conversationId: 'conv-1',
          kind: 'decision',
          text: 'Decisão aposentada.',
          createdAt: 1,
          fromSeq: 1,
          throughSeq: 2,
          supersededBy: 'current',
        },
        {
          id: 'current',
          conversationId: 'conv-1',
          kind: 'decision',
          text: 'Decisão vigente e coberta.',
          createdAt: 2,
          fromSeq: 1,
          throughSeq: 2,
        },
      ],
      sinceSeq: 0,
      throughSeq: 2,
    })

    assert.match(handoff, /Decisão vigente e coberta\./)
    assert.equal(handoff.includes('Decisão aposentada.'), false)
    assert.equal(handoff.includes('Raciocínio bruto'), false)
    assert.match(handoff, /## Contexto curado da conversa/)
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

  test('keeps project origin optional for legacy records and supports explicit import', async () => {
    const legacy = new MemoryWorkflowSessionStore()
    await legacy.saveConversation(newConversationRecord('legacy', 100))
    assert.equal((await legacy.loadConversation('legacy'))?.record.projectRoot, undefined)

    const imported = newConversationRecord('imported', 200, '/workspace/consenso')
    await legacy.saveConversation(imported)
    assert.equal((await legacy.loadConversation('imported'))?.record.projectRoot, '/workspace/consenso')

    await legacy.setProjectRoot('legacy', '/workspace/consenso')
    const updated = await legacy.loadConversation('legacy')
    assert.equal(updated?.record.projectRoot, '/workspace/consenso')
  })

  test('sqlite keeps project origin through a reopen and migrates the nullable column', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claudebr-project-root-'))
    const path = join(directory, 'events.sqlite')
    try {
      const first = new SqliteWorkflowSessionStore(path)
      await first.saveConversation(newConversationRecord('conversation', 1, '/workspace/old'))
      first.close()

      const reopened = new SqliteWorkflowSessionStore(path)
      assert.equal((await reopened.loadConversation('conversation'))?.record.projectRoot, '/workspace/old')
      await reopened.setProjectRoot('conversation', '/workspace/current')
      assert.equal((await reopened.loadConversation('conversation'))?.record.projectRoot, '/workspace/current')
      reopened.close()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

function contextInput(overrides: Partial<ContextEntryInput> = {}): ContextEntryInput {
  return {
    id: 'context-1',
    kind: 'invariant',
    text: 'O contrato público permanece estável.',
    createdAt: 1,
    fromSeq: 1,
    throughSeq: 1,
    ...overrides,
  }
}

function taskTelemetry(overrides: Partial<TaskTelemetry> = {}): TaskTelemetry {
  return {
    turnId: 'turn-telemetry-1',
    conversationId: 'conv-telemetry',
    mode: 'chat',
    estimatedCostUsd: 0,
    unpricedRounds: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    wallMs: 4,
    rounds: 1,
    outcome: 'chat',
    ...overrides,
  }
}

describe('context ledger', () => {
  const stores = [
    { name: 'memória', open: () => ({ store: new MemoryWorkflowSessionStore(), cleanup: () => undefined }) },
    {
      name: 'sqlite',
      open: () => {
        const directory = mkdtempSync(join(tmpdir(), 'claudebr-context-'))
        const store = new SqliteWorkflowSessionStore(join(directory, 'events.sqlite'))
        return { store, cleanup: () => { store.close(); rmSync(directory, { recursive: true, force: true }) } }
      },
    },
  ]

  for (const { name, open } of stores) {
    test(`${name}: stores bounded entries and preserves their sequence coverage`, async () => {
      const { store, cleanup } = open()
      try {
        await store.saveConversation(newConversationRecord('conv-context', 1))
        const written = await store.appendContextEntries('conv-context', [contextInput()])
        assert.equal(written.length, 1)
        assert.equal(written[0]?.conversationId, 'conv-context')
        assert.equal(written[0]?.fromSeq, 1)
        assert.equal(written[0]?.throughSeq, 1)
        assert.equal(written[0]?.supersededBy, undefined)

        const loaded = await store.listContextEntries('conv-context')
        assert.deepEqual(loaded, written)
        assert.ok((loaded[0]?.text.length ?? Infinity) <= 300)
      } finally {
        cleanup()
      }
    })

    test(`${name}: repeated entry ids are idempotent`, async () => {
      const { store, cleanup } = open()
      try {
        await store.saveConversation(newConversationRecord('conv-context', 1))
        const first = await store.appendContextEntries('conv-context', [contextInput()])
        const second = await store.appendContextEntries('conv-context', [contextInput({ text: 'tentativa repetida' })])

        assert.equal(first.length, 1)
        assert.deepEqual(second, [])
        assert.deepEqual((await store.listContextEntries('conv-context')).map(entry => entry.text), [
          'O contrato público permanece estável.',
        ])
      } finally {
        cleanup()
      }
    })

    test(`${name}: the 41st live entry retires the oldest one`, async () => {
      const { store, cleanup } = open()
      try {
        await store.saveConversation(newConversationRecord('conv-context', 1))
        for (let index = 1; index <= 41; index += 1) {
          await store.appendContextEntries('conv-context', [contextInput({
            id: `context-${index}`,
            text: `Invariante ${index}`,
            createdAt: index,
            fromSeq: index,
            throughSeq: index,
          })])
        }

        const entries = await store.listContextEntries('conv-context')
        const first = entries.find(entry => entry.id === 'context-1')
        const last = entries.find(entry => entry.id === 'context-41')
        assert.equal(entries.length, 41)
        assert.equal(entries.filter(entry => !entry.supersededBy).length, 40)
        assert.equal(first?.supersededBy, 'context-41')
        assert.equal(last?.supersededBy, undefined)
      } finally {
        cleanup()
      }
    })

    test(`${name}: a new decision supersedes the prior decision without deleting it`, async () => {
      const { store, cleanup } = open()
      try {
        await store.saveConversation(newConversationRecord('conv-context', 1))
        await store.appendContextEntries('conv-context', [contextInput({
          id: 'old-decision',
          kind: 'decision',
          text: 'Usar a implementação antiga.',
          createdAt: 1,
          fromSeq: 1,
          throughSeq: 2,
        })])
        await store.appendContextEntries('conv-context', [contextInput({
          id: 'new-decision',
          kind: 'decision',
          text: 'Usar a implementação revisada.',
          createdAt: 2,
          fromSeq: 3,
          throughSeq: 4,
        })])

        const entries = await store.listContextEntries('conv-context')
        assert.equal(entries.find(entry => entry.id === 'old-decision')?.supersededBy, 'new-decision')
        assert.equal(entries.find(entry => entry.id === 'new-decision')?.supersededBy, undefined)
      } finally {
        cleanup()
      }
    })
  }
})

describe('task telemetry', () => {
  const stores = [
    { name: 'memória', open: () => ({ store: new MemoryWorkflowSessionStore(), cleanup: () => undefined }) },
    {
      name: 'sqlite',
      open: () => {
        const directory = mkdtempSync(join(tmpdir(), 'claudebr-telemetry-'))
        const store = new SqliteWorkflowSessionStore(join(directory, 'events.sqlite'))
        return { store, cleanup: () => { store.close(); rmSync(directory, { recursive: true, force: true }) } }
      },
    },
  ]

  for (const { name, open } of stores) {
    test(`${name}: preserves null separately from known zero and is idempotent by turn`, async () => {
      const { store, cleanup } = open()
      try {
        const zero = taskTelemetry()
        const unknown = taskTelemetry({
          turnId: 'turn-telemetry-2',
          estimatedCostUsd: null,
          unpricedRounds: 1,
          inputTokens: null,
          outputTokens: null,
          cacheReadTokens: null,
          rounds: 1,
          outcome: 'cancelled',
        })
        assert.equal(await store.saveTaskTelemetry(zero), true)
        assert.equal(await store.saveTaskTelemetry({ ...zero, wallMs: 99 }), false)
        assert.equal(await store.saveTaskTelemetry(unknown), true)

        assert.deepEqual(await store.listTaskTelemetry('conv-telemetry'), [zero, unknown])
      } finally {
        cleanup()
      }
    })

    test(`${name}: deleting a conversation also removes its task summaries`, async () => {
      const { store, cleanup } = open()
      try {
        await store.saveTaskTelemetry(taskTelemetry())
        await store.deleteConversation('conv-telemetry')
        assert.deepEqual(await store.listTaskTelemetry('conv-telemetry'), [])
      } finally {
        cleanup()
      }
    })
  }

  test('sqlite: task summaries survive reopening the workflow database', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claudebr-telemetry-reopen-'))
    const path = join(directory, 'events.sqlite')
    try {
      const first = new SqliteWorkflowSessionStore(path)
      await first.saveTaskTelemetry(taskTelemetry({ turnId: 'turn-reopen' }))
      first.close()

      const reopened = new SqliteWorkflowSessionStore(path)
      assert.deepEqual(await reopened.listTaskTelemetry('conv-telemetry'), [
        taskTelemetry({ turnId: 'turn-reopen' }),
      ])
      reopened.close()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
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
    assert.equal(migrated.record.projectRoot, undefined)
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

// The history grew with no way to prune it from the interface: the only way
// out was SQL by hand. Deleting has to take the three tables together, or a
// conversation leaves its legs and events behind as unreachable rows.
describe('deleting a conversation', () => {
  const stores = [
    { name: 'memória', open: () => ({ store: new MemoryWorkflowSessionStore(), cleanup: () => undefined }) },
    {
      name: 'sqlite',
      open: () => {
        const directory = mkdtempSync(join(tmpdir(), 'claudebr-delete-'))
        const store = new SqliteWorkflowSessionStore(join(directory, 'events.sqlite'))
        return { store, cleanup: () => { store.close(); rmSync(directory, { recursive: true, force: true }) } }
      },
    },
  ]

  for (const { name, open } of stores) {
    test(`${name}: removes the conversation with its legs and events`, async () => {
      const { store, cleanup } = open()
      try {
        for (const id of ['conversa-1', 'conversa-2']) {
          await store.saveConversation(newConversationRecord(id, Date.now()))
          await store.saveLeg(id, {
            providerId: 'primary',
            sessionId: `sessao-${id}`,
            createdAt: Date.now(),
            lastUsedAt: Date.now(),
            syncedThroughSeq: 0,
          })
          await store.appendEvents(id, [{ payload: { type: 'user', text: id } }])
        }

        await store.deleteConversation('conversa-1')

        assert.equal(await store.loadConversation('conversa-1'), undefined)
        // The leg index must go with it, or a stale session id would resolve
        // back to a conversation that no longer exists.
        assert.equal(await store.findConversationBySessionId('sessao-conversa-1'), undefined)
        const listed = await store.listConversations(10)
        assert.deepEqual(listed.map(entry => entry.conversationId), ['conversa-2'])

        // The neighbour is untouched.
        const survivor = await store.loadConversation('conversa-2')
        assert.equal(survivor?.events.length, 1)
      } finally {
        cleanup()
      }
    })

    test(`${name}: deleting something that is not there is not an error`, async () => {
      const { store, cleanup } = open()
      try {
        await store.deleteConversation('nunca-existiu')
      } finally {
        cleanup()
      }
    })
  }
})

// The in-memory guard in the turn only covers one process. A redelivery that
// crosses a restart, or a second writer, must not be able to write the same
// Codex item twice into the durable log.
describe('item identity is unique in the log', () => {
  const stores = [
    { name: 'memória', open: () => ({ store: new MemoryWorkflowSessionStore(), cleanup: () => undefined }) },
    {
      name: 'sqlite',
      open: () => {
        const directory = mkdtempSync(join(tmpdir(), 'claudebr-store-'))
        const store = new SqliteWorkflowSessionStore(join(directory, 'events.sqlite'))
        return { store, cleanup: () => { store.close(); rmSync(directory, { recursive: true, force: true }) } }
      },
    },
  ]

  for (const { name, open } of stores) {
    test(`${name}: an item already written is never appended twice`, async () => {
      const { store, cleanup } = open()
      try {
        const record = newConversationRecord('conversa-1', Date.now())
        await store.saveConversation(record)
        await store.appendEvents('conversa-1', [
          { payload: { type: 'codex_activity', itemId: 'exec-1' } },
        ])
        await store.appendEvents('conversa-1', [
          { payload: { type: 'codex_activity', itemId: 'exec-1' } },
          { payload: { type: 'codex_activity', itemId: 'exec-2' } },
          // Events with no item identity are unrelated and stay unaffected.
          { payload: { type: 'assistant', html: '<p>a</p>' } },
          { payload: { type: 'assistant', html: '<p>b</p>' } },
        ])

        const state = await store.loadConversation('conversa-1')
        const items = (state?.events ?? []).map(entry => entry.payload.itemId).filter(Boolean)
        assert.deepEqual(items, ['exec-1', 'exec-2'])
        assert.equal((state?.events ?? []).filter(entry => entry.payload.type === 'assistant').length, 2)
      } finally {
        cleanup()
      }
    })
  }
})
