import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { PermissionUpdate, SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import { MemoryTranslationCache } from './translation-cache.js'
import {
  askUserQuestionPermissionHook,
  cancelledQuestionResult,
  editPreview,
  parseAttachments,
  permissionPresentation,
  permissionRules,
  promptWithAttachments,
  readPersistedSessionHistory,
  sessionHistoryBlocks,
  sessionMessageText,
  visibleResultFallback,
  webPermissionMode,
  writePersistedSessionHistory,
} from './web-server.js'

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
  test('persists the rendered translated history independently from browser storage', async () => {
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
