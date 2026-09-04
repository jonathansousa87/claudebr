import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs'
import type { ModelInfo, PermissionUpdate, SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { AddressInfo } from 'node:net'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  CodexAppServer,
  type CodexStreamEvent,
  type CodexTurnResult,
} from './codex-app-server.js'
import {
  CHAT_CONSULTATION_OPINION_POLICY,
  CHAT_CONSULTATION_REPO_POLICY,
  CONSENSUS_IMPLEMENTATION_LIMITS,
  CONSENSUS_PREPARATION_POLICY,
  CONSENSUS_REBUTTAL_POLICY,
  clampPosition,
  CONSENSUS_REVIEWER_POLICY,
  DEFAULT_EFFORT,
  PLAN_BLOCK_REQUIREMENT,
  EFFORT_LEVELS,
  isEffortLevel,
  resolveEffort,
  ROUND_LIMIT_CEILING,
  roundLimits,
  validatePlanBlock,
  type ImplementationArtifact,
} from './consensus-debate.js'
import { normalizeMode, parseParticipants, parseReviewers } from './web-protocol.js'
import { MemoryTranslationCache } from './translation-cache.js'
import { clampText, MemoryWorkflowSessionStore, newConversationRecord } from './workflow-sessions.js'
import { MemoryUserPreferencesStore, SqliteUserPreferencesStore } from './user-preferences.js'
import {
  createWebServer,
  runConsensusDebate,
  codexImplementationPolicy,
  type ConsensusDebate,
  type AntigravityAdapterPort,
  type ClaudeCodeAdapterPort,
  type ClaudeCodeCliAdapterPort,
  askUserQuestionPermissionHook,
  cancelledQuestionResult,
  codexElicitationResult,
  composeTurnPrompt,
  consensusPreparationPrompt,
  editPreview,
  isolatedRoundSystemPrompt,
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
import { PORTUGUESE_RESPONSE_INSTRUCTIONS } from './translator.js'
import type {
  KiroAdapterOptions,
  KiroAdapterPort,
  KiroAdapterRunInput,
  KiroPermissionRequest,
} from './kiro-adapter.js'
import type { KiroDiscovery } from './kiro-discovery.js'
import type { AntigravityDiscovery } from './antigravity-discovery.js'
import type { AntigravityAdapterOptions } from './antigravity-adapter.js'
import type { ClaudeCodeAdapterOptions } from './claude-code-adapter.js'
import type { ClaudeCodeCliAdapterOptions, ClaudeCodeCliAdapterRunResult } from './claude-code-cli-adapter.js'
import type { ClaudeCodeDiscovery } from './claude-code-discovery.js'
import type { AcpAgentManagerPort, AcpAgentStatus } from './acp/agent-manager.js'
import { assessAntigravityPermission } from './antigravity-permissions.js'
import type { ClaudeCodePermissionContext } from './claude-code-permissions.js'
import type { JsonObject, RpcRequest } from './acp/acp-client.js'

describe('Claude and Codex orchestration', () => {
  test('keeps Codex startup under the server orchestrator', () => {
    const prompt = consensusPreparationPrompt('Revise as alterações atuais.')

    assert.match(prompt, /do not run or invoke the `codex` command/i)
    assert.match(prompt, /orchestrator will start Codex/i)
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

  test('composes an unlabeled task when no instruction cards are selected', () => {
    // The most important regression: a turn without a card must be
    // byte-identical to the raw translated task, with no label attached.
    assert.equal(
      composeTurnPrompt({ instructions: [], task: 'Corrija o redirecionamento do login.' }),
      'Corrija o redirecionamento do login.',
    )
  })

  test('puts instruction cards before the task, both under their own label', () => {
    const prompt = composeTurnPrompt({
      instructions: ['Do not implement yet.', 'Run the tests after each slice.'],
      task: 'Corrija o redirecionamento do login.',
    })

    assert.equal(
      prompt,
      'INSTRUÇÕES SELECIONADAS:\nDo not implement yet.\n\nRun the tests after each slice.\n\n' +
        'TAREFA DO USUÁRIO:\nCorrija o redirecionamento do login.',
    )
  })

  test('drops blank instructions instead of leaving an empty block', () => {
    assert.equal(
      composeTurnPrompt({ instructions: ['  ', ''], task: 'Tarefa.' }),
      'Tarefa.',
    )
  })

  test('keeps the consensus preamble unlabeled without instruction cards', () => {
    const prompt = consensusPreparationPrompt('Revise as alterações atuais.')

    assert.match(prompt, /TAREFA DO USUÁRIO:\nRevise as alterações atuais\./)
    assert.match(prompt, /Responda em português do Brasil/i)
    assert.doesNotMatch(prompt, /Answer in English/i)
    assert.equal(prompt.includes('INSTRUÇÕES SELECIONADAS:'), false)
  })

  test('adds the language instruction to empty and custom isolated policies', () => {
    const emptyPolicy = { systemPrompt: '' }
    const customPolicy = { systemPrompt: 'Use apenas a evidência deste relatório.' }

    assert.equal(isolatedRoundSystemPrompt(emptyPolicy), PORTUGUESE_RESPONSE_INSTRUCTIONS)
    assert.equal(
      isolatedRoundSystemPrompt(customPolicy),
      `${customPolicy.systemPrompt}\n\n${PORTUGUESE_RESPONSE_INSTRUCTIONS}`,
    )
  })

  test('puts instruction cards ahead of the task inside the consensus preamble', () => {
    const prompt = consensusPreparationPrompt('Revise as alterações atuais.', ['Do not implement yet.'])

    const instructionsAt = prompt.indexOf('INSTRUÇÕES SELECIONADAS:')
    const taskAt = prompt.indexOf('TAREFA DO USUÁRIO:')
    assert.ok(instructionsAt > -1 && instructionsAt < taskAt)
    assert.match(prompt, /INSTRUÇÕES SELECIONADAS:\nDo not implement yet\.\n\nTAREFA DO USUÁRIO:/)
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

const unavailableKiroDiscovery: KiroDiscovery = {
  status: 'unavailable',
  available: false,
  error: 'Kiro desativado neste teste.',
  issue: 'kiro-cli-not-found',
  models: [],
}

const unavailableAntigravityDiscovery: AntigravityDiscovery = {
  status: 'unavailable',
  available: false,
  authenticated: false,
  error: 'Antigravity desativado neste teste.',
  issue: 'antigravity-cli-not-found',
  models: [],
}

const unavailableClaudeCodeDiscovery: ClaudeCodeDiscovery = {
  status: 'unavailable',
  available: false,
  authenticated: false,
  error: 'Claude Code ACP desativado neste teste.',
  issue: 'claude-code-not-found',
  models: [],
  effortLevels: [],
}

async function withServer(overrides: Partial<Parameters<typeof createWebServer>[0]>): Promise<RunningServer> {
  const server = createWebServer({
    cwd: process.cwd(),
    translate: false,
    translationCache: new MemoryTranslationCache(),
    // Without this the server falls back to `SqliteWorkflowSessionStore`, which
    // opens the real `~/.claudebr/workflow-sessions.sqlite`. Every run of the
    // suite then wrote hundreds of fixture conversations into the user's own
    // history. An override may still replace it.
    workflowStore: new MemoryWorkflowSessionStore(),
    preferencesStore: new MemoryUserPreferencesStore(),
    resolvePermissionMode: async () => 'default',
    fetchClaudeCatalog: async () => ({ commands: [], models: [] }),
    discoverKiro: async () => unavailableKiroDiscovery,
    discoverAntigravity: async () => unavailableAntigravityDiscovery,
    discoverClaudeCode: async () => unavailableClaudeCodeDiscovery,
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
      startReviewThread: async () => 'thread-revisao',
      startImplementationThread: async () => 'thread-implementacao',
      runImplementationTurn: async () => codexTurn('Implementação concluída.'),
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

/**
 * The closing protocol rejects implicit consensus: the main brain's position
 * must carry the delimited <plano-acordado> block for a CONSENSO: SIM to close.
 * Fixtures that reach agreement wrap their Claude positions with it.
 */
const PROVA_FIXA = 'PROVA: npm run check falha hoje e passa depois.'

/** Every fixture plan carries a proof, because a plan without one never closes. */
function comPlano(text: string): string {
  return `${text}\n\n<plano-acordado>\n${text}\n${PROVA_FIXA}\n</plano-acordado>`
}

/** The plan body as the debate extracts it back out of the block. */
function planoDe(text: string): string {
  return `${text}\n${PROVA_FIXA}`
}

describe('static assets of the built front', () => {
  test('serves the Vite page and its modules, and refuses an unknown path', async () => {
    const running = await withServer({})
    try {
      const page = await running.get('/')
      assert.equal(page.status, 200)
      assert.match(page.headers.get('content-type') ?? '', /^text\/html/)
      const html = await page.text()
      assert.match(html, /<div id="root">/, 'the React entry point is present')

      // The entry modules declared by the Vite build are served from /assets.
      const assets = [...html.matchAll(/(\/assets\/[^\"' ]+)/g)].map(match => match[1] as string)
      assert.ok(assets.length > 0, 'index.html references at least one module in /assets')
      for (const asset of assets.slice(0, 3)) {
        const response = await running.get(asset)
        assert.equal(response.status, 200, asset)
        assert.ok((await response.text()).length > 40, asset)
      }
      assert.equal((await running.get('/nonexistent-file.js')).status, 404)
      assert.equal((await running.get('/assets/../../package.json')).status, 404)
    } finally {
      await running.close()
    }
  })
})

describe('Antigravity chat integration', () => {
  test('opens the selected model, streams the brain response and keeps Phase 1 opinion-only', async () => {
    const adapters: Array<{ options: AntigravityAdapterOptions; runs: number }> = []
    const running = await withServer({
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-high', displayName: 'Gemini 3.7 Flash High' }],
      }),
      createAntigravityAdapter: options => {
        const entry = { options, runs: 0 }
        adapters.push(entry)
        return {
          run: async input => {
            entry.runs += 1
            assert.equal(input.prompt, 'Responda de forma curta.')
            input.onEvent?.({ type: 'claude_delta', delta: 'Resposta ' })
            input.onEvent?.({ type: 'claude_delta', delta: 'do Antigravity.' })
            return { text: 'Resposta do Antigravity.', stopReason: 'end_turn', sessionId: 'agy-session-1' }
          },
          close: async () => undefined,
        } satisfies AntigravityAdapterPort
      },
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Responda de forma curta.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-high',
        },
        () => undefined,
      )

      assert.equal(adapters.length, 1)
      assert.equal(adapters[0]?.options.model, 'gemini-3.7-flash-high')
      assert.equal(adapters[0]?.options.permissionMode, 'manual')
      assert.equal(typeof adapters[0]?.options.onPermissionRequest, 'function')
      assert.equal(adapters[0]?.runs, 1)
      assert.equal(
        events.some(event => event.type === 'claude_delta' && event.speakerRuntime === 'antigravity'),
        true,
        JSON.stringify(events),
      )
      assert.equal(events.some(event => event.type === 'message' && event.origin === 'brain' && event.speakerRuntime === 'antigravity'), true)
      assert.equal(events.some(event => event.type === 'done'), true)
    } finally {
      await running.close()
    }
  })

  test('reconfigura o esforço na sessão existente quando o adapter oferece setModel', async () => {
    const adapters: Array<{ options: AntigravityAdapterOptions; runs: number; models: string[] }> = []
    const running = await withServer({
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [
          { id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' },
          { id: 'gemini-3.7-flash-high', displayName: 'Gemini 3.7 Flash High' },
        ],
      }),
      createAntigravityAdapter: options => {
        const entry = { options, runs: 0, models: [] as string[] }
        adapters.push(entry)
        return {
          setModel: async model => {
            entry.models.push(model)
          },
          run: async input => {
            entry.runs += 1
            input.onEvent?.({ type: 'claude_delta', delta: `Resposta ${entry.runs}.` })
            return { text: `Resposta ${entry.runs}.`, stopReason: 'end_turn', sessionId: 'agy-persistent-session' }
          },
          close: async () => undefined,
        } satisfies AntigravityAdapterPort
      },
    })
    try {
      const first = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Primeiro turno.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
        },
        () => undefined,
      )
      const conversationId = first.find(event => event.type === 'done')?.conversationId
      assert.equal(typeof conversationId, 'string')

      await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Mesmo turno, esforço alto.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-high',
          conversationId,
        },
        () => undefined,
      )

      assert.equal(adapters.length, 1)
      assert.equal(adapters[0]?.runs, 2)
      assert.deepEqual(adapters[0]?.models, ['gemini-3.7-flash-high'])
    } finally {
      await running.close()
    }
  })

  test('exibe a permissão de escrita do Antigravity no InteractionCard e devolve a decisão', async () => {
    const decisions: Array<'allow' | 'deny'> = []
    const running = await withServer({
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-high', displayName: 'Gemini 3.7 Flash High' }],
      }),
      createAntigravityAdapter: options => ({
        run: async input => {
          const path = join(process.cwd(), 'src', 'antigravity-permission-probe.txt')
          const evaluation = await assessAntigravityPermission({
            jsonrpc: '2.0',
            id: 'permission-1',
            method: 'session/request_permission',
            params: {
              sessionId: 'agy-session-1',
              toolCall: {
                kind: 'edit',
                title: 'Run create_file?',
                content: [{ type: 'diff', newText: 'probe', path }],
                rawInput: JSON.stringify({ TargetFile: path, CodeContent: 'probe' }),
              },
              options: [
                { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
              ],
            },
          }, process.cwd())
          assert.equal(evaluation.allowed, true)
          const decision = await options.onPermissionRequest?.(evaluation)
          if (!decision) throw new Error('A ponte Antigravity não foi configurada.')
          decisions.push(decision)
          assert.equal(decision, 'allow')
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: edit',
            details: JSON.stringify({ path }),
            lifecycle: 'completed',
          })
          input.onEvent?.({ type: 'claude_delta', delta: 'Permissão recebida.' })
          return { text: 'Permissão recebida.', stopReason: 'end_turn', sessionId: 'agy-session-1' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Crie o arquivo de teste.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-high',
        },
        event => event.type === 'interaction' && event.kind === 'permission'
          ? { choice: 'once' }
          : undefined,
      )

      const permission = events.find(event => event.type === 'interaction' && event.kind === 'permission')
      assert.ok(permission, 'o pedido seguro deve virar InteractionCard')
      assert.equal(permission?.toolName, 'edit')
      assert.deepEqual(permission?.details, {
        operation: 'write',
        toolName: 'edit',
        paths: [join(process.cwd(), 'src', 'antigravity-permission-probe.txt')],
        canonicalPaths: [join(process.cwd(), 'src', 'antigravity-permission-probe.txt')],
      })
      assert.deepEqual(decisions, ['allow'])
      assert.equal(events.some(event => event.type === 'message' && event.origin === 'brain'), true)
    } finally {
      await running.close()
    }
  })

  test('expira a interação de permissão do Antigravity como deny explícito', async () => {
    const decisions: Array<'allow' | 'deny'> = []
    const running = await withServer({
      antigravityPermissionTimeoutMs: 5,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-high', displayName: 'Gemini 3.7 Flash High' }],
      }),
      createAntigravityAdapter: options => ({
        run: async input => {
          const path = join(process.cwd(), 'src', 'antigravity-permission-timeout.txt')
          const evaluation = await assessAntigravityPermission({
            jsonrpc: '2.0',
            id: 'permission-timeout',
            method: 'session/request_permission',
            params: {
              sessionId: 'agy-session-1',
              toolCall: { kind: 'edit', rawInput: JSON.stringify({ TargetFile: path }) },
              options: [
                { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
              ],
            },
          }, process.cwd())
          assert.equal(evaluation.allowed, true)
          const decision = await options.onPermissionRequest?.(evaluation)
          if (!decision) throw new Error('A ponte Antigravity não foi configurada.')
          decisions.push(decision)
          if (decision === 'deny') {
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: permissão negada',
              details: 'Tempo limite de permissão excedido.',
              lifecycle: 'completed',
            })
          }
          return { text: 'Seguindo sem escrever.', stopReason: 'end_turn', sessionId: 'agy-session-1' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Crie o arquivo sem resposta humana.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-high',
        },
        () => undefined,
      )

      assert.deepEqual(decisions, ['deny'])
      assert.equal(events.some(event => event.type === 'interaction' && event.kind === 'permission'), true)
      assert.equal(events.some(event => event.type === 'activity' && String(event.details).includes('Tempo limite')), true)
      const telemetry = events.find(event => event.type === 'interaction_telemetry')
      assert.deepEqual(
        telemetry && {
          emitted: telemetry.emitted,
          resolved: telemetry.resolved,
          expired: telemetry.expired,
        },
        { emitted: 1, resolved: 0, expired: 1 },
      )
    } finally {
      await running.close()
    }
  })

  test('não apresenta implementação concluída quando o Chat automático recebe um deny', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-deny-'))
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        run: async input => {
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: permissão negada',
            details: 'Permissão Antigravity negada: o comando está fora da allowlist.',
            lifecycle: 'completed',
          })
          return { text: 'Implementei o arquivo.', stopReason: 'end_turn', sessionId: 'agy-session-denied' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Crie o arquivo result.txt com o conteúdo OK.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(events.some(event => event.type === 'provider_failure'), true, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'done'), false, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'message' && event.text === 'Implementei o arquivo.'), false)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_incomplete'), true)
      const failure = events.find(event => event.type === 'provider_failure')
      assert.equal(failure?.providerId, 'antigravity')
      assert.equal(failure?.canContinueWithImplementer, false)
      assert.throws(() => readFileSync(join(workspace, 'result.txt'), 'utf8'), /ENOENT/)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('Chat automático permite escrita segura, executa validação e só conclui com atividade observada', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-success-'))
    const target = join(workspace, 'result.txt')
    let receivedPermissionMode: string | undefined
    let commandExecuted = false
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: options => {
        receivedPermissionMode = options.permissionMode
        return {
          run: async input => {
            const writeEvaluation = await assessAntigravityPermission({
              jsonrpc: '2.0',
              id: 'auto-write',
              method: 'session/request_permission',
              params: {
                sessionId: 'agy-auto-session',
                toolCall: { kind: 'edit', rawInput: JSON.stringify({ TargetFile: target }) },
                options: [{ optionId: 'allow-once', kind: 'allow_once' }],
              },
            }, workspace)
            assert.equal(writeEvaluation.allowed, true)
            assert.equal(writeEvaluation.automaticAllowed, true)
            writeFileSync(target, 'AUTO_OK\n')
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: edit',
              details: JSON.stringify({ path: target }),
              lifecycle: 'completed',
            })

            const listingEvaluation = await assessAntigravityPermission({
              jsonrpc: '2.0',
              id: 'auto-listing',
              method: 'session/request_permission',
              params: {
                sessionId: 'agy-auto-session',
                toolCall: {
                  kind: 'execute',
                  rawInput: JSON.stringify({ CommandLine: `ls -la ${workspace}`, Cwd: workspace }),
                },
                options: [{ optionId: 'allow-once', kind: 'allow_once' }],
              },
            }, workspace)
            assert.equal(listingEvaluation.allowed, true)
            assert.equal(listingEvaluation.automaticAllowed, true)
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: execute',
              details: JSON.stringify({ command: `ls -la ${workspace}`, cwd: workspace }),
              lifecycle: 'completed',
            })

            const executeEvaluation = await assessAntigravityPermission({
              jsonrpc: '2.0',
              id: 'auto-execute',
              method: 'session/request_permission',
              params: {
                sessionId: 'agy-auto-session',
                toolCall: {
                  kind: 'execute',
                  rawInput: JSON.stringify({ CommandLine: 'printf VALIDATED', Cwd: workspace }),
                },
                options: [{ optionId: 'allow-once', kind: 'allow_once' }],
              },
            }, workspace)
            assert.equal(executeEvaluation.allowed, true)
            assert.equal(executeEvaluation.automaticAllowed, true)
            commandExecuted = true
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: execute',
              details: JSON.stringify({ command: 'printf VALIDATED', cwd: workspace }),
              lifecycle: 'completed',
            })
            input.onEvent?.({ type: 'claude_delta', delta: 'Arquivo validado.' })
            return { text: 'Arquivo validado.', stopReason: 'end_turn', sessionId: 'agy-auto-session' }
          },
          close: async () => undefined,
        }
      },
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Crie o arquivo result.txt com AUTO_OK e execute a validação.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        event => event.type === 'interaction' ? { choice: 'deny' } : undefined,
      )

      assert.equal(receivedPermissionMode, 'auto')
      assert.equal(commandExecuted, true)
      assert.equal(readFileSync(target, 'utf8'), 'AUTO_OK\n')
      assert.equal(events.some(event => event.type === 'interaction' && event.kind === 'permission'), false)
      assert.equal(events.some(event => event.type === 'message' && event.text === 'Arquivo validado.'), true)
      assert.equal(events.some(event => event.type === 'done'), true)
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events))
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('Chat automático mostra InteractionCard para sequência segura que exige decisão humana', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-escalation-'))
    const decisions: string[] = []
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: options => ({
        run: async input => {
          const request: RpcRequest = {
            jsonrpc: '2.0',
            id: 'compound-auto-1',
            method: 'session/request_permission',
            params: {},
          }
          const command = 'npm test && ls -la .'
          const decision = await options.onPermissionRequest?.({
            request,
            normalized: {
              kind: 'execute',
              command,
              paths: [workspace],
              workingDirectory: workspace,
              toolName: 'execute',
              rawPayload: {} as JsonObject,
            },
            pathAssessment: { allowed: true, canonicalPaths: [workspace] },
            details: {
              operation: 'execute',
              toolName: 'execute',
              command,
              paths: [workspace],
              canonicalPaths: [workspace],
              reason: 'o comando está fora da allowlist do Antigravity',
              policy: 'automatic-human-review:allowlisted-command-sequence',
            },
          })
          decisions.push(decision ?? 'missing')
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call_update',
            details: JSON.stringify({
              update: {
                toolCallId: 'compound-auto-1',
                kind: 'execute',
                status: 'completed',
                rawOutput: { commandLine: command, exitCode: 0 },
              },
            }),
            lifecycle: 'completed',
          })
          return { text: 'Validação concluída.', stopReason: 'end_turn', sessionId: 'agy-compound-auto' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Execute a validação segura do workspace.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        event => event.type === 'interaction' && event.kind === 'permission'
          ? { choice: 'once' }
          : undefined,
      )

      const interaction = events.find(event => event.type === 'interaction' && event.kind === 'permission')
      assert.ok(interaction, 'uma estratégia composta segura deve chegar ao InteractionCard')
      assert.equal((interaction?.details as Record<string, unknown>)?.policy, 'automatic-human-review:allowlisted-command-sequence')
      assert.deepEqual(decisions, ['allow'])
      assert.equal(events.some(event => event.type === 'message' && event.text === 'Validação concluída.'), true)
      assert.equal(events.some(event => event.type === 'done'), true)
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events))
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('Chat automático não conclui um pedido de implementação sem evidência de mutação', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-no-proof-'))
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        run: async () => ({ text: 'Concluído.', stopReason: 'end_turn', sessionId: 'agy-no-proof' }),
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração solicitada no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_incomplete'), true)
      assert.equal(events.some(event => event.type === 'done'), false)
      assert.equal(events.some(event => event.type === 'provider_failure'), true, JSON.stringify(events))
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('Chat automático não confunde tool_call_update de execute com escrita', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-execute-only-'))
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        run: async input => {
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call_update',
            details: JSON.stringify({
              update: {
                toolCallId: 'execute-only-1',
                kind: 'execute',
                status: 'completed',
                rawOutput: { exitCode: 0 },
                sessionUpdate: 'tool_call_update',
              },
            }),
            lifecycle: 'completed',
          })
          return { text: 'A implementação foi concluída.', stopReason: 'end_turn', sessionId: 'agy-execute-only' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_incomplete'), true)
      assert.equal(events.some(event => event.type === 'provider_failure'), true, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'done'), false)
      assert.equal(events.some(event => event.type === 'message' && event.text === 'A implementação foi concluída.'), false)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('Chat automático não conclui quando a edição ACP falha sem executar', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-failed-edit-'))
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        run: async input => {
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call_update',
            details: JSON.stringify({
              update: {
                kind: 'edit',
                status: 'failed',
                rawOutput: 'Tool call was approved but never executed.',
              },
            }),
            lifecycle: 'completed',
          })
          return { text: 'A alteração foi concluída.', stopReason: 'end_turn', sessionId: 'agy-failed-edit' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_incomplete'), true)
      assert.equal(events.some(event => event.type === 'provider_failure'), true, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'done'), false)
      assert.equal(events.some(event => event.type === 'message' && event.text === 'A alteração foi concluída.'), false)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('Chat automático distingue autorização de execução e recupera na mesma sessão', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-authorized-'))
    const target = join(workspace, 'result.txt')
    let runs = 0
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        run: async input => {
          runs += 1
          if (runs === 1) {
            input.onEvent?.({
              type: 'permission',
              decision: 'allow',
              operation: 'write',
              toolName: 'edit',
              paths: [target],
              canonicalPaths: [target],
              command: null,
              requestId: 'permission-1',
              executionStatus: 'pending',
            })
            return { text: 'Autorizado.', stopReason: 'end_turn', sessionId: 'agy-authorized-recovery' }
          }
          writeFileSync(target, 'RECOVERED_OK\n')
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call_update',
            details: JSON.stringify({
              update: { kind: 'edit', status: 'completed', path: target },
            }),
            lifecycle: 'completed',
          })
          return { text: 'Arquivo criado e validado.', stopReason: 'end_turn', sessionId: 'agy-authorized-recovery' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Crie o arquivo result.txt no workspace e valide o resultado.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(runs, 2)
      assert.equal(readFileSync(target, 'utf8'), 'RECOVERED_OK\n')
      assert.equal(events.some(event => event.type === 'interaction'), false, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[~]'), true)
      assert.equal(events.some(event => event.type === 'consensus' && String(event.message).includes('AUTHORIZED_NOT_EXECUTED')), true)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[x]'), true)
      assert.equal(events.some(event => event.type === 'activity' && String(event.details).includes('AUTHORIZED_NOT_EXECUTED')), false)
      assert.equal(events.some(event => event.type === 'message' && event.text === 'Arquivo criado e validado.'), true)
      assert.equal(events.some(event => event.type === 'done'), true)
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events))
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('Chat automático recupera uma edição falha sem deixar a falha anterior bloquear o sucesso', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-retry-'))
    const target = join(workspace, 'result.txt')
    let runs = 0
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        run: async input => {
          runs += 1
          if (runs === 1) {
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: tool_call_update',
              details: JSON.stringify({
                update: { kind: 'edit', status: 'failed', path: target, message: 'estratégia não suportada' },
              }),
              lifecycle: 'completed',
            })
            return { text: 'A primeira tentativa falhou.', stopReason: 'end_turn', sessionId: 'agy-retry' }
          }
          writeFileSync(target, 'RETRY_OK\n')
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call_update',
            details: JSON.stringify({
              update: { kind: 'edit', status: 'completed', path: target },
            }),
            lifecycle: 'completed',
          })
          return { text: 'Recuperação concluída.', stopReason: 'end_turn', sessionId: 'agy-retry' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(runs, 2)
      assert.equal(readFileSync(target, 'utf8'), 'RETRY_OK\n')
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[~]'), true)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[x]'), true)
      assert.equal(events.some(event => event.type === 'message' && event.text === 'Recuperação concluída.'), true)
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'done'), true)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('Chat automático identifica falha de checkpoint e mantém a implementação aberta', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-checkpoint-'))
    let runs = 0
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        run: async input => {
          runs += 1
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: agent_thought_chunk',
            details: JSON.stringify({
              sessionId: 'agy-checkpoint-recovery',
              update: {
                content: {
                  text: 'Agent execution error: could not find doneCh for checkpoint',
                  type: 'text',
                },
                sessionUpdate: 'agent_thought_chunk',
              },
            }),
            lifecycle: 'completed',
          })
          throw new Error('O prompt do Antigravity terminou sem resposta ACP de session/prompt com stopReason (último update: agent_thought_chunk)')
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(runs, 1, 'uma falha de checkpoint não deve retomar a mesma sessão quebrada')
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[~]' && /CHECKPOINT_LIFECYCLE_FAILURE|doneCh|checkpoint/i.test(String(event.message))), true)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && /turno terminou sem evidência/i.test(String(event.message))), false)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_incomplete'), true)
      assert.equal(events.some(event => event.type === 'provider_failure'), true, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'done'), false)
      assert.equal(events.some(event => event.type === 'message' && event.text === 'Sem prova.'), false)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('descarta uma sessão Antigravity presa em checkpoint antes do próximo continue', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-chat-auto-checkpoint-reset-'))
    const target = join(workspace, 'result.txt')
    let adapterCreations = 0
    const sessionOptions: Array<string | undefined> = []
    const running = await withServer({
      cwd: workspace,
      translationCache: new MemoryTranslationCache(),
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: options => {
        adapterCreations += 1
        sessionOptions.push(options.sessionId)
        const adapterNumber = adapterCreations
        let runs = 0
        return {
          run: async input => {
            runs += 1
            if (adapterNumber === 1 && runs === 1) {
              return { text: 'Sessão inicial.', stopReason: 'end_turn', sessionId: 'agy-stale-checkpoint' }
            }
            if (adapterNumber === 1) {
              input.onEvent?.({
                type: 'activity',
                toolName: 'Antigravity: agent_thought_chunk',
                details: JSON.stringify({
                  sessionId: 'agy-stale-checkpoint',
                  update: {
                    content: {
                      text: 'Agent execution error: could not find doneCh for checkpoint',
                      type: 'text',
                    },
                    sessionUpdate: 'agent_thought_chunk',
                  },
                }),
                lifecycle: 'completed',
              })
              throw new Error('O prompt do Antigravity terminou sem resposta ACP de session/prompt com stopReason (último update: agent_thought_chunk)')
            }
            writeFileSync(target, 'RECUPERADO\n')
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: tool_call_update',
              details: JSON.stringify({ update: { kind: 'edit', status: 'completed', path: target } }),
              lifecycle: 'completed',
            })
            return { text: 'Arquivo recuperado.', stopReason: 'end_turn', sessionId: 'agy-fresh-checkpoint' }
          },
          close: async () => undefined,
        }
      },
    })
    try {
      const first = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Responda apenas OK.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )
      const conversationId = first.find(event => event.type === 'done')?.conversationId
      assert.equal(typeof conversationId, 'string')

      const failed = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
          conversationId,
        },
        () => undefined,
      )
      assert.equal(adapterCreations, 1)
      assert.equal(failed.some(event => event.type === 'done'), false)
      assert.equal(failed.some(event => event.type === 'provider_failure'), true, JSON.stringify(failed))
      assert.equal(existsSync(target), false)

      const recovered = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
          conversationId,
        },
        () => undefined,
      )
      assert.equal(adapterCreations, 2)
      assert.equal(sessionOptions[1], undefined)
      assert.equal(readFileSync(target, 'utf8'), 'RECUPERADO\n')
      assert.equal(recovered.some(event => event.type === 'done'), true, JSON.stringify(recovered))
      assert.equal(recovered.some(event => event.type === 'provider_failure'), false, JSON.stringify(recovered))
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })
  test('o eco do prompt de recuperação não é diagnosticado como estratégia de ferramenta não suportada', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-echo-recovery-'))
    const target = join(workspace, 'result.txt')
    let runs = 0
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        run: async input => {
          runs += 1
          if (runs === 1) {
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: agent_thought_chunk',
              details: JSON.stringify({
                update: {
                  content: {
                    text: 'Não repita a abordagem anterior, que não produziu execução comprovada. artifact não é suportado aqui.',
                    type: 'text',
                  },
                  sessionUpdate: 'agent_thought_chunk',
                },
              }),
              lifecycle: 'completed',
            })
            return { text: '', stopReason: 'end_turn', sessionId: 'agy-echo' }
          }
          writeFileSync(target, 'ECHO_OK\n')
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call_update',
            details: JSON.stringify({ update: { kind: 'edit', status: 'completed', path: target } }),
            lifecycle: 'completed',
          })
          return { text: 'Concluído.', stopReason: 'end_turn', sessionId: 'agy-echo' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(runs, 2)
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events))
      assert.equal(
        events.some(event => event.type === 'consensus' && /estratégia de ferramenta\/artifact/.test(String(event.message))),
        false,
        JSON.stringify(events),
      )
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[x]'), true)
      assert.equal(readFileSync(target, 'utf8'), 'ECHO_OK\n')
      assert.equal(events.some(event => event.type === 'done'), true)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('troca para outro modelo Antigravity quando o runtime não produz nenhuma saída', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-model-fallback-'))
    const target = join(workspace, 'result.txt')
    const usedModels: Array<string | undefined> = []
    const running = await withServer({
      cwd: workspace,
      translationCache: new MemoryTranslationCache(),
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [
          { id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' },
          { id: 'gemini-3.7-flash-high', displayName: 'Gemini 3.7 Flash High' },
        ],
      }),
      createAntigravityAdapter: options => {
        usedModels.push(options.model)
        if (options.model === 'gemini-3.7-flash-medium') {
          return {
            run: async input => {
              input.onEvent?.({
                type: 'activity',
                toolName: 'Antigravity: available_commands_update',
                details: JSON.stringify({
                  update: {
                    availableCommands: [{ name: 'plan', description: 'Plan carefully.' }],
                    sessionUpdate: 'available_commands_update',
                  },
                }),
                lifecycle: 'completed',
              })
              return { text: '', stopReason: 'end_turn', sessionId: 'agy-stuck-model' }
            },
            close: async () => undefined,
          }
        }
        return {
          run: async input => {
            writeFileSync(target, 'FALLBACK_OK\n')
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: tool_call_update',
              details: JSON.stringify({ update: { kind: 'edit', status: 'completed', path: target } }),
              lifecycle: 'completed',
            })
            return { text: 'Arquivo criado pelo fallback.', stopReason: 'end_turn', sessionId: 'agy-fallback-model' }
          },
          close: async () => undefined,
        }
      },
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.deepEqual(usedModels, ['gemini-3.7-flash-medium', 'gemini-3.7-flash-high'])
      assert.equal(readFileSync(target, 'utf8'), 'FALLBACK_OK\n')
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'status' && /gemini-3\.7-flash-high/.test(String(event.text))), true, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[x]'), true)
      assert.equal(events.some(event => event.type === 'done'), true)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('falha de checkpoint vai direto para sessão nova com modelo alternativo, sem retomar a sessão quebrada', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-checkpoint-fallback-'))
    const target = join(workspace, 'result.txt')
    const usedModels: Array<string | undefined> = []
    const runsPerAdapter: number[] = []
    const running = await withServer({
      cwd: workspace,
      translationCache: new MemoryTranslationCache(),
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [
          { id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' },
          { id: 'gemini-3.7-flash-high', displayName: 'Gemini 3.7 Flash High' },
        ],
      }),
      createAntigravityAdapter: options => {
        usedModels.push(options.model)
        runsPerAdapter.push(0)
        const index = runsPerAdapter.length - 1
        return {
          run: async input => {
            runsPerAdapter[index] = (runsPerAdapter[index] ?? 0) + 1
            if (options.model === 'gemini-3.7-flash-medium') {
              input.onEvent?.({
                type: 'activity',
                toolName: 'Antigravity: agent_thought_chunk',
                details: JSON.stringify({
                  update: {
                    content: {
                      text: 'Agent execution error: could not find doneCh for checkpoint',
                      type: 'text',
                    },
                    sessionUpdate: 'agent_thought_chunk',
                  },
                }),
                lifecycle: 'completed',
              })
              throw new Error('O prompt do Antigravity terminou sem resposta ACP de session/prompt com stopReason (último update: agent_thought_chunk)')
            }
            writeFileSync(target, 'CHECKPOINT_FALLBACK_OK\n')
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: tool_call_update',
              details: JSON.stringify({ update: { kind: 'edit', status: 'completed', path: target } }),
              lifecycle: 'completed',
            })
            return { text: 'Arquivo criado após fallback.', stopReason: 'end_turn', sessionId: 'agy-checkpoint-fallback' }
          },
          close: async () => undefined,
        }
      },
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      // O adapter quebrado roda exatamente uma vez: nada de resume na sessão
      // com o checkpoint envenenado.
      assert.equal(usedModels.length, 2)
      assert.deepEqual(usedModels, ['gemini-3.7-flash-medium', 'gemini-3.7-flash-high'])
      assert.equal(runsPerAdapter[0], 1)
      assert.equal(readFileSync(target, 'utf8'), 'CHECKPOINT_FALLBACK_OK\n')
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events))
      assert.equal(
        events.some(event => event.type === 'consensus' && /CHECKPOINT_LIFECYCLE_FAILURE/.test(String(event.message))),
        true,
        JSON.stringify(events),
      )
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[x]'), true)
      assert.equal(events.some(event => event.type === 'done'), true)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('abort do cliente encerra o adapter Antigravity e descarta a sessão', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-abort-cleanup-'))
    const adapters: Array<{ closed: boolean; sawAbort: boolean }> = []
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash Medium' }],
      }),
      createAntigravityAdapter: () => {
        const adapter = {
          closed: false,
          sawAbort: false,
          close: async () => {
            adapter.closed = true
          },
          run: async (input: { signal?: AbortSignal }) => {
            if (input.signal?.aborted) {
              adapter.sawAbort = true
              throw new Error('Turno cancelado.')
            }
            await new Promise<never>((_, reject) => {
              input.signal?.addEventListener('abort', () => {
                adapter.sawAbort = true
                reject(new Error('Turno cancelado.'))
              }, { once: true })
            })
            throw new Error('unreachable')
          },
        }
        adapters.push(adapter)
        return adapter
      },
    })
    try {
      const controller = new AbortController()
      const turnPromise = fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Implemente algo no workspace.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.8-flash-medium',
          permissionMode: 'auto',
        }),
        signal: controller.signal,
      }).then(async response => {
        const text = await response.text()
        return text
      }).catch(() => 'aborted')
      await new Promise(resolve => setTimeout(resolve, 300))
      controller.abort()
      await turnPromise
      await new Promise(resolve => setTimeout(resolve, 200))

      assert.equal(adapters.length, 1, 'exatamente um adapter criado')
      assert.equal(adapters[0]?.sawAbort, true, 'o signal do turno deve ser abortado na desconexão do cliente')
      assert.equal(adapters[0]?.closed, true, 'o abort do cliente deve encerrar o adapter (e seu processo filho)')
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('closeGracefully encerra todos os adapters Antigravity vivos', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-server-close-'))
    const adapters: Array<{ closed: boolean }> = []
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash Medium' }],
      }),
      createAntigravityAdapter: () => {
        const adapter = {
          closed: false,
          close: async () => {
            adapter.closed = true
          },
          run: async () => ({ text: 'ok', stopReason: 'end_turn', sessionId: 'agy-close-all' }),
        }
        adapters.push(adapter)
        return adapter
      },
    })
    try {
      await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Responda algo curto.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.8-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )
      assert.equal(adapters.length, 1)
      assert.equal(adapters[0]?.closed, false, 'o adapter deve seguir vivo enquanto o servidor existe')
      await running.close()
      assert.equal(adapters[0]?.closed, true, 'o fechamento do servidor deve encerrar todos os adapters')
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('turno ACP sem resposta com tool in_progress é descartado e recuperado em sessão nova', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-turn-incomplete-'))
    const target = join(workspace, 'final.txt')
    const mediumRuns: string[] = []
    const highRuns: string[] = []
    let discarded = false
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [
          { id: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash Medium' },
          { id: 'gemini-3.8-flash-high', displayName: 'Gemini 3.8 Flash High' },
        ],
      }),
      createAntigravityAdapter: options => ({
        run: async input => {
          const model = options.model ?? 'gemini-3.8-flash-medium'
          if (/medium/.test(model)) {
            mediumRuns.push(input.prompt)
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: tool_call',
              details: JSON.stringify({ update: { kind: 'read', status: 'in_progress', title: 'Running view_file' } }),
              lifecycle: 'started',
            })
            throw new Error(
              'O prompt do Antigravity terminou sem resposta ACP de session/prompt com stopReason (último update: tool_call).',
            )
          }
          highRuns.push(input.prompt)
          writeFileSync(target, 'PRONTO\n')
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call_update',
            details: JSON.stringify({ update: { kind: 'edit', status: 'completed', path: target } }),
            lifecycle: 'completed',
          })
          return { text: 'Concluído.', stopReason: 'end_turn', sessionId: 'agy-turn-incomplete-2' }
        },
        close: async () => {
          discarded = true
        },
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo final.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.8-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(mediumRuns.length, 2, 'tentativa 1: mesmo modelo em sessão nova (sem resume)')
      assert.equal(highRuns.length, 1, 'tentativa 2: fallback de modelo em sessão nova')
      assert.equal(discarded, true, 'a sessão suspeita deve ser fechada/descartada')
      assert.equal(mediumRuns[1]?.includes('A tentativa anterior foi interrompida'), true, 'o retry deve carregar o handoff da tentativa interrompida')
      assert.equal(readFileSync(target, 'utf8'), 'PRONTO\n')
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[x]'), true, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'done'), true)
      const statuses = events.filter(event => event.type === 'status').map(event => String(event.text))
      assert.equal(statuses.some(text => text.includes('fallbackReason=ACP_TURN_INCOMPLETE') && text.includes('fromModel=gemini-3.8-flash-medium') && text.includes('toModel=gemini-3.8-flash-high')), true, statuses.join(' | '))
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('flag OFF: ACP_TURN_INCOMPLETE descarta a sessão imediatamente e não cria captura', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-nocapture-'))
    const captureDir = join(workspace, 'captures')
    const adapters: Array<{ closed: boolean }> = []
    const previousDir = process.env.ANTIGRAVITY_CAPTURE_DIR
    const previousFlag = process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION
    delete process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION
    process.env.ANTIGRAVITY_CAPTURE_DIR = captureDir
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash Medium' }],
      }),
      createAntigravityAdapter: () => {
        const adapter: AntigravityAdapterPort & { closed: boolean } = {
          sessionId: 'agy-no-capture',
          closed: false,
          run: async () => {
            throw new Error('ACP_TURN_INCOMPLETE (ACP_TOOL_STALLED): sem resposta ACP.')
          },
          close: async () => {
            adapter.closed = true
          },
        }
        adapters.push(adapter)
        return adapter
      },
    })
    try {
      await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Implemente.', mode: 'chat', providerId: 'antigravity', modelId: 'gemini-3.8-flash-medium', permissionMode: 'auto' },
        () => undefined,
      ).catch(() => undefined)
      assert.equal(adapters[0]?.closed, true, 'sem a flag, a sessão suspeita é fechada imediatamente')
      let entries: string[] = []
      try {
        entries = readdirSync(captureDir)
      } catch {
        entries = []
      }
      assert.equal(entries.filter(entry => entry.endsWith('.json')).length, 0, 'nenhuma captura com a flag OFF')
    } finally {
      if (previousDir === undefined) delete process.env.ANTIGRAVITY_CAPTURE_DIR
      else process.env.ANTIGRAVITY_CAPTURE_DIR = previousDir
      if (previousFlag === undefined) delete process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION
      else process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION = previousFlag
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('esgota as tentativas de ACP_TURN_INCOMPLETE e marca [!] BLOCKED_BY_ANTIGRAVITY_RUNTIME', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-blocked-'))
    const modelRuns: string[] = []
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [
          { id: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash Medium' },
          { id: 'gemini-3.8-flash-high', displayName: 'Gemini 3.8 Flash High' },
        ],
      }),
      createAntigravityAdapter: options => ({
        run: async input => {
          const model = options.model ?? 'gemini-3.8-flash-medium'
          modelRuns.push(`${model}:${input.prompt.includes('A tentativa anterior foi interrompida') ? 'handoff' : 'original'}`)
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call',
            details: JSON.stringify({ update: { kind: 'read', status: 'in_progress', title: 'Running view_file' } }),
            lifecycle: 'started',
          })
          throw new Error(
            'ACP_TURN_INCOMPLETE (ACP_TOOL_STALLED): O prompt do Antigravity terminou sem resposta ACP de session/prompt com stopReason (último update: tool_call).',
          )
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo final.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.8-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      // sequência: original + retry mesmo modelo + fallback = exatamente 3
      assert.deepEqual(modelRuns, [
        'gemini-3.8-flash-medium:original',
        'gemini-3.8-flash-medium:handoff',
        'gemini-3.8-flash-high:handoff',
      ], JSON.stringify(modelRuns))
      const progress = events.filter(event => event.type === 'consensus' && event.phase === 'implementation_progress')
      assert.equal(progress.at(-1)?.state, '[!]', JSON.stringify(progress))
      assert.equal(progress.some(event => String(event.message).includes('BLOCKED_BY_ANTIGRAVITY_RUNTIME')), true, JSON.stringify(progress))
      assert.equal(progress.some(event => event.state === '[x]'), false, 'nunca [x] sem evidência')
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('negação de inspeção auxiliar não encerra a implementação: agente adapta na mesma sessão', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-optional-deny-'))
    const target = join(workspace, 'result.txt')
    const prompts: string[] = []
    let runs = 0
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        run: async input => {
          runs += 1
          prompts.push(input.prompt)
          if (runs === 1) {
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: permissão negada',
              details: 'Permissão Antigravity negada: o comando está fora da allowlist do Antigravity (execute). ' +
                JSON.stringify({ command: 'wc -l result.txt', paths: [] }),
              lifecycle: 'completed',
            })
            return { text: '', stopReason: 'end_turn', sessionId: 'agy-optional-deny' }
          }
          writeFileSync(target, 'ADAPTADO\n')
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call_update',
            details: JSON.stringify({ update: { kind: 'edit', status: 'completed', path: target } }),
            lifecycle: 'completed',
          })
          return { text: 'Concluído sem wc.', stopReason: 'end_turn', sessionId: 'agy-optional-deny' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.8-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )

      assert.equal(runs, 2, 'a negação auxiliar deve permitir uma tentativa de adaptação na mesma sessão')
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events))
      assert.equal(events.some(event => event.type === 'status' && /Ferramenta auxiliar negada/.test(String(event.text))), true, JSON.stringify(events))
      assert.equal(prompts[1]?.includes('não está disponível nesta política') === true, true, prompts[1] ?? '')
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_progress' && event.state === '[x]'), true)
      assert.equal(readFileSync(target, 'utf8'), 'ADAPTADO\n')
      assert.equal(events.some(event => event.type === 'done'), true)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('descarta a sessão Antigravity quando o turno termina sem nenhuma saída do modelo', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-empty-turn-'))
    const target = join(workspace, 'result.txt')
    let adapterCreations = 0
    const sessionOptions: Array<string | undefined> = []
    const running = await withServer({
      cwd: workspace,
      translationCache: new MemoryTranslationCache(),
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.7-flash-medium', displayName: 'Gemini 3.7 Flash Medium' }],
      }),
      createAntigravityAdapter: options => {
        adapterCreations += 1
        sessionOptions.push(options.sessionId)
        const adapterNumber = adapterCreations
        return {
          run: async input => {
            if (adapterNumber === 1) {
              input.onEvent?.({
                type: 'activity',
                toolName: 'Antigravity: available_commands_update',
                details: JSON.stringify({
                  update: {
                    availableCommands: [{ name: 'plan', description: 'Plan carefully.' }],
                    sessionUpdate: 'available_commands_update',
                  },
                }),
                lifecycle: 'completed',
              })
              return { text: '', stopReason: 'end_turn', sessionId: 'agy-empty-turn' }
            }
            writeFileSync(target, 'SESSAO_NOVA_OK\n')
            input.onEvent?.({
              type: 'activity',
              toolName: 'Antigravity: tool_call_update',
              details: JSON.stringify({ update: { kind: 'edit', status: 'completed', path: target } }),
              lifecycle: 'completed',
            })
            return { text: 'Arquivo criado.', stopReason: 'end_turn', sessionId: 'agy-fresh-turn' }
          },
          close: async () => undefined,
        }
      },
    })
    try {
      const failed = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )
      assert.equal(adapterCreations, 1)
      assert.equal(failed.some(event => event.type === 'done'), false, JSON.stringify(failed))
      assert.equal(failed.some(event => event.type === 'provider_failure'), true, JSON.stringify(failed))
      assert.equal(existsSync(target), false)
      assert.equal(
        failed.some(event => event.type === 'consensus' && /sessão foi descartada/.test(String(event.message))),
        true,
        JSON.stringify(failed),
      )

      const recovered = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Implemente a alteração no arquivo result.txt.',
          mode: 'chat',
          providerId: 'antigravity',
          modelId: 'gemini-3.7-flash-medium',
          permissionMode: 'auto',
        },
        () => undefined,
      )
      assert.equal(adapterCreations, 2)
      assert.equal(sessionOptions[1], undefined)
      assert.equal(readFileSync(target, 'utf8'), 'SESSAO_NOVA_OK\n')
      assert.equal(recovered.some(event => event.type === 'done'), true, JSON.stringify(recovered))
      assert.equal(recovered.some(event => event.type === 'provider_failure'), false, JSON.stringify(recovered))
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })
})

describe('Claude Code ACP chat integration', () => {
  const discovery: ClaudeCodeDiscovery = {
    status: 'available',
    available: true,
    authenticated: true,
    version: 'claude-code-acp-test',
    models: [{ id: 'haiku', displayName: 'Claude Haiku', supportedEfforts: ['low', 'medium'] }],
    effortLevels: ['low', 'medium'],
  }

  test('routes the brain through the production ACP port and reuses its session', async () => {
    const adapters: Array<{
      options: ClaudeCodeAdapterOptions
      prompts: string[]
      runs: number
      models: string[]
      efforts: string[]
    }> = []
    const running = await withServer({
      discoverClaudeCode: async () => discovery,
      createClaudeCodeAdapter: options => {
        const entry: {
          options: ClaudeCodeAdapterOptions
          prompts: string[]
          runs: number
          models: string[]
          efforts: string[]
        } = { options, prompts: [], runs: 0, models: [], efforts: [] }
        adapters.push(entry)
        return {
          get sessionId() {
            return 'claude-code-session-1'
          },
          setModel: async model => {
            entry.models.push(model)
          },
          setEffort: async effort => {
            entry.efforts.push(effort)
          },
          run: async input => {
            entry.runs += 1
            entry.prompts.push(input.prompt)
            input.onEvent?.({ type: 'claude_delta', delta: entry.runs === 1 ? 'OK' : ' SEGUNDO' })
            return {
              text: entry.runs === 1 ? 'OK' : ' SEGUNDO',
              stopReason: 'end_turn',
              sessionId: 'claude-code-session-1',
            }
          },
          close: async () => undefined,
        } satisfies ClaudeCodeAdapterPort
      },
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/state').then(response => response.json())
        const group = state.providerCatalog?.groups?.find(
          (candidate: { providerId?: string }) => candidate.providerId === 'claude-code',
        )
        if (group?.ready && group.options?.length) break
        await new Promise(resolve => setImmediate(resolve))
      }
      const first = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Responda apenas OK.', mode: 'chat', providerId: 'claude-code', modelId: 'haiku', effort: 'low' },
        () => undefined,
      )
      const conversationId = first.find(event => event.type === 'done')?.conversationId
      assert.equal(typeof conversationId, 'string')
      const second = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Responda apenas SEGUNDO.',
          mode: 'chat',
          providerId: 'claude-code',
          modelId: 'haiku',
          effort: 'medium',
          conversationId,
        },
        () => undefined,
      )

      assert.equal(adapters.length, 1)
      assert.equal(adapters[0]?.options.model, 'haiku')
      assert.equal(adapters[0]?.options.effort, 'low')
      assert.deepEqual(adapters[0]?.models, [])
      assert.deepEqual(adapters[0]?.efforts, ['medium'])
      assert.equal(adapters[0]?.runs, 2)
      assert.deepEqual(adapters[0]?.prompts, ['Responda apenas OK.', 'Responda apenas SEGUNDO.'])
      assert.equal(first.some(event => event.type === 'claude_delta' && event.speakerRuntime === 'claude'), true)
      assert.equal(second.some(event => event.type === 'message' && event.text === 'SEGUNDO'), true)
      assert.equal(second.some(event => event.type === 'done' && event.sessionId === 'claude-code-session-1'), true)
    } finally {
      await running.close()
    }
  })

  test('conecta a permissão ACP de escrita ao InteractionCard e altera o disco somente após allow', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-claude-web-permission-'))
    const path = join(workspace, 'index.html')
    let decision: string | undefined
    const running = await withServer({
      cwd: workspace,
      discoverClaudeCode: async () => discovery,
      claudeCodePermissionTimeoutMs: 1_000,
      createClaudeCodeAdapter: options => ({
        run: async input => {
          const request = {
            jsonrpc: '2.0' as const,
            id: 'claude-web-write',
            method: 'session/request_permission',
            params: { sessionId: 'claude-web-session' },
          }
          const permission: ClaudeCodePermissionContext = {
            request,
            normalized: {
              kind: 'write',
              command: null,
              paths: [path],
              workingDirectory: null,
              toolName: 'Write index.html',
              rawPayload: {},
            },
            pathAssessment: { allowed: true, canonicalPaths: [path] },
            details: {
              operation: 'write',
              toolName: 'Write index.html',
              paths: [path],
              canonicalPaths: [path],
            },
          }
          const result = await options.onPermissionRequest?.(permission, input.signal)
          decision = typeof result === 'string' ? result : result?.decision
          if (decision === 'allow') writeFileSync(path, '<h1>permitido</h1>')
          else await options.onPermissionDenied?.(request, 'a permissão foi negada pelo Consenso')
          input.onEvent?.({ type: 'claude_delta', delta: 'fim' })
          return { text: 'fim', stopReason: 'end_turn', sessionId: 'claude-web-session' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Crie index.html.', mode: 'chat', providerId: 'claude-code', modelId: 'haiku', effort: 'low' },
        event => event.type === 'interaction' && event.kind === 'permission'
          ? { choice: 'once' }
          : undefined,
      )
      const card = events.find(event => event.type === 'interaction' && event.kind === 'permission')
      assert.ok(card, 'a permissão Claude ACP deve aparecer no stream')
      assert.equal(card?.toolName, 'Write index.html')
      assert.deepEqual(card?.details, {
        operation: 'write',
        toolName: 'Write index.html',
        paths: [path],
        canonicalPaths: [path],
      })
      assert.equal(decision, 'allow')
      assert.equal(readFileSync(path, 'utf8'), '<h1>permitido</h1>')
      assert.equal(events.some(event => event.type === 'message' && event.text === 'fim'), true)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('registra uma negativa de permissão Claude no transcript e mantém o arquivo intacto', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-claude-web-deny-'))
    const path = join(workspace, 'protected.txt')
    writeFileSync(path, 'original')
    const before = readFileSync(path, 'utf8')
    let decision: string | undefined
    const running = await withServer({
      cwd: workspace,
      discoverClaudeCode: async () => discovery,
      createClaudeCodeAdapter: options => ({
        run: async input => {
          const request = {
            jsonrpc: '2.0' as const,
            id: 'claude-web-deny',
            method: 'session/request_permission',
            params: { sessionId: 'claude-web-session' },
          }
          const permission: ClaudeCodePermissionContext = {
            request,
            normalized: {
              kind: 'write',
              command: null,
              paths: [path],
              workingDirectory: null,
              toolName: 'Write protected.txt',
              rawPayload: {},
            },
            pathAssessment: { allowed: true, canonicalPaths: [path] },
            details: { operation: 'write', toolName: 'Write protected.txt', paths: [path] },
          }
          const result = await options.onPermissionRequest?.(permission, input.signal)
          decision = typeof result === 'string' ? result : result?.decision
          if (decision !== 'allow') await options.onPermissionDenied?.(request, 'usuario negou a escrita')
          else writeFileSync(path, 'não deveria mudar')
          return { text: 'sem escrita', stopReason: 'end_turn', sessionId: 'claude-web-session' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Altere protected.txt.', mode: 'chat', providerId: 'claude-code', modelId: 'haiku', effort: 'low' },
        event => event.type === 'interaction' && event.kind === 'permission'
          ? { choice: 'deny', reason: 'usuario negou a escrita' }
          : undefined,
      )
      assert.equal(decision, 'deny')
      assert.equal(readFileSync(path, 'utf8'), before)
      assert.equal(events.some(event =>
        event.type === 'activity' && String(event.details).includes('usuario negou a escrita')), true)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('converte timeout de permissão Claude em deny explícito no transcript', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-claude-web-timeout-'))
    let decision: string | undefined
    const running = await withServer({
      cwd: workspace,
      discoverClaudeCode: async () => discovery,
      claudeCodePermissionTimeoutMs: 5,
      createClaudeCodeAdapter: options => ({
        run: async input => {
          const request = {
            jsonrpc: '2.0' as const,
            id: 'claude-web-timeout',
            method: 'session/request_permission',
            params: { sessionId: 'claude-web-session' },
          }
          const path = join(workspace, 'timeout.txt')
          const permission: ClaudeCodePermissionContext = {
            request,
            normalized: {
              kind: 'write',
              command: null,
              paths: [path],
              workingDirectory: null,
              toolName: 'Write timeout.txt',
              rawPayload: {},
            },
            pathAssessment: { allowed: true, canonicalPaths: [path] },
            details: { operation: 'write', toolName: 'Write timeout.txt', paths: [path] },
          }
          const result = await options.onPermissionRequest?.(permission, input.signal)
          decision = typeof result === 'string' ? result : result?.decision
          await options.onPermissionDenied?.(request, typeof result === 'string' ? 'timeout' : result?.reason ?? 'timeout')
          return { text: 'sem escrita', stopReason: 'end_turn', sessionId: 'claude-web-session' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Altere timeout.txt.', mode: 'chat', providerId: 'claude-code', modelId: 'haiku', effort: 'low' },
        () => undefined,
      )
      assert.equal(decision, 'deny')
      assert.equal(events.some(event => event.type === 'activity' && String(event.details).includes('Tempo limite')), true)
      assert.throws(() => readFileSync(join(workspace, 'timeout.txt'), 'utf8'))
      const telemetry = events.find(event => event.type === 'interaction_telemetry')
      assert.deepEqual(
        telemetry && {
          emitted: telemetry.emitted,
          resolved: telemetry.resolved,
          expired: telemetry.expired,
        },
        { emitted: 1, resolved: 0, expired: 1 },
      )
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('cancelamento do turno nega a InteractionCard sem deixar callback pendurado', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-claude-web-cancel-'))
    let callbackSettled = false
    const running = await withServer({
      cwd: workspace,
      discoverClaudeCode: async () => discovery,
      claudeCodePermissionTimeoutMs: 10_000,
      createClaudeCodeAdapter: options => ({
        run: async input => {
          const permission: ClaudeCodePermissionContext = {
            request: {
              jsonrpc: '2.0', id: 'claude-web-cancel', method: 'session/request_permission',
              params: { sessionId: 'claude-web-session' },
            },
            normalized: {
              kind: 'write', command: null, paths: [join(workspace, 'cancel.txt')],
              workingDirectory: null, toolName: 'Write cancel.txt', rawPayload: {},
            },
            pathAssessment: { allowed: true, canonicalPaths: [join(workspace, 'cancel.txt')] },
            details: { operation: 'write', toolName: 'Write cancel.txt', paths: [join(workspace, 'cancel.txt')] },
          }
          const result = await options.onPermissionRequest?.(permission, input.signal)
          callbackSettled = true
          await options.onPermissionDenied?.(permission.request, typeof result === 'string' ? 'cancelado' : result?.reason ?? 'cancelado')
          return { text: 'cancelado', stopReason: 'cancelled', sessionId: 'claude-web-session' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const response = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Altere cancel.txt.', mode: 'chat', providerId: 'claude-code', modelId: 'haiku', effort: 'low' }),
      })
      const reader = response.body!.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let sawCard = false
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        buffer += decoder.decode(chunk.value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line) continue
          const event = JSON.parse(line) as Record<string, unknown>
          if (event.type === 'interaction' && event.kind === 'permission') {
            sawCard = true
            await fetch(`${running.origin}/api/cancel`, { method: 'POST' })
          }
        }
      }
      assert.equal(sawCard, true)
      assert.equal(callbackSettled, true)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('consults Claude Code as a participant without replacing the Claude SDK branch', async () => {
    const captured: CapturedTurn[] = []
    let participantRuns = 0
    const running = await withServer({
      discoverClaudeCode: async () => discovery,
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'sonnet', displayName: 'Sonnet', description: '' }],
      }),
      createQuery: scriptedQuery(
        () => [assistantText('claude-sdk-session', 'Resposta principal.'), successResult('claude-sdk-session')],
        captured,
      ),
      createClaudeCodeAdapter: () => ({
        run: async input => {
          participantRuns += 1
          input.onEvent?.({ type: 'claude_delta', delta: 'Contribuição ACP.' })
          return { text: 'Contribuição ACP.', stopReason: 'end_turn', sessionId: 'participant-session-1' }
        },
        close: async () => undefined,
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Responda e consulte o participante.',
          mode: 'chat',
          providerId: 'primary',
          modelId: 'sonnet',
          participants: [{ providerId: 'claude-code', modelId: 'haiku', effort: 'low', access: 'opinion' }],
        },
        () => undefined,
      )

      assert.equal(participantRuns, 1)
      assert.equal(captured.length, 1)
      assert.equal(events.some(event => event.type === 'message' && event.text === 'Contribuição ACP.'), true)
      assert.equal(
        events.some(event => event.type === 'message' && event.speakerLabel === 'Claude Haiku'),
        true,
        JSON.stringify(events),
      )
    } finally {
      await running.close()
    }
  })
})

describe('Claude Code CLI production branch', () => {
  const cliDiscovery: ClaudeCodeDiscovery = {
    status: 'available',
    available: true,
    authenticated: true,
    version: 'claude-code-cli-test',
    models: [{ id: 'haiku', displayName: 'Claude Haiku', supportedEfforts: ['low', 'medium'] }],
    effortLevels: ['low', 'medium'],
  }

  test('reutiliza a sessão oficial por conversa e papel entre turnos', async () => {
    const factoryOptions: ClaudeCodeCliAdapterOptions[] = []
    const calls: Array<{ prompt: string; history?: readonly { role: string; content: string }[] }> = []
    let adapterCount = 0
    const running = await withServer({
      discoverClaudeCode: async () => cliDiscovery,
      createClaudeCodeCliAdapter: options => {
        factoryOptions.push(options)
        adapterCount += 1
        const text = adapterCount === 1 ? 'CLI PRIMEIRO' : 'CLI SEGUNDO'
        return {
          get sessionId(): string { return 'cli-session-1' },
          run: async input => {
            calls.push({ prompt: input.prompt, history: input.history })
            input.onEvent?.({ type: 'context', turn: 1, promptBytes: 42, contextBytes: 0 })
            input.onEvent?.({ type: 'claude_delta', delta: text })
            const output: ClaudeCodeCliAdapterRunResult = {
              text,
              stopReason: 'end_turn',
              sessionId: 'cli-session-1',
              usage: {
                inputTokens: 10,
                outputTokens: 2,
                cacheReadTokens: 1,
                cacheWriteTokens: 0,
                raw: 'NOT EXPOSED',
              },
              usageByTurn: [],
              modelTurns: 1,
              toolCalls: 0,
              actionCount: 0,
              processCount: 1,
              promptBytesByTurn: [42],
              contextBytesByTurn: [0],
              stdoutBytes: 42,
              stderrBytes: 0,
              durationMs: 1,
              sessionActions: [adapterCount === 1 ? 'new' : 'resume'],
              newSessions: adapterCount === 1 ? 1 : 0,
              resumes: adapterCount === 1 ? 0 : 1,
              resumeFallbacks: 0,
            }
            input.onEvent?.({ type: 'done', stopReason: output.stopReason, usage: output.usage })
            return output
          },
          close: async () => undefined,
        } satisfies ClaudeCodeCliAdapterPort
      },
    })
    try {
      const first = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Responda primeiro.', mode: 'chat', providerId: 'claude-code', modelId: 'haiku', effort: 'low' },
        () => undefined,
      )
      const conversationId = first.find(event => event.type === 'done')?.conversationId
      assert.equal(typeof conversationId, 'string')

      const second = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Responda segundo.',
          mode: 'chat',
          providerId: 'claude-code',
          modelId: 'haiku',
          effort: 'low',
          conversationId,
        },
        () => undefined,
      )

      assert.equal(factoryOptions.length, 2)
      assert.equal(factoryOptions[0]?.model, 'haiku')
      assert.equal(factoryOptions[0]?.effort, 'low')
      assert.equal(factoryOptions[0]?.mode, 'chat')
      assert.equal(factoryOptions[0]?.command, undefined)
      assert.equal(factoryOptions[0]?.sessionMode, 'resume')
      assert.equal(factoryOptions[0]?.initialSessionId, undefined)
      assert.equal(factoryOptions[1]?.sessionMode, 'resume')
      assert.equal(factoryOptions[1]?.initialSessionId, 'cli-session-1')
      assert.equal(calls.length, 2)
      assert.equal(calls[0]?.prompt, 'Responda primeiro.')
      assert.match(calls[1]?.prompt ?? '', /Responda segundo\.$/)
      assert.equal(second.some(event => event.type === 'message' && event.text === 'CLI SEGUNDO'), true)
      assert.equal(second.some(event => event.type === 'cli_context' && Number(event.contextBytes) === 0), true)
      assert.equal(second.some(event => event.type === 'cli_usage' && event.stopReason === 'end_turn'), true)
      assert.equal(second.some(event => event.type === 'claude_cli_usage_summary'), true)
    } finally {
      await running.close()
    }
  })

  test('não compartilha a sessão do cérebro com participantes Claude', async () => {
    const factoryOptions: ClaudeCodeCliAdapterOptions[] = []
    const sessionIds = ['brain-session', 'participant-1-session']
    let factoryCalls = 0
    const running = await withServer({
      discoverClaudeCode: async () => cliDiscovery,
      createClaudeCodeCliAdapter: options => {
        const roleIndex = factoryCalls % sessionIds.length
        const sessionId = sessionIds[roleIndex]!
        const sessionAction = factoryCalls < sessionIds.length ? 'new' : 'resume'
        factoryCalls += 1
        factoryOptions.push(options)
        return {
          get sessionId(): string { return sessionId },
          run: async input => {
            input.onEvent?.({ type: 'claude_delta', delta: 'OK' })
            const output: ClaudeCodeCliAdapterRunResult = {
              text: 'OK',
              stopReason: 'end_turn',
              sessionId,
              usage: {
                inputTokens: 1,
                outputTokens: 1,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                raw: 'NOT EXPOSED',
              },
              usageByTurn: [],
              modelTurns: 1,
              toolCalls: 0,
              actionCount: 0,
              processCount: 1,
              promptBytesByTurn: [2],
              contextBytesByTurn: [0],
              stdoutBytes: 2,
              stderrBytes: 0,
              durationMs: 1,
              sessionActions: [sessionAction],
              newSessions: sessionAction === 'new' ? 1 : 0,
              resumes: sessionAction === 'resume' ? 1 : 0,
              resumeFallbacks: 0,
            }
            input.onEvent?.({ type: 'done', stopReason: output.stopReason, usage: output.usage })
            return output
          },
          close: async () => undefined,
        } satisfies ClaudeCodeCliAdapterPort
      },
    })
    const participantBody = {
      mode: 'chat',
      providerId: 'claude-code',
      modelId: 'haiku',
      effort: 'low',
      participants: [
        { providerId: 'claude-code', modelId: 'haiku', effort: 'low', access: 'opinion' },
      ],
    }
    try {
      const first = await turnAnsweringInteractions(
        running.origin,
        { ...participantBody, prompt: 'primeiro' },
        () => undefined,
      )
      const conversationId = first.find(event => event.type === 'done')?.conversationId
      assert.equal(typeof conversationId, 'string')
      await turnAnsweringInteractions(
        running.origin,
        { ...participantBody, prompt: 'segundo', conversationId },
        () => undefined,
      )

      assert.equal(factoryOptions.length, 4)
      assert.deepEqual(factoryOptions.slice(0, 2).map(options => options.initialSessionId), [undefined, undefined])
      assert.deepEqual(factoryOptions.slice(2).map(options => options.initialSessionId), sessionIds)
    } finally {
      await running.close()
    }
  })
})

describe('Claude Code CLI production discovery', () => {
  test('usa a probe do binário oficial e reaproveita somente o catálogo Claude já publicado', async () => {
    let probes = 0
    const running = await withServer({
      // `undefined` removes the test default ACP seam and exercises the new
      // production selection path without starting claude-agent-acp.
      discoverClaudeCode: undefined,
      discoverClaudeCodeCli: async () => {
        probes += 1
        return {
          status: 'available',
          available: true,
          authenticated: false,
          version: '2.1.251',
          models: [],
          effortLevels: [],
        }
      },
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{
          value: 'sonnet',
          displayName: 'Claude Sonnet',
          description: '',
          supportsEffort: true,
          supportedEffortLevels: ['low', 'medium'],
        }],
      }),
    })
    try {
      let state: any
      for (let attempt = 0; attempt < 20; attempt += 1) {
        state = await running.get('/api/state').then(response => response.json())
        const group = state.providerCatalog?.groups?.find(
          (candidate: { providerId?: string }) => candidate.providerId === 'claude-code',
        )
        if (probes > 0 && group?.ready && group.options?.length) break
        await new Promise(resolve => setImmediate(resolve))
      }

      const group = state.providerCatalog.groups.find(
        (candidate: { providerId?: string }) => candidate.providerId === 'claude-code',
      )
      assert.equal(probes, 1)
      assert.equal(state.claudeCode.version, '2.1.251')
      assert.equal(state.claudeCode.authenticated, false)
      assert.deepEqual(state.claudeCode.models, [{
        id: 'sonnet',
        displayName: 'Claude Sonnet',
        supportedEfforts: ['low', 'medium'],
      }])
      assert.equal(group.ready, true)
      assert.deepEqual(group.options.map((option: { modelId: string; supportedEfforts?: string[] }) => ({
        modelId: option.modelId,
        supportedEfforts: option.supportedEfforts,
      })), [{ modelId: 'sonnet', supportedEfforts: ['low', 'medium'] }])
    } finally {
      await running.close()
    }
  })
})

describe('Antigravity ACP Agent Manager HTTP', () => {
  test('publica instalação ausente e só instala após ação explícita', async () => {
    let installed = false
    const agentStatus = (): AcpAgentStatus => ({
      agentId: 'antigravity-acp',
      platform: 'linux-x86_64',
      status: installed ? 'available' : 'not-installed',
      installedVersions: [],
      registryVersion: '1.0.0',
    })
    const manager: AcpAgentManagerPort = {
      status: async () => agentStatus(),
      install: async () => {
        installed = true
        return agentStatus()
      },
      update: async () => agentStatus(),
      remove: async () => {
        installed = false
        return agentStatus()
      },
      resolveExecutable: async () => undefined,
    }
    const running = await withServer({
      acpAgentManager: manager,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        models: [],
      }),
    })
    try {
      const before = await running.get('/api/antigravity/agent')
      assert.equal(before.status, 200)
      assert.equal((await before.json()).status, 'not-installed')

      const response = await fetch(`${running.origin}/api/antigravity/agent/install`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'install-antigravity' }),
      })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).agent.status, 'available')
      assert.equal(installed, true)
    } finally {
      await running.close()
    }
  })
})

describe('user preferences HTTP API', () => {
  test('reads the default, persists a valid theme, and rejects unknown themes', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claudebr-preferences-http-'))
    const path = join(directory, 'preferences.sqlite')

    try {
      const firstStore = new SqliteUserPreferencesStore(path)
      const firstServer = createWebServer({
        cwd: process.cwd(),
        translate: false,
        preferencesStore: firstStore,
        workflowStore: new MemoryWorkflowSessionStore(),
        resolvePermissionMode: async () => 'default',
        fetchClaudeCatalog: async () => ({ commands: [], models: [] }),
        discoverKiro: async () => unavailableKiroDiscovery,
        discoverAntigravity: async () => unavailableAntigravityDiscovery,
        validateProviderProfiles: async () => ({
          primary: { id: 'primary', ready: true },
          implementer: { id: 'implementer', ready: false, issue: 'missing-config' },
        }),
        createCodex: () => testCodexClient(),
      })

      assert.deepEqual(await syntheticRequest(firstServer, 'GET', '/api/preferences'), {
        status: 200,
        body: { theme: 'obsidian' },
      })
      assert.deepEqual(await syntheticRequest(firstServer, 'PUT', '/api/preferences', { theme: 'apple' }), {
        status: 200,
        body: { theme: 'apple' },
      })
      assert.equal((await syntheticRequest(firstServer, 'PUT', '/api/preferences', { theme: 'system' })).status, 400)
      firstServer.emit('close')

      const reopenedStore = new SqliteUserPreferencesStore(path)
      const reopenedServer = createWebServer({
        cwd: process.cwd(),
        translate: false,
        preferencesStore: reopenedStore,
        workflowStore: new MemoryWorkflowSessionStore(),
        resolvePermissionMode: async () => 'default',
        fetchClaudeCatalog: async () => ({ commands: [], models: [] }),
        discoverKiro: async () => unavailableKiroDiscovery,
        discoverAntigravity: async () => unavailableAntigravityDiscovery,
        validateProviderProfiles: async () => ({
          primary: { id: 'primary', ready: true },
          implementer: { id: 'implementer', ready: false, issue: 'missing-config' },
        }),
        createCodex: () => testCodexClient(),
      })
      assert.deepEqual(await syntheticRequest(reopenedServer, 'GET', '/api/preferences'), {
        status: 200,
        body: { theme: 'apple' },
      })
      reopenedServer.emit('close')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

function testCodexClient() {
  return {
    probe: async () => ({ available: false, error: 'Codex desativado neste teste.' }),
    listModels: async () => [],
    startOrResumeThread: async () => 'codex-thread-test',
    runTurn: async () => codexTurn(''),
    close: () => undefined,
    startReviewThread: async () => 'thread-revisao',
    startImplementationThread: async () => 'thread-implementacao',
    runImplementationTurn: async () => codexTurn('Implementação concluída.'),
  }
}

async function syntheticRequest(
  server: ReturnType<typeof createWebServer>,
  method: 'GET' | 'PUT',
  path: string,
  body?: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const request = new PassThrough() as PassThrough & {
    method: string
    url: string
    headers: Record<string, string>
  }
  request.method = method
  request.url = path
  request.headers = body ? { 'content-type': 'application/json' } : {}

  let status = 0
  let responseBody = ''
  const response = {
    writeHead(code: number) {
      status = code
    },
    end(chunk?: string | Buffer) {
      responseBody = chunk?.toString() ?? ''
      response.emit('done')
    },
    emit(event: string) {
      if (event === 'done') done?.()
    },
  } as { writeHead: (code: number) => void; end: (chunk?: string | Buffer) => void; emit: (event: string) => void }
  let done: (() => void) | undefined
  const result = new Promise<{ status: number; body: Record<string, unknown> }>(resolve => {
    done = () => resolve({ status, body: JSON.parse(responseBody) as Record<string, unknown> })
  })

  server.emit('request', request, response)
  if (body) request.end(JSON.stringify(body))
  else request.end()
  return result
}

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
      claudePosition: comPlano('Posição inicial do Claude.'),
      brain: { runtime: 'claude', providerId: 'primary', modelId: 'opus', label: 'Opus' },
      respondents: [{ runtime: 'codex', label: 'Codex' }],
      runClaudeRound: async (prompt, policy) => {
        claudePrompts.push(prompt)
        claudePolicies.push(policy)
        return comPlano(`Posição revisada ${claudePrompts.length}`)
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

/**
 * Execution grounding, which is the one thing the debate literature agrees on:
 * a debate with no grounded verifier collapses, and execution feedback is a
 * stronger supervision signal than argument. Measured here three times: every
 * plan that shipped a defect carried a proof nobody ran — twice the proof
 * already passed with nothing implemented, and the debate closed anyway.
 *
 * So the proof stops being a promise and becomes a precondition. The seats
 * still argue; what closes the consensus is the exit code.
 */
describe('the plan closes on its proof running, not on the seats agreeing', () => {
  test('a proof that fails today is what lets the consensus close', async () => {
    const asked: string[] = []
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      runPlanProof: async proof => {
        asked.push(proof)
        return { state: 'failed', exitCode: 1, output: 'npm error: 3 failing' }
      },
    })

    const result = await runConsensusDebate(recorded.debate)

    assert.deepEqual(result, { outcome: 'reached', round: 1 })
    // The command run is the plan's own PROVA line, with the marker stripped.
    assert.deepEqual(asked, ['npm run check falha hoje e passa depois.'])
    assert.ok(recorded.phases.includes('proof_grounded'))
  })

  // The exact failure that shipped: the check passed from the start, so the
  // plan was describing a problem that was not there. Argument cannot catch
  // this — both seats believed it, sincerely, and said so at length.
  test('a proof that already passes refuses the close and returns as evidence', async () => {
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      runPlanProof: async () => ({ state: 'passed', output: 'ok, 349 passing' }),
    })

    const result = await runConsensusDebate(recorded.debate)

    assert.equal(result.outcome, 'impasse')
    assert.ok(recorded.phases.includes('proof_refuted'))
    // The brain is told what actually happened, not that someone disagreed.
    const revision = recorded.claudePrompts[0] ?? ''
    assert.match(revision, /ok, 349 passing/)
    assert.match(revision, /false premise/i)
  })

  // An over-aggressive verifier prevents convergence, which is worse than a
  // missing one: a proof that cannot be run is reported and stands aside.
  test('a proof that cannot be run is reported and does not block the debate', async () => {
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      runPlanProof: async () => ({ state: 'inconclusive', reason: 'a execução foi recusada' }),
    })

    const result = await runConsensusDebate(recorded.debate)

    assert.deepEqual(result, { outcome: 'reached', round: 1 })
    assert.ok(recorded.phases.includes('proof_inconclusive'))
  })

  // Nothing to run it with is the state of every existing caller, and it must
  // keep behaving exactly as before rather than refusing to close.
  test('no runner configured leaves the debate exactly as it was', async () => {
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'])

    const result = await runConsensusDebate(recorded.debate)

    assert.deepEqual(result, { outcome: 'reached', round: 1 })
    assert.equal(recorded.phases.some(phase => phase.startsWith('proof_')), false)
  })
})

describe('Claude and Codex consensus loop', () => {
  test('emits the live status of each debate seat', async () => {
    const statuses: Array<Record<string, unknown>> = []
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      emit: event => {
        if (event.type === 'participant_status') statuses.push(event)
      },
    })

    await runConsensusDebate(recorded.debate)

    assert.deepEqual(
      statuses.map(status => [status.label, status.state]),
      [
        ['Opus', 'queued'],
        ['Codex', 'queued'],
        ['Opus', 'done'],
        ['Codex', 'running'],
        ['Codex', 'done'],
      ],
    )
    assert.equal(statuses.at(-1)?.runtime, 'codex')
    assert.equal(statuses.at(-1)?.verdict, 'agreed')
  })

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
      ...Array.from({ length: 2 }, () => ['codex', 'claude']).flat(),
      // Round-3 divergence earns one directed convergence attempt, emitted
      // between the round's respondent and the directed revision.
      'codex', 'convergence_attempt', 'claude',
      ...Array.from({ length: 6 }, () => ['codex', 'claude']).flat(),
      'codex', 'impasse',
    ])
    assert.equal(recorded.codexPrompts.length, 10)
    // Nine revision rounds, and no round that concludes the user's task.
    assert.equal(recorded.claudePrompts.length, 9)
    assert.equal(recorded.claudePrompts.some(prompt => /chegaram a consenso/.test(prompt)), false)
    assert.equal(recorded.claudePolicies.length, 9)
    assert.deepEqual(result, { outcome: 'impasse', rounds: 10 })
    for (const policy of recorded.claudePolicies) {
      // Read-only eyes on the repository, and nothing that could change it.
      assert.deepEqual(policy?.tools, ['Read', 'Grep', 'Glob'])
      assert.deepEqual(policy?.disallowedTools, ['mcp__*'])
      assert.equal(policy?.ephemeral, true)
      assert.ok((policy?.maxTurns ?? 0) > 1)
      assert.equal(policy?.effort, 'low')
      assert.ok((policy?.maxBudgetUsd ?? Infinity) <= 0.8)
      // A rebuttal has no use for CLAUDE.md, project settings or the Claude
      // Code preset, and they cost more than the rebuttal itself. Read, Grep
      // and Glob are built in and need none of them.
      assert.equal(policy?.harness, 'isolated')
      assert.match(String(policy?.systemPrompt), /software engineer/i)
    }
  })

  test('sends the original task to Codex only once and bounds exchanged positions', async () => {
    const oversized = 'divergência '.repeat(2_000)
    const recorded = recordedDebate([oversized, 'Concordo.\nCONSENSO: SIM'])

    await runConsensusDebate(recorded.debate)

    assert.match(recorded.codexPrompts[0] ?? '', /ORIGINAL TASK/)
    // Round 2 says "do not re-inspect the project", so the round-1 marker has
    // to be the phrase only round 1 carries, not a substring of both.
    assert.match(recorded.codexPrompts[0] ?? '', /inspect the project read-only/i)
    assert.doesNotMatch(recorded.codexPrompts[1] ?? '', /ORIGINAL TASK/)
    assert.doesNotMatch(recorded.codexPrompts[1] ?? '', /inspect the project read-only/i)
    assert.match(recorded.codexPrompts[1] ?? '', /do not use tools/i)
    assert.ok((recorded.claudePrompts[0]?.length ?? Infinity) < 10_000)
    assert.ok((recorded.codexPrompts[1]?.length ?? Infinity) < 10_000)
  })

  test('sends the selected instructions to Codex once, and to every rebuttal, ahead of the task', async () => {
    const recorded = recordedDebate(['Ainda discordo.\nCONSENSO: NÃO', 'Concordo.\nCONSENSO: SIM'], {
      instructions: ['Do not implement yet.'],
    })

    await runConsensusDebate(recorded.debate)

    // Codex only receives the task (and therefore the instructions bound to
    // it) on round 1: later rounds already hold both in the thread.
    const instructionsAt = (recorded.codexPrompts[0] ?? '').indexOf('INSTRUÇÕES SELECIONADAS:')
    const codexTaskAt = (recorded.codexPrompts[0] ?? '').indexOf('ORIGINAL TASK:')
    assert.ok(instructionsAt > -1 && instructionsAt < codexTaskAt, recorded.codexPrompts[0])
    assert.match(recorded.codexPrompts[0] ?? '', /INSTRUÇÕES SELECIONADAS:\nDo not implement yet\./)
    assert.equal((recorded.codexPrompts[1] ?? '').includes('INSTRUÇÕES SELECIONADAS:'), false)

    for (const prompt of recorded.claudePrompts) {
      const at = prompt.indexOf('INSTRUÇÕES SELECIONADAS:')
      const taskAt = prompt.indexOf('ORIGINAL TASK:')
      assert.ok(at > -1 && at < taskAt, prompt)
    }
  })

  test('a long instruction does not crowd out the task, each with its own limit', async () => {
    const longInstruction = 'restrição '.repeat(1_000)
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], { instructions: [longInstruction] })

    await runConsensusDebate(recorded.debate)

    const prompt = recorded.codexPrompts[0] ?? ''
    assert.match(prompt, /ORIGINAL TASK:\nRevise as alterações atuais\./)
    assert.ok(prompt.length < 10_000)
  })

  test('a debate without instructions produces exactly the prompts of today', async () => {
    const recorded = recordedDebate(['Ainda discordo.\nCONSENSO: NÃO', 'Concordo.\nCONSENSO: SIM'])

    await runConsensusDebate(recorded.debate)

    for (const prompt of [...recorded.codexPrompts, ...recorded.claudePrompts]) {
      assert.equal(prompt.includes('INSTRUÇÕES SELECIONADAS'), false)
    }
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
        () => [assistantText('sessao-efemera', comPlano('Posição inicial.')), successResult('sessao-efemera')],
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
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje a correção.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        },
        event =>
          // O portão humano do plano recusa: o turno guarda o plano e não gasta
          // mais nada — a preparação efêmera continua sendo a única rodada.
          event.type === 'interaction' && event.kind === 'plan_decision'
            ? { choice: 'deny' }
            : undefined,
      )

      assert.equal(captured.length, 1)
      assert.equal(captured[0]?.options.persistSession, false)
      assert.equal(captured[0]?.options.resume, undefined)
      assert.equal(captured[0]?.options.maxTurns, 35)
      assert.equal(captured[0]?.options.maxBudgetUsd, ROUND_LIMIT_CEILING.maxBudgetUsd)
      assert.equal(captured[0]?.options.effort, 'medium')
      assert.equal((captured[0]?.options.tools as string[]).includes('Bash'), false)
      assert.equal((captured[0]?.options.tools as string[]).includes('Edit'), false)
      // The preparation keeps the project harness: it is the round that is
      // allowed to look at the repository.
      assert.deepEqual(captured[0]?.options.settingSources, ['user', 'project', 'local'])

      const conversationId = String(events.find(event => event.type === 'done')?.conversationId)
      const state = await store.loadConversation(conversationId)
      assert.equal(state?.legs.find(leg => leg.providerId === 'primary')?.sessionId, undefined)
      assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'ready'))
    } finally {
      await running.close()
    }
  })

  test('propagates debate improvements to plan_decision interaction and ready event', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    let planDecisionPayload: Record<string, unknown> | undefined
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => [assistantText('sessao-planejamento', comPlano('Plano inicial.')), successResult('sessao-planejamento')],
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
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-reviewer', displayName: 'Codex reviewer', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () =>
          codexTurn('Plano válido.\nMELHORIA: Usar TypeScript estrito\nMELHORIA: Adicionar testes de unidade\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje a correção com melhorias.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') {
            planDecisionPayload = event
            return { choice: 'deny' }
          }
          return undefined
        },
      )

      assert.ok(planDecisionPayload, 'plan_decision interaction must be triggered')
      assert.deepEqual(planDecisionPayload.improvements, [
        '[Codex reviewer]: Usar TypeScript estrito',
        '[Codex reviewer]: Adicionar testes de unidade',
      ])

      const readyEvent = events.find(event => event.type === 'consensus' && event.phase === 'ready')
      assert.ok(readyEvent)
      assert.deepEqual(readyEvent.improvements, [
        '[Codex reviewer]: Usar TypeScript estrito',
        '[Codex reviewer]: Adicionar testes de unidade',
      ])
    } finally {
      await running.close()
    }
  })

  test('asks who implements an agreed plan and hands it to the chosen model', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => captured.length === 1
          ? [assistantText('sessao-planejamento', comPlano('Plano inicial.')), successResult('sessao-planejamento')]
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
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente a correção.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { option: 1 }
          return undefined
        },
      )

      const question = events.find(
        event => event.type === 'interaction' && event.kind === 'implementer_choice',
      )
      assert.ok(question, 'the plan must not start implementing on its own')
      // The aggregate implementer catalog now spans the Claude SDK groups and
      // the Codex app-server, each qualified by runtime.
      assert.deepEqual(
        (question?.options as Array<{ label: string; providerLabel: string }>).map(
          option => `${option.providerLabel} / ${option.label}`,
        ),
        [
          'Assinatura Anthropic / Opus',
          'Implementador econômico / DeepSeek Flash V4',
          'Codex / Codex reviewer',
        ],
      )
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

  test('offers the subscription only as an explicit choice, never as a fallback', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sessao-planejamento', comPlano('Plano inicial.')), successResult('sessao-planejamento')],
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
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Planeje.', providerId: 'primary', modelId: 'opus', consensus: true },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { choice: 'deny' }
          return undefined
        },
      )

      // Without a ready OmniRoute profile the subscription still appears among
      // the choices, but declining leaves the plan unimplemented: no leg is
      // opened and no execution quota is spent. Nothing falls back silently.
      assert.equal(captured.length, 1)
      assert.ok(events.some(event =>
        event.type === 'consensus' && event.phase === 'implementation_declined'))
      assert.equal(events.some(event => event.type === 'provider_transfer'), false)
      const done = events.find(event => event.type === 'done')
      assert.notEqual(done?.providerId, 'implementer')
    } finally {
      await running.close()
    }
  })
})

describe('the agreed-plan closing protocol', () => {
  test('a CONSENSO: SIM with an invalid block triggers plan repair and closes in round 1 if repaired', async () => {
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      claudePosition: 'Posição sem bloco.',
    })

    const result = await runConsensusDebate(recorded.debate)

    // Round 1 acceptance triggers plan_repair; brain produces valid plan and debate closes in round 1.
    assert.ok(recorded.phases.includes('plan_repair'))
    assert.deepEqual(result, { outcome: 'reached', round: 1 })
    assert.equal(recorded.claudePrompts.length, 1)
  })

  test('an oversized block triggers repair, and if repair fails twice it falls back to plan_invalid', async () => {
    const oversized = `<plano-acordado>\n${'plano '.repeat(9_000)}\n</plano-acordado>`
    const invalidReasons: unknown[] = []
    let repairAttempts = 0
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      claudePosition: `Posição.\n\n${oversized}`,
      runClaudeRound: async prompt => {
        if (prompt.includes('All participants have already agreed with your plan')) {
          repairAttempts += 1
          // Still oversized on repair attempts
          return `Posição.\n\n${oversized}`
        }
        return comPlano('Posição corrigida na rodada 2.')
      },
      emit: event => {
        if (event.type === 'consensus') recorded.phases.push(String(event.phase))
        if (event.type === 'consensus' && event.phase === 'plan_invalid') invalidReasons.push(event.reason)
      },
    })

    const result = await runConsensusDebate(recorded.debate)

    assert.equal(repairAttempts, 2)
    assert.ok(recorded.phases.includes('plan_repair'))
    assert.ok(recorded.phases.includes('plan_invalid'))
    assert.deepEqual(invalidReasons, ['oversized'])
    assert.deepEqual(result, { outcome: 'reached', round: 2 })
  })

  // Agreement on an unproven plan triggers repair first; if repair fails twice,
  // it is refused with its own reason and the debate goes on.
  test('a proofless plan is refused with its own reason when repair is exhausted and the debate goes on', async () => {
    const invalidReasons: unknown[] = []
    let repairAttempts = 0
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      claudePosition: 'Posição.\n\n<plano-acordado>\nPlano sem prova.\n</plano-acordado>',
      runClaudeRound: async prompt => {
        if (prompt.includes('All participants have already agreed with your plan')) {
          repairAttempts += 1
          return 'Posição.\n\n<plano-acordado>\nAinda sem prova.\n</plano-acordado>'
        }
        return comPlano('Posição com prova na rodada 2.')
      },
      emit: event => {
        if (event.type === 'consensus') recorded.phases.push(String(event.phase))
        if (event.type === 'consensus' && event.phase === 'plan_invalid') invalidReasons.push(event.reason)
      },
    })

    const result = await runConsensusDebate(recorded.debate)

    assert.equal(repairAttempts, 2)
    assert.ok(recorded.phases.includes('plan_repair'))
    assert.deepEqual(invalidReasons, ['unproven'])
    assert.deepEqual(result, { outcome: 'reached', round: 2 })
  })

  // A proof nobody reads is a formality. The respondent is the only voice that
  // can say "that check already passes" or "that command does not exist" — the
  // exact objection neither side raised in the two debates that agreed on a
  // false premise.
  test('the respondent is asked to challenge the proof, not just the plan', async () => {
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'])

    await runConsensusDebate(recorded.debate)

    // Asserted on the instruction, not on the plan's own echo of the marker.
    assert.match(recorded.codexPrompts[0] ?? '', /Refuse consensus if it is not/)
  })

  // The proof that closed a real debate was `awk` over filtered TAP totals. It
  // already passed with nothing implemented, and the implementer found that out
  // after the plan was agreed and paid for. Nobody in the debate had executed
  // it — and no seat can: a rebuttal runs with `tools: []` and the preparation
  // has no Bash. So the obligation is what a reader can establish: a proof has
  // to say what it prints today, and a seat may not agree without having
  // established that it fails.
  test('the plan must say what its proof outputs today, and the seat must check', async () => {
    assert.match(PLAN_BLOCK_REQUIREMENT, /today/)
    assert.match(PLAN_BLOCK_REQUIREMENT, /output|prints|returns/i)

    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'])
    await runConsensusDebate(recorded.debate)

    assert.match(recorded.codexPrompts[0] ?? '', /Do not answer CONSENSO: SIM without having established/)
  })

  test('validatePlanBlock only accepts a delimited, closed, non-empty block', () => {
    assert.deepEqual(validatePlanBlock(''), { ok: false, reason: 'missing' })
    assert.deepEqual(validatePlanBlock('sem bloco'), { ok: false, reason: 'missing' })
    assert.deepEqual(validatePlanBlock('<plano-acordado>aberto'), { ok: false, reason: 'malformed' })
    assert.deepEqual(validatePlanBlock('<plano-acordado>\n</plano-acordado>'), { ok: false, reason: 'malformed' })
    assert.deepEqual(
      validatePlanBlock('<plano-acordado>\nPlano.\nPROVA: npm test -- --grep revisor.\n</plano-acordado>'),
      { ok: true, plan: 'Plano.\nPROVA: npm test -- --grep revisor.', proof: 'npm test -- --grep revisor.' },
    )
  })

  // Two debates on this project agreed on a plan that was precise and false:
  // both sides shared a premise about the server nobody ever executed, and the
  // tests written from that plan encoded the defect as a requirement. A plan
  // that cannot name a check that fails today is not a plan that was verified,
  // so the block is incomplete without one.
  test('a plan that names no proof is not an agreed plan', () => {
    assert.deepEqual(validatePlanBlock('<plano-acordado>\nPlano sem prova.\n</plano-acordado>'), {
      ok: false,
      reason: 'unproven',
    })
    assert.deepEqual(validatePlanBlock('<plano-acordado>\nPlano.\nPROVA:\n</plano-acordado>'), {
      ok: false,
      reason: 'unproven',
    })
  })

  test('agreement emits a consensus_plan and hands the artifact to the caller', async () => {
    const artifacts: ImplementationArtifact[] = []
    const plans: Array<Record<string, unknown>> = []
    const recorded = recordedDebate(['Concordo.\nCONSENSO: SIM'], {
      onArtifact: artifact => artifacts.push(artifact),
      emit: event => {
        if (event.type === 'consensus') recorded.phases.push(String(event.phase))
        if (event.type === 'consensus_plan') plans.push(event)
      },
    })

    const result = await runConsensusDebate(recorded.debate)

    assert.deepEqual(result, { outcome: 'reached', round: 1 })
    assert.deepEqual(artifacts, [{ kind: 'agreed-plan', plan: planoDe('Posição inicial do Claude.') }])
    assert.equal(plans[0]?.round, 1)
    assert.equal(plans[0]?.plan, planoDe('Posição inicial do Claude.'))
  })

  // The gate both seats have to pass to reach the debate at all, and it had no
  // test of its own. It guards two different fields — the debate participants
  // and the post-consensus reviewers — so a change made for one silently
  // changes the other.
  describe('the two-seat gate', () => {
    test('accepts none, one or two, and refuses a third', () => {
      assert.deepEqual(parseReviewers(undefined), [])
      assert.deepEqual(parseReviewers(null), [])
      assert.deepEqual(parseReviewers([]), [])
      assert.deepEqual(
        parseReviewers([
          { providerId: 'codex', modelId: 'gpt-5.6-luna' },
          { providerId: 'primary', modelId: 'opus', effort: 'medium' },
        ]),
        [
          { providerId: 'codex', modelId: 'gpt-5.6-luna' },
          { providerId: 'primary', modelId: 'opus', effort: 'medium' },
        ],
      )
      assert.throws(
        () => parseReviewers([
          { providerId: 'primary', modelId: 'opus' },
          { providerId: 'primary', modelId: 'sonnet' },
          { providerId: 'primary', modelId: 'haiku' },
        ]),
        /no máximo 2/,
      )
    })

    test('refuses the same seat twice, which would debate a model with itself', () => {
      assert.throws(
        () => parseReviewers([
          { providerId: 'primary', modelId: 'opus' },
          { providerId: 'primary', modelId: ' opus ' },
        ]),
        /duplicado/i,
      )
    })

    test('refuses a seat that names no provider or no model', () => {
      assert.throws(() => parseReviewers([{ modelId: 'opus' }]), /provedor/i)
      assert.throws(() => parseReviewers([{ providerId: 'primary' }]), /modelo/i)
      assert.throws(() => parseReviewers([{ providerId: 'primary', modelId: '   ' }]), /modelo/i)
      assert.throws(() => parseReviewers('nenhum'), /inválidos/i)
      assert.throws(() => parseReviewers([null]), /objeto/i)
    })
  })

  // The composer offers two seats and every test until now filled one. What
  // two seats change is the closing rule: consensus is unanimity, so a single
  // objection keeps the plan open however emphatically the other agreed.
  describe('a debate with both seats filled', () => {
    const doisParticipantes = (opusAgrees: boolean, codexReply: string) => {
      const recorded = recordedDebate([codexReply], {
        respondents: [
          { runtime: 'codex', label: 'Codex' },
          { runtime: 'claude', providerId: 'primary', modelId: 'opus', label: 'Opus' },
        ],
      })
      // One mock serves the brain and the Claude seat alike, so they are told
      // apart by the only thing that differs: the respondent reads a position.
      recorded.debate.runClaudeRound = async (prompt, policy) => {
        recorded.claudePrompts.push(prompt)
        recorded.claudePolicies.push(policy)
        if (!/MOST RECENT POSITION FROM/.test(prompt)) {
          return comPlano(`Posição revisada ${recorded.claudePrompts.length}`)
        }
        return opusAgrees ? 'De acordo.\nCONSENSO: SIM' : 'Discordo do passo 2.\nCONSENSO: NÃO'
      }
      return recorded
    }

    test('closes only when both seats agree', async () => {
      const recorded = doisParticipantes(true, 'Concordo.\nCONSENSO: SIM')

      const result = await runConsensusDebate(recorded.debate)

      assert.deepEqual(result, { outcome: 'reached', round: 1 })
      assert.deepEqual(recorded.phases, ['started', 'codex', 'claude', 'reached', 'ready'])
    })

    test('one seat objecting keeps the plan open even when the other agreed', async () => {
      const recorded = doisParticipantes(false, 'Concordo.\nCONSENSO: SIM')

      const result = await runConsensusDebate(recorded.debate)

      assert.equal(result.outcome, 'impasse')
      // Ten rounds, each with both seats answering the same position.
      assert.equal(recorded.codexPrompts.length, 10)
      const respostas = recorded.claudePrompts.filter(prompt => /MOST RECENT POSITION FROM/.test(prompt))
      assert.equal(respostas.length, 10)
    })

    test('the revision carries what both seats said, not only the last one', async () => {
      const recorded = doisParticipantes(false, 'Objeção do Codex sobre o passo 1.\nCONSENSO: NÃO')

      await runConsensusDebate(recorded.debate)

      const revisao = recorded.claudePrompts.find(prompt => /Revise your position/.test(prompt)) ?? ''
      assert.match(revisao, /ANALYSIS FROM Codex/)
      assert.match(revisao, /ANALYSIS FROM Opus/)
      assert.match(revisao, /Objeção do Codex sobre o passo 1/)
      assert.match(revisao, /Discordo do passo 2/)
    })
  })

  test('an impasse preserves the last valid block as a non-consensus draft', async () => {
    const artifacts: ImplementationArtifact[] = []
    const drafts: Array<Record<string, unknown>> = []
    const recorded = recordedDebate(['Ainda discordo.\nCONSENSO: NÃO'], {
      // `lastValidBlock` tracks the last syntactically valid block by design
      // (not the first): the default mock would keep producing a fresh valid
      // block every round and overwrite it every time, defeating the point of
      // this test. Only round 1 carries a block here, so it survives intact.
      runClaudeRound: async () => 'Réplica sem bloco.',
      onArtifact: artifact => artifacts.push(artifact),
      emit: event => {
        if (event.type === 'consensus') recorded.phases.push(String(event.phase))
        if (event.type === 'consensus_draft') drafts.push(event)
      },
    })

    const result = await runConsensusDebate(recorded.debate)

    assert.deepEqual(result, { outcome: 'impasse', rounds: 10 })
    assert.equal(drafts.length, 1)
    assert.equal(drafts[0]?.state, 'not_agreed')
    assert.equal(drafts[0]?.roundOfOrigin, 1)
    assert.equal(drafts[0]?.plan, planoDe('Posição inicial do Claude.'))
    assert.deepEqual(artifacts, [{
      kind: 'unagreed-draft',
      plan: planoDe('Posição inicial do Claude.'),
      roundOfOrigin: 1,
      // Rounds 2-6 each answer without a block; only the last
      // MAX_SUBSEQUENT_POSITIONS survive alongside the round-1 draft.
      subsequentPositions: ['Réplica sem bloco.', 'Réplica sem bloco.', 'Réplica sem bloco.'],
    }])
  })

  test('an impasse without any valid block produces no draft at all', async () => {
    const artifacts: ImplementationArtifact[] = []
    const recorded = recordedDebate(['Ainda discordo.\nCONSENSO: NÃO'], {
      claudePosition: 'Posição sem bloco.',
      runClaudeRound: async () => 'Réplica sem bloco.',
      onArtifact: artifact => artifacts.push(artifact),
    })

    const result = await runConsensusDebate(recorded.debate)

    assert.deepEqual(result, { outcome: 'impasse', rounds: 10 })
    assert.deepEqual(artifacts, [])
  })

  test('a Codex brain opens the debate and the Claude participant responds', async () => {
    const recorded = recordedDebate([
      `Posição do Codex.\n\n<plano-acordado>\nPlano do Codex.\n${PROVA_FIXA}\n</plano-acordado>\nCONSENSO: NÃO`,
    ], {
      brain: { runtime: 'codex', label: 'Codex' },
      respondents: [{ runtime: 'claude', providerId: 'primary', modelId: 'opus', label: 'Opus' }],
      // A fixed reply, but still recorded like the default mock: the
      // override replaces the whole function, so it must keep tracking the
      // call itself or `recorded.claudePrompts` never sees it.
      runClaudeRound: async (prompt, policy) => {
        recorded.claudePrompts.push(prompt)
        recorded.claudePolicies.push(policy)
        return 'Aceito o plano.\nCONSENSO: SIM'
      },
    })

    const result = await runConsensusDebate(recorded.debate)

    // One round is now one full exchange — the brain speaks, every respondent
    // answers — so an agreement on the first exchange is round 1, not round 2.
    assert.deepEqual(result, { outcome: 'reached', round: 1 })
    assert.deepEqual(recorded.phases, ['started', 'codex', 'claude', 'reached', 'ready'])
    // The opening must not reference a position that does not exist yet.
    assert.doesNotMatch(recorded.codexPrompts[0] ?? '', /MOST RECENT POSITION/)
    assert.match(recorded.codexPrompts[0] ?? '', /Open the debate/i)
    assert.equal(recorded.claudePrompts.length, 1)
  })
})

describe('participant contract', () => {
  test('accepts four participants, defaults access and rejects a fifth or duplicate seat model', () => {
    assert.deepEqual(
      parseParticipants([
        { seat: 91, providerId: 'primary', modelId: 'model-a', effort: 'low', access: 'opinion' },
        { seat: 92, providerId: 'codex', modelId: 'model-b', effort: 'high', access: 'repo' },
        { seat: 93, providerId: 'implementer', modelId: 'model-c', effort: 'medium' },
        { seat: 94, providerId: 'primary', modelId: 'model-d', effort: 'xhigh', access: 'opinion' },
      ]),
      [
        { providerId: 'primary', modelId: 'model-a', effort: 'low', access: 'opinion' },
        { providerId: 'codex', modelId: 'model-b', effort: 'high', access: 'repo' },
        { providerId: 'implementer', modelId: 'model-c', effort: 'medium', access: 'repo' },
        { providerId: 'primary', modelId: 'model-d', effort: 'xhigh', access: 'opinion' },
      ],
    )
    assert.throws(
      () => parseParticipants([
        { providerId: 'primary', modelId: 'a' },
        { providerId: 'primary', modelId: 'b' },
        { providerId: 'primary', modelId: 'c' },
        { providerId: 'primary', modelId: 'd' },
        { providerId: 'primary', modelId: 'e' },
      ]),
      /máximo 4/i,
    )
    assert.throws(
      () => parseParticipants([
        { providerId: 'primary', modelId: 'same' },
        { providerId: 'primary', modelId: 'same', access: 'opinion' },
      ]),
      /duplicado/i,
    )
    assert.throws(
      () => parseParticipants([{ providerId: 'primary', modelId: 'model-a', access: 'write' }]),
      /acesso/i,
    )
    assert.deepEqual(
      parseParticipants([
        { providerId: 'kiro', modelId: 'auto' },
        { providerId: 'kiro', modelId: 'haiku', access: 'repo-read' },
        { providerId: 'antigravity', modelId: 'gemini-3.7-flash-high' },
      ]),
      [
        { providerId: 'kiro', modelId: 'auto', access: 'opinion' },
        { providerId: 'kiro', modelId: 'haiku', access: 'repo-read' },
        { providerId: 'antigravity', modelId: 'gemini-3.7-flash-high', access: 'opinion' },
      ],
    )
    assert.throws(
      () => parseParticipants([{ providerId: 'primary', modelId: 'model', access: 'repo-read' }]),
      /acesso/i,
    )
    assert.throws(
      () => parseParticipants([{ providerId: 'kiro', modelId: 'model', access: 'repo-write' }]),
      /acesso/i,
    )
    assert.deepEqual(
      parseParticipants([{ providerId: 'antigravity', modelId: 'model', access: 'repo' }]),
      [{ providerId: 'antigravity', modelId: 'model', access: 'repo' }],
    )
  })

  test('normalizes explicit mode before the legacy consensus fallback', () => {
    assert.equal(normalizeMode('chat', true), 'chat')
    // `planning` foi removido: o Consenso absorveu o Planejamento e um cliente
    // antigo que ainda envia o valor é encaminhado para lá, não rejeitado.
    assert.equal(normalizeMode('planning', false), 'consensus')
    assert.equal(normalizeMode('consensus', false), 'consensus')
    assert.equal(normalizeMode(undefined, false), 'chat')
    assert.equal(normalizeMode(undefined, true), 'consensus')
    assert.throws(() => normalizeMode('unknown', true), /modo/i)
  })

  test('rejects an invalid mode before starting the turn', async () => {
    const running = await withServer({})
    try {
      const response = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'Não deve iniciar.', mode: 'unknown' }),
      })

      assert.equal(response.status, 400)
      assert.match((await response.json() as { error: string }).error, /modo/i)
    } finally {
      await running.close()
    }
  })

  test('participant contract reaches server with four seats and access', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(
        () => {
          const response = captured.length === 1
            ? comPlano('Posição do cérebro.')
            : 'Concordo com a posição.\nCONSENSO: SIM'
          return [assistantText('sess-b0', response), successResult('sess-b0')]
        },
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [
          { value: 'brain', displayName: 'Brain', description: '' },
          { value: 'model-a', displayName: 'Model A', description: '' },
          { value: 'model-b', displayName: 'Model B', description: '' },
          { value: 'model-c', displayName: 'Model C', description: '' },
          { value: 'model-d', displayName: 'Model D', description: '' },
        ],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: false },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-default', displayName: 'Codex', isDefault: true }],
        startOrResumeThread: async () => 'thread-b0',
        runTurn: async () => codexTurn(''),
        close: () => undefined,
        startReviewThread: async () => 'thread-review',
        startImplementationThread: async () => 'thread-implementation',
        runImplementationTurn: async () => codexTurn(''),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Valide o contrato.',
          providerId: 'primary',
          modelId: 'brain',
          mode: 'consensus',
          effort: 'medium',
          // Explicit mode wins over the legacy field while B9 removes it.
          consensus: false,
          participants: [
            { seat: 91, providerId: 'primary', modelId: 'model-a', effort: 'low', access: 'opinion' },
            { seat: 92, providerId: 'primary', modelId: 'model-b', effort: 'medium', access: 'repo' },
            { seat: 93, providerId: 'primary', modelId: 'model-c', effort: 'high', access: 'opinion' },
            { seat: 94, providerId: 'primary', modelId: 'model-d', effort: 'xhigh' },
          ],
        },
        event => event.type === 'interaction' ? { choice: 'deny' } : undefined,
      )

      const statuses = events.filter(event => event.type === 'participant_status')
      const firstRound = statuses.filter(event => event.round === 1 && event.state === 'queued')
      assert.deepEqual(
        firstRound.map(event => [event.seat, event.state, event.providerId, event.modelId, event.effort, event.access]),
        [
          [0, 'queued', 'primary', 'brain', 'medium', 'repo'],
          [1, 'queued', 'primary', 'model-a', 'low', 'opinion'],
          [2, 'queued', 'primary', 'model-b', 'medium', 'repo'],
          [3, 'queued', 'primary', 'model-c', 'high', 'opinion'],
          [4, 'queued', 'primary', 'model-d', 'xhigh', 'repo'],
        ],
      )
      assert.equal(firstRound.some(event => event.seat === 91), false)
      assert.ok(
        statuses.some(event => event.seat === 4 && event.state === 'done' && event.verdict === 'agreed'),
        'o quarto participante precisa encerrar com veredito do servidor',
      )
      assert.equal(captured.filter(turn => turn.options.model === 'model-a')[0]?.options.effort, 'low')
      assert.equal(captured.filter(turn => turn.options.model === 'model-c')[0]?.options.effort, 'high')
      assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'reached'))
    } finally {
      await running.close()
    }
  })

  test('consensus gates the agreed plan behind the human decision; denial keeps it unimplemented', async () => {
    const captured: CapturedTurn[] = []
    let reviewCalls = 0
    let implementationCalls = 0
    const running = await withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sess-b0-consensus', comPlano('Plano acordado.')), successResult('sess-b0-consensus')],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'brain', displayName: 'Brain', description: '' }],
      }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-default', displayName: 'Codex', isDefault: true }],
        startOrResumeThread: async () => 'thread-b0-consensus',
        runTurn: async () => codexTurn('Concordo com a posição.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => {
          reviewCalls += 1
          return 'thread-review'
        },
        startImplementationThread: async () => 'thread-implementation',
        runImplementationTurn: async () => {
          implementationCalls += 1
          return codexTurn('Implementação indevida.')
        },
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje a correção.',
          providerId: 'primary',
          modelId: 'brain',
          // O modo removido continua aceito e roteado ao Consenso.
          mode: 'planning',
          consensus: false,
          reviewers: [{ providerId: 'primary', modelId: 'brain' }],
          implementationReviewer: 'codex-default',
        },
        event => {
          // O portão humano do plano é a primeira interação do turno.
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'deny' }
          return undefined
        },
      )

      assert.equal(captured.length, 1, 'a recusa do plano encerra o turno após o debate')
      assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'reached'))
      assert.ok(events.some(event => event.type === 'interaction' && event.kind === 'plan_decision'))
      assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'implementation_declined'))
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementing'), false)
      assert.equal(events.some(event => event.type === 'implementation_review'), false)
      assert.equal(events.some(event => event.type === 'provider_transfer_pending' || event.type === 'provider_transfer'), false)
      assert.equal(events.some(event => event.type === 'interaction' && event.kind === 'review_decision'), false)
      assert.equal(reviewCalls, 0)
      assert.equal(implementationCalls, 0)
    } finally {
      await running.close()
    }
  })
})

describe('codex implementation policy mapping', () => {
  test('maps each permission mode explicitly and refuses plan mode', () => {
    assert.deepEqual(codexImplementationPolicy('default'), {
      approvalPolicy: {
        granular: {
          mcp_elicitations: true,
          request_permissions: true,
          rules: true,
          sandbox_approval: true,
          skill_approval: false,
        },
      },
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
    })
    assert.deepEqual(codexImplementationPolicy('acceptEdits'), {
      approvalPolicy: {
        granular: {
          mcp_elicitations: true,
          request_permissions: true,
          rules: true,
          sandbox_approval: true,
          skill_approval: false,
        },
      },
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
      automaticWorkspaceWrites: true,
    })
    assert.deepEqual(codexImplementationPolicy('auto'), {
      approvalPolicy: {
        granular: {
          mcp_elicitations: true,
          request_permissions: true,
          rules: true,
          sandbox_approval: true,
          skill_approval: false,
        },
      },
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
      automaticWorkspaceWrites: true,
    })
    assert.throws(() => codexImplementationPolicy('plan'), /Planejamento/)
  })
})

describe('reviewers and the post-consensus gate', () => {
  // The preparation (call 0) and the re-debate preparation (call 3) carry the
  // plan block so the debate can actually close; the rest are plain texts.
  async function reviewerServer(
    captured: CapturedTurn[],
    review?: {
      onReviewTurn?: (turn: { threadId: string; prompt: string; model?: string }) => void
      wrote?: boolean
      kiro?: {
        createAdapter: (options: KiroAdapterOptions) => KiroAdapterPort
      }
      antigravity?: {
        createAdapter: (options: AntigravityAdapterOptions) => AntigravityAdapterPort
      }
    },
  ) {
    let calls = 0
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(() => {
        const call = calls++
        const text = call === 0 || call === 3 ? comPlano('Plano inicial.') : 'Resposta da rodada.'
        return [assistantText('sess-review', text), successResult('sess-review')]
      }, captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      ...(review?.kiro
        ? {
            discoverKiro: async () => ({
              status: 'available' as const,
              available: true,
              version: '2.19.0',
              models: [{ id: 'kiro-reviewer', displayName: 'Kiro reviewer' }],
            }),
            createKiroAdapter: review.kiro.createAdapter,
          }
        : {}),
      ...(review?.antigravity
        ? {
            discoverAntigravity: async () => ({
              status: 'available' as const,
              available: true,
              authenticated: true,
              version: '1.0.0-test',
              models: [
                { id: 'agy-implementer', displayName: 'Antigravity implementador' },
                { id: 'agy-reviewer', displayName: 'Antigravity revisor' },
              ],
            }),
            createAntigravityAdapter: review.antigravity.createAdapter,
          }
        : {}),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [{ id: 'deepseek', label: 'DeepSeek Flash V4' }] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-reviewer', displayName: 'Codex reviewer', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async (threadId, prompt, _onEvent, _signal, model) => {
          if (threadId === 'thread-revisao') {
            review?.onReviewTurn?.({ threadId, prompt, model })
            return codexTurn('Revisei o diff: a prova continua falhando.')
          }
          return codexTurn('Plano aprovado.\nCONSENSO: SIM')
        },
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async (_threadId, _prompt, onEvent) => {
          if (review?.wrote !== false) {
            onEvent({
              type: 'activity',
              name: 'apply_patch',
              details: { changes: [{ path: 'src/web-server.ts' }] },
              itemId: 'patch-1',
              lifecycle: 'completed',
            })
          }
          return codexTurn('Implementação concluída.')
        },
      }),
    })
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const state = await running.get('/api/codex').then(response => response.json())
      if (state.status !== 'checking') break
      await new Promise(resolveTick => setImmediate(resolveTick))
    }
    return { ...running, store }
  }

  const reviewersBody = [
    { providerId: 'primary', modelId: 'opus' },
    { providerId: 'implementer', modelId: 'deepseek' },
  ]

  test('reviewers run sequentially after consensus and the gate decides', async () => {
    const captured: CapturedTurn[] = []
    const running = await reviewerServer(captured)
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e revise.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
          reviewers: reviewersBody,
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'review_decision') return { option: 0 }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { option: 0 }
          return undefined
        },
      )

      assert.equal(events.filter(event => event.type === 'review').length, 4)
      assert.ok(events.some(event =>
        event.type === 'interaction' && event.kind === 'review_decision'))
      // preparation + 2 reviewers + implementation on the picked model.
      assert.equal(captured.length, 4)
      assert.equal(captured[1]?.options.model, 'opus')
      assert.equal(captured[2]?.options.model, 'deepseek')
      assert.equal(captured[1]?.options.persistSession, false)
      assert.deepEqual(captured[1]?.options.tools, [])
      assert.equal(captured[3]?.options.model, 'opus')
      assert.notEqual(captured[3]?.options.persistSession, false)
      assert.ok(events.some(event =>
        event.type === 'consensus' && event.phase === 'implementing'))
    } finally {
      await running.close()
    }
  })

  // The stage nobody had: everything that opines here opines on the *plan*,
  // before a line exists. A run measured on this project ended with 350 green
  // tests and a broken screen — the proof was never checked against the result.
  test('a Codex model reviews what the implementer actually wrote', async () => {
    const captured: CapturedTurn[] = []
    const reviewTurns: Array<{ threadId: string; prompt: string; model?: string }> = []
    const running = await reviewerServer(captured, {
      onReviewTurn: turn => reviewTurns.push(turn),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
          implementationReviewer: 'codex-reviewer',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type !== 'interaction' || event.kind !== 'implementer_choice') return undefined
          // The Codex is the implementer here: the fake reports a file change,
          // which is what makes the review worth running.
          const options = event.options as Array<{ providerLabel: string }>
          return { option: options.findIndex(option => option.providerLabel === 'Codex') }
        },
      )

      const started = events.find(
        event => event.type === 'implementation_review' && event.phase === 'started',
      )
      const result = events.find(
        event => event.type === 'implementation_review' && event.phase === 'result',
      )
      assert.ok(started, 'a revisão da implementação precisa ser anunciada')
      assert.equal(started?.modelId, 'codex-reviewer')
      assert.equal(started?.runtime, 'codex')
      assert.ok(result, 'o parecer precisa chegar ao cliente')
      assert.equal(result?.runtime, 'codex')
      assert.match(String(result?.parecer), /revisei/i)

      // It runs on a thread of its own, never the writable implementation one.
      assert.equal(reviewTurns.length, 1)
      assert.equal(reviewTurns[0]?.threadId, 'thread-revisao')
      assert.equal(reviewTurns[0]?.model, 'codex-reviewer')
      // And it is told to look at the working tree, not at the plan's prose.
      assert.match(String(reviewTurns[0]?.prompt), /git diff/)
      assert.match(String(reviewTurns[0]?.prompt), /PROVA:/)

      // The parecer outlives the stream, like the implementation it judges.
      const conversationId = String(events.find(event => event.type === 'done')?.conversationId)
      const state = await running.store.loadConversation(conversationId)
      assert.ok(
        state?.events.some(
          event => (event.payload as { type?: string }).type === 'implementation_review',
        ),
        'o parecer precisa ser persistido',
      )
    } finally {
      await running.close()
    }
  })

  test('runs the platform plan-proof after a Codex implementation before closing the stage', async () => {
    const captured: CapturedTurn[] = []
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-codex-proof-'))
    const proof = 'node -e "const fs=require(\'node:fs\'); process.exit(fs.existsSync(\'proof-pass.marker\') ? 0 : 7)"'
    let implementationRuns = 0
    const running = await withServer({
      cwd: workspace,
      createQuery: scriptedQuery(
        () => [
          assistantText(
            'sess-codex-proof',
            `Posição inicial.\n\n<plano-acordado>\nPlano de implementação.\nPROVA: ${proof}\n</plano-acordado>`,
          ),
          successResult('sess-codex-proof'),
        ],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: false },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'gpt-5.6-luna', displayName: 'GPT-5.6 Luna', isDefault: true }],
        startOrResumeThread: async () => 'thread-codex-proof',
        runTurn: async () => codexTurn('Concordo com o plano.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-codex-review',
        startImplementationThread: async () => 'thread-codex-implementation',
        runImplementationTurn: async (_threadId, _prompt, onEvent) => {
          implementationRuns += 1
          writeFileSync(join(workspace, 'proof-pass.marker'), 'ok\n')
          onEvent({
            type: 'activity',
            name: 'fileChange',
            details: { changes: [{ path: 'fixture.mjs' }] },
            itemId: 'codex-proof-change',
            lifecycle: 'completed',
          })
          return codexTurn('Implementação concluída.')
        },
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          groundPlanProof: true,
          codexModel: 'gpt-5.6-luna',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') {
            const options = event.options as Array<{ providerLabel?: string; label?: string }>
            return {
              option: options.findIndex(option =>
                option.providerLabel === 'Codex' && option.label === 'GPT-5.6 Luna'),
            }
          }
          return undefined
        },
      )

      assert.equal(implementationRuns, 1)
      const postProof = events.find(event => event.type === 'plan_proof' && event.phase === 'post_implementation')
      assert.equal(postProof?.state, 'passed')
      assert.equal(postProof?.proof, proof)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('runs implementation review with a Claude model when chosen', async () => {
    const captured: CapturedTurn[] = []
    const running = await reviewerServer(captured)
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
          implementationReviewer: { providerId: 'primary', modelId: 'opus' },
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type !== 'interaction' || event.kind !== 'implementer_choice') return undefined
          const options = event.options as Array<{ providerLabel: string }>
          return { option: options.findIndex(option => option.providerLabel === 'Codex') }
        },
      )

      const started = events.find(
        event => event.type === 'implementation_review' && event.phase === 'started',
      )
      const result = events.find(
        event => event.type === 'implementation_review' && event.phase === 'result',
      )
      assert.ok(started, 'a revisão da implementação precisa ser anunciada')
      assert.equal(started?.modelId, 'opus')
      assert.ok(result, 'o parecer precisa chegar ao cliente')
    } finally {
      await running.close()
    }
  })

  test('runs a Kiro repo-read review after the implementer and preserves the verdict', async () => {
    const captured: CapturedTurn[] = []
    const permissions: string[] = []
    const prompts: string[] = []
    let closes = 0
    const running = await reviewerServer(captured, {
      kiro: {
        createAdapter: (options: KiroAdapterOptions): KiroAdapterPort => ({
          run: async input => {
            prompts.push(input.prompt)
            const decision = await options.onPermissionRequest?.({
              request: {
                jsonrpc: '2.0',
                id: 902,
                method: 'session/request_permission',
                params: {},
              },
              toolName: 'read_file',
              operation: 'read',
              details: { path: 'README.md' },
              paths: ['README.md'],
            })
            permissions.push(decision ?? 'missing')
            input.onEvent?.({
              type: 'activity',
              toolName: 'read_file',
              details: 'README.md',
              itemId: 'kiro-read-1',
              lifecycle: 'completed',
            })
            input.onEvent?.({ type: 'claude_delta', delta: 'chunk-kiro-review' })
            input.onEvent?.({ type: 'done', stopReason: 'end_turn' })
            return {
              text: 'BUG_REVIEW: Kiro encontrou uma inconsistência na implementação.',
              stopReason: 'end_turn',
            }
          },
          close: async () => {
            closes += 1
          },
        }),
      },
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/kiro').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolveTick => setImmediate(resolveTick))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
          implementationReviewer: { providerId: 'kiro', modelId: 'kiro-reviewer' },
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'permission') return { choice: 'once' }
          if (event.type !== 'interaction' || event.kind !== 'implementer_choice') return undefined
          const options = event.options as Array<{ providerLabel: string }>
          return { option: options.findIndex(option => option.providerLabel === 'Codex') }
        },
      )

      const started = events.find(
        event => event.type === 'implementation_review' && event.phase === 'started',
      )
      const result = events.find(
        event => event.type === 'implementation_review' && event.phase === 'result',
      )
      assert.equal(started?.runtime, 'kiro')
      assert.equal(started?.modelId, 'kiro-reviewer')
      assert.equal(result?.runtime, 'kiro')
      assert.match(String(result?.parecer), /BUG_REVIEW/)
      assert.deepEqual(permissions, ['allow'])
      assert.ok(events.some(event =>
        event.type === 'activity' && event.speakerRuntime === 'kiro' && event.toolName === 'read_file'))
      assert.equal(prompts.length, 1)
      assert.match(prompts[0] ?? '', /git diff/)

      const conversationId = String(events.find(event => event.type === 'done')?.conversationId)
      const state = await running.store.loadConversation(conversationId)
      assert.ok(state?.events.some(event => (event.payload as { type?: string }).type === 'implementation_review'))
    } finally {
      await running.close()
    }
    assert.equal(closes, 1)
  })

  test('runs Kiro as the repo-write implementer, reports its tools, and then reviews the changed tree', async () => {
    const captured: CapturedTurn[] = []
    const adapters: Array<{
      options: KiroAdapterOptions
      prompts: string[]
      closes: number
    }> = []
    const proofCommand = 'node -e "process.exit(1)"'
    const agreedPlan = `Plano para o implementador Kiro.\nPROVA: ${proofCommand}`
    let queryCalls = 0
    const createKiroAdapter = (options: KiroAdapterOptions): KiroAdapterPort => {
      const state = { options, prompts: [] as string[], closes: 0 }
      adapters.push(state)
      return {
        run: async input => {
          state.prompts.push(input.prompt)
          if (!options.onPermissionRequest) throw new Error('Kiro implementer sem o callback de permissão')
          const ask = async (
            toolName: string,
            operation: 'write' | 'command' | 'read',
            details: Record<string, string>,
            paths: string[],
          ) => {
            const decision = await options.onPermissionRequest?.({
              request: {
                jsonrpc: '2.0',
                id: 903,
                method: 'session/request_permission',
                params: {},
              },
              toolName,
              operation,
              details,
              paths,
            })
            assert.equal(decision, 'allow')
          }
          if (options.access === 'repo-write') {
            await ask('write_file', 'write', { path: 'src/kiro-b3.ts' }, ['src/kiro-b3.ts'])
            await ask('execute', 'command', { command: 'npm run check' }, [])
            input.onEvent?.({
              type: 'activity',
              toolName: 'Creating index.html.',
              details: JSON.stringify({ path: 'src/kiro-b3.ts', operation: 'write' }),
              itemId: 'kiro-write-1',
              lifecycle: 'completed',
            })
            input.onEvent?.({
              type: 'activity',
              toolName: 'execute',
              details: JSON.stringify({ command: 'npm run check' }),
              itemId: 'kiro-command-1',
              lifecycle: 'completed',
            })
            input.onEvent?.({ type: 'claude_delta', delta: 'Kiro implementou o plano.' })
            input.onEvent?.({ type: 'done', stopReason: 'end_turn' })
            return {
              text: 'Implementação concluída. PROVA: npm run check',
              stopReason: 'end_turn',
            }
          }
          await ask('read_file', 'read', { path: 'src/kiro-b3.ts' }, ['src/kiro-b3.ts'])
          input.onEvent?.({
            type: 'activity',
            toolName: 'read_file',
            details: JSON.stringify({ path: 'src/kiro-b3.ts' }),
            itemId: 'kiro-review-read-1',
            lifecycle: 'completed',
          })
          input.onEvent?.({ type: 'claude_delta', delta: 'Kiro revisou o diff.' })
          input.onEvent?.({ type: 'done', stopReason: 'end_turn' })
          return {
            text: 'Kiro confirmou a implementação e a prova indicada.',
            stopReason: 'end_turn',
          }
        },
        close: async () => {
          state.closes += 1
        },
      }
    }
    const running = await withServer({
      createKiroAdapter,
      discoverKiro: async () => ({
        status: 'available' as const,
        available: true,
        version: '2.19.0',
        models: [
          { id: 'kiro-implementer', displayName: 'Kiro implementador' },
          { id: 'kiro-reviewer', displayName: 'Kiro revisor' },
        ],
      }),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [] }),
      createQuery: scriptedQuery(() => {
        const call = queryCalls++
        return [
          assistantText(
            `sess-kiro-b3-${call}`,
            call === 0
              ? `<plano-acordado>\n${agreedPlan}\n</plano-acordado>`
              : 'Resposta de apoio.',
          ),
          successResult(`sess-kiro-b3-${call}`),
        ]
      }, captured),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-b3', displayName: 'Codex B3', isDefault: true }],
        startOrResumeThread: async () => 'thread-kiro-b3',
        runTurn: async () => codexTurn('Concordo com o plano.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-review-kiro-b3',
        startImplementationThread: async () => 'thread-unused',
        runImplementationTurn: async () => codexTurn('não usado'),
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente com Kiro.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          groundPlanProof: true,
          implementationReviewer: { providerId: 'kiro', modelId: 'kiro-reviewer' },
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'permission') return { choice: 'once' }
          if (event.type !== 'interaction' || event.kind !== 'implementer_choice') return undefined
          const options = event.options as Array<{ providerLabel?: string; label?: string }>
          return {
            option: options.findIndex(option =>
              option.providerLabel === 'Kiro' && option.label === 'Kiro implementador'),
          }
        },
      )

      const implementing = events.find(
        event => event.type === 'consensus' && event.phase === 'implementing',
      )
      assert.equal(implementing?.runtime, 'kiro')
      assert.equal(implementing?.providerId, 'kiro')
      assert.equal(implementing?.modelId, 'kiro-implementer')
      assert.equal(implementing?.providerLabel, 'Kiro')
      assert.deepEqual(
        events.filter(event => event.type === 'interaction' && event.kind === 'permission')
          .map(event => event.toolName),
        ['write_file', 'execute', 'read_file'],
      )
      const writeActivity = events.find(
        event => event.type === 'activity' && event.toolName === 'Creating index.html.',
      )
      assert.deepEqual(writeActivity?.paths, ['src/kiro-b3.ts'])
      assert.equal(events.some(event =>
        event.type === 'consensus' && event.phase === 'implementation_incomplete'), false)
      const commandActivity = events.find(
        event => event.type === 'activity' && event.toolName === 'execute',
      )
      assert.equal(commandActivity?.command, 'npm run check')
      const proof = events.find(event => event.type === 'consensus' && event.phase === 'proof_grounded')
      assert.equal(proof?.exitCode, 1)
      assert.match(adapters[0]?.prompts[0] ?? '', new RegExp(`PROVA: ${proofCommand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
      assert.equal(adapters[0]?.options.access, 'repo-write')
      assert.equal(adapters[0]?.options.model, 'kiro-implementer')
      assert.equal(adapters[1]?.options.access, 'repo-read')
      assert.equal(adapters[1]?.options.model, 'kiro-reviewer')
      const review = events.find(
        event => event.type === 'implementation_review' && event.phase === 'result',
      )
      assert.equal(review?.runtime, 'kiro')
      assert.match(String(review?.parecer), /confirmou/i)
    } finally {
      await running.close()
    }
    assert.deepEqual(adapters.map(adapter => adapter.closes), [1, 1])
  })

  test('runs Antigravity as the repo-write implementer through the shared permission bridge', async () => {
    const captured: CapturedTurn[] = []
    const adapters: Array<{ options: AntigravityAdapterOptions; closes: number }> = []
    const running = await reviewerServer(captured, {
      antigravity: {
        createAdapter: options => {
          const state = { options, closes: 0 }
          adapters.push(state)
          return {
            run: async input => {
              const path = join(process.cwd(), 'src', 'antigravity-phase3.ts')
              const evaluation = await assessAntigravityPermission({
                jsonrpc: '2.0',
                id: 'agy-implementation-permission',
                method: 'session/request_permission',
                params: {
                  sessionId: 'agy-implementation-session',
                  toolCall: {
                    kind: 'edit',
                    title: 'Creating the implementation file',
                    path,
                    rawInput: JSON.stringify({ path, content: 'phase 3' }),
                  },
                  options: [
                    { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                    { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
                  ],
                },
              }, process.cwd())
              assert.equal(evaluation.allowed, true)
              const decision = await options.onPermissionRequest?.(evaluation)
              assert.equal(decision, 'allow')
              input.onEvent?.({
                type: 'activity',
                toolName: 'Antigravity: tool_call_update',
                details: JSON.stringify({
                  toolCall: { kind: 'edit', path, operation: 'write' },
                }),
                lifecycle: 'completed',
              })
              input.onEvent?.({ type: 'claude_delta', delta: 'Antigravity implementou.' })
              return {
                text: 'Implementação Antigravity concluída.',
                stopReason: 'end_turn',
                sessionId: 'agy-implementation-session',
              }
            },
            close: async () => {
              state.closes += 1
            },
          } satisfies AntigravityAdapterPort
        },
      },
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente com Antigravity.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'permission') return { choice: 'once' }
          if (event.type !== 'interaction' || event.kind !== 'implementer_choice') return undefined
          const options = event.options as Array<{ providerLabel?: string; label?: string }>
          return {
            option: options.findIndex(option =>
              option.providerLabel === 'Antigravity' && option.label === 'Antigravity implementador'),
          }
        },
      )

      const implementing = events.find(
        event => event.type === 'consensus' && event.phase === 'implementing',
      )
      assert.equal(implementing?.runtime, 'antigravity')
      assert.equal(implementing?.providerId, 'antigravity')
      assert.equal(implementing?.modelId, 'agy-implementer')
      assert.deepEqual(
        events.filter(event => event.type === 'interaction' && event.kind === 'permission')
          .map(event => event.toolName),
        ['edit'],
      )
      const writeActivity = events.find(
        event => event.type === 'activity' && event.speakerRuntime === 'antigravity',
      )
      assert.deepEqual(writeActivity?.paths, [join(process.cwd(), 'src', 'antigravity-phase3.ts')])
      assert.equal(events.some(event =>
        event.type === 'consensus' && event.phase === 'implementation_incomplete'), false)
      assert.ok(events.some(event =>
        event.type === 'message' && event.origin === 'implementation' && event.speakerRuntime === 'antigravity'))
      assert.equal(adapters[0]?.options.model, 'agy-implementer')
      assert.equal(adapters[0]?.options.permissionMode, 'manual')
      assert.equal(typeof adapters[0]?.options.onPermissionRequest, 'function')
    } finally {
      await running.close()
    }
    assert.deepEqual(adapters.map(adapter => adapter.closes), [1])
  })

  test('runs Antigravity as a read-only implementation reviewer with allowlisted terminal validation', async () => {
    const captured: CapturedTurn[] = []
    let writeDenied = false
    let terminalAllowed = false
    const adapters: AntigravityAdapterOptions[] = []
    const running = await reviewerServer(captured, {
      antigravity: {
        createAdapter: options => {
          adapters.push(options)
          return {
            run: async input => {
              const path = join(process.cwd(), 'README.md')
              const writeEvaluation = await assessAntigravityPermission({
                jsonrpc: '2.0',
                id: 'agy-review-write',
                method: 'session/request_permission',
                params: {
                  sessionId: 'agy-review-session',
                  toolCall: {
                    kind: 'edit',
                    path,
                    rawInput: JSON.stringify({ path, content: 'must not change' }),
                  },
                  options: [
                    { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                    { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
                  ],
                },
              }, process.cwd())
              assert.equal(writeEvaluation.allowed, true)
              writeDenied = await options.onPermissionRequest?.(writeEvaluation) === 'deny'

              const terminalEvaluation = await assessAntigravityPermission({
                jsonrpc: '2.0',
                id: 'agy-review-terminal',
                method: 'session/request_permission',
                params: {
                  sessionId: 'agy-review-session',
                  toolCall: {
                    kind: 'execute',
                    rawInput: JSON.stringify({ CommandLine: 'npm run check', Cwd: process.cwd() }),
                  },
                },
              }, process.cwd())
              assert.equal(terminalEvaluation.allowed, true)
              terminalAllowed = await options.onPermissionRequest?.(terminalEvaluation) === 'allow'
              input.onEvent?.({
                type: 'activity',
                toolName: 'Antigravity: tool_call_update',
                details: JSON.stringify({ toolCall: { kind: 'read', path } }),
                lifecycle: 'completed',
              })
              input.onEvent?.({
                type: 'activity',
                toolName: 'Antigravity: tool_call_update',
                details: JSON.stringify({ toolCall: { kind: 'execute', command: 'npm run check' } }),
                lifecycle: 'completed',
              })
              input.onEvent?.({ type: 'claude_delta', delta: 'Revisão concluída.' })
              return {
                text: 'Antigravity revisou sem alterar arquivos.',
                stopReason: 'end_turn',
                sessionId: 'agy-review-session',
              }
            },
            close: async () => undefined,
          } satisfies AntigravityAdapterPort
        },
      },
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e revise a implementação.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
          implementationReviewer: { providerId: 'antigravity', modelId: 'agy-reviewer' },
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'permission') return { choice: 'once' }
          if (event.type !== 'interaction' || event.kind !== 'implementer_choice') return undefined
          const options = event.options as Array<{ providerLabel?: string }>
          return { option: options.findIndex(option => option.providerLabel === 'Codex') }
        },
      )

      const started = events.find(
        event => event.type === 'implementation_review' && event.phase === 'started',
      )
      const result = events.find(
        event => event.type === 'implementation_review' && event.phase === 'result',
      )
      assert.equal(started?.runtime, 'antigravity')
      assert.equal(started?.modelId, 'agy-reviewer')
      assert.equal(result?.runtime, 'antigravity')
      assert.match(String(result?.parecer), /revisou/i)
      assert.equal(writeDenied, true)
      assert.equal(terminalAllowed, true)
      assert.equal(adapters[0]?.model, 'agy-reviewer')
      assert.equal(adapters[0]?.permissionMode, 'manual')
      assert.equal(typeof adapters[0]?.onPermissionRequest, 'function')
      assert.equal(events.filter(event => event.type === 'interaction' && event.kind === 'permission').length, 1)
      assert.ok(events.some(event =>
        event.type === 'activity' && event.speakerRuntime === 'antigravity' && event.command === 'npm run check'))
    } finally {
      await running.close()
    }
  })

  // Nothing on disk is nothing to review, and a review costs a Codex turn.
  test('skips the review when the implementation changed no file', async () => {
    const captured: CapturedTurn[] = []
    const reviewTurns: Array<{ threadId: string; prompt: string; model?: string }> = []
    const running = await reviewerServer(captured, {
      onReviewTurn: turn => reviewTurns.push(turn),
      wrote: false,
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
          implementationReviewer: 'codex-reviewer',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type !== 'interaction' || event.kind !== 'implementer_choice') return undefined
          const options = event.options as Array<{ providerLabel: string }>
          return { option: options.findIndex(option => option.providerLabel === 'Codex') }
        },
      )

      assert.equal(reviewTurns.length, 0)
      assert.equal(events.some(event => event.type === 'implementation_review'), false)
      assert.ok(events.some(event =>
        event.type === 'consensus' && event.phase === 'implementation_incomplete'))
    } finally {
      await running.close()
    }
  })

  test('the gate can keep the plan unimplemented after the reviews', async () => {
    const captured: CapturedTurn[] = []
    const running = await reviewerServer(captured)
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e revise.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
          reviewers: reviewersBody,
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'review_decision') return { option: 2 }
          return undefined
        },
      )

      assert.ok(events.some(event =>
        event.type === 'consensus' && event.phase === 'implementation_declined'))
      // Only the preparation and the two reviewers ran: no implementer choice,
      // no execution round.
      assert.equal(captured.length, 3)
      assert.equal(events.some(event => event.type === 'provider_transfer'), false)
    } finally {
      await running.close()
    }
  })

  test('the gate can reopen the debate with the pareceres as context', async () => {
    const captured: CapturedTurn[] = []
    const running = await reviewerServer(captured)
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e revise.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
          reviewers: reviewersBody,
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'review_decision') return { option: 1 }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { choice: 'deny' }
          return undefined
        },
      )

      assert.ok(events.some(event =>
        event.type === 'consensus' && event.phase === 're_debate'))
      // preparation + 2 reviewers + the re-debate preparation.
      assert.equal(captured.length, 4)
      const secondPrep = await capturedPromptText(captured[3])
      assert.match(secondPrep, /REVIEWER OPINIONS:/)
      assert.match(secondPrep, /Revisor 1/)
      assert.match(secondPrep, /Revisor 2/)
    } finally {
      await running.close()
    }
  })
})

describe('the non-consensus draft reaches an implementer only by explicit choice', () => {
  test('an impasse offers the draft and the explicit choice delivers it with the marker', async () => {
    const captured: CapturedTurn[] = []
    let calls = 0
    const running = await withServer({
      createQuery: scriptedQuery(() => {
        const call = calls++
        if (call === 0) {
          return [assistantText('sess-p', comPlano('Plano inicial.')), successResult('sess-p')]
        }
        // One preparation plus nine rebuttals; the tenth call is the
        // implementation the explicit choice asked for.
        if (call === 10) {
          return [assistantText('sess-i', 'Implementação do rascunho.'), successResult('sess-i')]
        }
        return [assistantText('sess-r', 'Réplica técnica.'), successResult('sess-r')]
      }, captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [{ id: 'deepseek', label: 'DeepSeek Flash V4' }] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-reviewer', displayName: 'Codex reviewer', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Ainda discordo.\nCONSENSO: NÃO'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje a correção.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'draft_choice') return { option: 0 }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { option: 0 }
          return undefined
        },
      )

      const draft = events.find(event => event.type === 'consensus_draft')
      assert.ok(draft, 'the impasse must preserve the last valid block as a draft')
      assert.equal(draft?.roundOfOrigin, 1)
      assert.equal(draft?.state, 'not_agreed')
      assert.ok(events.some(event =>
        event.type === 'interaction' && event.kind === 'draft_choice'))
      // preparation + 9 rebuttals + the implementation round.
      assert.equal(captured.length, 11)
      const implementationPrompt = await capturedPromptText(captured[10])
      assert.match(implementationPrompt, /UNAGREED DRAFT/)
      assert.match(implementationPrompt, /IMPORTANT/)
    } finally {
      await running.close()
    }
  })
})

describe('the Codex implements on its own runtime', () => {
  test('starts a fresh writable thread only after the gate and delivers the plan', async () => {
    const captured: CapturedTurn[] = []
    let implementationThreads = 0
    const implementationPrompts: string[] = []
    const running = await withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sess-p', comPlano('Plano inicial.')), successResult('sess-p')],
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
      readImplementerModels: async () => ({ entries: [{ id: 'deepseek', label: 'DeepSeek Flash V4' }] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'gpt-5.6', displayName: 'GPT-5.6', isDefault: true }],
        startOrResumeThread: async () => 'thread-debate',
        runTurn: async () => codexTurn('Plano aprovado.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => {
          implementationThreads += 1
          return 'thread-implementacao'
        },
        runImplementationTurn: async (_threadId, prompt) => {
          implementationPrompts.push(String(prompt))
          return codexTurn('Implementação concluída.')
        },
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'gpt-5.6',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { option: 2 }
          return undefined
        },
      )

      // choices: 0 = Assinatura/Opus, 1 = Implementador/DeepSeek, 2 = Codex/GPT-5.6.
      assert.equal(implementationThreads, 1)
      assert.equal(implementationPrompts.length, 1)
      assert.match(implementationPrompts[0] ?? '', /AGREED PLAN:/)
      assert.match(implementationPrompts[0] ?? '', /Plano inicial\./)
      // The plan named a check; concluding without running it is not concluding.
      assert.match(implementationPrompts[0] ?? '', /PROVA/)
      const implementing = events.find(event =>
        event.type === 'consensus' && event.phase === 'implementing')
      assert.equal(implementing?.runtime, 'codex')
      assert.equal(implementing?.modelId, 'gpt-5.6')
      // The debate thread itself stays untouched: only the new thread is writable.
      assert.equal(captured.length, 1)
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

describe('web server shutdown', () => {
  test('waits for the Codex child when closing the product server gracefully', async () => {
    let releaseCodexClose: (() => void) | undefined
    const codexCloseGate = new Promise<void>(resolve => {
      releaseCodexClose = resolve
    })
    let closeCalls = 0
    const server = createWebServer({
      cwd: process.cwd(),
      translate: false,
      workflowStore: new MemoryWorkflowSessionStore(),
      preferencesStore: new MemoryUserPreferencesStore(),
      resolvePermissionMode: async () => 'default',
      fetchClaudeCatalog: async () => ({ commands: [], models: [] }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: false, issue: 'missing-config' },
      }),
      discoverKiro: async () => unavailableKiroDiscovery,
      discoverAntigravity: async () => unavailableAntigravityDiscovery,
      discoverClaudeCode: async () => unavailableClaudeCodeDiscovery,
      createCodex: () => ({
        probe: async () => ({ available: false }),
        listModels: async () => [],
        startOrResumeThread: async () => 'codex-thread-shutdown',
        runTurn: async () => codexTurn(''),
        startReviewThread: async () => 'codex-review-shutdown',
        startImplementationThread: async () => 'codex-implementation-shutdown',
        runImplementationTurn: async () => codexTurn(''),
        close: async () => {
          closeCalls += 1
          await codexCloseGate
        },
      }),
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const closing = server.closeGracefully()
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(closeCalls, 1)

      let settled = false
      void closing.then(() => { settled = true })
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(settled, false)

      releaseCodexClose?.()
      await closing
      assert.equal(settled, true)
    } finally {
      releaseCodexClose?.()
      await server.closeGracefully()
    }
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
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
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

      let state: any
      let codexGroup: any
      for (let attempt = 0; attempt < 20; attempt += 1) {
        state = await running.get('/api/state').then(response => response.json())
        codexGroup = state.providerCatalog?.groups?.find(
          (group: { providerId?: string }) => group.providerId === 'codex',
        )
        if (codexGroup?.ready && codexGroup.options?.length) break
        await new Promise(resolve => setImmediate(resolve))
      }
      assert.deepEqual(codexGroup, {
        providerId: 'codex',
        providerLabel: 'Codex',
        role: 'codex',
        roles: ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'],
        ready: true,
        options: [{
          providerId: 'codex',
          modelId: 'gpt-5.6-sol',
          label: 'GPT-5.6-Sol',
          source: 'codex',
          isDefault: true,
        }],
      })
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
  script: (params?: { prompt: unknown; options: Record<string, unknown> }) => Array<Record<string, unknown>>,
  captured: CapturedTurn[],
): never {
  return ((params: { prompt: unknown; options: Record<string, unknown> }) => {
    captured.push({ options: params.options, prompt: params.prompt })
    const iterator = (async function* stream() {
      for (const message of script(params)) yield message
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

/** A round that reaches for a tool without changing anything on disk. */
function toolUse(sessionId: string, name: string, input: Record<string, unknown>) {
  return {
    type: 'assistant',
    session_id: sessionId,
    parent_tool_use_id: null,
    uuid: `t-${sessionId}-${name}`,
    message: {
      model: 'modelo-x',
      content: [{ type: 'tool_use', id: `tu-${name}`, name, input }],
      usage: { output_tokens: 5 },
    },
  }
}

function successResult(sessionId: string, outputTokens = 20, costUsd = 0.25) {
  return {
    type: 'result',
    subtype: 'success',
    session_id: sessionId,
    uuid: `r-${sessionId}`,
    is_error: false,
    result: 'ok',
    total_cost_usd: costUsd,
    usage: {
      input_tokens: 5,
      cache_creation_input_tokens: 1_000,
      cache_read_input_tokens: 2_000,
      output_tokens: outputTokens,
    },
  }
}

/**
 * The real SDK yields the `result` message and then makes the iterator itself
 * throw. A fixture that only yields the result cannot reproduce a capped
 * round, because the throw is what actually reaches the turn's catch.
 */
function scriptedQueryThatThrows(
  script: () => Array<Record<string, unknown>>,
  captured: CapturedTurn[],
  message: string,
): never {
  const inner = scriptedQuery(script, captured) as unknown as (params: {
    prompt: unknown
    options: Record<string, unknown>
  }) => AsyncIterableIterator<Record<string, unknown>>
  return ((params: { prompt: unknown; options: Record<string, unknown> }) => {
    const stream = inner(params)
    const iterator = (async function* wrapped() {
      for await (const value of stream) yield value
      throw new Error(message)
    })()
    return Object.assign(iterator, stream)
  }) as never
}

function errorResult(
  sessionId: string,
  subtype: 'error_max_turns' | 'error_max_budget_usd' | 'error_during_execution',
  costUsd = 0.48,
) {
  return {
    type: 'result',
    subtype,
    session_id: sessionId,
    uuid: `r-${sessionId}`,
    is_error: true,
    num_turns: 8,
    stop_reason: null,
    total_cost_usd: costUsd,
    usage: {
      input_tokens: 5,
      cache_creation_input_tokens: 200_000,
      cache_read_input_tokens: 316_000,
      output_tokens: 5_335,
    },
    modelUsage: {},
    permission_denials: [],
    errors: [`Reached maximum number of turns (8)`],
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

/** Reads the turn stream as it arrives so a pending interaction can be answered. */
async function turnAnsweringInteractions(
  origin: string,
  body: Record<string, unknown>,
  answer: (event: Record<string, unknown>) => Record<string, unknown> | undefined,
): Promise<Array<Record<string, unknown>>> {
  const response = await fetch(`${origin}/api/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  const events: Array<Record<string, unknown>> = []
  let buffer = ''
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    buffer += decoder.decode(chunk.value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line) continue
      const event = JSON.parse(line) as Record<string, unknown>
      events.push(event)
      const reply = answer(event)
      if (!reply) continue
      await fetch(`${origin}/api/interactions/${String(event.id)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(reply),
      })
    }
  }
  return events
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
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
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

      generatedText = comPlano('Posição efêmera.')
      generatedSession = 'sess-ephemeral'
      await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Continue a partir da decisão anterior.', conversationId,
          providerId: 'primary', consensus: true, codexModel: 'reviewer',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { choice: 'deny' }
          return undefined
        },
      )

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

  test('rotates an over-limit technical session when compact can no longer reach the model', async () => {
    const overflow =
      'API Error: 400 Request requires approximately 1017260 tokens, but the largest known context limit in this combo is 1000000 tokens. Reduce or compact the request context.'
    let script: Array<Record<string, unknown>> = [
      assistantText('sess-gateway-full', 'trabalho acumulado'),
      successResult('sess-gateway-full'),
    ]
    const running = await withSwitchingServer(() => script)
    try {
      const first = await running
        .turn({ prompt: 'tarefa longa', providerId: 'implementer', modelId: 'deepseek' })
        .then(readStream)
      const conversationId = String(first.find(event => event.type === 'done')?.conversationId)

      script = [
        {
          type: 'system',
          subtype: 'status',
          session_id: 'sess-gateway-full',
          uuid: 'compact-status',
          status: null,
          compact_result: 'failed',
          compact_error: overflow,
        },
        {
          type: 'result',
          subtype: 'error_during_execution',
          session_id: 'sess-gateway-full',
          uuid: 'compact-result',
          is_error: true,
          num_turns: 1,
          stop_reason: null,
          total_cost_usd: 0,
          usage: {
            input_tokens: 0,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
            output_tokens: 0,
          },
          modelUsage: {},
          permission_denials: [],
          errors: [overflow],
        },
      ]
      const compact = await running
        .turn({ prompt: '/compact', providerId: 'implementer', modelId: 'deepseek' })
        .then(readStream)

      const afterRecovery = await running.store.loadConversation(conversationId)
      const gateway = afterRecovery?.legs.find(leg => leg.providerId === 'implementer')
      assert.equal(gateway?.sessionId, undefined, 'a sessão acima do limite não pode ser retomada')
      assert.equal(gateway?.syncedThroughSeq, 0, 'a nova sessão precisa receber um handoff limitado')
      assert.equal(compact.some(event => event.type === 'provider_failure'), false)
      assert.ok(
        compact.some(event => event.type === 'compaction' && event.phase === 'recovered'),
        'a interface precisa explicar que a perna técnica foi renovada',
      )

      script = [assistantText('sess-gateway-fresh', 'continuei'), successResult('sess-gateway-fresh')]
      await running
        .turn({ prompt: 'continue', providerId: 'implementer', modelId: 'deepseek' })
        .then(readStream)

      assert.equal(running.captured[2]?.options.resume, undefined)
      assert.match(await capturedPromptText(running.captured[2]), /CONTEXTO TRANSFERIDO/)
      const finalState = await running.store.loadConversation(conversationId)
      assert.equal(
        finalState?.legs.find(leg => leg.providerId === 'implementer')?.sessionId,
        'sess-gateway-fresh',
      )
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

async function withConsensusServer(
  captured: CapturedTurn[],
  codexVerdict: string,
  body: Record<string, unknown> = {},
  store = new MemoryWorkflowSessionStore(),
) {
  // The effort each Codex turn received, so a test can prove the single
  // control reaches both sides of the debate and not just the Claude one.
  const codexEfforts: Array<string | undefined> = []
  const running = await withServer({
    workflowStore: store,
    createQuery: scriptedQuery(
      () => [assistantText('sessao-consenso', 'Posição técnica.'), successResult('sessao-consenso', 20, 0.4)],
      captured,
    ),
    fetchClaudeCatalog: async () => ({
      commands: [],
      models: [{ value: 'opus', displayName: 'Opus', description: '' }],
    }),
    validateProviderProfiles: async () => ({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: false },
    }),
    probeClaudeProfile: async () => ({ commands: [], models: [] }),
    readImplementerModels: async () => ({ entries: [] }),
    createCodex: () => ({
      probe: async () => ({ available: true }),
      listModels: async () => [{ id: 'codex-reviewer', displayName: 'Codex reviewer', isDefault: true }],
      startOrResumeThread: async () => 'thread-1',
      runTurn: async (
        _threadId: string,
        _prompt: string,
        _onEvent: unknown,
        _signal: unknown,
        _model: unknown,
        _onRequest: unknown,
        effort?: string,
      ) => {
        codexEfforts.push(effort)
        return codexTurn(codexVerdict)
      },
      close: () => undefined,
      startReviewThread: async () => 'thread-revisao',
      startImplementationThread: async () => 'thread-implementacao',
      runImplementationTurn: async () => codexTurn('Implementação concluída.'),
    }),
  })
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const state = await running.get('/api/codex').then(response => response.json())
    if (state.status !== 'checking') break
    await new Promise(resolve => setImmediate(resolve))
  }
  const run = () =>
    fetch(`${running.origin}/api/turn`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Planeje a correção.',
        providerId: 'primary',
        modelId: 'opus',
        consensus: true,
        codexModel: 'codex-reviewer',
        ...body,
      }),
    }).then(readStream)
  return { ...running, run, store, codexEfforts }
}

// Observed live: a real implementation on the gateway was killed with
// "Reached maximum budget ($3)" after spending US$ 0,055 — the SDK enforces
// the cap against `total_cost_usd`, which on a route reached through
// ANTHROPIC_BASE_URL is deepseek priced at Anthropic rates. The ceiling that
// exists to protect the cheap leg is the one thing that stops it working.
describe('the budget ceiling only binds where the price is knowable', () => {
  function gatewayServer(captured: CapturedTurn[]) {
    return withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sess-g', 'Feito.'), successResult('sess-g')],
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
      readImplementerModels: async () => ({ entries: [{ id: 'deepseek', label: 'DeepSeek' }] }),
    })
  }

  test('a gateway round is bounded by turns alone, never by invented dollars', async () => {
    const captured: CapturedTurn[] = []
    const running = await gatewayServer(captured)
    try {
      await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Implemente.', providerId: 'implementer', modelId: 'deepseek', consensus: false },
        event => (event.type === 'interaction' ? { choice: 'deny' } : undefined),
      )

      assert.equal(captured.length, 1)
      assert.equal(captured[0]?.options.maxBudgetUsd, undefined)
      // The guard does not disappear: it becomes the one this server can count.
      assert.ok(Number(captured[0]?.options.maxTurns) > 0)
    } finally {
      await running.close()
    }
  })

  test('a subscription round keeps its ceiling, where the price is real', async () => {
    const captured: CapturedTurn[] = []
    const running = await gatewayServer(captured)
    try {
      await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Implemente.', providerId: 'primary', modelId: 'opus', consensus: false },
        event => (event.type === 'interaction' ? { choice: 'deny' } : undefined),
      )

      assert.equal(captured.length, 1)
      assert.ok(Number(captured[0]?.options.maxBudgetUsd) > 0)
    } finally {
      await running.close()
    }
  })
})

describe('a round capped by its own policy degrades instead of failing the turn', () => {
  function consensusServerWithScript(
    captured: CapturedTurn[],
    script: (callIndex: number) => Array<Record<string, unknown>>,
    throwsWith?: string,
  ) {
    let calls = 0
    return withServer({
      createQuery: throwsWith
        ? scriptedQueryThatThrows(() => script(calls++), captured, throwsWith)
        : scriptedQuery(() => script(calls++), captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: false },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-reviewer', displayName: 'Codex reviewer', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Concordo.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
  }

  async function waitForCodex(running: RunningServer) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const state = await running.get('/api/codex').then(response => response.json())
      if (state.status !== 'checking') break
      await new Promise(resolve => setImmediate(resolve))
    }
  }

  // The test above passed while the real thing failed: it yielded the capped
  // `result` and stopped, but the SDK also throws from the iterator afterwards,
  // and that throw reached the turn's catch. Measured on a real run: the round
  // emitted "Seguindo com o texto já produzido" and the very next event was a
  // provider_failure that ended the turn, after US$ 0,92 was already spent.
  test('the throw that follows a capped result does not undo the degradation', async () => {
    const captured: CapturedTurn[] = []
    const running = await consensusServerWithScript(captured, () => [
      assistantText('sess-1', comPlano('Posição técnica parcial já suficiente para debater.')),
      errorResult('sess-1', 'error_max_turns'),
    ], 'Claude Code returned an error result: Reached maximum number of turns (20)')
    try {
      await waitForCodex(running)
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Investigue o projeto inteiro.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        },
        event => (event.type === 'interaction' ? { choice: 'deny' } : undefined),
      )

      assert.ok(
        events.some(event => event.type === 'round_limit'),
        'o aviso de limite precisa continuar sendo emitido',
      )
      assert.equal(
        events.some(event => event.type === 'provider_failure'),
        false,
        'um limite que este servidor impôs não é falha do provedor',
      )
      // What the notice promised: the debate runs on the text already produced.
      assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'started'))
    } finally {
      await running.close()
    }
  })

  test('hitting maxTurns on the preparation keeps whatever position was already produced', async () => {
    const captured: CapturedTurn[] = []
    const running = await consensusServerWithScript(captured, () => [
      assistantText('sess-1', comPlano('Posição técnica parcial já suficiente para debater.')),
      errorResult('sess-1', 'error_max_turns'),
    ])
    try {
      await waitForCodex(running)
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Investigue o projeto inteiro.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { choice: 'deny' }
          return undefined
        },
      )

      // The turn cap must not be treated as a crash: no failure card, and
      // the debate proceeds with the partial position already produced.
      assert.equal(events.some(event => event.type === 'provider_failure'), false)
      assert.equal(captured.length, 1, 'the capped round must not be silently retried')
      assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'reached'))
      assert.ok(
        events.some(event => event.type === 'round_limit' && /limite/i.test(String(event.text))),
        'the user must see that the round stopped at its own limit, not silence',
      )
    } finally {
      await running.close()
    }
  })

  test('a genuine execution error still fails the turn', async () => {
    const captured: CapturedTurn[] = []
    const running = await consensusServerWithScript(captured, () => [
      assistantText('sess-1', 'Investigando…'),
      errorResult('sess-1', 'error_during_execution'),
    ])
    try {
      await waitForCodex(running)
      const events = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Investigue o projeto inteiro.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        }),
      }).then(readStream)

      const failure = events.find(event => event.type === 'provider_failure')
      assert.ok(failure, 'a real execution error must still surface as a failure')
      assert.equal(failure?.category, 'error_during_execution')
    } finally {
      await running.close()
    }
  })

  test('a round capped with no usable text yet tells the user instead of finishing in silence', async () => {
    const captured: CapturedTurn[] = []
    const running = await consensusServerWithScript(captured, () => [errorResult('sess-1', 'error_max_turns')])
    try {
      await waitForCodex(running)
      const events = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Investigue o projeto inteiro.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        }),
      }).then(readStream)

      assert.equal(events.some(event => event.type === 'provider_failure'), false)
      assert.ok(
        events.some(event => event.type === 'consensus' && event.phase === 'preparation_incomplete'),
      )
      assert.equal(events.some(event => event.type === 'codex_message'), false, 'Codex must not be invoked')
    } finally {
      await running.close()
    }
  })
})

describe('the agreed plan waits for a chosen implementer', () => {
  test('leaves the plan unimplemented when the user declines', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => [assistantText('sessao-planejamento', comPlano('Plano inicial.')), successResult('sessao-planejamento')],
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
      readImplementerModels: async () => ({ entries: [{ id: 'deepseek', label: 'DeepSeek Flash V4' }] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-reviewer', displayName: 'Codex reviewer', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Plano aprovado.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje a correção.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { choice: 'deny' }
          return undefined
        },
      )

      // Only the preparation ran: declining must not spend another quota.
      assert.equal(captured.length, 1)
      assert.ok(events.some(event =>
        event.type === 'consensus' && event.phase === 'implementation_declined'))
      assert.equal(events.some(event => event.type === 'provider_transfer'), false)
      const done = events.find(event => event.type === 'done')
      assert.notEqual(done?.providerId, 'implementer')
    } finally {
      await running.close()
    }
  })
})

function fakeTranslateFetch(calls: string[]): typeof fetch {
  return (async (_url, init) => {
    const body = init?.body as URLSearchParams
    const q = body.get('q') ?? ''
    calls.push(q)
    return new Response(JSON.stringify([[[`PT-EN(${q})`]]]), { status: 200 })
  }) as typeof fetch
}

describe('prompt library cards stay out of translation and out of the textbox', () => {
  test('sends only the translated task to the translator, never an instruction card', async () => {
    const captured: CapturedTurn[] = []
    const translateCalls: string[] = []
    const running = await withServer({
      translate: true,
      translateFetch: fakeTranslateFetch(translateCalls),
      createQuery: scriptedQuery(() => [assistantText('sess-1', 'ok'), successResult('sess-1')], captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Corrija o redirecionamento do login.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: false,
          translate: true,
          instructions: [
            { title: 'Planejar com consenso', prompt: 'Do not implement yet. Read the docs first.' },
          ],
        }),
      }).then(readStream)

      assert.ok(translateCalls.length > 0, 'the translator must still run for the user text')
      assert.ok(
        translateCalls.every(call => !call.includes('Do not implement yet')),
        'an instruction card must never reach the translator',
      )
      assert.ok(translateCalls.some(call => call === 'Corrija o redirecionamento do login.'))
    } finally {
      await running.close()
    }
  })

  test('puts the instruction card ahead of the translated task, in its own block when translate is true', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      translate: true,
      translateFetch: fakeTranslateFetch([]),
      createQuery: scriptedQuery(() => [assistantText('sess-1', 'ok'), successResult('sess-1')], captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Corrija o bug.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: false,
          translate: true,
          instructions: [{ title: 'Card', prompt: 'Do not implement yet.' }],
        }),
      }).then(readStream)

      const prompt = await capturedPromptText(captured[0])
      assert.equal(
        prompt,
        'INSTRUÇÕES SELECIONADAS:\nDo not implement yet.\n\n' +
          'TAREFA DO USUÁRIO:\nPT-EN(Corrija o bug.)',
      )
    } finally {
      await running.close()
    }
  })

  test('keeps prompt in Portuguese without calling translator when translate is omitted or false', async () => {
    const captured: CapturedTurn[] = []
    const translateCalls: string[] = []
    const running = await withServer({
      translate: true,
      translateFetch: fakeTranslateFetch(translateCalls),
      createQuery: scriptedQuery(() => [assistantText('sess-1', 'ok'), successResult('sess-1')], captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Corrija o bug em português.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: false,
          instructions: [{ title: 'Card', prompt: 'Do not implement yet.' }],
        }),
      }).then(readStream)

      const prompt = await capturedPromptText(captured[0])
      assert.equal(
        prompt,
        'INSTRUÇÕES SELECIONADAS:\nDo not implement yet.\n\n' +
          'TAREFA DO USUÁRIO:\nCorrija o bug em português.',
      )
      assert.equal(translateCalls.length, 0, 'translator should not be called when translate is false/omitted')
    } finally {
      await running.close()
    }
  })

  test('leaves a turn without any card exactly as it was before this feature', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(() => [assistantText('sess-1', 'ok'), successResult('sess-1')], captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Corrija o bug.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: false,
        }),
      }).then(readStream)

      const prompt = await capturedPromptText(captured[0])
      assert.equal(prompt, 'Corrija o bug.')
      assert.equal(prompt.includes('INSTRUÇÕES SELECIONADAS'), false)
      assert.equal(prompt.includes('TAREFA DO USUÁRIO'), false)
    } finally {
      await running.close()
    }
  })

  test('a slash command ignores a selected instruction card', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(() => [assistantText('sess-1', 'ok'), successResult('sess-1')], captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: '/compact',
          providerId: 'primary',
          modelId: 'opus',
          consensus: false,
          instructions: [{ title: 'Card', prompt: 'Do not implement yet.' }],
        }),
      }).then(readStream)

      const prompt = await capturedPromptText(captured[0])
      assert.equal(prompt.includes('Do not implement yet'), false)
      assert.equal(prompt.includes('INSTRUÇÕES SELECIONADAS'), false)
    } finally {
      await running.close()
    }
  })

  test('a malformed instructions body degrades to no instructions instead of failing the turn', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(() => [assistantText('sess-1', 'ok'), successResult('sess-1')], captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      const response = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Corrija o bug.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: false,
          instructions: 'não é um array',
        }),
      })
      assert.equal(response.status, 200)
      await readStream(response)

      const prompt = await capturedPromptText(captured[0])
      assert.equal(prompt, 'Corrija o bug.')
    } finally {
      await running.close()
    }
  })

  test('records the instruction titles in the persisted conversation history', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(() => [assistantText('sess-1', 'ok'), successResult('sess-1')], captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      const events = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Corrija o bug.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: false,
          instructions: [{ title: 'Planejar com consenso', prompt: 'Do not implement yet.' }],
        }),
      }).then(readStream)

      const conversationId = String(events.find(event => event.type === 'done')?.conversationId)
      const state = await store.loadConversation(conversationId)
      const userEvent = state?.events.find(event => (event.payload as { type?: string }).type === 'user')
      assert.deepEqual(
        (userEvent?.payload as { instructions?: string[] } | undefined)?.instructions,
        ['Planejar com consenso'],
      )
    } finally {
      await running.close()
    }
  })
})

describe('consensus rebuttals can inspect the project', () => {
  // A seat that only reads the plan cannot tell whether the plan matches the
  // code. Measured here: a debate closed on a `PROVA:` line that already
  // passed, because no seat could open a file to notice. The seat keeps the
  // bare system prompt — the preset costs ~12.300 tokens per rebuttal and the
  // debate has no use for CLAUDE.md or skills — but it gets read-only tools.
  test('grants read-only tools and enough turns to use them', () => {
    assert.deepEqual(CONSENSUS_REBUTTAL_POLICY.tools, ['Read', 'Grep', 'Glob'])
    assert.deepEqual(CONSENSUS_REBUTTAL_POLICY.disallowedTools, ['mcp__*'])
    // Reading is not writing and is not running: the seat judges the plan, it
    // does not carry it out.
    for (const forbidden of ['Edit', 'Write', 'Bash']) {
      assert.ok(
        !CONSENSUS_REBUTTAL_POLICY.tools.includes(forbidden),
        `a réplica não pode receber ${forbidden}`,
      )
    }
    // maxTurns 1 with tools is a seat that calls Read once and is cut off
    // before it can answer.
    assert.ok(CONSENSUS_REBUTTAL_POLICY.maxTurns > 1)
    assert.equal(CONSENSUS_REBUTTAL_POLICY.effort, 'low')
    // The prompt used to tell the seat it had no tools. Left in place, the
    // model obeys the prompt and never opens a file.
    assert.doesNotMatch(String(CONSENSUS_REBUTTAL_POLICY.systemPrompt), /não tem ferramentas/i)
    assert.match(String(CONSENSUS_REBUTTAL_POLICY.systemPrompt), /read-only/i)
  })

  test('drops settings sources and the Claude Code preset', async () => {
    const captured: CapturedTurn[] = []
    const running = await withConsensusServer(captured, 'Ainda discordo.\nCONSENSO: NÃO')
    try {
      await running.run()

      // One preparation plus nine rebuttals.
      assert.equal(captured.length, 10)
      const preparation = captured[0]?.options
      assert.equal(typeof preparation?.systemPrompt, 'object')
      assert.deepEqual(preparation?.settingSources, ['user', 'project', 'local'])

      for (const rebuttal of captured.slice(1)) {
        assert.equal(typeof rebuttal.options.systemPrompt, 'string')
        assert.match(String(rebuttal.options.systemPrompt), /português do Brasil/i)
        assert.deepEqual(rebuttal.options.settingSources, [])
        assert.deepEqual(rebuttal.options.tools, ['Read', 'Grep', 'Glob'])
        assert.equal(rebuttal.options.persistSession, false)
      }
    } finally {
      await running.close()
    }
  })
})

describe('turn consumption is measurable', () => {
  test('reports the cost of each round and of the whole user message', async () => {
    const captured: CapturedTurn[] = []
    const running = await withConsensusServer(captured, 'Ainda discordo.\nCONSENSO: NÃO')
    try {
      const events = await running.run()

      const rounds = events.filter(event => event.type === 'usage' && event.scope === 'round')
      assert.equal(rounds.length, 10)
      assert.equal(rounds[0]?.label, 'preparação')
      assert.equal(rounds[1]?.label, 'réplica 1')
      assert.equal(rounds[9]?.label, 'réplica 9')
      assert.equal(rounds[0]?.costUsd, 0.4)
      assert.equal(rounds[0]?.contextTokens, 3_005)

      const turn = events.find(event => event.type === 'usage' && event.scope === 'turn')
      assert.ok(turn, 'the turn total must reach the client')
      assert.equal(Number((turn?.estimatedCostUsd as number).toFixed(2)), 4)
      assert.equal(turn?.contextTokens, 10 * 3_005)
      assert.match(String(turn?.text), /Custo estimado: US\$ 4,00/)

      // The total outlives the stream: an ephemeral round leaves no transcript,
      // so the conversation history is the only surviving record.
      const conversationId = String(events.find(event => event.type === 'done')?.conversationId)
      const state = await running.store.loadConversation(conversationId)
      assert.ok(
        state?.events.some(event => (event.payload as { type?: string }).type === 'usage'),
        'the turn cost must be persisted',
      )
    } finally {
      await running.close()
    }
  })

  // The card used to publish one number and let the reader assume it was money
  // known to have been spent. The ceiling the turn ran under is a different
  // fact, and putting it in the same field is how a limit becomes a cost.
  test('the ceiling reaches the client as a limit, never as spending', async () => {
    const captured: CapturedTurn[] = []
    const running = await withConsensusServer(captured, 'Ainda discordo.\nCONSENSO: NÃO')
    try {
      const events = await running.run()
      const turn = events.find(event => event.type === 'usage' && event.scope === 'turn')

      // preparação (o backstop de US$ 10,00) plus nine rebuttals (US$ 0,80 each).
      assert.equal(Number((turn?.limitUsd as number).toFixed(2)), 17.2)
      assert.equal(Number((turn?.estimatedCostUsd as number).toFixed(2)), 4)
      assert.notEqual(turn?.estimatedCostUsd, turn?.limitUsd)
      assert.match(String(turn?.text), /teto US\$ 17,20/)

      const rounds = events.filter(event => event.type === 'usage' && event.scope === 'round')
      assert.equal(rounds[0]?.limitUsd, ROUND_LIMIT_CEILING.maxBudgetUsd)
      assert.equal(rounds[1]?.limitUsd, 0.8)
      assert.equal(rounds[0]?.priced, true)
      assert.equal(turn?.unpricedRounds, 0)
    } finally {
      await running.close()
    }
  })
})

// The most expensive round of the whole flow — the implementation, with write
// tools and a long agentic loop — was the only one reaching the SDK with no cap
// at all: `runClaudeRound` spread the limits only when a policy was passed, and
// the implementation call site passes none. One real turn cost US$ 78,62 over
// 66.229.313 context tokens that way. Limits now come in two layers: an absolute
// server ceiling no caller can opt out of, and a per-stage policy inside it.
describe('spending limits on every round', () => {
  // A dollar figure is a bad way for a stage to say "enough". The same
  // investigation, same repository, same steps, costs five times more on Opus
  // than on Sonnet — so a fixed allowance ends the stage on one model and not
  // on the other, which is not a limit but an accident of who was picked. And
  // on a subscription the dollars are not even the currency: the figure is what
  // those tokens would cost on the API, a price nobody is paying.
  //
  // What the stage bounds is steps, which mean the same thing on every model.
  // Money stays where it belongs: one absolute backstop against a loop that
  // never ends, kept far above any real round.
  test('the preparation is bounded by its steps, not by a price', () => {
    assert.equal(CONSENSUS_PREPARATION_POLICY.maxBudgetUsd, undefined)
    assert.equal(CONSENSUS_PREPARATION_POLICY.maxTurns, 35)
    assert.equal(roundLimits(CONSENSUS_PREPARATION_POLICY).maxBudgetUsd, ROUND_LIMIT_CEILING.maxBudgetUsd)
  })

  // Estimated at Opus rates from a preparation measured at US$ 1,34 on Sonnet:
  // roughly US$ 6,70 for the same work. A backstop the ordinary case exceeds
  // is not a backstop, it is the stage's budget again — and the incident that
  // created this limit was US$ 78,62, an order of magnitude further out.
  test('the backstop stays above the most expensive round anyone plans to run', () => {
    assert.equal(ROUND_LIMIT_CEILING.maxBudgetUsd, 10)
  })

  test('a round with no policy is never unlimited', () => {
    assert.deepEqual(roundLimits(undefined), {
      maxTurns: ROUND_LIMIT_CEILING.maxTurns,
      maxBudgetUsd: ROUND_LIMIT_CEILING.maxBudgetUsd,
    })
  })

  test('absent, invalid or accidentally-zero limits fall back to the ceiling', () => {
    // `undefined` and a missing key omit the SDK option entirely, which is the
    // unlimited case. Zero, NaN and a negative are the shapes a future config
    // field or UI input can produce by accident, and a string is what an
    // unvalidated JSON body carries.
    const invalid: unknown[] = [
      undefined,
      null,
      Number.NaN,
      0,
      -1,
      Number.POSITIVE_INFINITY,
      '20',
      {},
    ]
    for (const value of invalid) {
      assert.deepEqual(
        roundLimits({ maxTurns: value, maxBudgetUsd: value }),
        {
          maxTurns: ROUND_LIMIT_CEILING.maxTurns,
          maxBudgetUsd: ROUND_LIMIT_CEILING.maxBudgetUsd,
        },
        `limite inválido virou execução sem teto: ${String(value)}`,
      )
    }
  })

  test('a stage policy is honoured inside the ceiling and clamped above it', () => {
    assert.deepEqual(roundLimits({ maxTurns: 3, maxBudgetUsd: 0.35 }), {
      maxTurns: 3,
      maxBudgetUsd: 0.35,
    })
    assert.deepEqual(
      roundLimits({
        maxTurns: ROUND_LIMIT_CEILING.maxTurns + 10,
        maxBudgetUsd: ROUND_LIMIT_CEILING.maxBudgetUsd + 100,
      }),
      {
        maxTurns: ROUND_LIMIT_CEILING.maxTurns,
        maxBudgetUsd: ROUND_LIMIT_CEILING.maxBudgetUsd,
      },
    )
  })

  test('every declared stage already fits under the ceiling', () => {
    const stages = [
      CONSENSUS_PREPARATION_POLICY,
      CONSENSUS_REBUTTAL_POLICY,
      CONSENSUS_REVIEWER_POLICY,
      CONSENSUS_IMPLEMENTATION_LIMITS,
    ]
    for (const stage of stages) {
      assert.deepEqual(
        roundLimits(stage),
        {
          maxTurns: stage.maxTurns,
          // A stage that states no budget runs under the backstop, which is
          // not the same as being reduced to it: it never asked for less.
          maxBudgetUsd: stage.maxBudgetUsd ?? ROUND_LIMIT_CEILING.maxBudgetUsd,
        },
        'um estágio declarado acima do teto seria silenciosamente reduzido',
      )
    }
  })

  test('the reasoning effort is chosen, never inherited from the SDK default', () => {
    // `high` is the SDK default, so a round that says nothing reasons deeply.
    assert.equal(resolveEffort(undefined, undefined), 'medium')
    assert.equal(DEFAULT_EFFORT, 'medium')

    // A stage that chose a level keeps it while the user has not picked one.
    assert.equal(resolveEffort(undefined, 'low'), 'low')
    assert.equal(resolveEffort(undefined, CONSENSUS_PREPARATION_POLICY.effort), 'medium')

    // A pick in the interface overrides every stage. The user asked for one
    // control that means what it says.
    assert.equal(resolveEffort('max', 'low'), 'max')
    assert.equal(resolveEffort('low', 'high'), 'low')
  })

  test('a level the interface never offered can never reach the SDK', () => {
    const invalid: unknown[] = [undefined, null, '', 'HIGH', 'altíssimo', 0, 3, true, {}, ['high']]
    for (const value of invalid) {
      assert.equal(
        resolveEffort(value, 'low'),
        'low',
        `nível inválido atravessou para o SDK: ${String(value)}`,
      )
      assert.equal(isEffortLevel(value), false)
    }
    for (const level of EFFORT_LEVELS) assert.equal(isEffortLevel(level), true)
  })

  test('a plain turn reaches the SDK with the ceiling applied', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sessao-simples', 'Pronto.'), successResult('sessao-simples')],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Só responda.', providerId: 'primary', modelId: 'opus', consensus: false },
        () => undefined,
      )

      assert.equal(captured.length, 1)
      assert.equal(captured[0]?.options.maxTurns, ROUND_LIMIT_CEILING.maxTurns)
      assert.equal(captured[0]?.options.maxBudgetUsd, ROUND_LIMIT_CEILING.maxBudgetUsd)
      // Never absent: an omitted effort is the SDK's `high`, which is the most
      // expensive setting and was never anyone's choice.
      assert.equal(captured[0]?.options.effort, 'medium')
    } finally {
      await running.close()
    }
  })

  test('a level picked in the interface overrides every stage of the turn', async () => {
    const captured: CapturedTurn[] = []
    const running = await withConsensusServer(captured, 'Ainda discordo.\nCONSENSO: NÃO', {
      effort: 'max',
    })
    try {
      await running.run()

      assert.ok(captured.length >= 2, 'o debate precisa ter rodado várias rodadas')
      for (const turn of captured) {
        assert.equal(
          turn.options.effort,
          'max',
          'o seletor global precisa valer para preparação, réplica e revisor',
        )
      }
    } finally {
      await running.close()
    }
  })

  // The Codex takes the same level through its own protocol: `effort` on
  // `turn/start`. One control has to reach both sides of the debate, or it
  // would silently govern only half of what the turn spends.
  test('each side of the debate gets the level picked for its own model', async () => {
    const captured: CapturedTurn[] = []
    const running = await withConsensusServer(captured, 'Ainda discordo.\nCONSENSO: NÃO', {
      effort: 'low',
      codexEffort: 'ultra',
    })
    try {
      await running.run()

      // The Claude rounds take the Claude field...
      for (const turn of captured) assert.equal(turn.options.effort, 'low')
      // ...and the Codex turns take theirs, including a level the Claude SDK
      // has no name for. One field for both would have dropped `ultra`.
      assert.ok(running.codexEfforts.length > 0, 'o Codex precisa ter recebido ao menos um turno')
      for (const effort of running.codexEfforts) assert.equal(effort, 'ultra')
    } finally {
      await running.close()
    }
  })

  test('a level the Codex never declared is dropped before the request', async () => {
    const captured: CapturedTurn[] = []
    const running = await withConsensusServer(captured, 'Ainda discordo.\nCONSENSO: NÃO', {
      codexEffort: 'altíssimo',
    })
    try {
      await running.run()
      // `turn/start` ignores an unknown value in silence, so the drop has to
      // happen here, where it is visible, and not at the executor.
      for (const effort of running.codexEfforts) assert.equal(effort, undefined)
    } finally {
      await running.close()
    }
  })

  test('without a pick each stage keeps the effort its policy chose', async () => {
    const captured: CapturedTurn[] = []
    const running = await withConsensusServer(captured, 'Ainda discordo.\nCONSENSO: NÃO')
    try {
      await running.run()

      assert.equal(captured[0]?.options.effort, CONSENSUS_PREPARATION_POLICY.effort)
      assert.equal(captured[1]?.options.effort, CONSENSUS_REBUTTAL_POLICY.effort)
    } finally {
      await running.close()
    }
  })

  // Measured twice on a real task: the implementer spent every one of its
  // turns reading — 38 Read, 21 Grep, 17 Bash, zero Edit — and the round ended
  // on its cap having written nothing. The turn reported `done` and the user
  // was left with a consensus, a plan, a bill and no change on disk. A stage
  // that produced none of its artefact has to say so, the way the preparation
  // already does.
  test('an implementation that wrote nothing says so instead of reporting done', async () => {
    const captured: CapturedTurn[] = []
    let calls = 0
    const running = await withServer({
      createQuery: scriptedQuery(() => {
        // Preparation, then an implementation that only ever reads.
        if (calls++ === 0) {
          return [assistantText('sess-p', comPlano('Plano inicial.')), successResult('sess-p')]
        }
        return [
          toolUse('sess-i', 'Read', { file_path: '/repo/web/app.js' }),
          assistantText('sess-i', 'Investiguei o suficiente.'),
          successResult('sess-i'),
        ]
      }, captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [{ id: 'deepseek', label: 'DeepSeek' }] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [
          { id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true, supportedEfforts: [] },
        ],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Concordo.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-impl',
        runImplementationTurn: async () => codexTurn('Feito.'),
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Planeje e implemente.', providerId: 'primary', modelId: 'opus', consensus: true },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { option: 1 }
          return { choice: 'once' }
        },
      )

      const incomplete = events.find(event =>
        event.type === 'consensus' && event.phase === 'implementation_incomplete')
      assert.ok(incomplete, 'uma implementação sem escrita precisa ser anunciada')
      assert.match(String(incomplete?.message), /nenhum arquivo/i)
    } finally {
      await running.close()
    }
  })

  test('the Claude implementation round carries its own explicit limits', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(
        () => captured.length === 1
          ? [assistantText('sessao-planejamento', comPlano('Plano inicial.')), successResult('sessao-planejamento')]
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
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje e implemente a correção.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          codexModel: 'codex-reviewer',
        },
        event => {
          if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
          if (event.type === 'interaction' && event.kind === 'implementer_choice') return { option: 1 }
          return undefined
        },
      )

      assert.equal(captured.length, 2)
      // The preparation keeps its own policy; the implementation, which used to
      // arrive uncapped, now carries the implementation stage explicitly.
      // The preparation states no budget of its own, so it runs under the
      // server's backstop rather than under a stage allowance.
      assert.equal(captured[0]?.options.maxBudgetUsd, ROUND_LIMIT_CEILING.maxBudgetUsd)
      assert.equal(captured[1]?.options.model, 'deepseek')
      assert.equal(captured[1]?.options.maxTurns, CONSENSUS_IMPLEMENTATION_LIMITS.maxTurns)
      // The stage's dollar ceiling does not travel to the gateway: there the
      // SDK would enforce it against a price belonging to another model, and
      // did — stopping a real implementation at "US$ 3" after US$ 0,055.
      assert.equal(captured[1]?.options.maxBudgetUsd, undefined)
    } finally {
      await running.close()
    }
  })
})

// Applying limits to every round reopened an old wound from a new side: the
// graceful-degradation guard keyed on "a policy object was passed", and the two
// call sites that now have a cap but no policy — the plain turn and the
// implementation — would have thrown instead of keeping the text already paid
// for. Hitting a cap is a planned ending, whoever set it.
describe('a round that hits its own cap degrades instead of failing', () => {
  test('a plain turn keeps the text it already produced', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(
        () => [
          assistantText('sessao-teto', 'Análise parcial antes do teto.'),
          errorResult('sessao-teto', 'error_max_turns'),
        ],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Investigue.', providerId: 'primary', modelId: 'opus', consensus: false },
        () => undefined,
      )

      assert.equal(events.some(event => event.type === 'error'), false)
      assert.ok(
        events.some(event =>
          event.type === 'round_limit' && /limite da rodada atingido/.test(String(event.text))),
        'o usuário precisa ver por que a rodada terminou',
      )
      assert.ok(events.some(event => event.type === 'done'))
    } finally {
      await running.close()
    }
  })

  // A `status` event is transient by design: it says nothing about which of the
  // two limits fired, and it is gone on reload. The reason a round stopped
  // short is exactly the kind of fact the user comes back to look for.
  test('the reason names the limit and survives a reload', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => [
          assistantText('sessao-teto', 'Análise parcial.'),
          errorResult('sessao-teto', 'error_max_budget_usd'),
        ],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Investigue.', providerId: 'primary', modelId: 'opus', consensus: false },
        () => undefined,
      )

      const limit = events.find(event => event.type === 'round_limit')
      assert.ok(limit, 'o motivo do término precisa chegar ao navegador')
      assert.equal(limit?.limit, 'budget')
      assert.equal(limit?.limitUsd, ROUND_LIMIT_CEILING.maxBudgetUsd)
      assert.match(String(limit?.text), /orçamento/i)

      const conversationId = String(events.find(event => event.type === 'done')?.conversationId)
      const state = await store.loadConversation(conversationId)
      assert.ok(
        state?.events.some(event => (event.payload as { type?: string }).type === 'round_limit'),
        'o motivo do término precisa sobreviver ao recarregamento',
      )
    } finally {
      await running.close()
    }
  })

  test('a round stopped by the turn count says so, not "budget"', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(
        () => [
          assistantText('sessao-teto', 'Análise parcial.'),
          errorResult('sessao-teto', 'error_max_turns'),
        ],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Investigue.', providerId: 'primary', modelId: 'opus', consensus: false },
        () => undefined,
      )

      const limit = events.find(event => event.type === 'round_limit')
      assert.equal(limit?.limit, 'turns')
      assert.equal(limit?.maxTurns, ROUND_LIMIT_CEILING.maxTurns)
      assert.match(String(limit?.text), /rodadas/i)
    } finally {
      await running.close()
    }
  })
})

// The Codex implementation streamed to the browser and was never written down:
// `executeWithCodex` only ever called `emit`. The most substantial part of a
// turn — the code Codex wrote — vanished on reload and never reached the
// handoff, so the next round genuinely did not know it had happened.
//
// Probed against codex-cli 0.147.0: every `item/started` and `item/completed`
// carries a stable `item.id`, and each item appears exactly once per phase.
// That is enough to persist only the completed phase and dedupe by id, with no
// content hashing.
describe('the Codex implementation is part of the durable log', () => {
  const durableRun: CodexStreamEvent[] = [
    { type: 'activity', name: 'commandExecution', itemId: 'exec-1', lifecycle: 'started',
      details: { command: 'npm run check' } },
    { type: 'activity', name: 'commandExecution', itemId: 'exec-1', lifecycle: 'completed',
      details: { command: 'npm run check', exitCode: 0 } },
    { type: 'message', text: 'Apliquei a correção e os testes passam.', itemId: 'msg-1' },
  ]

  async function codexImplementationServer(
    store: MemoryWorkflowSessionStore,
    emitted: CodexStreamEvent[],
  ) {
    return withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => [
          assistantText('sessao-planejamento', comPlano('Plano inicial.')),
          successResult('sessao-planejamento'),
        ],
        [],
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-impl', displayName: 'Codex implementador', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Plano aprovado.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async (
          _threadId: string,
          _prompt: string,
          onEvent: (event: CodexStreamEvent) => void,
        ) => {
          for (const event of emitted) onEvent(event)
          return codexTurn('Implementação concluída.')
        },
      }),
    })
  }

  async function runImplementedByCodex(
    running: { origin: string; get: (path: string) => Promise<Response> },
  ) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const state = await running.get('/api/codex').then(response => response.json())
      if (state.status !== 'checking') break
      await new Promise(resolve => setImmediate(resolve))
    }
    const events = await turnAnsweringInteractions(
      running.origin,
      {
        prompt: 'Planeje e implemente.',
        providerId: 'primary',
        modelId: 'opus',
        consensus: true,
        codexModel: 'codex-impl',
      },
      event => {
        if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
        if (event.type === 'interaction' && event.kind === 'implementer_choice') return { option: 1 }
        return undefined
      },
    )
    const conversationId = String(events.find(event => event.type === 'done')?.conversationId)
    const reloaded = await fetch(`${running.origin}/api/sessions/resume`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId }),
    }).then(response => response.json())
    return { events, history: reloaded.history as Array<Record<string, unknown>> }
  }

  test('durable implementation events survive a reload', async () => {
    const store = new MemoryWorkflowSessionStore()
    const running = await codexImplementationServer(store, durableRun)
    try {
      const { history } = await runImplementedByCodex(running)

      // Persisted as `assistant`, which is the only assistant shape
      // `renderHistory` knows how to redraw — the live stream keeps its own
      // `message` shape.
      const message = history.filter(
        event => event.type === 'assistant' && /Apliquei a correção/.test(String(event.html)),
      )
      assert.equal(message.length, 1, 'a mensagem final do Codex precisa sobreviver ao reload')
      const completed = history.filter(
        event => event.type === 'codex_activity' && event.itemId === 'exec-1',
      )
      assert.equal(completed.length, 1)
      // `started` is a transient UI signal: persisting it is what duplicated
      // every activity, since both phases carry the same item.
      assert.equal(completed[0]?.lifecycle, 'completed')
    } finally {
      await running.close()
    }
  })

  test('a repeated Codex item never duplicates the history', async () => {
    const store = new MemoryWorkflowSessionStore()
    // A reconnection or a retry redelivers items the turn already reported.
    const running = await codexImplementationServer(store, [...durableRun, ...durableRun])
    try {
      const { history } = await runImplementedByCodex(running)

      assert.equal(
        history.filter(event => event.type === 'codex_activity' && event.itemId === 'exec-1').length,
        1,
      )
      assert.equal(
        history.filter(event => event.type === 'assistant' && event.itemId === 'msg-1').length,
        1,
      )
    } finally {
      await running.close()
    }
  })
})

// The durable log, not the SDK session, is what the conversation knows. A leg's
// cursor records how far its session has been shown; whenever the cursor is
// behind, the gap is transferred, whoever is running. Before this, the summary
// was built only when the provider changed, so a conversation whose rounds were
// all ephemeral — every consensus turn — left no leg at all and the next plain
// turn opened a blank session that knew nothing.
/** The first round of a turn is handed to the SDK as a stream, not a string. */
async function promptText(prompt: unknown): Promise<string> {
  if (typeof prompt === 'string') return prompt
  let text = ''
  for await (const message of prompt as AsyncIterable<{ message: { content: unknown } }>) {
    const content = message.message.content
    if (typeof content === 'string') {
      text += content
      continue
    }
    for (const block of Array.isArray(content) ? content : []) {
      const typed = block as { type?: unknown; text?: unknown }
      if (typed.type === 'text') text += String(typed.text ?? '')
    }
  }
  return text
}

describe('canonical synchronisation by sequence', () => {
  function primaryOnly(script: () => Array<Record<string, unknown>>, captured: CapturedTurn[]) {
    return {
      createQuery: scriptedQuery(script, captured),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'sonnet', displayName: 'Sonnet', description: '' }],
      }),
    }
  }

  async function send(origin: string, body: Record<string, unknown>) {
    return turnAnsweringInteractions(
      origin,
      { providerId: 'primary', modelId: 'sonnet', ...body },
      event => {
        if (event.type === 'interaction' && event.kind === 'plan_decision') return { choice: 'approve' }
        if (event.type === 'interaction' && event.kind === 'implementer_choice') return { choice: 'deny' }
        return undefined
      },
    )
  }

  test('a second turn without consensus receives the facts of the first', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      ...primaryOnly(
        () => [
          assistantText('sessao-efemera', comPlano('Trocar o parser por um lexer.')),
          successResult('sessao-efemera'),
        ],
        captured,
      ),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-1', displayName: 'Codex 1', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('De acordo.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Feito.'),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      // Turn one debates and stops at the gate: every round was ephemeral, so
      // no technical leg survives it.
      await send(running.origin, { prompt: 'Como reescrever o parser?', consensus: true })
      const roundsAfterFirst = captured.length
      // Turn two is a plain question — the exact shape that used to open a
      // blank session and answer "this conversation starts here".
      await send(running.origin, { prompt: 'Qual foi o plano?', consensus: false })

      const plain = await promptText(captured[roundsAfterFirst]?.prompt)
      assert.match(plain, /CONTEXTO TRANSFERIDO/)
      assert.match(plain, /lexer/)
    } finally {
      await running.close()
    }
  })

  test('returning to a leg transfers only the span it has not seen', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => [
          assistantText(`sessao-${captured.length}`, `Resposta da rodada ${captured.length}.`),
          successResult(`sessao-${captured.length}`),
        ],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'sonnet', displayName: 'Sonnet', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [{ id: 'deepseek', label: 'DeepSeek' }] }),
    })
    try {
      await send(running.origin, { prompt: 'Primeira pergunta.', consensus: false })
      await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Segunda pergunta.', providerId: 'implementer', modelId: 'deepseek', consensus: false },
        () => undefined,
      )
      await send(running.origin, { prompt: 'Terceira pergunta.', consensus: false })

      const back = await promptText(captured[2]?.prompt)
      assert.match(back, /CONTEXTO TRANSFERIDO/)
      // The gateway leg produced this while the subscription was away, so it is
      // the span that has to travel back.
      assert.match(back, /Resposta da rodada 2/)
      // The subscription's own session already holds its first answer:
      // resending it would pay again for context the model is still carrying.
      assert.equal(/Resposta da rodada 1/.test(back), false)
    } finally {
      await running.close()
    }
  })

  test('a round that fails never settles the cursor', async () => {
    const captured: CapturedTurn[] = []
    const store = new MemoryWorkflowSessionStore()
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => captured.length === 0
          ? [assistantText('sessao-0', 'Primeira resposta.'), successResult('sessao-0')]
          : [
              assistantText('sessao-1', 'Texto perdido no meio.'),
              errorResult('sessao-1', 'error_during_execution'),
            ],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'sonnet', displayName: 'Sonnet', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: true },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [{ id: 'deepseek', label: 'DeepSeek' }] }),
    })
    try {
      const first = await send(running.origin, { prompt: 'Primeira pergunta.', consensus: false })
      const conversationId = String(first.find(event => event.type === 'done')?.conversationId)
      // The switch carries a handoff, and the round dies mid-execution.
      await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Segunda.', providerId: 'implementer', modelId: 'deepseek', consensus: false },
        () => undefined,
      )

      const state = await store.loadConversation(conversationId)
      const gateway = state?.legs.find(leg => leg.providerId === 'implementer')
      assert.equal(
        gateway?.syncedThroughSeq ?? 0,
        0,
        'uma rodada que morreu no meio não provou ter absorvido o contexto',
      )
    } finally {
      await running.close()
    }
  })
})

// The history only grew: pruning it meant opening the SQLite file by hand. The
// endpoint is the interface's way in, and it has to refuse while a turn is in
// flight — deleting the conversation being written to would strand the writer.
describe('deleting a conversation from the interface', () => {
  async function conversationWithOneTurn(store: MemoryWorkflowSessionStore) {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      workflowStore: store,
      createQuery: scriptedQuery(
        () => [assistantText('sessao-1', 'Pronto.'), successResult('sessao-1')],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
    })
    const events = await turnAnsweringInteractions(
      running.origin,
      { prompt: 'Olá.', providerId: 'primary', modelId: 'opus', consensus: false },
      () => undefined,
    )
    const conversationId = String(events.find(event => event.type === 'done')?.conversationId)
    return { running, conversationId }
  }

  test('removes the conversation and stops listing it', async () => {
    const store = new MemoryWorkflowSessionStore()
    const { running, conversationId } = await conversationWithOneTurn(store)
    try {
      const listed = await running.get('/api/sessions').then(response => response.json())
      assert.ok(
        [...listed.sessions.current, ...listed.sessions.orphans].some((entry: { conversationId?: string }) =>
          entry.conversationId === conversationId),
        'a conversa precisa aparecer antes de ser apagada',
      )

      const removed = await fetch(`${running.origin}/api/sessions/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId }),
      })
      assert.equal(removed.status, 200)

      assert.equal(await store.loadConversation(conversationId), undefined)
      const after = await running.get('/api/sessions').then(response => response.json())
      assert.equal(
        [...after.sessions.current, ...after.sessions.orphans].some((entry: { conversationId?: string }) =>
          entry.conversationId === conversationId),
        false,
      )
    } finally {
      await running.close()
    }
  })

  // Deleting the open conversation must also clear it from the server's own
  // state, or the next turn would keep writing to a record that no longer
  // exists and silently recreate it.
  test('forgets the conversation it was holding open', async () => {
    const store = new MemoryWorkflowSessionStore()
    const { running, conversationId } = await conversationWithOneTurn(store)
    try {
      await fetch(`${running.origin}/api/sessions/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId }),
      })

      const state = await running.get('/api/sessions').then(response => response.json())
      assert.equal(state.activeConversationId, undefined)
    } finally {
      await running.close()
    }
  })

  test('refuses an unknown or empty identifier instead of deleting nothing quietly', async () => {
    const store = new MemoryWorkflowSessionStore()
    const { running } = await conversationWithOneTurn(store)
    try {
      const empty = await fetch(`${running.origin}/api/sessions/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
      assert.equal(empty.status, 400)
    } finally {
      await running.close()
    }
  })
})

describe('session isolation by project', () => {
  test('uses canonical exact equality and keeps foreign, nested, missing and legacy origins as orphans', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claudebr-session-origins-'))
    const current = join(directory, 'current')
    const foreign = join(directory, 'foreign')
    const nested = join(current, 'nested')
    const link = join(directory, 'current-link')
    mkdirSync(nested, { recursive: true })
    mkdirSync(foreign, { recursive: true })
    symlinkSync(current, link, 'dir')

    const sessions = [
      { sessionId: 'session-current', summary: 'Atual', lastModified: 5, cwd: current },
      { sessionId: 'session-foreign', summary: 'Outro projeto', lastModified: 4, cwd: foreign },
      { sessionId: 'session-nested', summary: 'Subdiretório', lastModified: 3, cwd: nested },
      { sessionId: 'session-link', summary: 'Link para o atual', lastModified: 2, cwd: link },
      { sessionId: 'session-unknown', summary: 'Sem origem', lastModified: 1 },
      { sessionId: 'session-gone', summary: 'Origem removida', lastModified: 0, cwd: join(directory, 'gone') },
    ]
    const running = await withServer({
      cwd: current,
      listClaudeSessions: async () => sessions,
    })
    try {
      const body = await running.get('/api/sessions').then(response => response.json())
      assert.deepEqual(
        body.sessions.current.map((entry: { sessionId: string }) => entry.sessionId),
        ['session-current', 'session-link'],
      )
      assert.deepEqual(
        body.sessions.orphans.map((entry: { sessionId: string }) => entry.sessionId),
        ['session-foreign', 'session-nested', 'session-unknown', 'session-gone'],
      )
      assert.equal(body.sessions.orphans.find((entry: { sessionId: string }) => entry.sessionId === 'session-unknown').origin, 'origem desconhecida')
      assert.equal(body.sessions.orphans.find((entry: { sessionId: string }) => entry.sessionId === 'session-gone').origin, join(directory, 'gone'))
    } finally {
      await running.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test('does not treat a legacy conversation without projectRoot as current and imports only after confirmation', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claudebr-session-import-'))
    const current = join(directory, 'current')
    const foreign = join(directory, 'foreign')
    mkdirSync(current, { recursive: true })
    mkdirSync(foreign, { recursive: true })
    const store = new MemoryWorkflowSessionStore()
    await store.saveConversation(newConversationRecord('managed-current', 3, current))
    await store.saveLeg('managed-current', {
      providerId: 'primary',
      sessionId: 'managed-current-session',
      createdAt: 3,
      lastUsedAt: 3,
      syncedThroughSeq: 0,
    })
    await store.saveConversation(newConversationRecord('legacy-current', 2))
    await store.saveLeg('legacy-current', {
      providerId: 'primary',
      sessionId: 'legacy-current-session',
      createdAt: 2,
      lastUsedAt: 2,
      syncedThroughSeq: 0,
    })
    await store.saveConversation(newConversationRecord('managed-foreign', 1, foreign))
    await store.saveLeg('managed-foreign', {
      providerId: 'primary',
      sessionId: 'managed-foreign-session',
      createdAt: 1,
      lastUsedAt: 1,
      syncedThroughSeq: 0,
    })

    const sessions = [
      { sessionId: 'managed-current-session', summary: 'Gerenciada atual', lastModified: 3, cwd: current },
      { sessionId: 'legacy-current-session', summary: 'Legada atual', lastModified: 2, cwd: current },
      { sessionId: 'managed-foreign-session', summary: 'Gerenciada estrangeira', lastModified: 1, cwd: foreign },
    ]
    const running = await withServer({
      cwd: current,
      workflowStore: store,
      listClaudeSessions: async () => sessions,
    })
    try {
      const before = await running.get('/api/sessions').then(response => response.json())
      assert.deepEqual(
        before.sessions.current.map((entry: { conversationId: string }) => entry.conversationId),
        ['managed-current'],
      )
      assert.deepEqual(
        before.sessions.orphans.map((entry: { conversationId: string }) => entry.conversationId),
        ['legacy-current', 'managed-foreign'],
      )

      const refused = await fetch(`${running.origin}/api/sessions/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId: 'legacy-current' }),
      })
      assert.equal(refused.status, 400)
      assert.equal((await store.loadConversation('legacy-current'))?.record.projectRoot, undefined)

      const imported = await fetch(`${running.origin}/api/sessions/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          conversationId: 'legacy-current',
          confirmation: 'import-session-to-project',
        }),
      })
      assert.equal(imported.status, 200)
      assert.equal((await store.loadConversation('legacy-current'))?.record.projectRoot, current)

      const after = await running.get('/api/sessions').then(response => response.json())
      assert.ok(after.sessions.current.some((entry: { conversationId: string }) => entry.conversationId === 'legacy-current'))
    } finally {
      await running.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test('resumes an orphan legacy session without importing it', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claudebr-session-resume-'))
    const current = join(directory, 'current')
    const foreign = join(directory, 'foreign')
    mkdirSync(current, { recursive: true })
    mkdirSync(foreign, { recursive: true })
    const running = await withServer({
      cwd: current,
      listClaudeSessions: async () => [{
        sessionId: 'orphan-resume',
        summary: 'Sessão importável',
        lastModified: 1,
        cwd: foreign,
      }],
      getClaudeSessionMessages: async () => [],
    })
    try {
      const resumed = await fetch(`${running.origin}/api/sessions/resume`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 'orphan-resume' }),
      })
      assert.equal(resumed.status, 200)
      const body = await resumed.json()
      assert.equal(body.conversationId, 'orphan-resume')
    } finally {
      await running.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

// "Quem inicia" carried a bit the model selector already implies: picking a
// Codex model *is* choosing that Codex opens. Two controls for one decision
// An isolated round drops the filesystem settings to keep CLAUDE.md, skills
// and MCP servers out of the debate. On a gateway profile that also drops
// `settings.json`, which is the only place the route's base URL and token
// live — so a gateway model as a participant failed with "Not logged in",
// proved live before this test existed.
describe('an isolated round still reaches the route it was pointed at', () => {
  function isolatedServer(captured: CapturedTurn[]) {
    return withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sess-i', comPlano('Posição.')), successResult('sess-i')],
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
      readImplementerModels: async () => ({ entries: [{ id: 'sonnet-test', label: 'Sonnet' }] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [{ id: 'codex-1', displayName: 'Codex', isDefault: true }],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Discordo.'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('x'),
      }),
    })
  }

  async function debateWith(
    captured: CapturedTurn[],
    participant: { providerId: string; modelId: string },
  ) {
    const running = await isolatedServer(captured)
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          participants: [participant],
        },
        event => (event.type === 'interaction' ? { choice: 'deny' } : undefined),
      )
      return captured.filter(turn => turn.options.model === participant.modelId)
    } finally {
      await running.close()
    }
  }

  test('a gateway participant keeps the settings that hold its credentials', async () => {
    const captured: CapturedTurn[] = []
    const rounds = await debateWith(captured, { providerId: 'implementer', modelId: 'sonnet-test' })

    assert.ok(rounds.length, 'o participante do gateway precisa ter falado')
    for (const round of rounds) {
      assert.deepEqual(round.options.settingSources, ['user'])
      // Only the credentials come back. The project context an isolated round
      // exists to exclude stays excluded.
      assert.equal(
        round.options.systemPrompt,
        `${CONSENSUS_REBUTTAL_POLICY.systemPrompt}\n\n${PORTUGUESE_RESPONSE_INSTRUCTIONS}`,
      )
    }
  })

  test('a subscription participant stays fully isolated', async () => {
    const captured: CapturedTurn[] = []
    const rounds = await debateWith(captured, { providerId: 'primary', modelId: 'opus' })

    // Two rounds share the model here: the brain's and the participant's. Both
    // are isolated rebuttals, and neither may reach ~/.claude.
    const expectedSystemPrompt = `${CONSENSUS_REBUTTAL_POLICY.systemPrompt}\n\n${PORTUGUESE_RESPONSE_INSTRUCTIONS}`
    const isolated = rounds.filter(round => round.options.systemPrompt === expectedSystemPrompt)
    assert.ok(isolated.length, 'a réplica da assinatura precisa ter rodado')
    for (const round of isolated) assert.deepEqual(round.options.settingSources, [])
  })
})

// Measured on a real debate: the brain's positions were 8.013 and 6.068
// characters, and the respondent read the first 2.500 of each. It voted on a
// plan whose end it never saw, and the brain revised from a copy of its own
// plan with the tail cut off. The implementer, meanwhile, always got the whole
// thing — so the only participant reading the complete plan was the one with
// no say in it.
describe('the plan block survives every clamp on the way to a vote', () => {
  const plano = (body: string) => `<plano-acordado>\n${body}\n</plano-acordado>`

  test('a position longer than the budget still carries the whole plan', () => {
    const prose = 'Análise preliminar. '.repeat(300)
    const body = 'Passo detalhado do plano. '.repeat(60)
    const position = `${prose}\n${plano(body)}`
    assert.ok(position.length > 2_500, 'a posição precisa estourar o orçamento')

    const clamped = clampPosition(position, 2_500)

    assert.ok(clamped.includes(body), 'o plano precisa chegar inteiro')
    assert.ok(clamped.includes('</plano-acordado>'), 'o bloco precisa fechar')
    assert.ok(clamped.length < position.length, 'a prosa em volta ainda é cortada')
  })

  test('a plan alone bigger than the budget is never cut', () => {
    const body = 'Passo detalhado do plano. '.repeat(200)
    const position = plano(body)
    assert.ok(position.length > 2_500)

    assert.ok(clampPosition(position, 2_500).includes(body))
  })

  // The clamp protects the block because it is a block, not because the debate
  // approved of it. A plan still missing its proof is exactly the plan that has
  // to reach the other side whole, so it can be told what is missing.
  test('a plan still missing its proof is protected just the same', () => {
    const body = 'Passo detalhado sem prova. '.repeat(200)
    const position = plano(body)
    assert.ok(position.length > 2_500)

    assert.ok(clampPosition(position, 2_500).includes(body))
  })

  test('a position with no plan block is clamped as before', () => {
    // No block to protect, so nothing changes: the contract is exactly the
    // clamp that was there before, marker of omission included.
    const text = 'Ainda estou analisando.\n'.repeat(300)
    assert.equal(clampPosition(text, 2_500), clampText(text, 2_500))
  })
})

// Effort is a property of the model, and each seat in the debate holds a
// different model. A single turn-wide level meant a participant ran at whatever
// the brain was set to — and for a Codex participant, at its own default,
// because the Claude field never reached the Codex vocabulary at all.
describe('each debate participant carries its own effort', () => {
  function participantServer(captured: CapturedTurn[], codexEfforts: Array<string | undefined>) {
    return withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sess-1', comPlano('Posição.')), successResult('sess-1')],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [
          { value: 'opus', displayName: 'Opus', description: '' },
          { value: 'haiku', displayName: 'Haiku', description: '' },
        ],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: false },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [
          { id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true, supportedEfforts: [] },
          { id: 'gpt-5.6-luna', displayName: 'GPT-5.6-Luna', isDefault: false, supportedEfforts: [] },
        ],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async (
          _threadId: string,
          _prompt: string,
          _onEvent: unknown,
          _signal: unknown,
          _model: unknown,
          _onRequest: unknown,
          effort?: string,
        ) => {
          codexEfforts.push(effort)
          return codexTurn('Concordo.\nCONSENSO: SIM')
        },
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
  }

  async function run(running: RunningServer, body: Record<string, unknown>) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const state = await running.get('/api/codex').then(response => response.json())
      if (state.status !== 'checking') break
      await new Promise(resolve => setImmediate(resolve))
    }
    return turnAnsweringInteractions(running.origin, body, event =>
      event.type === 'interaction' ? { choice: 'deny' } : undefined,
    )
  }

  /**
   * The grounding, wired end to end: a plan whose PROVA is a real command, and
   * the exit code coming back out the other side. The unit tests cover the
   * runner and the debate separately; only this one shows that a turn actually
   * connects them, which is the part that was never true before.
   */
  function provingServer(proof: string) {
    return withServer({
      createQuery: scriptedQuery(
        () => [
          assistantText('sess-1', `Posição.\n\n<plano-acordado>\nPlano.\nPROVA: ${proof}\n</plano-acordado>`),
          successResult('sess-1'),
        ],
        [],
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: false },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [
          { id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true, supportedEfforts: [] },
        ],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Concordo.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
  }

  const proofPhases = (events: Array<Record<string, unknown>>) =>
    events.filter(event => event.type === 'consensus' && String(event.phase).startsWith('proof_'))

  test('an asked-for grounding runs the plan proof and reports its real exit code', async () => {
    const running = await provingServer('node -e "process.exit(7)"')
    try {
      const events = await run(running, {
        prompt: 'Planeje.',
        providerId: 'primary',
        modelId: 'opus',
        consensus: true,
        groundPlanProof: true,
      })

      const [grounded] = proofPhases(events)
      assert.equal(grounded?.phase, 'proof_grounded')
      assert.equal(grounded?.exitCode, 7)
    } finally {
      await running.close()
    }
  })

  // The case the grounding exists for: the proof passes with nothing
  // implemented, so the plan describes a problem that is not there.
  test('a proof that already passes stops the turn closing on it', async () => {
    const running = await provingServer('node -e "process.exit(0)"')
    try {
      const events = await run(running, {
        prompt: 'Planeje.',
        providerId: 'primary',
        modelId: 'opus',
        consensus: true,
        groundPlanProof: true,
      })

      assert.ok(proofPhases(events).some(event => event.phase === 'proof_refuted'))
      assert.equal(
        events.some(event => event.type === 'consensus' && event.phase === 'reached'),
        false,
      )
    } finally {
      await running.close()
    }
  })

  test('without the flag nothing is executed and the turn behaves as before', async () => {
    const running = await provingServer('node -e "process.exit(7)"')
    try {
      const events = await run(running, {
        prompt: 'Planeje.',
        providerId: 'primary',
        modelId: 'opus',
        consensus: true,
      })

      assert.deepEqual(proofPhases(events), [])
      assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'reached'))
    } finally {
      await running.close()
    }
  })

  // `ultra` has no Claude equivalent, so a level that only the Codex declares
  // proves the participant's own pick reached the Codex vocabulary.
  test('a Codex participant runs at the level chosen for it, not the turn default', async () => {
    const captured: CapturedTurn[] = []
    const codexEfforts: Array<string | undefined> = []
    const running = await participantServer(captured, codexEfforts)
    try {
      await run(running, {
        prompt: 'Planeje.',
        providerId: 'primary',
        modelId: 'opus',
        effort: 'low',
        consensus: true,
        participants: [{ providerId: 'codex', modelId: 'gpt-5.6-luna', effort: 'ultra' }],
      })

      assert.deepEqual(codexEfforts, ['ultra'])
    } finally {
      await running.close()
    }
  })

  test('a Claude participant runs at its own level, the brain at the turn level', async () => {
    const captured: CapturedTurn[] = []
    const running = await participantServer(captured, [])
    try {
      await run(running, {
        prompt: 'Planeje.',
        providerId: 'primary',
        modelId: 'opus',
        effort: 'max',
        consensus: true,
        participants: [{ providerId: 'primary', modelId: 'haiku', effort: 'low' }],
      })

      const rounds = captured.filter(turn => turn.options.model === 'haiku')
      assert.ok(rounds.length, 'o participante Claude precisa ter falado')
      for (const round of rounds) assert.equal(round.options.effort, 'low')
      const brain = captured.filter(turn => turn.options.model === 'opus')
      assert.ok(brain.length, 'o cérebro precisa ter falado')
      for (const round of brain) assert.equal(round.options.effort, 'max')
    } finally {
      await running.close()
    }
  })

  // Measured live: a gemini seat on the gateway returned an empty stream, and
  // the failure was reported as `primary/sonnet` — the turn's selection, not
  // the round that broke. The ledger showed status 200 with zero output tokens
  // on gemini at that second, and a 503 "all upstream accounts are inactive"
  // moments before. The wrong model was blamed on screen and in the history,
  // and `canContinueWithImplementer` was decided from the wrong provider too.
  test('a round that fails is reported against the model that actually ran', async () => {
    const captured: CapturedTurn[] = []
    let calls = 0
    const running = await withServer({
      createQuery: scriptedQuery(() => {
        // The preparation succeeds; the participant's round is the one that
        // dies, and it runs on the gateway profile, not on the subscription.
        if (calls++ === 0) {
          return [assistantText('sess-p', comPlano('Posição.')), successResult('sess-p')]
        }
        throw new Error('API Error: Upstream stream ended without a terminal marker')
      }, captured),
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
        entries: [{ id: 'gemini-3.7-flash', label: 'gemini-3.7-flash' }],
      }),
      // Consensus only activates when a Codex is reachable, even for a debate
      // whose seats are all Claude-side.
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [
          { id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true, supportedEfforts: [] },
        ],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn('Concordo.\nCONSENSO: SIM'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-impl',
        runImplementationTurn: async () => codexTurn('Feito.'),
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          participants: [{ providerId: 'implementer', modelId: 'gemini-3.7-flash' }],
        },
        () => undefined,
      )

      const failure = events.find(event => event.type === 'provider_failure')
      assert.ok(failure, 'a falha precisa chegar ao cliente')
      assert.equal(failure?.providerId, 'implementer')
      assert.equal(failure?.modelId, 'gemini-3.7-flash')
      // The offer to continue is decided by who failed, so a gateway seat
      // breaking must not read as "the subscription broke, try the gateway".
      assert.equal(failure?.canContinueWithImplementer, false)
    } finally {
      await running.close()
    }
  })

  // The second seat is optional: the composer may send none, one or two, and
  // all three have to work. Only the one-seat shape was ever exercised.
  describe('the composer may fill none, one or both seats', () => {
    const seats = async (participants: unknown) => {
      const captured: CapturedTurn[] = []
      const running = await participantServer(captured, [])
      try {
        const events = await run(running, {
          prompt: 'Planeje.',
          providerId: 'primary',
          modelId: 'opus',
          consensus: true,
          ...(participants === undefined ? {} : { participants }),
        })
        return events
          .filter(event => event.type === 'consensus' && event.participant)
          .map(event => String(event.participant))
      } finally {
        await running.close()
      }
    }

    // Nothing picked is not "no debate": the counterpart falls to the other
    // runtime so an untouched composer still argues with something.
    test('no seat filled still debates, against the other runtime', async () => {
      assert.deepEqual(await seats(undefined), ['GPT-5.6-Sol'])
      assert.deepEqual(await seats([]), ['GPT-5.6-Sol'])
    })

    test('one seat filled debates with exactly that one', async () => {
      assert.deepEqual(
        await seats([{ providerId: 'codex', modelId: 'gpt-5.6-luna' }]),
        ['GPT-5.6-Luna'],
      )
    })

    // Both seats answer the same position, in the order the composer sent them.
    test('both seats filled bring both voices into every round', async () => {
      const spoke = await seats([
        { providerId: 'codex', modelId: 'gpt-5.6-luna' },
        { providerId: 'primary', modelId: 'haiku' },
      ])

      // Round one: both seats answer the same position, in the order sent.
      // Haiku never agrees here, so the debate goes on and the brain revises
      // between rounds — which is why the sequence repeats with Opus in it.
      assert.deepEqual(spoke.slice(0, 3), ['GPT-5.6-Luna', 'Haiku', 'Opus'])
      assert.deepEqual(spoke.slice(3, 5), ['GPT-5.6-Luna', 'Haiku'])
    })
  })

  // The single "Esforço" control names the model that opens. When that model is
  // a Codex one, the level has to cross into the Codex vocabulary or the pick
  // is silently discarded and the model runs at its own default.
  test('a Codex brain gets the level from the same control the composer shows', async () => {
    const captured: CapturedTurn[] = []
    const codexEfforts: Array<string | undefined> = []
    const running = await participantServer(captured, codexEfforts)
    try {
      await run(running, {
        prompt: 'Planeje.',
        providerId: 'codex',
        modelId: 'gpt-5.6-luna',
        effort: 'xhigh',
        consensus: true,
      })

      assert.equal(codexEfforts[0], 'xhigh')
    } finally {
      await running.close()
    }
  })
})

// could disagree, and the composer had no way to say which one won.
describe('the picked model is the one that opens the debate', () => {
  function unifiedServer(captured: CapturedTurn[], codexOpening: string) {
    return withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sess-1', 'Concordo.\nCONSENSO: SIM'), successResult('sess-1')],
        captured,
      ),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'opus', displayName: 'Opus', description: '' }],
      }),
      validateProviderProfiles: async () => ({
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: false },
      }),
      probeClaudeProfile: async () => ({ commands: [], models: [] }),
      readImplementerModels: async () => ({ entries: [] }),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [
          { id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true, supportedEfforts: [] },
          { id: 'gpt-5.6-luna', displayName: 'GPT-5.6-Luna', isDefault: false, supportedEfforts: [] },
        ],
        startOrResumeThread: async () => 'thread-1',
        runTurn: async () => codexTurn(codexOpening),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn('Implementação concluída.'),
      }),
    })
  }

  async function waitAndRun(running: RunningServer, body: Record<string, unknown>) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const state = await running.get('/api/codex').then(response => response.json())
      if (state.status !== 'checking') break
      await new Promise(resolve => setImmediate(resolve))
    }
    // The debate reaching consensus opens the implementer gate. Leaving it
    // unanswered would hold the turn open forever; declining ends it with the
    // plan agreed and unimplemented, which is all these tests are about.
    return turnAnsweringInteractions(running.origin, body, event =>
      event.type === 'interaction' ? { choice: 'deny' } : undefined,
    )
  }

  test('picking a Codex model makes the Codex open, with that model', async () => {
    const captured: CapturedTurn[] = []
    const running = await unifiedServer(captured, comPlano('Posição de abertura do Codex.'))
    try {
      const events = await waitAndRun(running, {
        prompt: 'Planeje.',
        providerId: 'codex',
        modelId: 'gpt-5.6-luna',
        consensus: true,
      })

      // The Codex speaks in round 1: it is the one that opened.
      const first = events.find(event => event.type === 'codex_message')
      assert.ok(first, 'o Codex precisa ter falado')
      assert.equal(first?.round, 1)
      assert.equal(typeof first?.text, 'string')
      assert.equal(typeof first?.timestamp, 'number')
      assert.ok(events.some(event => event.type === 'consensus' && event.phase === 'reached'))
    } finally {
      await running.close()
    }
  })

  // Every Codex event was stamped with the turn-level Codex model, so a debate
  // whose respondente is Luna attributed Luna's words to Sol — the default the
  // user never picked. The label and the model in the same event disagreed.
  test('a Codex participant is labelled with the model that actually spoke', async () => {
    const captured: CapturedTurn[] = []
    const running = await unifiedServer(captured, comPlano('Discordo da abertura.'))
    try {
      const events = await waitAndRun(running, {
        prompt: 'Planeje.',
        providerId: 'primary',
        consensus: true,
        participants: [{ providerId: 'codex', modelId: 'gpt-5.6-luna' }],
      })

      const turn = events.find(event => event.type === 'consensus' && event.phase === 'codex')
      assert.ok(turn, 'o Codex precisa ter falado como respondente')
      assert.equal(turn?.participant, 'GPT-5.6-Luna')
      assert.equal(turn?.model, 'gpt-5.6-luna')
      const message = events.find(event => event.type === 'codex_message')
      assert.equal(message?.model, 'gpt-5.6-luna')
      assert.equal(typeof message?.text, 'string')
      assert.equal(typeof message?.timestamp, 'number')
    } finally {
      await running.close()
    }
  })

  // `runClaudeRound` stripped the CONSENSO marker before composing its return
  // value, so the debate — which reads the marker off exactly that value —
  // could never see Claude accept. As the respondente, Claude therefore always
  // drove the debate to impasse, which is every round of a Codex-opened one.
  test('Claude can accept as the respondente, marker intact in the return value', async () => {
    const captured: CapturedTurn[] = []
    const running = await unifiedServer(captured, comPlano('Posição de abertura do Codex.'))
    try {
      const events = await waitAndRun(running, {
        prompt: 'Planeje.',
        providerId: 'codex',
        modelId: 'gpt-5.6-luna',
        consensus: true,
      })

      assert.ok(
        events.some(event => event.type === 'consensus' && event.phase === 'reached'),
        'o consenso precisa fechar na primeira aceitação, não seguir até o impasse',
      )
      assert.equal(events.some(event => event.type === 'consensus_draft'), false)
      // One Codex opening and one Claude reply: no further rounds were needed.
      assert.equal(events.filter(event => event.type === 'codex_message').length, 1)

      // What the reader sees never carries the marker, only the return value did.
      const shown = events.filter(event => event.type === 'message')
      assert.ok(shown.length > 0, 'a resposta do Claude precisa aparecer')
      for (const message of shown) {
        assert.equal(String(message.html).includes('CONSENSO:'), false)
        assert.equal(typeof message.text, 'string')
        assert.equal(typeof message.timestamp, 'number')
      }
    } finally {
      await running.close()
    }
  })

  test('picking a Claude model leaves the opening with Claude', async () => {
    const captured: CapturedTurn[] = []
    const running = await unifiedServer(captured, 'Concordo.\nCONSENSO: SIM')
    try {
      await waitAndRun(running, {
        prompt: 'Planeje.',
        providerId: 'primary',
        modelId: 'opus',
        consensus: true,
      })

      // Claude produced the opening position before the Codex was asked.
      assert.ok(captured.length >= 1, 'o Claude precisa ter preparado a posição')
      assert.equal(captured[0]?.options.model, 'opus')
    } finally {
      await running.close()
    }
  })

  test('an unknown Codex model is refused, not silently replaced', async () => {
    const captured: CapturedTurn[] = []
    const running = await unifiedServer(captured, 'Concordo.\nCONSENSO: SIM')
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const refused = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Planeje.',
          providerId: 'codex',
          modelId: 'gpt-inexistente',
          consensus: true,
        }),
      })
      assert.equal(refused.status, 400)
    } finally {
      await running.close()
    }
  })
})

describe('chat participants session and thread persistence', () => {
  test('keeps one Kiro adapter per participant, streams it, and passes earlier opinions forward', async () => {
    const adapters: Array<{
      options: KiroAdapterOptions
      prompts: string[]
      runs: number
      closes: number
    }> = []
    const createKiroAdapter = (options: KiroAdapterOptions): KiroAdapterPort => {
      const state: {
        options: KiroAdapterOptions
        prompts: string[]
        runs: number
        closes: number
      } = { options, prompts: [], runs: 0, closes: 0 }
      adapters.push(state)
      return {
        run: async input => {
          state.runs += 1
          state.prompts.push(input.prompt)
          input.onEvent?.({ type: 'claude_delta', delta: `chunk-${options.model}` })
          input.onEvent?.({ type: 'done', stopReason: 'end_turn' })
          return { text: `Opinião ${options.model}`, stopReason: 'end_turn' }
        },
        close: async () => {
          state.closes += 1
        },
      }
    }
    const running = await withServer({
      discoverKiro: async () => ({
        status: 'available',
        available: true,
        version: '2.19.0',
        models: [
          { id: 'kiro-a', displayName: 'Kiro A' },
          { id: 'kiro-b', displayName: 'Kiro B' },
        ],
      }),
      createKiroAdapter,
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'default', displayName: 'Padrão', description: '' }],
      }),
      createQuery: scriptedQuery(
        () => [assistantText('sess-brain', 'Resposta principal'), successResult('sess-brain')],
        [],
      ),
    })
    const body = {
      prompt: 'Pergunta da conversa',
      mode: 'chat',
      providerId: 'primary',
      modelId: 'default',
      participants: [
        { providerId: 'kiro', modelId: 'kiro-a', access: 'opinion' },
        { providerId: 'kiro', modelId: 'kiro-b', access: 'opinion' },
      ],
    }
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/kiro').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const first = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const firstEvents = await readStream(first)
      assert.equal(first.status, 200)
      assert.equal(firstEvents.filter(event => event.type === 'claude_delta').length, 2)
      assert.deepEqual(
        firstEvents.filter(event => event.type === 'participant_status').map(event => [event.runtime, event.state]),
        [['kiro', 'running'], ['kiro', 'done'], ['kiro', 'running'], ['kiro', 'done']],
      )
      assert.equal(firstEvents.some(event => event.type === 'message' && event.speakerRuntime === 'kiro'), true)
      assert.deepEqual(adapters.map(adapter => adapter.options.model), ['kiro-a', 'kiro-b'])
      assert.match(adapters[1]?.prompts[0] ?? '', /Opinião kiro-a/)

      const second = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, prompt: 'Segunda pergunta' }),
      })
      assert.equal(second.status, 200, await second.text())
      assert.deepEqual(adapters.map(adapter => adapter.runs), [2, 2])
      assert.deepEqual(adapters.map(adapter => adapter.options.model), ['kiro-a', 'kiro-b'])
      assert.match(adapters[0]?.prompts[1] ?? '', /Segunda pergunta/)
    } finally {
      await running.close()
    }
    assert.deepEqual(adapters.map(adapter => adapter.closes), [1, 1])
  })

  test('runs Kiro as a repo-read respondent in a Claude-led consensus', async () => {
    const adapters: Array<{ options: KiroAdapterOptions; prompts: string[]; runs: number }> = []
    const createKiroAdapter = (options: KiroAdapterOptions): KiroAdapterPort => {
      const state: { options: KiroAdapterOptions; prompts: string[]; runs: number } = {
        options,
        prompts: [],
        runs: 0,
      }
      adapters.push(state)
      return {
        run: async input => {
          state.runs += 1
          state.prompts.push(input.prompt)
          if (options.onPermissionRequest) {
            const decision = await options.onPermissionRequest({
              request: {
                jsonrpc: '2.0',
                id: 901,
                method: 'session/request_permission',
                params: {},
              },
              toolName: 'read_file',
              operation: 'read',
              details: { path: 'README.md' },
              paths: ['README.md'],
            })
            assert.equal(decision, 'allow')
          }
          input.onEvent?.({ type: 'claude_delta', delta: 'chunk-kiro' })
          input.onEvent?.({ type: 'done', stopReason: 'end_turn' })
          return { text: 'A posição do Kiro confirma o plano.\nCONSENSO: SIM', stopReason: 'end_turn' }
        },
        close: async () => undefined,
      }
    }
    let claudeCalls = 0
    const running = await withServer({
      discoverKiro: async () => ({
        status: 'available',
        available: true,
        version: '2.19.0',
        models: [{ id: 'kiro-a', displayName: 'Kiro A' }],
      }),
      createKiroAdapter,
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'default', displayName: 'Padrão', description: '' }],
      }),
      createQuery: scriptedQuery(() => {
        claudeCalls += 1
        return [
          assistantText(
            `sess-consensus-${claudeCalls}`,
            claudeCalls === 1
              ? comPlano('Posição inicial do Claude.')
              : 'A posição do Claude confirma o plano.\nCONSENSO: SIM',
          ),
          successResult(`sess-consensus-${claudeCalls}`),
        ]
      }, []),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/kiro').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const body = {
        prompt: 'Planeje a correção.',
        mode: 'consensus',
        providerId: 'primary',
        modelId: 'default',
        participants: [
          { providerId: 'primary', modelId: 'default', access: 'opinion' },
          { providerId: 'kiro', modelId: 'kiro-a', access: 'repo-read' },
        ],
      }
      const events = await turnAnsweringInteractions(running.origin, body, event =>
        event.type === 'interaction'
          ? event.kind === 'permission' ? { choice: 'once' } : { choice: 'deny' }
          : undefined,
      )

      assert.ok(events.some(event => event.type === 'done'))
      assert.deepEqual(adapters.map(adapter => [adapter.options.model, adapter.runs]), [['kiro-a', 1]])
      assert.equal(adapters[0]?.options.access, 'repo-read')
      assert.equal(events.some(event => event.type === 'interaction' && event.kind === 'permission' && event.toolName === 'read_file'), true)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'kiro' && event.model === 'kiro-a'), true)
      assert.equal(events.some(event => event.type === 'claude_delta' && event.delta === 'chunk-kiro'), true)
      assert.equal(events.some(event => event.type === 'message' && event.speakerRuntime === 'kiro' && event.origin === 'debate'), true)
      assert.match(adapters[0]?.prompts[0] ?? '', /A posição do Claude confirma o plano\./)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'reached'), true)
      assert.equal(events.some(event => event.type === 'participant_status' && event.runtime === 'kiro' && event.state === 'done' && event.verdict === 'agreed'), true)
    } finally {
      await running.close()
    }
  })

  test('runs Kiro as the consensus brain through the existing plan gate', async () => {
    const adapters: Array<{ options: KiroAdapterOptions; prompts: string[]; runs: number }> = []
    const createKiroAdapter = (options: KiroAdapterOptions): KiroAdapterPort => {
      const state: { options: KiroAdapterOptions; prompts: string[]; runs: number } = {
        options,
        prompts: [],
        runs: 0,
      }
      adapters.push(state)
      return {
        run: async input => {
          state.runs += 1
          state.prompts.push(input.prompt)
          input.onEvent?.({ type: 'claude_delta', delta: `chunk-${state.runs}` })
          const plan = state.runs === 1 ? 'Plano inicial do Kiro.' : 'Plano sintetizado do Kiro.'
          return {
            text: `${comPlano(plan)}\nCONSENSO: SIM`,
            stopReason: 'end_turn',
          }
        },
        close: async () => undefined,
      }
    }
    let claudeCalls = 0
    const running = await withServer({
      discoverKiro: async () => ({
        status: 'available',
        available: true,
        version: '2.19.0',
        models: [{ id: 'kiro-brain', displayName: 'Kiro cérebro' }],
      }),
      createKiroAdapter,
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'default', displayName: 'Padrão', description: '' }],
      }),
      createQuery: scriptedQuery(() => {
        claudeCalls += 1
        return [
          assistantText(`sess-kiro-respondent-${claudeCalls}`, claudeCalls === 1
            ? 'O plano tem um bloqueio.\nCONSENSO: NÃO'
            : 'A objeção foi resolvida.\nCONSENSO: SIM'),
          successResult(`sess-kiro-respondent-${claudeCalls}`),
        ]
      }, []),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/kiro').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Planeje a correção.',
          mode: 'consensus',
          providerId: 'kiro',
          modelId: 'kiro-brain',
          participants: [{ providerId: 'primary', modelId: 'default', access: 'opinion' }],
        },
        event => event.kind === 'plan_decision' ? { choice: 'deny' } : undefined,
      )

      assert.ok(events.some(event => event.type === 'done'))
      assert.equal(claudeCalls, 2, 'Claude deve responder as rodadas, mas não preparar o cérebro')
      assert.deepEqual(adapters.map(adapter => [adapter.options.model, adapter.options.access, adapter.runs]), [
        ['kiro-brain', 'repo-read', 2],
      ])
      assert.match(adapters[0]?.prompts[0] ?? '', /ORIGINAL TASK:/)
      assert.match(adapters[0]?.prompts[1] ?? '', /ANALYSIS FROM Padrão:/)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'kiro' && event.model === 'kiro-brain'), true)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'reached'), true)
      assert.equal(events.some(event => event.type === 'interaction' && event.kind === 'plan_decision'), true)
      assert.equal(events.some(event => event.type === 'consensus' && event.phase === 'implementation_declined'), true)
    } finally {
      await running.close()
    }
  })

  test('runs Kiro as the chat brain and still consults configured participants', async () => {
    const adapters: Array<{
      options: KiroAdapterOptions
      prompts: string[]
      attachments: Array<NonNullable<KiroAdapterRunInput['attachments']>>
      runs: number
      closes: number
    }> = []
    const createKiroAdapter = (options: KiroAdapterOptions): KiroAdapterPort => {
      const state: {
        options: KiroAdapterOptions
        prompts: string[]
        attachments: Array<NonNullable<KiroAdapterRunInput['attachments']>>
        runs: number
        closes: number
      } = {
        options,
        prompts: [],
        attachments: [],
        runs: 0,
        closes: 0,
      }
      adapters.push(state)
      return {
        run: async input => {
          state.runs += 1
          state.prompts.push(input.prompt)
          state.attachments.push(input.attachments ?? [])
          input.onEvent?.({ type: 'claude_delta', delta: 'chunk-kiro-chat' })
          input.onEvent?.({ type: 'done', stopReason: 'end_turn' })
          return { text: 'Resposta direta do Kiro.', stopReason: 'end_turn' }
        },
        close: async () => {
          state.closes += 1
        },
      }
    }
    let claudeCalls = 0
    const running = await withServer({
      discoverKiro: async () => ({
        status: 'available',
        available: true,
        version: '2.19.0',
        models: [{ id: 'kiro-chat', displayName: 'Kiro Chat' }],
      }),
      createKiroAdapter,
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'default', displayName: 'Padrão', description: '' }],
      }),
      createQuery: scriptedQuery(() => {
        claudeCalls += 1
        return [
          assistantText(`sess-kiro-chat-${claudeCalls}`, 'Resposta do participante Claude.'),
          successResult(`sess-kiro-chat-${claudeCalls}`),
        ]
      }, []),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/kiro').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Responda diretamente no Chat vendo [Image #1].',
          mode: 'chat',
          providerId: 'kiro',
          modelId: 'kiro-chat',
          participants: [{ providerId: 'primary', modelId: 'default', access: 'opinion' }],
          attachments: [{ name: 'captura.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' }],
        },
        () => undefined,
      )

      assert.ok(events.some(event => event.type === 'done'))
      assert.equal(claudeCalls, 1, 'Claude deve aparecer apenas como participante consultado')
      assert.deepEqual(adapters.map(adapter => [adapter.options.model, adapter.options.access, adapter.runs]), [
        ['kiro-chat', 'repo-write', 1],
      ])
      assert.match(adapters[0]?.prompts[0] ?? '', /Responda diretamente no Chat vendo \[Image #1\]\./)
      assert.deepEqual(adapters[0]?.attachments, [[
        { name: 'captura.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' },
      ]])
      assert.equal(events.some(event =>
        event.type === 'message' && event.origin === 'brain' && event.speakerRuntime === 'kiro' && event.model === 'kiro-chat'), true)
      assert.equal(events.some(event =>
        event.type === 'claude_delta' &&
        event.delta === 'chunk-kiro-chat' &&
        event.origin === 'brain' &&
        event.speakerLabel === 'Kiro Chat' &&
        event.speakerRuntime === 'kiro'), true)
      assert.equal(events.some(event => event.type === 'participant_status' && event.runtime === 'kiro'), false)
    } finally {
      await running.close()
    }
    assert.deepEqual(adapters.map(adapter => adapter.closes), [1])
  })

  test('forwards a Kiro Chat write request to the frontend permission interaction', async () => {
    const accesses: string[] = []
    const permissionRequests: KiroPermissionRequest[] = []
    const createKiroAdapter = (options: KiroAdapterOptions): KiroAdapterPort => {
      accesses.push(options.access ?? 'opinion')
      return {
        run: async input => {
          const request: KiroPermissionRequest = {
            request: {
              jsonrpc: '2.0',
              id: 'write-1',
              method: 'session/request_permission',
              params: { sessionId: 'session-1' },
            },
            toolName: 'write',
            operation: 'write',
            details: { path: 'src/login.html', content: '<form />' },
            paths: ['src/login.html'],
          }
          permissionRequests.push(request)
          const permission = await options.onPermissionRequest?.(request)
          assert.equal(permission, 'allow')
          input.onEvent?.({ type: 'claude_delta', delta: 'Arquivos criados.' })
          return { text: 'Arquivos criados.', stopReason: 'end_turn' }
        },
        close: async () => undefined,
      }
    }
    const running = await withServer({
      discoverKiro: async () => ({
        status: 'available',
        available: true,
        version: '2.19.0',
        models: [{ id: 'kiro-writer', displayName: 'Kiro Writer' }],
      }),
      createKiroAdapter,
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'default', displayName: 'Padrão', description: '' }],
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Crie a página de login.',
          mode: 'chat',
          providerId: 'kiro',
          modelId: 'kiro-writer',
        },
        event => event.type === 'interaction' && event.kind === 'permission'
          ? { choice: 'once' }
          : undefined,
      )

      assert.deepEqual(accesses, ['repo-write'])
      assert.equal(permissionRequests.length, 1)
      const permission = events.find(event => event.type === 'interaction' && event.kind === 'permission')
      assert.ok(permission, 'o pedido write do Kiro deve virar interação no stream')
      assert.equal(permission?.toolName, 'write')
      assert.deepEqual(permission?.details, { path: 'src/login.html', content: '<form />' })
      assert.equal(events.some(event => event.type === 'message' && event.origin === 'brain'), true)
      const interactions = events.find(event => event.type === 'interaction_telemetry')
      assert.deepEqual(
        interactions && {
          emitted: interactions.emitted,
          resolved: interactions.resolved,
          expired: interactions.expired,
        },
        { emitted: 1, resolved: 1, expired: 0 },
      )
    } finally {
      await running.close()
    }
  })

  test('does not open a human permission interaction for an allowlisted Kiro write in automatic mode', async () => {
    const permissionDecisions: Array<'allow' | 'deny'> = []
    const createKiroAdapter = (options: KiroAdapterOptions): KiroAdapterPort => ({
      run: async input => {
        if (!options.onPermissionRequest) throw new Error('Kiro Chat sem callback de permissão')
        const decision = await options.onPermissionRequest({
          request: {
            jsonrpc: '2.0',
            id: 'auto-write-1',
            method: 'session/request_permission',
            params: { sessionId: 'session-1' },
          },
          toolName: 'write',
          operation: 'write',
          details: { path: 'src/login.html' },
          paths: ['src/login.html'],
        })
        permissionDecisions.push(decision)
        input.onEvent?.({ type: 'claude_delta', delta: 'Arquivo criado.' })
        return { text: 'Arquivo criado.', stopReason: 'end_turn' }
      },
      close: async () => undefined,
    })
    const running = await withServer({
      discoverKiro: async () => ({
        status: 'available' as const,
        available: true,
        version: '2.19.0',
        models: [{ id: 'kiro-writer', displayName: 'Kiro Writer' }],
      }),
      createKiroAdapter,
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'default', displayName: 'Padrão', description: '' }],
      }),
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        {
          prompt: 'Crie a página de login sem interromper o fluxo.',
          mode: 'chat',
          permissionMode: 'auto',
          providerId: 'kiro',
          modelId: 'kiro-writer',
        },
        event => event.type === 'interaction' && event.kind === 'permission'
          ? { choice: 'deny' }
          : undefined,
      )

      assert.deepEqual(permissionDecisions, ['allow'])
      assert.equal(events.some(event => event.type === 'interaction' && event.kind === 'permission'), false)
      assert.equal(events.some(event => event.type === 'message' && event.origin === 'brain'), true)
    } finally {
      await running.close()
    }
  })

  test('keeps unsupported Kiro repository access rejected in Chat', async () => {
    const running = await withServer({
      discoverKiro: async () => ({
        status: 'available',
        available: true,
        version: '2.19.0',
        models: [{ id: 'kiro-a', displayName: 'Kiro A' }],
      }),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'default', displayName: 'Padrão', description: '' }],
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/kiro').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }

      const withRepoAccess = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Pergunta',
          mode: 'chat',
          providerId: 'primary',
          modelId: 'default',
          participants: [{ providerId: 'kiro', modelId: 'kiro-a', access: 'repo' }],
        }),
      })
      assert.equal(withRepoAccess.status, 400)
      assert.match(await withRepoAccess.text(), /leitura de opinião/i)

      const repoReadInChat = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Pergunta',
          mode: 'chat',
          providerId: 'primary',
          modelId: 'default',
          participants: [{ providerId: 'kiro', modelId: 'kiro-a', access: 'repo-read' }],
        }),
      })
      assert.equal(repoReadInChat.status, 400)
      assert.match(await repoReadInChat.text(), /somente no Consenso/i)
    } finally {
      await running.close()
    }
  })

  test('keeps Chat slash commands on the Claude brain path', async () => {
    const running = await withServer({
      discoverKiro: async () => ({
        status: 'available',
        available: true,
        version: '2.19.0',
        models: [{ id: 'kiro-a', displayName: 'Kiro A' }],
      }),
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [{ value: 'default', displayName: 'Padrão', description: '' }],
      }),
    })
    try {
      const response = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: '/compact',
          mode: 'chat',
          providerId: 'kiro',
          modelId: 'kiro-a',
        }),
      })
      assert.equal(response.status, 400)
      assert.match(await response.text(), /precisam de um cérebro Claude/i)
    } finally {
      await running.close()
    }
  })

  test('gives the second Claude participant the first participant perspective', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [
          { value: 'default', displayName: 'Padrão', description: '' },
          { value: 'sonnet', displayName: 'Sonnet', description: '' },
        ],
      }),
      createQuery: scriptedQuery(
        params => {
          const isConsult = typeof params?.options.systemPrompt === 'string'
          const sessionId = isConsult ? `sess-${String(params?.options.model)}` : 'sess-brain'
          return [
            assistantText(sessionId, isConsult ? `Resposta de ${String(params?.options.model)}` : 'Resposta principal'),
            successResult(sessionId),
          ]
        },
        captured,
      ),
    })
    try {
      await running.get('/api/state')
      await readStream(await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Pergunta da conversa',
          consensus: false,
          providerId: 'primary',
          modelId: 'default',
          participants: [
            { providerId: 'primary', modelId: 'default', label: 'Opinador A', seat: 1 },
            { providerId: 'primary', modelId: 'sonnet', label: 'Opinador B', seat: 2 },
          ],
        }),
      }))

      const consultations = captured.filter(turn => typeof turn.options.systemPrompt === 'string')
      assert.equal(consultations.length, 2)
      const firstPrompt = await capturedPromptText(consultations[0])
      const secondPrompt = await capturedPromptText(consultations[1])
      assert.doesNotMatch(firstPrompt, /PERSPECTIVAS DOS OUTROS AGENTES NESTA CONVERSA:/)
      assert.match(secondPrompt, /PERSPECTIVAS DOS OUTROS AGENTES NESTA CONVERSA:/)
      assert.match(secondPrompt, /Pergunta da conversa\n\nPERSPECTIVAS DOS OUTROS AGENTES NESTA CONVERSA:/)
      assert.match(secondPrompt, /Padrão/)
      assert.match(secondPrompt, /Resposta de default/)
    } finally {
      await running.close()
    }
  })

  test('keeps Claude consultation sessions isolated per participant', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [
          { value: 'default', displayName: 'Padrão', description: '' },
          { value: 'sonnet', displayName: 'Sonnet', description: '' },
        ],
      }),
      createQuery: scriptedQuery(
        params => {
          const isConsult = typeof params?.options.systemPrompt === 'string'
          const sessionId = isConsult
            ? String(params?.options.model) === 'default' ? 'sess-consult-a' : 'sess-consult-b'
            : 'sess-brain'
          return [assistantText(sessionId, 'Resposta'), successResult(sessionId)]
        },
        captured,
      ),
    })
    try {
      await running.get('/api/state')
      const body = {
        prompt: 'Pergunta da conversa',
        consensus: false,
        providerId: 'primary',
        modelId: 'default',
        participants: [
          { providerId: 'primary', modelId: 'default', label: 'Opinador A', seat: 1 },
          { providerId: 'primary', modelId: 'sonnet', label: 'Opinador B', seat: 2 },
        ],
      }
      const firstResponse = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const firstBody = await firstResponse.text()
      assert.equal(firstResponse.status, 200, firstBody)
      const secondResponse = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const secondBody = await secondResponse.text()
      assert.equal(secondResponse.status, 200, secondBody)

      const consultations = captured.filter(turn => typeof turn.options.systemPrompt === 'string')
      assert.deepEqual(consultations.map(turn => turn.options.resume), [
        undefined,
        undefined,
        'sess-consult-a',
        'sess-consult-b',
      ])
      assert.equal(CHAT_CONSULTATION_REPO_POLICY.sessionKey, 'consulta')
      assert.equal(CHAT_CONSULTATION_OPINION_POLICY.sessionKey, 'consulta')
    } finally {
      await running.close()
    }
  })

  test('adds earlier Codex participant perspectives to the next Codex prompt', async () => {
    const prompts: string[] = []
    let threadNumber = 0
    const running = await withServer({
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [
          { id: 'gpt-a', displayName: 'Codex A', isDefault: true, supportedEfforts: [] },
          { id: 'gpt-b', displayName: 'Codex B', isDefault: false, supportedEfforts: [] },
          { id: 'gpt-c', displayName: 'Codex C', isDefault: false, supportedEfforts: [] },
        ],
        startOrResumeThread: async () => `thread-${threadNumber++}`,
        runTurn: async (threadId, prompt) => {
          prompts.push(prompt)
          return codexTurn(`Resposta de ${threadId}`)
        },
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn(''),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }
      const response = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Pergunta do Codex',
          consensus: false,
          providerId: 'codex',
          modelId: 'gpt-a',
          participants: [
            { providerId: 'codex', modelId: 'gpt-b', label: 'Participante A', seat: 1 },
            { providerId: 'codex', modelId: 'gpt-c', label: 'Participante B', seat: 2 },
          ],
        }),
      })
      assert.equal(response.status, 200, await response.text())
      assert.equal(prompts.length, 3)
      assert.doesNotMatch(prompts[1] ?? '', /PERSPECTIVAS DOS OUTROS AGENTES NESTA CONVERSA:/)
      assert.match(prompts[2] ?? '', /PERSPECTIVAS DOS OUTROS AGENTES NESTA CONVERSA:/)
      assert.match(prompts[2] ?? '', /Codex B/)
      assert.match(prompts[2] ?? '', /Resposta de thread-1/)
    } finally {
      await running.close()
    }
  })

  test('Codex participant resumes thread on second turn and isolates across conversations and models', async () => {
    const startedThreads: Array<string | undefined> = []
    const captured: CapturedTurn[] = []
    const running = await withServer({
      createQuery: scriptedQuery(
        () => [assistantText('sess-brain', 'Resposta do Claude'), successResult('sess-brain')],
        captured,
      ),
      createCodex: () => ({
        probe: async () => ({ available: true }),
        listModels: async () => [
          { id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true, supportedEfforts: [] },
          { id: 'gpt-5.6-luna', displayName: 'GPT-5.6-Luna', isDefault: false, supportedEfforts: [] },
        ],
        startOrResumeThread: async (threadId?: string) => {
          startedThreads.push(threadId)
          return threadId ?? `codex-thread-${startedThreads.length}`
        },
        runTurn: async () => codexTurn('Opinião do participante Codex'),
        close: () => undefined,
        startReviewThread: async () => 'thread-revisao',
        startImplementationThread: async () => 'thread-implementacao',
        runImplementationTurn: async () => codexTurn(''),
      }),
    })
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const state = await running.get('/api/codex').then(response => response.json())
        if (state.status !== 'checking') break
        await new Promise(resolve => setImmediate(resolve))
      }

      // Turno 1 na conversa 1: abre thread do participante Codex
      const res1 = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Primeira pergunta',
          consensus: false,
          participants: [{ providerId: 'codex', modelId: 'gpt-5.6-luna', label: 'Consultor Codex' }],
        }),
      })
      await res1.text()
      assert.deepEqual(startedThreads, [undefined])

      // Turno 2 na mesma conversa: retoma a thread do participante Codex
      const res2 = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Segunda pergunta',
          consensus: false,
          participants: [{ providerId: 'codex', modelId: 'gpt-5.6-luna', label: 'Consultor Codex' }],
        }),
      })
      await res2.text()
      assert.deepEqual(startedThreads, [undefined, 'codex-thread-1'])

      // Turno 3 com troca de modelId do participante: abre nova thread
      const res3 = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Terceira pergunta com modelo trocado',
          consensus: false,
          participants: [{ providerId: 'codex', modelId: 'gpt-5.6-sol', label: 'Consultor Codex' }],
        }),
      })
      await res3.text()
      assert.deepEqual(startedThreads, [undefined, 'codex-thread-1', undefined])

      // Nova conversa: não enxerga threads da conversa anterior
      await fetch(`${running.origin}/api/sessions/new`, { method: 'POST' })
      const res4 = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Pergunta em conversa nova',
          consensus: false,
          participants: [{ providerId: 'codex', modelId: 'gpt-5.6-luna', label: 'Consultor Codex' }],
        }),
      })
      await res4.text()
      assert.deepEqual(startedThreads, [undefined, 'codex-thread-1', undefined, undefined])
    } finally {
      await running.close()
    }
  })

  test('Claude participant resumes session across turns without corrupting brain leg', async () => {
    const captured: CapturedTurn[] = []
    const running = await withServer({
      fetchClaudeCatalog: async () => ({
        commands: [],
        models: [
          { value: 'default', displayName: 'Padrão', description: '' },
          { value: 'sonnet', displayName: 'Sonnet', description: '' },
        ],
      }),
      createQuery: scriptedQuery(
        params => {
          const isConsult = typeof params?.options.systemPrompt === 'string'
          const sid = isConsult ? 'sess-consult' : 'sess-brain'
          return [
            assistantText(sid, isConsult ? 'Opinião do consultor' : 'Resposta do cérebro'),
            successResult(sid),
          ]
        },
        captured,
      ),
    })
    try {
      // Turno 1 no chat: cérebro + participante Claude
      const res1 = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Primeira pergunta',
          consensus: false,
          participants: [{ providerId: 'primary', modelId: 'sonnet', label: 'Consultor Claude' }],
        }),
      })
      await res1.text()

      // Deve ter chamado cérebro (sem resume) e participante (sem resume)
      assert.equal(captured.length, 2)
      assert.equal(captured[0]?.options.resume, undefined)
      assert.equal(captured[1]?.options.resume, undefined)

      // Turno 2 no chat na mesma conversa: cérebro deve retomar 'sess-brain' e participante deve retomar 'sess-consult'
      const res2 = await fetch(`${running.origin}/api/turn`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Segunda pergunta',
          consensus: false,
          participants: [{ providerId: 'primary', modelId: 'sonnet', label: 'Consultor Claude' }],
        }),
      })
      await res2.text()

      assert.equal(captured.length, 4)
      assert.equal(captured[2]?.options.resume, 'sess-brain')
      assert.equal(captured[3]?.options.resume, 'sess-consult')
    } finally {
      await running.close()
    }
  })
})

  test('flag ON: ACP_TURN_INCOMPLETE preserva a sessão para diagnóstico com TTL', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-capture-'))
    const captureDir = join(workspace, 'captures')
    const target = join(workspace, 'final.txt')
    const adapters: Array<{ closed: boolean }> = []
    const mediumRuns: string[] = []
    const highRuns: string[] = []
    const previousDir = process.env.ANTIGRAVITY_CAPTURE_DIR
    const previousFlag = process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION
    const previousTtl = process.env.ANTIGRAVITY_CAPTURE_TTL_MS
    process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION = '1'
    process.env.ANTIGRAVITY_CAPTURE_DIR = captureDir
    process.env.ANTIGRAVITY_CAPTURE_TTL_MS = '400'
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [
          { id: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash Medium' },
          { id: 'gemini-3.8-flash-high', displayName: 'Gemini 3.8 Flash High' },
        ],
      }),
      createAntigravityAdapter: options => {
        const model = options.model ?? 'gemini-3.8-flash-medium'
        const adapter: AntigravityAdapterPort & { closed: boolean } = {
          sessionId: 'agy-capture-1',
          childPid: 4242,
          childAlive: true,
          stderrTail: 'agy runtime: checkpoint stalled',
          closed: false,
          run: async input => {
            if (/medium/.test(model)) {
              mediumRuns.push(input.prompt)
              input.onEvent?.({
                type: 'activity',
                toolName: 'Antigravity: tool_call',
                details: JSON.stringify({ update: { kind: 'read', status: 'in_progress', title: 'Running view_file', path: target } }),
                lifecycle: 'started',
              })
              throw new Error('ACP_TURN_INCOMPLETE (ACP_TOOL_STALLED): sem resposta ACP (último update: tool_call).')
            }
            highRuns.push(input.prompt)
            writeFileSync(target, 'PRONTO\n')
            return { text: 'Concluído.', stopReason: 'end_turn', sessionId: 'agy-capture-2' }
          },
          close: async () => {
            adapter.closed = true
          },
        }
        adapters.push(adapter)
        return adapter
      },
    })
    try {
      const events = await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Implemente a alteração no arquivo final.txt.', mode: 'chat', providerId: 'antigravity', modelId: 'gemini-3.8-flash-medium', permissionMode: 'auto' },
        () => undefined,
      )
      // Opt-in capture: NENHUM recovery automático — a sessão preservada não
      // recebe novo prompt (medium roda exatamente 1×, high nunca é acionado)
      assert.equal(mediumRuns.length, 1, 'sem retry automático na sessão capturada')
      assert.equal(highRuns.length, 0, 'sem fallback de modelo no modo captura')
      // terminal diagnóstico explícito, sem provider_failure e sem [x]
      assert.equal(events.some(event => event.type === 'provider_failure'), false)
      assert.equal(events.some(event => event.type === 'done'), true)
      const statuses = events.filter(event => event.type === 'status').map(event => String(event.text))
      assert.equal(statuses.some(text => text.includes('ANTIGRAVITY_INCOMPLETE_CAPTURED') && text.includes('captureId=')), true, statuses.join(' | '))
      const progress = events.filter(event => event.type === 'consensus' && event.phase === 'implementation_progress')
      assert.equal(progress.some(event => event.state === '[x]'), false, 'nunca [x] no modo captura')
      assert.equal(progress.some(event => event.state === '[!]'), false, 'captura não é bloqueio permanente')

      const entries = readdirSync(captureDir).filter(entry => entry.endsWith('.json'))
      assert.equal(entries.length, 1, JSON.stringify(entries))
      const capture = JSON.parse(readFileSync(join(captureDir, entries[0] ?? ''), 'utf8'))
      assert.equal(capture.sessionId, 'agy-capture-1')
      assert.equal(capture.pid, 4242)
      assert.equal(capture.modelId, 'gemini-3.8-flash-medium')
      assert.equal(capture.failureClass, 'ACP_TURN_INCOMPLETE')
      assert.equal(capture.failureSubclass, 'ACP_TOOL_STALLED')
      assert.equal(capture.lastToolStatus, 'in_progress')
      assert.equal(capture.lastToolTitle, 'Running view_file')
      assert.equal(capture.childAlive, true)
      assert.equal(capture.workspace, workspace)
      assert.equal(capture.ttlMs, 400)
      assert.ok(capture.captureId)
      const serialized = JSON.stringify(capture)
      assert.equal(serialized.includes('oauth'), false, 'nenhuma credencial na captura')
      assert.equal('prompt' in capture, false, 'nenhum prompt completo na captura')

      // a sessão quebrada não é fechada antes do TTL (janela do spike)…
      assert.equal(adapters[0]?.closed, false, 'a sessão capturada deve permanecer viva durante o TTL')
      await new Promise(resolve => setTimeout(resolve, 600))
      // …e o TTL sempre a encerra (nada preservado indefinidamente)
      assert.equal(adapters[0]?.closed, true, 'o TTL deve encerrar a sessão capturada')
    } finally {
      if (previousDir === undefined) delete process.env.ANTIGRAVITY_CAPTURE_DIR
      else process.env.ANTIGRAVITY_CAPTURE_DIR = previousDir
      if (previousFlag === undefined) delete process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION
      else process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION = previousFlag
      if (previousTtl === undefined) delete process.env.ANTIGRAVITY_CAPTURE_TTL_MS
      else process.env.ANTIGRAVITY_CAPTURE_TTL_MS = previousTtl
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('shutdown encerra a sessão capturada que ainda está dentro do TTL', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-capture-close-'))
    const captureDir = join(workspace, 'captures')
    const adapters: Array<{ closed: boolean }> = []
    const previousDir = process.env.ANTIGRAVITY_CAPTURE_DIR
    const previousFlag = process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION
    process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION = '1'
    process.env.ANTIGRAVITY_CAPTURE_DIR = captureDir
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash Medium' }],
      }),
      createAntigravityAdapter: () => {
        const adapter: AntigravityAdapterPort & { closed: boolean } = {
          sessionId: 'agy-capture-shutdown',
          childPid: 1717,
          childAlive: true,
          closed: false,
          run: async () => {
            throw new Error('ACP_TURN_INCOMPLETE: sem resposta ACP.')
          },
          close: async () => {
            adapter.closed = true
          },
        }
        adapters.push(adapter)
        return adapter
      },
    })
    try {
      await turnAnsweringInteractions(
        running.origin,
        { prompt: 'Implemente.', mode: 'chat', providerId: 'antigravity', modelId: 'gemini-3.8-flash-medium', permissionMode: 'auto' },
        () => undefined,
      ).catch(() => undefined)
      assert.equal(adapters[0]?.closed, false)
      await running.close()
      assert.equal(adapters[0]?.closed, true, 'o shutdown deve encerrar a captura pendente')
    } finally {
      if (previousDir === undefined) delete process.env.ANTIGRAVITY_CAPTURE_DIR
      else process.env.ANTIGRAVITY_CAPTURE_DIR = previousDir
      if (previousFlag === undefined) delete process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION
      else process.env.ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION = previousFlag
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('autorizacao concedida antes do wait threshold com execucao completed tardia nunca produz AUTHORIZED_NOT_EXECUTED (F)', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'claudebr-antigravity-late-execution-'))
    const target = join(workspace, 'late.txt')
    const running = await withServer({
      cwd: workspace,
      discoverAntigravity: async () => ({
        status: 'available' as const,
        available: true,
        authenticated: true,
        version: 'agy_acp_server_20260818_01_RC01',
        models: [{ id: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash Medium' }],
      }),
      createAntigravityAdapter: () => ({
        // Turno longo real: autoriza, continua executando (wait expired), e so
        // conclui a execucao (e o turno) depois. O gate roda no fim do turno.
        run: async input => {
          input.onEvent?.({
            type: 'permission',
            decision: 'allow',
            operation: 'write',
            toolName: 'edit',
            paths: [target],
            canonicalPaths: [target],
            command: null,
            requestId: 'req-late-1',
            executionStatus: 'pending',
          })
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: wait_expired',
            details: 'WAIT_EXPIRED_RUNTIME_ACTIVE: o runtime continua executando o mesmo request.',
            lifecycle: 'started',
          })
          await new Promise(resolve => setTimeout(resolve, 150))
          input.onEvent?.({
            type: 'activity',
            toolName: 'Antigravity: tool_call_update',
            details: JSON.stringify({ update: { toolCallId: 'tool-late-1', kind: 'edit', status: 'completed', title: 'Editing late.txt', path: target } }),
            lifecycle: 'completed',
          })
          writeFileSync(target, 'LATE_EXECUTION_OK\n')
          return { text: 'Feito.', stopReason: 'end_turn', sessionId: 'agy-late-1' }
        },
        close: async () => undefined,
      }),
    })
    try {
      // Aguarda o discovery do Antigravity carregar o catálogo (evita corrida
      // com o aquecimento assíncrono do servidor).
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const state = await (await fetch(`${running.origin}/api/antigravity`)).json() as { available?: boolean; authenticated?: boolean }
        if (state.available && state.authenticated) break
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      // O catalogo do discovery carrega em background: repetir ate o turno ser
      // aceito (HTTP 200 com stream NDJSON).
      let events: Array<Record<string, unknown>> = []
      for (let attempt = 0; attempt < 30 && events.length === 0; attempt += 1) {
        const response = await fetch(`${running.origin}/api/turn`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt: 'Implemente o arquivo late.txt.', mode: 'chat', providerId: 'antigravity', modelId: 'gemini-3.8-flash-medium', permissionMode: 'auto' }),
        })
        const text = await response.text()
        if (!response.ok || text.trim().length === 0) {
          events.push({ type: 'turn_rejected', status: response.status, body: text.slice(0, 200) })
          await new Promise(resolve => setTimeout(resolve, 100))
          continue
        }
        for (const line of text.split('\n')) {
          if (!line.trim()) continue
          try { events.push(JSON.parse(line)) } catch { /* linhas parciais */ }
        }
      }
      assert.equal(events.some(event => event.type === 'provider_failure'), false, JSON.stringify(events.map(event => event.type)))
      const texts = events.filter(event => event.type === 'consensus').map(event => String(event.message ?? ''))
      assert.equal(texts.some(text => text.includes('AUTHORIZED_NOT_EXECUTED')), false, texts.join(' | '))
      const progress = events.filter(event => event.type === 'consensus' && event.phase === 'implementation_progress')
      assert.equal(progress.at(-1)?.state, '[x]', 'EVENTS: ' + JSON.stringify(events.map(event => [event.type, event.phase ?? '', event.state ?? '', String(event.message ?? event.text ?? '').slice(0, 80)])))
      assert.equal(readFileSync(target, 'utf8'), 'LATE_EXECUTION_OK\n')
      assert.equal(events.some(event => event.type === 'done'), true)
    } finally {
      await running.close()
      rmSync(workspace, { recursive: true, force: true })
    }
  })

