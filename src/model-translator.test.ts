import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  DEFAULT_TRANSLATION_MODEL,
  ModelTranslator,
  TRANSLATION_MODELS,
  translationModel,
} from './model-translator.js'

describe('translation model catalog', () => {
  test('accepts only the translation models exposed by the interface', () => {
    assert.deepEqual(
      TRANSLATION_MODELS.map(model => model.value),
      ['gpt-5.6-luna', 'minimax-m2.1', 'minimax-m2.5'],
    )
    assert.equal(DEFAULT_TRANSLATION_MODEL, 'minimax-m2.1')
    assert.equal(translationModel('gpt-5.6-luna'), 'gpt-5.6-luna')
    assert.equal(translationModel('minimax-m2.5'), 'minimax-m2.5')
    assert.equal(translationModel('claude-opus-4-1'), undefined)
  })
})

describe('ModelTranslator', () => {
  test('uses the selected model and restores protected technical text', async () => {
    const translator = new ModelTranslator('/project', 'gpt-5.6-luna', true, async request => {
      assert.equal(request.cwd, '/project')
      assert.equal(request.model, 'gpt-5.6-luna')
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
    const translator = new ModelTranslator('/project', 'minimax-m2.1', true, async () => {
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
    const translator = new ModelTranslator('/project', 'minimax-m2.5', true, async () => {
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
    const translator = new ModelTranslator('/project', 'minimax-m2.1', true, async request => {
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
