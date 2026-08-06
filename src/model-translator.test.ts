import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  DEFAULT_TRANSLATION_MODEL,
  ModelTranslator,
  translationModel,
} from './model-translator.js'
import { PersistentTranslationCache, RemoteTranslationCache } from './translation-cache.js'

describe('translation model selection', () => {
  test('accepts model aliases supplied by the Claude Code catalog', () => {
    assert.equal(DEFAULT_TRANSLATION_MODEL, 'default')
    assert.equal(translationModel('omniroute-cheap-translator'), 'omniroute-cheap-translator')
    assert.equal(translationModel(' provider/model '), 'provider/model')
    assert.equal(translationModel(''), undefined)
    assert.equal(translationModel('invalid\nmodel'), undefined)
  })
})

describe('ModelTranslator', () => {
  test('uses the selected model and restores protected technical text', async () => {
    const translator = new ModelTranslator('/project', 'translator-fast', true, async request => {
      assert.equal(request.cwd, '/project')
      assert.equal(request.model, 'translator-fast')
      assert.match(request.systemPrompt, /deterministic technical translator/)
      assert.match(request.prompt, /Brazilian Portuguese.*English/s)
      assert.match(request.prompt, /rode ZXQPH0QXZ agora/)
      return 'run ZXQPH0QXZ now'
    })

    assert.equal(
      await translator.translate('rode `npm test` agora', 'pt', 'en'),
      'run `npm test` now',
    )
  })

  test('caches successful translations', async () => {
    let calls = 0
    const translator = new ModelTranslator('/project', 'translator-cheap', true, async () => {
      calls += 1
      return 'traduzido'
    })

    assert.equal(await translator.translate('translated', 'en', 'pt'), 'traduzido')
    assert.equal(await translator.translate('translated', 'en', 'pt'), 'traduzido')
    assert.equal(calls, 1)
  })

  test('does not call the model when a history translation is absent from cache', async () => {
    let calls = 0
    const translator = new ModelTranslator('/project', 'translator-history', true, async () => {
      calls += 1
      return 'traduzido'
    })

    assert.equal(await translator.translationFromCache('old text', 'auto', 'pt'), undefined)
    assert.equal(calls, 0)
  })

  test('remembers the Portuguese prompt under the English transcript text', async () => {
    let calls = 0
    const translator = new ModelTranslator('/project', 'translator-prompt', true, async () => {
      calls += 1
      return 'unused'
    })

    await translator.rememberTranslation('fix the tests', 'auto', 'pt', 'corrija os testes')
    assert.equal(
      await translator.translationFromCache('fix the tests', 'auto', 'pt'),
      'corrija os testes',
    )
    assert.equal(calls, 0)
  })

  test('reuses translations after the persistent cache is reopened', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claudebr-cache-'))
    const path = join(directory, 'translations.sqlite')
    let calls = 0
    const runner = async () => {
      calls += 1
      return 'persistido'
    }

    try {
      const firstCache = new PersistentTranslationCache(path)
      const first = new ModelTranslator(
        '/project',
        'translator-persistent',
        true,
        runner,
        firstCache,
      )
      assert.equal(await first.translate('persistent', 'en', 'pt'), 'persistido')
      firstCache.close()

      const secondCache = new PersistentTranslationCache(path)
      const second = new ModelTranslator(
        '/project',
        'translator-persistent',
        true,
        runner,
        secondCache,
      )
      assert.equal(await second.translate('persistent', 'en', 'pt'), 'persistido')
      secondCache.close()
      assert.equal(calls, 1)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test('reads a version 1 cache entry and migrates it without calling the model', async () => {
    let calls = 0
    const entries = new Map<string, string>([
      ['1\0translator-migration\0auto\0pt\0Existing response', 'Resposta existente'],
    ])
    const translator = new ModelTranslator(
      '/project',
      'translator-migration',
      true,
      async () => {
        calls += 1
        return 'unused'
      },
      {
        get: key => entries.get(key),
        set: (key, value) => {
          entries.set(key, value)
        },
      },
    )

    assert.equal(
      await translator.translationFromCache('Existing response', 'auto', 'pt'),
      'Resposta existente',
    )
    assert.equal(calls, 0)
    assert.equal(
      entries.get(JSON.stringify([2, 'translator-migration', 'auto', 'pt', 'Existing response'])),
      'Resposta existente',
    )
  })

  test('continues translating when the persistent cache is unavailable', async () => {
    const translator = new ModelTranslator(
      '/project',
      'translator-cache-failure',
      true,
      async () => 'traduzido',
      {
        get: () => {
          throw new Error('database is locked')
        },
        set: () => {
          throw new Error('disk is full')
        },
      },
    )

    assert.equal(await translator.translate('translated', 'en', 'pt'), 'traduzido')
  })

  test('does not spend translation tokens when the required remote cache is down', async () => {
    let calls = 0
    const cache = new RemoteTranslationCache('http://127.0.0.1:4318', async () => {
      throw new Error('connection refused')
    })
    const translator = new ModelTranslator(
      '/project',
      'translator-required-cache',
      true,
      async () => {
        calls += 1
        return 'traduzido'
      },
      cache,
    )

    await assert.rejects(
      translator.translate('translated', 'en', 'pt'),
      /cache de tradução obrigatório.*connection refused/,
    )
    assert.equal(calls, 0)
  })

  test('does not cache a fallback after a model failure', async () => {
    let calls = 0
    const failures: string[] = []
    const translator = new ModelTranslator('/project', 'translator-fallback', true, async () => {
      calls += 1
      throw new Error('router unavailable')
    })
    translator.setFailureHandler(failure => failures.push(failure.message))

    assert.equal(await translator.translate('original', 'en', 'pt'), 'original')
    assert.equal(await translator.translate('original', 'en', 'pt'), 'original')
    assert.equal(calls, 2)
    assert.deepEqual(failures, ['router unavailable', 'router unavailable'])
  })

  test('serializes concurrent requests sent to the router', async () => {
    let active = 0
    let maximumActive = 0
    const translator = new ModelTranslator('/project', 'translator-queued', true, async request => {
      active += 1
      maximumActive = Math.max(maximumActive, active)
      await new Promise(resolve => setTimeout(resolve, 5))
      active -= 1
      return request.prompt.includes('one') ? 'um' : 'dois'
    })

    assert.deepEqual(
      await Promise.all([
        translator.translate('one', 'en', 'pt'),
        translator.translate('two', 'en', 'pt'),
      ]),
      ['um', 'dois'],
    )
    assert.equal(maximumActive, 1)
  })
})
