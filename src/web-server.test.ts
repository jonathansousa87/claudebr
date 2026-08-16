import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { ModelInfo, PermissionUpdate, SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { AddressInfo } from 'node:net'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { CodexAppServer, type CodexTurnResult } from './codex-app-server.js'
import { MemoryTranslationCache } from './translation-cache.js'
import { MemoryWorkflowSessionStore } from './workflow-sessions.js'
import {
  createWebServer,
  runConsensusDebate,
  type ConsensusDebate,
  askUserQuestionPermissionHook,
  cancelledQuestionResult,
  codexElicitationResult,
  consensusPreparationPrompt,
  editPreview,
  parseAttachments,
  permissionPresentation,
  permissionRules,
  promptWithAttachments,
  readCodexThreadMapping,
  readPersistedSessionHistory,
  requestedCodexModel,
  sessionHistoryBlocks,
  sessionMessageText,
  visibleResultFallback,
  webPermissionMode,
  writeCodexThreadMapping,
  writePersistedSessionHistory,
} from './web-server.js'

describe('Claude and Codex orchestration', () => {
  test('keeps Codex startup under the server orchestrator', () => {
    const prompt = consensusPreparationPrompt('Revise as alterações atuais.')

    assert.match(prompt, /não execute nem invoque o comando `codex`/i)
    assert.match(prompt, /orquestrador iniciará o Codex/i)
    assert.match(prompt, /TAREFA DO USUÁRIO:\nRevise as alterações atuais\./)
  })

  test('accepts only Codex models advertised by app-server', () => {
    const models = [{ id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true }]

    assert.equal(requestedCodexModel('', models), undefined)
    assert.equal(requestedCodexModel('gpt-5.6-sol', models), 'gpt-5.6-sol')
    assert.throws(() => requestedCodexModel('modelo-inexistente', models), /Modelo do Codex inválido/)
  })

  test('maps browser answers to the Codex elicitation protocol without granting permissions', () => {
    assert.deepEqual(codexElicitationResult({ choice: 'once', content: { scope: 'current' } }), {
      action: 'accept',
      content: { scope: 'current' },
    })
    assert.deepEqual(codexElicitationResult({ choice: 'deny' }), {
      action: 'decline',
      content: null,
    })
    assert.deepEqual(codexElicitationResult({ choice: 'once', content: null }), {
      action: 'accept',
      content: null,
    })
  })
})

describe('interactive questions', () => {
  test('forces AskUserQuestion through the web permission callback in every mode', async () => {
    assert.deepEqual(await askUserQuestionPermissionHook(), {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: 'The web client must render this question for the user.',
      },
    })
  })

  test('lets the user close questions without submitting an empty answer', () => {
    assert.deepEqual(cancelledQuestionResult('deny'), {
      behavior: 'deny',
      message: 'The user chose not to answer these questions. Continue without an answer.',
    })
    assert.equal(cancelledQuestionResult(undefined), undefined)
  })
})

describe('result fallback', () => {
  test('hides the SDK marker emitted after a tool-only turn', () => {
    assert.equal(visibleResultFallback('No response requested.'), undefined)
    assert.equal(visibleResultFallback(' no response was requested! '), undefined)
  })

  test('preserves a real final response when no assistant event was emitted', () => {
    assert.equal(visibleResultFallback('  Changes completed successfully.  '), 'Changes completed successfully.')
  })
})

describe('code change previews', () => {
  test('builds a removal and addition preview for Edit', () => {
    assert.deepEqual(
      editPreview('Edit', {
        file_path: 'C:\\projeto\\app.ts',
        old_string: 'const enabled = false\nrun(enabled)',
        new_string: 'const enabled = true\nrun(enabled)',
      }),
      {
        path: 'C:\\projeto\\app.ts',
        operation: 'edit',
        removed: ['const enabled = false', 'run(enabled)'],
        added: ['const enabled = true', 'run(enabled)'],
        truncated: false,
      },
    )
  })

  test('renders a new file as additions', () => {
    assert.deepEqual(editPreview('Write', { file_path: '/tmp/new.ts', content: 'one\ntwo' }), {
      path: '/tmp/new.ts',
      operation: 'write',
      removed: [],
      added: ['one', 'two'],
      truncated: false,
    })
  })
})

describe('file attachments', () => {
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  test('validates an image and builds a multimodal SDK user message', async () => {
    const images = parseAttachments([
      { name: 'captura.png', mediaType: 'image/png', data: pngSignature.toString('base64') },
    ])
    const prepared = promptWithAttachments('Inspect this screenshot.', images)
    const messages = []
    for await (const message of prepared) messages.push(message)
    assert.equal(messages.length, 1)
    assert.deepEqual(messages[0]?.message.content, [
      {
        type: 'image',
        source: {
          type: 'base64',
          media_type: 'image/png',
          data: pngSignature.toString('base64'),
        },
      },
      { type: 'text', text: 'Inspect this screenshot.' },
    ])
  })

  test('uses streaming input without images so the active permission mode can change', async () => {
    const messages = []
    for await (const message of promptWithAttachments('Inspect the project.', [])) {
      messages.push(message)
    }

    assert.equal(messages.length, 1)
    assert.equal(messages[0]?.message.content, 'Inspect the project.')
  })

  test('marks steering input for immediate delivery to the active query', async () => {
    const messages = []
    for await (const message of promptWithAttachments('Change direction.', [], 'now')) {
      messages.push(message)
    }

    assert.equal(messages.length, 1)
    assert.equal(messages[0]?.priority, 'now')
    assert.equal(messages[0]?.message.content, 'Change direction.')
  })

  test('rejects content that does not match the declared image format', () => {
    assert.throws(
      () =>
        parseAttachments([
          {
            name: 'fake.png',
            mediaType: 'image/png',
            data: Buffer.from('not an image').toString('base64'),
          },
        ]),
      /does not match/,
    )
  })

  test('sends PDFs and UTF-8 source files as native document blocks', async () => {
    const pdf = Buffer.from('%PDF-1.7\nexample')
    const source = Buffer.from('const answer = 42\n', 'utf8')
    const attachments = parseAttachments([
      { name: 'requisitos.pdf', mediaType: 'application/pdf', data: pdf.toString('base64') },
      { name: 'app.ts', mediaType: 'text/plain', data: source.toString('base64') },
    ])
    const messages = []
    for await (const message of promptWithAttachments('Review these files.', attachments)) {
      messages.push(message)
    }

    assert.deepEqual(messages[0]?.message.content, [
      {
        type: 'document',
        title: 'requisitos.pdf',
        source: { type: 'base64', media_type: 'application/pdf', data: pdf.toString('base64') },
      },
      {
        type: 'document',
        title: 'app.ts',
        source: { type: 'text', media_type: 'text/plain', data: 'const answer = 42\n' },
      },
      { type: 'text', text: 'Review these files.' },
    ])
  })

  test('rejects a file that only claims to be a PDF', () => {
    assert.throws(
      () =>
        parseAttachments([
          {
            name: 'fake.pdf',
            mediaType: 'application/pdf',
            data: Buffer.from('not a pdf').toString('base64'),
          },
        ]),
      /not a valid PDF/,
    )
  })
})

describe('web permission modes', () => {
  test('accepts the four safe modes exposed by the interface', () => {
    assert.equal(webPermissionMode('default'), 'default')
    assert.equal(webPermissionMode('acceptEdits'), 'acceptEdits')
    assert.equal(webPermissionMode('plan'), 'plan')
    assert.equal(webPermissionMode('auto'), 'auto')
  })

  test('does not expose modes that bypass or suppress permission prompts', () => {
    assert.equal(webPermissionMode('bypassPermissions'), undefined)
    assert.equal(webPermissionMode('dontAsk'), undefined)
  })
})

describe('web permission scopes', () => {
  test('separates session rules from project-local persistent rules', () => {
    const base = {
      type: 'addRules' as const,
      rules: [{ toolName: 'Read' }],
      behavior: 'allow' as const,
    }
    const suggestions: PermissionUpdate[] = [
      { ...base, destination: 'session' },
      { ...base, destination: 'localSettings' },
      { ...base, destination: 'userSettings' },
    ]

    const result = permissionRules(suggestions)
    assert.deepEqual(result.session, [suggestions[0]])
    assert.deepEqual(result.persistent, [suggestions[1]])
  })
})

describe('Codex thread mapping', () => {
  test('maps one persistent Codex thread to each Claude session', async () => {
    const cache = new MemoryTranslationCache()

    await writeCodexThreadMapping(cache, 'claude-session-a', 'codex-thread-a')
    await writeCodexThreadMapping(cache, 'claude-session-b', 'codex-thread-b')

    assert.equal(await readCodexThreadMapping(cache, 'claude-session-a'), 'codex-thread-a')
    assert.equal(await readCodexThreadMapping(cache, 'claude-session-b'), 'codex-thread-b')
    assert.equal(await readCodexThreadMapping(cache, 'claude-session-c'), undefined)
  })
})

describe('plan approval', () => {
  test('renders ExitPlanMode Markdown instead of escaped JSON', () => {
    const presentation = permissionPresentation('ExitPlanMode', {
      plan: '# Plano\n\nO cliente\npelo atendente.\n\n- Primeiro passo\n- `npm test`',
      source: 'planner',
    })

    assert.deepEqual(presentation.details, { source: 'planner' })
    assert.match(presentation.planHtml ?? '', /<h1>Plano<\/h1>/)
    assert.match(presentation.planHtml ?? '', /<li>Primeiro passo<\/li>/)
    assert.match(presentation.planHtml ?? '', /<code>npm test<\/code>/)
    assert.match(presentation.planHtml ?? '', /O cliente<br>\s*pelo atendente\./)
    assert.doesNotMatch(presentation.planHtml ?? '', /\\n/)
  })

  test('keeps regular permission details as structured data', () => {
    assert.deepEqual(permissionPresentation('Read', { file_path: '/project/file.ts' }), {
      details: { file_path: '/project/file.ts' },
    })
  })
})

describe('session history', () => {
  test('persists the rendered history independently from browser storage', async () => {
    const cache = new MemoryTranslationCache()
    const history = [
      { type: 'user', text: 'Verifique o arquivo', attachments: [] },
      { type: 'assistant', html: '<p>O arquivo está correto.</p>', model: 'sonnet' },
    ]

    await writePersistedSessionHistory(cache, 'session-123', history)

    assert.deepEqual(await readPersistedSessionHistory(cache, 'session-123'), history)
    assert.equal(await readPersistedSessionHistory(cache, 'another-session'), undefined)
  })

  test('keeps only visible text blocks from transcript messages', () => {
    const entry = {
      message: {
        content: [
          { type: 'thinking', thinking: 'hidden' },
          { type: 'text', text: 'Visible answer' },
          { type: 'tool_use', name: 'Read' },
          { type: 'text', text: 'Second paragraph' },
        ],
      },
    } as SessionMessage

    assert.equal(sessionMessageText(entry), 'Visible answer\n\nSecond paragraph')
  })

  test('reconstructs the visual message, model, image, tool and diff events', () => {
    const entries = [
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png', data: 'aW1hZ2U=' },
            },
            {
              type: 'document',
              title: 'requirements.pdf',
              source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' },
            },
            {
              type: 'document',
              title: 'app.ts',
              source: { type: 'text', media_type: 'text/plain', data: 'const value = 1' },
            },
            { type: 'text', text: 'Inspect this image' },
          ],
        },
      },
      {
        type: 'assistant',
        message: {
          model: 'claude-sonnet-4-5',
          content: [
            { type: 'text', text: 'I found the issue.' },
            {
              type: 'tool_use',
              name: 'Edit',
              input: {
                file_path: 'C:\\project\\app.ts',
                old_string: 'const value = 1',
                new_string: 'const value = 2',
              },
            },
            { type: 'tool_use', name: 'AskUserQuestion', input: { questions: [] } },
          ],
        },
      },
    ] as SessionMessage[]

    assert.deepEqual(sessionHistoryBlocks(entries), [
      {
        type: 'user',
        text: 'Inspect this image',
        attachments: [
          {
            previewUrl: 'data:image/png;base64,aW1hZ2U=',
            name: 'Imagem da sessão',
            mediaType: 'image/png',
          },
          { name: 'requirements.pdf', mediaType: 'application/pdf' },
          { name: 'app.ts', mediaType: 'text/plain' },
        ],
      },
      { type: 'assistant', text: 'I found the issue.', model: 'claude-sonnet-4-5' },
      {
        type: 'activity',
        toolName: 'Edit',
        details:
          '{\n  "file_path": "C:\\\\project\\\\app.ts",\n  "old_string": "const value = 1",\n  "new_string": "const value = 2"\n}',
        diff: {
          path: 'C:\\project\\app.ts',
          operation: 'edit',
          removed: ['const value = 1'],
          added: ['const value = 2'],
          truncated: false,
        },
      },
    ])
  })
})

/** A Codex process that accepts the handshake and then goes silent. */
function unresponsiveCodexProcess(): ChildProcessWithoutNullStreams {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough
    stdout: PassThrough
    stderr: PassThrough
    kill: () => boolean
  }
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = () => true
  child.stdin.resume()
  return child as unknown as ChildProcessWithoutNullStreams
}

type RunningServer = {
  origin: string
  get: (path: string) => Promise<Response>
  close: () => Promise<void>
}

async function withServer(overrides: Partial<Parameters<typeof createWebServer>[0]>): Promise<RunningServer> {
  const server = createWebServer({
    cwd: process.cwd(),
    translate: false,
    resolvePermissionMode: async () => 'default',
    fetchClaudeCatalog: async () => ({ commands: [], models: [] }),
    validateProviderProfiles: async () => ({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: false, issue: 'missing-config' },
    }),
    createCodex: () => ({
      probe: async () => ({ available: false, error: 'Codex desativado neste teste.' }),
      listModels: async () => [],
      startOrResumeThread: async () => 'codex-thread-test',
      runTurn: async () => codexTurn(''),
      close: () => undefined,
    }),
    ...overrides,
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`
  return {
    origin,
    get: path => fetch(`${origin}${path}`),
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

function codexTurn(text: string): CodexTurnResult {
  return { text, reasoning: '', rawReasoning: '', status: 'completed' }
}

describe('browser module allowlist', () => {
  test('serves every imported module and refuses an unknown JavaScript path', async () => {
    const running = await withServer({})
    try {
      for (const path of [
        '/app.js',
        '/conversation-scroll.js',
        '/code-graph-panel.js',
        '/impeccable-controller.js',
        '/interactions.js',
        '/provider-model-manager.js',
        '/prompt-library.js',
      ]) {
        const response = await running.get(path)
        assert.equal(response.status, 200, path)
        assert.match(response.headers.get('content-type') ?? '', /^text\/javascript/)
        assert.ok((await response.text()).length > 40, path)
      }
      assert.equal((await running.get('/arquivo-inexistente.js')).status, 404)
    } finally {
      await running.close()
    }
  })
})

type DebateRecord = {
  phases: string[]
  claudePrompts: string[]
  claudePolicies: Array<Parameters<ConsensusDebate['runClaudeRound']>[1]>
  codexPrompts: string[]
  debate: ConsensusDebate
}

function recordedDebate(
  replies: string[],
  overrides: Partial<ConsensusDebate> = {},
): DebateRecord {
  const phases: string[] = []
  const claudePrompts: string[] = []
  const claudePolicies: Array<Parameters<ConsensusDebate['runClaudeRound']>[1]> = []
  const codexPrompts: string[] = []
  return {
    phases,
    claudePrompts,
    claudePolicies,
    codexPrompts,
    debate: {
      codex: {
        startOrResumeThread: async () => 'codex-thread-1',
        runTurn: async (_threadId, prompt) => {
          codexPrompts.push(prompt)
          return codexTurn(replies[codexPrompts.length - 1] ?? replies[replies.length - 1] ?? '')
        },
      },
      cache: new MemoryTranslationCache(),
      sessionId: 'sessao-claude',
      prompt: 'Revise as alterações atuais.',
      claudePosition: 'Posição inicial do Claude.',
      runClaudeRound: async (prompt, policy) => {
        claudePrompts.push(prompt)
        claudePolicies.push(policy)
        return `Posição revisada ${claudePrompts.length}`
      },
      emit: event => {
        if (event.type === 'consensus') phases.push(String(event.phase))
      },
      appendHistory: async () => undefined,
      requestElicitation: async () => ({}),
      ...overrides,
    },
  }
}

describe('Claude and Codex consensus loop', () => {
  test('returns the agreed outcome so the orchestrator can start implementation', async () => {
    const recorded = recordedDebate(['Concordo com a solução.\nCONSENSO: SIM'])

    const result = await runConsensusDebate(recorded.debate)

    assert.deepEqual(recorded.phases, ['started', 'codex', 'reached', 'ready'])
    assert.deepEqual(result, { outcome: 'reached', round: 1 })
    assert.equal(recorded.codexPrompts.length, 1)
    assert.equal(recorded.claudePrompts.length, 0)
  })

  test('stops at an impasse after six rounds instead of faking agreement', async () => {
    const recorded = recordedDebate(['Ainda discordo.\nCONSENSO: NÃO'])

    const result = await runConsensusDebate(recorded.debate)

    assert.deepEqual(recorded.phases, [
      'started',
      'codex', 'claude',
      'codex', 'claude',
      'codex', 'claude',
      'codex', 'claude',
      'codex', 'claude',
      'codex', 'impasse',
    ])
    assert.equal(recorded.codexPrompts.length, 6)
    // Five revision rounds, and no round that concludes the user's task.
    assert.equal(recorded.claudePrompts.length, 5)
    assert.equal(recorded.claudePrompts.some(prompt => /chegaram a consenso/.test(prompt)), false)
    assert.equal(recorded.claudePolicies.length, 5)
    assert.deepEqual(result, { outcome: 'impasse', rounds: 6 })
    for (const policy of recorded.claudePolicies) {
      assert.deepEqual(policy?.tools, [])
      assert.deepEqual(policy?.disallowedTools, ['mcp__*'])
      assert.equal(policy?.ephemeral, true)
      assert.equal(policy?.maxTurns, 1)
      assert.equal(policy?.effort, 'low')
      assert.ok((policy?.maxBudgetUsd ?? Infinity) <= 0.35)
    }
  })

  test('sends the original task to Codex only once and bounds exchanged positions', async () => {
    const oversized = 'divergência '.repeat(2_000)
    const recorded = recordedDebate([oversized, 'Concordo.\nCONSENSO: SIM'])

    await runConsensusDebate(recorded.debate)

    assert.match(recorded.codexPrompts[0] ?? '', /Tarefa original do usuário/)
    assert.match(recorded.codexPrompts[0] ?? '', /verifique o projeto/i)
    assert.doesNotMatch(recorded.codexPrompts[1] ?? '', /Tarefa original do usuário/)
    assert.doesNotMatch(recorded.codexPrompts[1] ?? '', /verifique o projeto/i)
    assert.match(recorded.codexPrompts[1] ?? '', /não use ferramentas/i)
    assert.ok((recorded.claudePrompts[0]?.length ?? Infinity) < 10_000)
    assert.ok((recorded.codexPrompts[1]?.length ?? Infinity) < 10_000)
  })

  test('resumes the Codex thread already mapped to the Claude session', async () => {
    const cache = new MemoryTranslationCache()
    await writeCodexThreadMapping(cache, 'sessao-claude', 'codex-thread-antiga')
    const requested: Array<string | undefined> = []
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      cache,
      codex: {
        startOrResumeThread: async threadId => {
          requested.push(threadId)
          return threadId ?? 'codex-thread-nova'
        },
        runTurn: async () => codexTurn('Concordo.\nCONSENSO: SIM'),
      },
    })

    await runConsensusDebate(recorded.debate)

    assert.deepEqual(requested, ['codex-thread-antiga'])
    assert.equal(await readCodexThreadMapping(cache, 'sessao-claude'), 'codex-thread-antiga')
  })

  test('persists the replacement thread when Codex refuses the mapped one', async () => {
    const cache = new MemoryTranslationCache()
    await writeCodexThreadMapping(cache, 'sessao-claude', 'codex-thread-antiga')
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      cache,
      codex: {
        startOrResumeThread: async () => 'codex-thread-nova',
        runTurn: async () => codexTurn('Concordo.\nCONSENSO: SIM'),
      },
    })

    await runConsensusDebate(recorded.debate)

    assert.equal(await readCodexThreadMapping(cache, 'sessao-claude'), 'codex-thread-nova')
  })

  test('runs preparation ephemerally without consuming a provider technical leg', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => [assistantText('sessao-efemera', 'Posição inicial.'), successResult('sessao-efemera')],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-reviewer', displayName: 'Codex reviewer', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Plano aprovado.\nCONSENSO: SIM'),
        close: () => undefined,
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Planeje a correção.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        }),
      }).then(readStream)

      assert.equal(captured.length, 1)
      assert.equal(captured[0]?.options.persistSession, false)
      assert.equal(captured[0]?.options.resume, undefined)
      assert.equal(captured[0]?.options.maxTurns, 8)
      assert.equal(captured[0]?.options.maxBudgetUsd, 1.5)
      assert.equal(captured[0]?.options.effort, 'medium')
      assert.equal((captured[0]?.options.tools as string[]).includes('Bash'), false)
      assert.equal((captured[0]?.options.tools as string[]).includes('Edit'), false)

      const conversationId = String(events.find(event => event.type === 'done')?.conversationId)
      const state = await store.loadConversation(conversationId)
      assert.equal(state?.legs.find(leg => leg.providerId === 'primary')?.sessionId, undefined)
      assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'ready'))
    } finally {
      await running.close()
    }
  })

  test('automatically hands an agreed plan to the first ready OmniRoute implementer', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => captured.length === 1
          ? [assistantText('sessao-planejamento', 'Plano inicial.'), successResult('sessao-planejamento')]
          : [assistantText('sessao-deepseek', 'Implementação concluída.'), successResult('sessao-deepseek')],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({
        entries: [{ id: 'deepseek', label: 'DeepSeek Flash V4' }],
      }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-reviewer', displayName: 'Codex reviewer', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Plano aprovado.\nCONSENSO: SIM'),
        close: () => undefined,
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Planeje e implemente a correção.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        }),
      }).then(readStream)

      assert.equal(captured.length, 2)
      assert.equal(captured[0]?.options.persistSession, false)
      assert.equal(captured[1]?.options.model, 'deepseek')
      assert.notEqual(captured[1]?.options.persistSession, false)
      assert.match(String(captured[1]?.prompt), /CONTEXTO TRANSFERIDO/)
      assert.match(String(captured[1]?.prompt), /implement/i)
      assert.ok(events.some(event =>
        event.type === 'consensus' && event.phase === 'implementing' && event.modelId === 'deepseek'))
      assert.match(
        String(events.find(event => event.type === 'provider_transfer')?.text),
        /Assinatura Anthropic \/ Opus → Implementador econômico \/ DeepSeek Flash V4/,
      )
      const done = events.find(event => event.type === 'done')
      assert.equal(done?.providerId, 'implementer')
      assert.equal(done?.modelId, 'deepseek')
      const state = await store.loadConversation(String(done?.conversationId))
      assert.equal(state?.record.activeProviderId, 'implementer')
      assert.equal(state?.legs.find(leg => leg.providerId === 'implementer')?.sessionId, 'sessao-deepseek')
    } finally {
      await running.close()
    }
  })

  test('does not fall back to the subscription when consensus has no ready implementer', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sessao-planejamento', 'Plano inicial.'), successResult('sessao-planejamento')],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'reviewer', displayName: 'Reviewer', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Aprovado.\nCONSENSO: SIM'),
        close: () => undefined,
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Planeje.', providerId: 'primary', modelId: 'opus', consensus: true }),
      }).then(readStream)

      assert.equal(captured.length, 1)
      assert.ok(events.some(event =>
        event.type === 'consensus' && event.phase === 'implementation_unavailable'))
    } finally {
      await running.close()
    }
  })
})

describe('provider profile discovery', () => {
  test('publishes primary models in the initial grouped catalog', async () => {
    let releaseCatalog: (() => void) | undefined
    const catalogReady = new Promise<void>(resolve => {
      releaseCatalog = resolve
    })
    const running = await withServer({
      fetchClaudeCatalog: async () => {
        await catalogReady
        return {
          commands: [],
          models: [
            { value: 'default', displayName: 'Padrão', description: '' },
            { value: 'sonnet', displayName: 'Sonnet', description: '' },
            { value: 'opus', displayName: 'Opus', description: '' },
          ],
        }
      },
    })
    try {
      const stateRequest = running.get('/api/state').then(response => response.json())
      await new Promise(resolve => setImmediate(resolve))
      releaseCatalog?.()
      const state = await stateRequest
      const primary = state.providerCatalog.groups.find(
        (group: { providerId: string }) => group.providerId === 'primary',
      )

      assert.deepEqual(
        primary.options.map((option: { modelId: string }) => option.modelId),
        ['default', 'sonnet', 'opus'],
      )
    } finally {
      await running.close()
    }
  })

  test('publishes checking immediately and settles atomically without blocking /api/state', async () => {
    let settleValidation: ((value: {
      primary: { id: 'primary'; ready: true }
      implementer: { id: 'implementer'; ready: true }
    }) => void) | undefined
    const validation = new Promise<{
      primary: { id: 'primary'; ready: true }
      implementer: { id: 'implementer'; ready: true }
    }>(resolve => {
      settleValidation = resolve
    })
    const probed: string[] = []
    const running = await withServer({
      validateProviderProfiles: () => validation,
      probeClaudeProfile: async profile => {
        probed.push(profile.id)
      },
    })
    try {
      const stateStarted = Date.now()
      const state = await running.get('/api/state')
      assert.equal(state.status, 200)
      assert.ok(Date.now() - stateStarted < 2_000)

      const checking = await running.get('/api/providers')
      assert.deepEqual(await checking.json(), {
        status: 'checking',
        profiles: [
          { id: 'primary', role: 'subscription', label: 'Assinatura Anthropic', ready: false },
          { id: 'implementer', role: 'gateway', label: 'Implementador econômico', ready: false },
        ],
      })

      settleValidation?.({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      })
      await new Promise(resolve => setImmediate(resolve))

      const settled = await running.get('/api/providers')
      assert.deepEqual(await settled.json(), {
        status: 'settled',
        profiles: [
          { id: 'primary', role: 'subscription', label: 'Assinatura Anthropic', ready: true },
          { id: 'implementer', role: 'gateway', label: 'Implementador econômico', ready: true },
        ],
      })
      assert.deepEqual(probed, ['implementer'])
    } finally {
      await running.close()
    }
  })

  test('settles a stuck implementer probe as unavailable', async () => {
    const running = await withServer({
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      }),
      probeClaudeProfile: async () => new Promise<void>(() => undefined),
      providerProbeTimeoutMs: 20,
    })
    try {
      await new Promise(resolve => setTimeout(resolve, 40))
      const response = await running.get('/api/providers')
      assert.deepEqual(await response.json(), {
        status: 'settled',
        profiles: [
          { id: 'primary', role: 'subscription', label: 'Assinatura Anthropic', ready: true },
          {
            id: 'implementer',
            role: 'gateway',
            label: 'Implementador econômico',
            ready: false,
            issue: 'unavailable',
          },
        ],
      })
    } finally {
      await running.close()
    }
  })

  test('does not start an implementer probe after the server closes', async () => {
    let settleValidation: ((value: {
      primary: { id: 'primary'; ready: true }
      implementer: { id: 'implementer'; ready: true }
    }) => void) | undefined
    const validation = new Promise<{
      primary: { id: 'primary'; ready: true }
      implementer: { id: 'implementer'; ready: true }
    }>(resolve => {
      settleValidation = resolve
    })
    let probes = 0
    const running = await withServer({
      validateProviderProfiles: () => validation,
      probeClaudeProfile: async () => {
        probes += 1
      },
    })

    await running.close()
    settleValidation?.({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: true },
    })
    await new Promise(resolve => setImmediate(resolve))

    assert.equal(probes, 0)
  })
})

describe('web server startup with a broken Codex', () => {
  test('serves the initial state without waiting for Codex discovery', async () => {
    let catalogLoads = 0
    // The production request timeout: the endpoint must be fast because it does
    // not wait for discovery, not because the timeout was shortened.
    const running = await withServer({
      createCodex: () => new CodexAppServer(process.cwd(), unresponsiveCodexProcess),
      fetchClaudeCatalog: async () => {
        catalogLoads += 1
        return { commands: [], models: [{ value: 'default', displayName: 'Padrão' } as unknown as ModelInfo] }
      },
    })
    try {
      const started = Date.now()
      const response = await running.get('/api/state')
      const state = (await response.json()) as { codex: { status: string; models: unknown[] } }

      assert.equal(response.status, 200)
      assert.equal(state.codex.status, 'checking')
      assert.deepEqual(state.codex.models, [])
      assert.ok(Date.now() - started < 2_000, 'a carga inicial não pode esperar a descoberta')

      // Polling uses /api/codex, which never touches the Claude catalog.
      const polled = await running.get('/api/codex')
      assert.equal((await polled.json() as { status: string }).status, 'checking')
      assert.equal(catalogLoads, 1)
    } finally {
      await running.close()
    }
  })

  test('reports the settled Codex snapshot on /api/codex', async () => {
    const running = await withServer({
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true }],
        startOrResumeThread: async () => 'codex-thread-1',
        runTurn: async () => codexTurn(''),
        close: () => undefined,
      }),
    })
    try {
      const settled = (await (await running.get('/api/codex')).json()) as {
        status: string
        available: boolean
        models: Array<{ id: string }>
      }

      assert.equal(settled.status, 'available')
      assert.equal(settled.available, true)
      // available is only published once the model list settled with it.
      assert.deepEqual(settled.models.map(model => model.id), ['gpt-5.6-sol'])
    } finally {
      await running.close()
    }
  })

  test('keeps the configured permission mode when the Claude catalog fails', async () => {
    const running = await withServer({
      resolvePermissionMode: async () => 'plan',
      fetchClaudeCatalog: async () => {
        throw new Error('Claude Code não respondeu.')
      },
    })
    try {
      const response = await running.get('/api/state')
      const state = (await response.json()) as { permissionMode: string; catalogError?: string }

      assert.equal(response.status, 200)
      assert.equal(state.permissionMode, 'plan')
      assert.match(state.catalogError ?? '', /não respondeu/)
    } finally {
      await running.close()
    }
  })

  test('validates a turn without waiting for Codex discovery', async () => {
    const running = await withServer({
      createCodex: () => new CodexAppServer(process.cwd(), unresponsiveCodexProcess),
    })
    try {
      const started = Date.now()
      const response = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Revise o projeto.', codexModel: 'modelo-inexistente' }),
      })

      // Rejected before any Claude query starts, so this proves the handler no
      // longer awaits discovery; it does not exercise a full turn.
      assert.equal(response.status, 400)
      assert.match((await response.json() as { error: string }).error, /Modelo do Codex inválido/)
      assert.ok(Date.now() - started < 2_000, 'o turno não pode esperar a descoberta')
    } finally {
      await running.close()
    }
  })
})

describe('Impeccable web installation', () => {
  test('reports provider installation status for the current project', async () => {
    const running = await withServer({
      impeccable: {
        detect: async cwd => {
          assert.equal(cwd, process.cwd())
          return { installed: false, claude: true, codex: false }
        },
        install: async () => undefined,
      },
    })
    try {
      const response = await running.get('/api/impeccable')
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), {
        installed: false,
        claude: true,
        codex: false,
        running: false,
      })
    } finally {
      await running.close()
    }
  })

  test('streams installer progress and publishes the final status', async () => {
    let installed = false
    const running = await withServer({
      impeccable: {
        detect: async () => ({ installed, claude: installed, codex: installed }),
        install: async (cwd, options) => {
          assert.equal(cwd, process.cwd())
          options.onOutput?.({ stream: 'stdout', text: 'Installing Claude and Codex\n' })
          installed = true
        },
      },
    })
    try {
      const response = await fetch(`${running.origin}/api/impeccable/install`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'install-impeccable' }),
      })
      const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)

      assert.equal(response.status, 200)
      assert.deepEqual(events.map(event => event.type), ['started', 'output', 'completed'])
      assert.deepEqual(events.at(-1)?.status, { installed: true, claude: true, codex: true })
    } finally {
      await running.close()
    }
  })

  test('cancels an active installation explicitly', async () => {
    let started!: () => void
    const ready = new Promise<void>(resolve => { started = resolve })
    const running = await withServer({
      impeccable: {
        detect: async () => ({ installed: false, claude: false, codex: false }),
        install: async (_cwd, options) => {
          started()
          await new Promise<void>((_resolve, reject) => {
            options.signal?.addEventListener('abort', () => reject(new Error('Instalação cancelada.')), { once: true })
          })
        },
      },
    })
    try {
      const installation = fetch(`${running.origin}/api/impeccable/install`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'install-impeccable' }),
      })
      await ready
      const cancelled = await fetch(`${running.origin}/api/impeccable/cancel`, { method: 'POST' })
      const response = await installation
      const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)

      assert.equal(cancelled.status, 200)
      assert.equal(events.at(-1)?.type, 'cancelled')
    } finally {
      await running.close()
    }
  })

  test('rejects a browser request that did not carry the explicit JSON confirmation', async () => {
    let installCalls = 0
    const running = await withServer({
      impeccable: {
        detect: async () => ({ installed: false, claude: false, codex: false }),
        install: async () => { installCalls += 1 },
      },
    })
    try {
      const response = await fetch(`${running.origin}/api/impeccable/install`, { method: 'POST' })
      assert.equal(response.status, 400)
      assert.equal(installCalls, 0)
    } finally {
      await running.close()
    }
  })
})

describe('code-review-graph web panel', () => {
  const graphSnapshot = {
    state: 'ready' as const,
    graph: {
      nodes: 246,
      edges: 1776,
      files: 13,
      languages: ['typescript', 'javascript'],
      lastUpdated: '2026-08-16T00:00:31',
      builtOnBranch: 'main',
      builtAtCommit: 'abc123',
      currentBranch: 'main',
      currentSha: 'abc123',
    },
  }

  test('returns a graph snapshot without coupling it to the chat state', async () => {
    let inspections = 0
    const running = await withServer({
      codeGraph: {
        inspect: async cwd => {
          assert.equal(cwd, process.cwd())
          inspections += 1
          return graphSnapshot
        },
        update: async () => undefined,
      },
    })
    try {
      const response = await running.get('/api/code-graph')

      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { ...graphSnapshot, updating: false })
      await running.get('/api/code-graph')
      assert.equal(inspections, 2, 'cada consulta deve refletir o índice atual')
    } finally {
      await running.close()
    }
  })

  test('streams an explicit update and returns the refreshed snapshot', async () => {
    let inspections = 0
    const running = await withServer({
      codeGraph: {
        inspect: async () => {
          inspections += 1
          return graphSnapshot
        },
        update: async (cwd, options) => {
          assert.equal(cwd, process.cwd())
          options.onOutput?.({ stream: 'stdout', text: '17 files updated\n' })
        },
      },
    })
    try {
      const response = await fetch(`${running.origin}/api/code-graph/update`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'update-code-graph' }),
      })
      const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)

      assert.equal(response.status, 200)
      assert.deepEqual(events.map(event => event.type), ['started', 'output', 'completed'])
      assert.deepEqual(events.at(-1)?.snapshot, graphSnapshot)
      assert.equal(inspections, 1)
    } finally {
      await running.close()
    }
  })

  test('does not update the graph without an explicit browser confirmation', async () => {
    let updates = 0
    const running = await withServer({
      codeGraph: {
        inspect: async () => graphSnapshot,
        update: async () => { updates += 1 },
      },
    })
    try {
      const response = await fetch(`${running.origin}/api/code-graph/update`, { method: 'POST' })

      assert.equal(response.status, 400)
      assert.equal(updates, 0)
    } finally {
      await running.close()
    }
  })

  test('cancels an active graph update explicitly', async () => {
    let started!: () => void
    const ready = new Promise<void>(resolve => { started = resolve })
    const running = await withServer({
      codeGraph: {
        inspect: async () => graphSnapshot,
        update: async (_cwd, options) => {
          started()
          await new Promise<void>((_resolve, reject) => {
            options.signal?.addEventListener('abort', () => reject(new Error('Atualização cancelada.')), { once: true })
          })
        },
      },
    })
    try {
      const update = fetch(`${running.origin}/api/code-graph/update`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'update-code-graph' }),
      })
      await ready
      const turn = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Analise o projeto.' }),
      })
      const cancellation = await fetch(`${running.origin}/api/code-graph/cancel`, { method: 'POST' })
      const response = await update
      const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)

      assert.equal(turn.status, 409)
      assert.match((await turn.json() as { error: string }).error, /grafo/i)
      assert.equal(cancellation.status, 200)
      assert.equal(events.at(-1)?.type, 'cancelled')
    } finally {
      await running.close()
    }
  })
})

// ---------------------------------------------------------------------------
// Provider switching inside one logical conversation
// ---------------------------------------------------------------------------

type CapturedTurn = { options: Record<string, unknown>; prompt: unknown }

async function capturedPromptText(turn: CapturedTurn | undefined): Promise<string> {
  const prompt = turn?.prompt
  if (typeof prompt === 'string') return prompt
  if (!prompt || typeof (prompt as AsyncIterable<unknown>)[Symbol.asyncIterator] !== 'function') return ''
  const parts: string[] = []
  for await (const raw of prompt as AsyncIterable<{ message?: { content?: unknown } }>) {
    const content = raw.message?.content
    if (typeof content === 'string') parts.push(content)
    if (Array.isArray(content)) {
      for (const block of content as Array<{ type?: string; text?: string }>) {
        if (block.type === 'text' && block.text) parts.push(block.text)
      }
    }
  }
  return parts.join('\n')
}

/** A Query stand-in: proves the turn wiring without spawning a paid CLI. */
function scriptedQuery(
  script: () => Array<Record<string, unknown>>,
  captured: CapturedTurn[],
): never {
  return ((params: { prompt: unknown; options: Record<string, unknown> }) => {
    captured.push({ options: params.options, prompt: params.prompt })
    const iterator = (async function* stream() {
      for (const message of script()) yield message
    })()
    return Object.assign(iterator, {
      initializationResult: async () => ({
        commands: [],
        models: [
          { value: 'default', displayName: 'Padrão', description: '' },
          { value: 'sonnet', displayName: 'Sonnet', description: '' },
        ],
      }),
      supportedCommands: async () => [],
      supportedModels: async () => [],
      setPermissionMode: async () => undefined,
      setModel: async () => undefined,
      streamInput: async () => undefined,
      interrupt: async () => undefined,
      close: () => undefined,
    })
  }) as never
}

function assistantText(sessionId: string, text: string, outputTokens = 20) {
  return {
    type: 'assistant',
    session_id: sessionId,
    parent_tool_use_id: null,
    uuid: `u-${sessionId}-${text.length}`,
    message: { model: 'modelo-x', content: [{ type: 'text', text }], usage: { output_tokens: outputTokens } },
  }
}

function successResult(sessionId: string, outputTokens = 20) {
  return {
    type: 'result',
    subtype: 'success',
    session_id: sessionId,
    uuid: `r-${sessionId}`,
    is_error: false,
    result: 'ok',
    usage: { output_tokens: outputTokens },
  }
}

async function readStream(response: Response): Promise<Array<Record<string, unknown>>> {
  const text = await response.text()
  return text
    .split('\n')
    .filter(Boolean)
    .flatMap(line => {
      try {
        return [JSON.parse(line) as Record<string, unknown>]
      } catch {
        return []
      }
    })
}

async function withSwitchingServer(script: () => Array<Record<string, unknown>>) {
  const captured: CapturedTurn[] = []
  const store = new MemoryWorkflowSessionStore()
  const running = await withServer({
    workflowStore: store,
    createQuery: scriptedQuery(script, captured),
    fetchClaudeCatalog: async () => ({
      commands: [],
      models: [
        { value: 'default', displayName: 'Padrão', description: '', resolvedModel: 'claude-opus-5' },
        { value: 'sonnet', displayName: 'Sonnet', description: '' },
      ],
    }),
    validateProviderProfiles: async () => ({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: true },
    }),
    probeClaudeProfile: async () => ({ commands: [], models: [] }),
    readImplementerModels: async () => ({ entries: [{ id: 'deepseek', label: 'DeepSeek Flash V4' }] }),
  })
  const turn = (body: Record<string, unknown>) =>
    fetch(`${running.origin}/api/turn`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ consensus: false, ...body }),
    })
  return { ...running, captured, store, turn }
}

describe('provider switching inside one conversation', () => {
  test('keeps one logical conversation and opens a separate technical session', async () => {
    let current = 'sess-primary'
    const running = await withSwitchingServer(() => [
      assistantText(current, 'resposta'),
      successResult(current),
    ])
    try {
      await readStream(await running.turn({ prompt: 'primeira tarefa', providerId: 'primary', modelId: 'sonnet' }))
      current = 'sess-gateway'
      const events = await readStream(
        await running.turn({ prompt: 'continue', providerId: 'implementer', modelId: 'deepseek' }),
      )

      const done = events.find(event => event.type === 'done')
      const conversationId = String(done?.conversationId)
      const state = await running.store.loadConversation(conversationId)
      assert.equal(state?.legs.length, 2)
      const primary = state?.legs.find(leg => leg.providerId === 'primary')
      const gateway = state?.legs.find(leg => leg.providerId === 'implementer')
      assert.equal(primary?.sessionId, 'sess-primary')
      assert.equal(gateway?.sessionId, 'sess-gateway')
      assert.equal(state?.record.activeProviderId, 'implementer')
      assert.equal(state?.record.activeModelId, 'deepseek')
    } finally {
      await running.close()
    }
  })

  test('gives an ephemeral consensus a bounded logical history instead of the technical transcript', async () => {
    const captured: CapturedTurn[] = []
    let generatedText = 'Resposta anterior importante.'
    let generatedSession = 'sess-primary'
    const running = await withServer({
      workflowStore: new MemoryWorkflowSessionStore(),
      createQuery: scriptedQuery(
        () => [assistantText(generatedSession, generatedText), successResult(generatedSession)],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'reviewer', displayName: 'Reviewer', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Acordado.\nCONSENSO: SIM'),
        close: () => undefined,
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const first = await fetch(`${running.origin}/api/turn`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Primeira tarefa.', providerId: 'primary', consensus: false }),
      }).then(readStream)
      const conversationId = String(first.find(event => event.type === 'done')?.conversationId)

      generatedText = 'Posição efêmera.'
      generatedSession = 'sess-ephemeral'
      const secondResponse = await fetch(`${running.origin}/api/turn`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Continue a partir da decisão anterior.', conversationId,
          providerId: 'primary', consensus: true, codexModel: 'reviewer',
        }),
      })
      assert.equal(secondResponse.status, 200, await secondResponse.clone().text())
      await readStream(secondResponse)

      assert.equal(captured.length, 2)
      const prompt = await capturedPromptText(captured[1])
      assert.match(prompt, /Primeira tarefa\./)
      assert.match(prompt, /Resposta anterior importante\./)
      assert.match(prompt, /Continue a partir da decisão anterior\./)
      assert.ok(prompt.length <= 30_000)
      assert.equal(captured[1]?.options.persistSession, false)
      assert.equal(captured[1]?.options.resume, undefined)
    } finally {
      await running.close()
    }
  })

  test('never resumes the subscription session inside the gateway profile', async () => {
    let current = 'sess-primary'
    const running = await withSwitchingServer(() => [assistantText(current, 'ok'), successResult(current)])
    try {
      await running.turn({ prompt: 'a', providerId: 'primary', modelId: 'sonnet' }).then(readStream)
      current = 'sess-gateway'
      await running.turn({ prompt: 'b', providerId: 'implementer', modelId: 'deepseek' }).then(readStream)

      const gatewayTurn = running.captured.at(-1)
      assert.equal(gatewayTurn?.options.resume, undefined)
      assert.equal(gatewayTurn?.options.model, 'deepseek')
    } finally {
      await running.close()
    }
  })

  test('passes the chosen gateway model explicitly instead of Default', async () => {
    const running = await withSwitchingServer(() => [
      assistantText('sess-gateway', 'ok'),
      successResult('sess-gateway'),
    ])
    try {
      await running.turn({ prompt: 'a', providerId: 'implementer', modelId: 'deepseek' }).then(readStream)

      assert.equal(running.captured[0]?.options.model, 'deepseek')
      assert.notEqual(running.captured[0]?.options.model, 'default')
    } finally {
      await running.close()
    }
  })

  test('a gateway turn never republishes its rows as the subscription catalog', async () => {
    const running = await withSwitchingServer(() => [
      assistantText('sess-gateway', 'ok'),
      successResult('sess-gateway'),
    ])
    try {
      await running.turn({ prompt: 'a', providerId: 'implementer', modelId: 'deepseek' }).then(readStream)
      const catalog = await running.get('/api/providers/models').then(response => response.json())
      const subscription = catalog.groups.find(
        (group: { providerId: string }) => group.providerId === 'primary',
      )

      assert.equal(
        subscription.options.some((option: { modelId: string }) => option.modelId === 'sonnet'),
        true,
        'o catálogo da assinatura precisa sobreviver a um turno no gateway',
      )
    } finally {
      await running.close()
    }
  })

  test('rejects an unknown provider or model before starting a paid call', async () => {
    const running = await withSwitchingServer(() => [])
    try {
      const unknownProvider = await running.turn({ prompt: 'a', providerId: 'ollama', modelId: 'x' })
      const unknownModel = await running.turn({ prompt: 'a', providerId: 'implementer', modelId: 'gpt' })
      const blankGatewayModel = await running.turn({ prompt: 'a', providerId: 'implementer', modelId: '' })

      assert.equal(unknownProvider.status, 400)
      assert.equal(unknownModel.status, 400)
      assert.equal(blankGatewayModel.status, 400)
      assert.equal(running.captured.length, 0)
    } finally {
      await running.close()
    }
  })

  test('sends the handoff on the first switch and only the delta when returning', async () => {
    let current = 'sess-primary'
    const running = await withSwitchingServer(() => [assistantText(current, 'resposta'), successResult(current)])
    try {
      await running.turn({ prompt: 'tarefa original', providerId: 'primary', modelId: 'sonnet' }).then(readStream)
      current = 'sess-gateway'
      await running.turn({ prompt: 'continue no gateway', providerId: 'implementer', modelId: 'deepseek' }).then(readStream)
      current = 'sess-primary'
      await running.turn({ prompt: 'volte para a assinatura', providerId: 'primary', modelId: 'sonnet' }).then(readStream)

      const promptText = async (index: number) => {
        const prompt = running.captured[index]?.prompt as AsyncIterable<{ message: { content: unknown } }>
        for await (const message of prompt) {
          const content = message.message.content
          if (typeof content === 'string') return content
          return (content as Array<{ type: string; text?: string }>)
            .filter(block => block.type === 'text')
            .map(block => block.text)
            .join('\n')
        }
        return ''
      }

      const firstSwitch = await promptText(1)
      assert.match(firstSwitch, /CONTEXTO TRANSFERIDO/)
      assert.match(firstSwitch, /tarefa original/)

      const back = await promptText(2)
      assert.match(back, /CONTEXTO TRANSFERIDO/)
      // The primary leg already saw the opening exchange; only the delta returns.
      assert.equal(back.includes('continue no gateway'), true)
      assert.equal((back.match(/tarefa original/g) ?? []).length, 1)
    } finally {
      await running.close()
    }
  })

  test('does not advance the cursor when the target never generates tokens', async () => {
    let script: Array<Record<string, unknown>> = [
      assistantText('sess-primary', 'resposta'),
      successResult('sess-primary'),
    ]
    const running = await withSwitchingServer(() => script)
    try {
      const first = await running.turn({ prompt: 'tarefa', providerId: 'primary', modelId: 'sonnet' }).then(readStream)
      const conversationId = String(first.find(event => event.type === 'done')?.conversationId)
      const before = await running.store.loadConversation(conversationId)
      const cursorBefore = before?.legs.find(leg => leg.providerId === 'primary')?.syncedThroughSeq

      // Session id arrives, then the gateway refuses: nothing was generated.
      script = [
        { type: 'system', subtype: 'init', session_id: 'sess-gateway', uuid: 'i', model: 'x', permissionMode: 'default', cwd: '.' },
        {
          type: 'assistant',
          session_id: 'sess-gateway',
          parent_tool_use_id: null,
          uuid: 'e',
          error: 'rate_limit',
          message: { model: 'x', content: [], usage: { output_tokens: 0 } },
        },
        { type: 'result', subtype: 'error_during_execution', session_id: 'sess-gateway', uuid: 'r', errors: ['limite atingido'] },
      ]
      const events = await running.turn({ prompt: 'continue', providerId: 'implementer', modelId: 'deepseek' }).then(readStream)

      const state = await running.store.loadConversation(conversationId)
      assert.equal(state?.record.activeProviderId, 'primary', 'a perna ativa não deve mudar')
      assert.equal(
        state?.legs.find(leg => leg.providerId === 'implementer')?.syncedThroughSeq,
        0,
        'o cursor do destino não pode avançar',
      )
      assert.equal(state?.legs.find(leg => leg.providerId === 'primary')?.syncedThroughSeq, cursorBefore)
      assert.ok(events.some(event => event.type === 'provider_transfer_failed'))
    } finally {
      await running.close()
    }
  })

  test('keeps the conversation and the original error after a provider failure', async () => {
    const running = await withSwitchingServer(() => [
      { type: 'result', subtype: 'error_during_execution', session_id: 'sess-primary', uuid: 'r', errors: ['cota esgotada'] },
    ])
    try {
      const events = await running.turn({ prompt: 'tarefa', providerId: 'primary', modelId: 'sonnet' }).then(readStream)
      const failure = events.find(event => event.type === 'provider_failure')

      assert.ok(failure, 'a falha precisa virar evento')
      assert.match(String(failure?.message), /cota esgotada/)
      assert.equal(failure?.canContinueWithImplementer, true)
      const conversations = await running.store.listConversations(10)
      assert.equal(conversations.length, 1, 'a conversa não pode ser destruída')
    } finally {
      await running.close()
    }
  })

  test('does not offer the gateway when the implementer is not ready', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      workflowStore: new MemoryWorkflowSessionStore(),
      createQuery: scriptedQuery(
        () => [
          { type: 'result', subtype: 'error_during_execution', session_id: 's', uuid: 'r', errors: ['falhou'] },
        ],
        captured,
      ),
      readImplementerModels: async () => ({ entries: [] }),
    })
    try {
      const events = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'tarefa', consensus: false }),
      }).then(readStream)

      assert.equal(events.find(event => event.type === 'provider_failure')?.canContinueWithImplementer, false)
    } finally {
      await running.close()
    }
  })
})

describe('OmniRoute model registry over HTTP', () => {
  test('publishes the grouped catalog without secrets', async () => {
    const running = await withSwitchingServer(() => [])
    try {
      const catalog = await running.get('/api/providers/models').then(response => response.json())
      const serialized = JSON.stringify(catalog)
      const gateway = catalog.groups.find((group: { providerId: string }) => group.providerId === 'implementer')

      assert.equal(gateway.options.some((option: { modelId: string }) => option.modelId === 'deepseek'), true)
      assert.equal(gateway.options.some((option: { modelId: string }) => option.modelId === 'default'), false)
      for (const secret of ['ANTHROPIC_AUTH_TOKEN', 'settings.json', 'http://']) {
        assert.equal(serialized.includes(secret), false, secret)
      }
    } finally {
      await running.close()
    }
  })

  test('requires explicit confirmation and rejects invalid or secret-bearing input', async () => {
    const saved: unknown[] = []
    const running = await withServer({
      workflowStore: new MemoryWorkflowSessionStore(),
      readImplementerModels: async () => ({ entries: [] }),
      writeImplementerModels: async entries => {
        saved.push(entries)
      },
    })
    const put = (body: unknown) =>
      fetch(`${running.origin}/api/providers/models`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    try {
      assert.equal((await put({ models: [{ id: 'a', label: 'A' }] })).status, 400)
      assert.equal(
        (await put({ confirmation: 'save-implementer-models', models: [{ id: 'a b', label: 'A' }] })).status,
        400,
      )
      assert.equal(
        (
          await put({
            confirmation: 'save-implementer-models',
            models: [{ id: 'a', label: 'A', authToken: 'sentinela' }],
          })
        ).status,
        400,
      )
      assert.equal(saved.length, 0)

      const ok = await put({
        confirmation: 'save-implementer-models',
        models: [{ id: 'deepseek', label: 'DeepSeek' }],
      })
      assert.equal(ok.status, 200)
      assert.deepEqual(saved, [[{ id: 'deepseek', label: 'DeepSeek' }]])
    } finally {
      await running.close()
    }
  })
})
