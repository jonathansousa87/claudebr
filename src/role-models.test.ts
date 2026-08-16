import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  buildProviderModelCatalog,
  parseLocalModels,
  resolveProviderModelSelection,
  serializeLocalModels,
  validateLocalModelInput,
  type ProviderModelCatalog,
} from './role-models.js'
import { defaultClaudeProviderProfiles } from './provider-profiles.js'

const profiles = defaultClaudeProviderProfiles('/users/example')

const readyStatuses = {
  primary: { id: 'primary', ready: true },
  implementer: { id: 'implementer', ready: true },
} as const

function catalog(overrides: Partial<Parameters<typeof buildProviderModelCatalog>[0]> = {}) {
  return buildProviderModelCatalog({
    profiles,
    statuses: readyStatuses,
    primaryModels: [
      { value: 'default', displayName: 'Padrão', description: '', resolvedModel: 'claude-opus-5' },
      { value: 'sonnet', displayName: 'Sonnet', description: '', resolvedModel: 'claude-sonnet-5' },
    ],
    implementerModels: [
      { value: 'default', displayName: 'Padrão', description: '', resolvedModel: 'claude-opus-5' },
      { value: 'haiku', displayName: 'Haiku', description: '' },
    ],
    localModels: [{ id: 'deepseek', label: 'DeepSeek Flash V4' }],
    ...overrides,
  })
}

function group(built: ProviderModelCatalog, providerId: 'primary' | 'implementer') {
  const found = built.groups.find(entry => entry.providerId === providerId)
  assert.ok(found, `grupo ${providerId} ausente`)
  return found
}

describe('provider model catalog', () => {
  test('combines catalogs without losing the provider of each model', () => {
    const built = catalog()

    assert.deepEqual(
      group(built, 'primary').options.map(option => `${option.providerId}/${option.modelId}`),
      ['primary/default', 'primary/sonnet'],
    )
    assert.deepEqual(
      group(built, 'implementer').options.map(option => `${option.providerId}/${option.modelId}`),
      ['implementer/deepseek', 'implementer/haiku'],
    )
  })

  test('deduplicates only inside the same provider and keeps the local label', () => {
    const built = catalog({
      primaryModels: [{ value: 'haiku', displayName: 'Haiku da assinatura', description: '' }],
      implementerModels: [{ value: 'haiku', displayName: 'Haiku do gateway', description: '' }],
      localModels: [{ id: 'haiku', label: 'Haiku barato' }],
    })

    assert.equal(group(built, 'primary').options.length, 1)
    assert.equal(group(built, 'primary').options[0]?.label, 'Haiku da assinatura')
    const gateway = group(built, 'implementer').options
    assert.equal(gateway.length, 1)
    assert.equal(gateway[0]?.label, 'Haiku barato')
    assert.equal(gateway[0]?.source, 'local')
  })

  test('accepts several local models and lists them before the SDK rows', () => {
    const built = catalog({
      localModels: [
        { id: 'deepseek', label: 'DeepSeek Flash V4' },
        { id: 'minimax', label: 'MiniMax' },
      ],
    })

    assert.deepEqual(
      group(built, 'implementer').options.map(option => option.modelId),
      ['deepseek', 'minimax', 'haiku'],
    )
  })

  test('never offers Default in the gateway group', () => {
    const built = catalog()

    assert.equal(
      group(built, 'implementer').options.some(option => option.modelId === 'default'),
      false,
    )
    assert.equal(
      group(built, 'primary').options.some(option => option.modelId === 'default'),
      true,
    )
  })

  test('keeps an unready profile visible with its failure category', () => {
    const built = catalog({
      statuses: {
        primary: { id: 'primary', ready: true },
        implementer: { id: 'implementer', ready: false, issue: 'missing-config' },
      },
      implementerModels: undefined,
      localModels: [],
    })

    assert.equal(group(built, 'implementer').ready, false)
    assert.equal(group(built, 'implementer').issue, 'missing-config')
  })

  test('reports an invalid models file without breaking the profile', () => {
    const built = catalog({ localModels: [], localModelsIssue: 'invalid-models-file' })

    assert.equal(group(built, 'implementer').ready, true)
    assert.equal(group(built, 'implementer').issue, 'invalid-models-file')
    assert.equal(group(built, 'implementer').options.length, 1)
  })

  test('never exposes tokens, endpoints or settings content', () => {
    const built = catalog({
      localModels: [{ id: 'deepseek', label: 'DeepSeek Flash V4' }],
    })
    const serialized = JSON.stringify(built)

    for (const secret of ['ANTHROPIC_AUTH_TOKEN', 'settings.json', 'http://', 'https://']) {
      assert.equal(serialized.includes(secret), false, `vazou ${secret}`)
    }
  })
})

describe('provider model selection', () => {
  test('resolves a known composite identity', () => {
    const selected = resolveProviderModelSelection(catalog(), {
      providerId: 'implementer',
      modelId: 'deepseek',
    })

    assert.equal(selected.providerId, 'implementer')
    assert.equal(selected.modelId, 'deepseek')
    assert.equal(selected.source, 'local')
  })

  test('rejects an unknown providerId or modelId', () => {
    const built = catalog()

    assert.throws(
      () => resolveProviderModelSelection(built, { providerId: 'ollama', modelId: 'deepseek' }),
      /Provedor desconhecido/,
    )
    assert.throws(
      () => resolveProviderModelSelection(built, { providerId: 'implementer', modelId: 'sonnet' }),
      /Modelo desconhecido/,
    )
    assert.throws(
      () => resolveProviderModelSelection(built, { providerId: 'implementer', modelId: '' }),
      /Modelo desconhecido/,
    )
  })

  test('never falls back to Default when a gateway model was selected', () => {
    const selected = resolveProviderModelSelection(catalog(), {
      providerId: 'implementer',
      modelId: 'deepseek',
    })

    assert.equal(selected.modelId, 'deepseek')
    assert.notEqual(selected.modelId, 'default')
  })
})

describe('local model registry', () => {
  test('parses a valid file', () => {
    const parsed = parseLocalModels('[{"id":"deepseek","label":"DeepSeek Flash V4"}]')

    assert.deepEqual(parsed.entries, [{ id: 'deepseek', label: 'DeepSeek Flash V4' }])
    assert.equal(parsed.issue, undefined)
  })

  test('rejects malformed, oversized and duplicated content without throwing', () => {
    const duplicated = '[{"id":"a","label":"A"},{"id":"a","label":"B"}]'
    const empty = '[{"id":"","label":"A"}]'
    const tooMany = JSON.stringify(
      Array.from({ length: 33 }, (_value, index) => ({ id: `m${index}`, label: `M${index}` })),
    )
    const longLabel = JSON.stringify([{ id: 'a', label: 'x'.repeat(81) }])
    const badId = JSON.stringify([{ id: 'has space', label: 'A' }])

    for (const text of ['{', 'null', '{"id":"a"}', duplicated, empty, tooMany, longLabel, badId]) {
      const parsed = parseLocalModels(text)
      assert.deepEqual(parsed.entries, [], `deveria recusar: ${text.slice(0, 24)}`)
      assert.equal(parsed.issue, 'invalid-models-file')
    }
  })

  test('rejects an entry that carries a secret-looking field', () => {
    const parsed = parseLocalModels(
      '[{"id":"deepseek","label":"DeepSeek","authToken":"segredo-sentinela"}]',
    )

    assert.deepEqual(parsed.entries, [])
    assert.equal(parsed.issue, 'invalid-models-file')
    assert.equal(JSON.stringify(parsed).includes('segredo-sentinela'), false)
  })

  test('rejects a file larger than the allowed size', () => {
    const parsed = parseLocalModels('x'.repeat(64 * 1024 + 1))

    assert.equal(parsed.issue, 'invalid-models-file')
  })

  test('validates browser input and never accepts a path', () => {
    assert.deepEqual(validateLocalModelInput([{ id: 'deepseek', label: 'DeepSeek' }]), [
      { id: 'deepseek', label: 'DeepSeek' },
    ])
    assert.throws(() => validateLocalModelInput('nope'), /lista/)
    assert.throws(() => validateLocalModelInput([{ id: 'a b', label: 'A' }]), /identificador/i)
    assert.throws(() => validateLocalModelInput([{ id: 'a', label: '' }]), /rótulo/i)
    assert.throws(
      () => validateLocalModelInput([{ id: 'a', label: 'A', path: '/etc/passwd' }]),
      /campo não permitido/i,
    )
  })

  test('serializes to a stable file shape that round-trips', () => {
    const entries = [{ id: 'deepseek', label: 'DeepSeek Flash V4' }]

    assert.deepEqual(parseLocalModels(serializeLocalModels(entries)).entries, entries)
  })
})
