import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  DEFAULT_TRANSLATION_MODEL,
  ModelTranslator,
  translationModel,
} from './model-translator.js'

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
