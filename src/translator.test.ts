import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  PORTUGUESE_RESPONSE_INSTRUCTIONS,
  Translator,
  protectTechnicalText,
  restoreTechnicalText,
  splitForTranslation,
  utf8ByteLength,
  translateUserInput,
} from './translator.js'

describe('one-way translation flow', () => {
  test('keeps prompt intact without translation when translate flag is omitted or false', async () => {
    const calls: string[] = []
    const translator = {
      translate: async (input: string) => {
        calls.push(input)
        return `EN:${input}`
      },
    }

    assert.equal(await translateUserInput(translator, 'corrija os testes'), 'corrija os testes')
    assert.equal(await translateUserInput(translator, 'corrija os testes', false), 'corrija os testes')
    assert.equal(await translateUserInput(translator, '/review este arquivo', false), '/review este arquivo')
    assert.equal(await translateUserInput(translator, '/compact', false), '/compact')
    assert.deepEqual(calls, [])
  })

  test('translates regular prompts and only the arguments of slash commands when translate is true', async () => {
    const calls: string[] = []
    const translator = {
      translate: async (input: string) => {
        calls.push(input)
        return `EN:${input}`
      },
    }

    assert.equal(await translateUserInput(translator, 'corrija os testes', true), 'EN:corrija os testes')
    assert.equal(await translateUserInput(translator, '/review este arquivo', true), '/review EN:este arquivo')
    assert.equal(await translateUserInput(translator, '/compact', true), '/compact')
    assert.deepEqual(calls, ['corrija os testes', 'este arquivo'])
  })

  test('requires every user-facing answer and interaction in Brazilian Portuguese', () => {
    assert.match(PORTUGUESE_RESPONSE_INSTRUCTIONS, /Always respond.*Brazilian Portuguese/)
    assert.match(PORTUGUESE_RESPONSE_INSTRUCTIONS, /question, option label, permission description/)
    assert.match(PORTUGUESE_RESPONSE_INSTRUCTIONS, /Never switch to English/)
  })
})

describe('technical text protection', () => {
  test('preserves code, paths, flags, URLs and identifiers', () => {
    const source =
      'rode `npm test` em src/fooBar.ts com --watch, mcp__shell__read_file e feature-dev:code-reviewer'
    const protectedText = protectTechnicalText(source)
    assert.equal(restoreTechnicalText(protectedText.text, protectedText.values), source)
    for (const value of [
      '`npm test`',
      'src/fooBar.ts',
      '--watch',
      'mcp__shell__read_file',
      'feature-dev:code-reviewer',
    ]) {
      assert.ok(protectedText.values.includes(value))
    }
  })

  test('preserves Markdown prefixes so headings remain valid', () => {
    const source = '### Skills\n- First item\n> Important'
    const protectedText = protectTechnicalText(source)
    assert.equal(restoreTechnicalText(protectedText.text, protectedText.values), source)
    assert.ok(protectedText.values.includes('### '))
    assert.ok(protectedText.values.includes('- '))
    assert.ok(protectedText.values.includes('> '))
  })

  test('restores markers even if the translator changes casing or spacing', () => {
    assert.equal(restoreTechnicalText('zxqph 0 qxz', ['keepMe']), 'keepMe')
  })
})

describe('translation chunking', () => {
  test('does not lose text', () => {
    const source = `${'a'.repeat(2500)}\n\n${'b'.repeat(2500)}`
    assert.equal(splitForTranslation(source).join(''), source)
  })

  test('limits chunks by UTF-8 bytes without splitting surrogate pairs', () => {
    const source = `${'ação 🚀 '.repeat(1_500)}fim`
    const chunks = splitForTranslation(source, 200)
    assert.equal(chunks.join(''), source)
    assert.ok(chunks.length > 1)
    assert.ok(chunks.every(chunk => utf8ByteLength(chunk) <= 200))
    assert.ok(chunks.every(chunk => !chunk.includes('\uFFFD')))
  })

  test('rejects a limit too small for one Unicode code point', () => {
    assert.throws(() => splitForTranslation('🚀', 3), /at least 4 bytes/)
  })
})

describe('Translator', () => {
  test('translates and restores protected values', async () => {
    const fakeFetch = (async (
      _url: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ) => {
      assert.equal(_url, 'https://translate.googleapis.com/translate_a/single')
      assert.equal(init?.method, 'POST')
      const body = init?.body as URLSearchParams
      assert.equal(body.get('q'), 'rode ZXQPH0QXZ agora')
      return new Response(JSON.stringify([[['run ZXQPH0QXZ now']]]))
    }) as unknown as typeof fetch
    const translator = new Translator(fakeFetch)
    assert.equal(
      await translator.translate('rode `bun test` agora', 'pt', 'en'),
      'run `bun test` now',
    )
  })

  test('falls back to the original text on network errors', async () => {
    let attempts = 0
    const fakeFetch = (async () => {
      attempts += 1
      throw new Error('offline')
    }) as unknown as typeof fetch
    const translator = new Translator(fakeFetch, true, async () => {})
    assert.equal(await translator.translate('olá', 'pt', 'en'), 'olá')
    assert.equal(attempts, 3)
  })

  test('retries a temporary translation failure', async () => {
    let attempts = 0
    const fakeFetch = (async () => {
      attempts += 1
      if (attempts < 3) throw new Error('temporary failure')
      return new Response(JSON.stringify([[['translated']]]))
    }) as unknown as typeof fetch
    const translator = new Translator(fakeFetch, true, async () => {})
    assert.equal(await translator.translate('original', 'en', 'pt'), 'translated')
    assert.equal(attempts, 3)
  })

  test('respects Retry-After and opens a circuit after HTTP 429', async () => {
    let attempts = 0
    const failures: Array<{ status?: number; retryAfterMs?: number }> = []
    const fakeFetch = (async () => {
      attempts += 1
      return new Response('rate limited', {
        status: 429,
        headers: { 'retry-after': '120' },
      })
    }) as unknown as typeof fetch
    const translator = new Translator(fakeFetch, true, async () => {
      throw new Error('must not wait for a long Retry-After inline')
    })
    translator.setFailureHandler(failure => failures.push(failure))

    assert.equal(await translator.translate('first', 'en', 'pt'), 'first')
    assert.equal(await translator.translate('second', 'en', 'pt'), 'second')
    assert.equal(attempts, 1)
    assert.equal(failures.length, 2)
    assert.equal(failures[0]?.status, 429)
    assert.ok((failures[0]?.retryAfterMs ?? 0) >= 120_000)
  })

  test('serializes concurrent translation requests', async () => {
    let active = 0
    let maximumActive = 0
    const fakeFetch = (async (
      _url: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ) => {
      active += 1
      maximumActive = Math.max(maximumActive, active)
      await new Promise(resolve => setTimeout(resolve, 5))
      active -= 1
      const source = (init?.body as URLSearchParams).get('q') ?? ''
      return new Response(JSON.stringify([[[source.toUpperCase()]]]))
    }) as unknown as typeof fetch
    const translator = new Translator(fakeFetch)

    assert.deepEqual(
      await Promise.all([
        translator.translate('one', 'en', 'pt'),
        translator.translate('two', 'en', 'pt'),
        translator.translate('three', 'en', 'pt'),
      ]),
      ['ONE', 'TWO', 'THREE'],
    )
    assert.equal(maximumActive, 1)
  })

  test('disabled translation is an identity operation', async () => {
    const translator = new Translator(fetch, false)
    assert.equal(await translator.translate('olá', 'pt', 'en'), 'olá')
  })
})
