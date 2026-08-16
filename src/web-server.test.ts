import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { ModelInfo, PermissionUpdate, SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { AddressInfo } from 'node:net'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { CodexAppServer, type CodexTurnResult } from './codex-app-server.js'
import { MemoryTranslationCache } from './translation-cache.js'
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

type DebateRecord = {
  phases: string[]
  claudePrompts: string[]
  codexPrompts: string[]
  debate: ConsensusDebate
}

function recordedDebate(
  replies: string[],
  overrides: Partial<ConsensusDebate> = {},
): DebateRecord {
  const phases: string[] = []
  const claudePrompts: string[] = []
  const codexPrompts: string[] = []
  return {
    phases,
    claudePrompts,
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
      runClaudeRound: async prompt => {
        claudePrompts.push(prompt)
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
  test('finishes the original task once Codex agrees', async () => {
    const recorded = recordedDebate(['Concordo com a solução.\nCONSENSO: SIM'])

    await runConsensusDebate(recorded.debate)

    assert.deepEqual(recorded.phases, ['started', 'codex', 'reached', 'finalizing'])
    assert.equal(recorded.codexPrompts.length, 1)
    assert.equal(recorded.claudePrompts.length, 1)
    assert.match(recorded.claudePrompts[0] ?? '', /chegaram a consenso/)
  })

  test('stops at an impasse after three rounds instead of faking agreement', async () => {
    const recorded = recordedDebate(['Ainda discordo.\nCONSENSO: NÃO'])

    await runConsensusDebate(recorded.debate)

    assert.deepEqual(recorded.phases, [
      'started', 'codex', 'claude', 'codex', 'claude', 'codex', 'impasse',
    ])
    assert.equal(recorded.codexPrompts.length, 3)
    // Two revision rounds, and no round that concludes the user's task.
    assert.equal(recorded.claudePrompts.length, 2)
    assert.equal(recorded.claudePrompts.some(prompt => /chegaram a consenso/.test(prompt)), false)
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
