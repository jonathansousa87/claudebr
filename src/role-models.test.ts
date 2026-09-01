import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  buildImplementerChoices,
  buildProviderModelCatalog,
  chosenImplementer,
  chosenImplementerEffort,
  implementerChoices,
  listModelsForRole,
  parseLocalModels,
  publishPrimaryModels,
  readLocalModels,
  resolveRoleSelection,
  resolveProviderModelSelection,
  ROLE_MATRIX,
  serializeLocalModels,
  validateLocalModelInput,
  RoleSelectionError,
  type RoleId,
  type RoleRuntime,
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
  test('publishes late SDK models without waiting for another provider refresh', () => {
    const initial = catalog({ primaryModels: [] })
    const published = publishPrimaryModels(initial, [
      { value: 'sonnet', displayName: 'Sonnet', description: '' },
      { value: 'opus', displayName: 'Opus', description: '' },
    ])

    assert.deepEqual(
      group(published, 'primary').options.map(option => option.modelId),
      ['sonnet', 'opus'],
    )
    assert.deepEqual(
      group(published, 'implementer').options.map(option => option.modelId),
      ['deepseek'],
    )
  })

  test('combines catalogs without losing the provider of each model', () => {
    const built = catalog()

    assert.deepEqual(
      group(built, 'primary').options.map(option => `${option.providerId}/${option.modelId}`),
      ['primary/default', 'primary/sonnet'],
    )
    assert.deepEqual(
      group(built, 'implementer').options.map(option => `${option.providerId}/${option.modelId}`),
      ['implementer/deepseek'],
    )
  })

  test('deduplicates only inside the same provider and keeps the local label', () => {
    const built = catalog({
      primaryModels: [{ value: 'haiku', displayName: 'Haiku da assinatura', description: '' }],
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
      ['deepseek', 'minimax'],
    )
  })

  test('publishes only the explicit local registry inside the OmniRoute group', () => {
    const built = catalog()

    assert.deepEqual(
      group(built, 'implementer').options.map(option => option.modelId),
      ['deepseek'],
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
      localModels: [],
    })

    assert.equal(group(built, 'implementer').ready, false)
    assert.equal(group(built, 'implementer').issue, 'missing-config')
  })

  test('reports an invalid models file without breaking the profile', () => {
    const built = catalog({ localModels: [], localModelsIssue: 'invalid-models-file' })

    assert.equal(group(built, 'implementer').ready, true)
    assert.equal(group(built, 'implementer').issue, 'invalid-models-file')
    assert.equal(group(built, 'implementer').options.length, 0)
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

  test('adds a Kiro group only from the discovered CLI model list', () => {
    const built = catalog({
      kiro: {
        ready: true,
        models: [
          { id: 'claude-haiku-4.5', displayName: 'Claude Haiku 4.5' },
          { id: 'gpt-5.6-luna', displayName: 'GPT-5.6 Luna', supportedEfforts: ['low', 'high'] },
        ],
      },
    })
    const kiro = built.groups.find(entry => entry.providerId === 'kiro')

    assert.deepEqual(kiro, {
      providerId: 'kiro',
      providerLabel: 'Kiro',
      role: 'kiro',
      roles: ['brain', 'participant', 'implementer', 'reviewer'],
      ready: true,
      options: [
        {
          providerId: 'kiro',
          modelId: 'claude-haiku-4.5',
          label: 'Claude Haiku 4.5',
          source: 'kiro',
        },
        {
          providerId: 'kiro',
          modelId: 'gpt-5.6-luna',
          label: 'GPT-5.6 Luna',
          source: 'kiro',
          supportedEfforts: ['low', 'high'],
        },
      ],
    })
  })

  test('keeps Kiro visible as unavailable when model discovery fails', () => {
    const built = catalog({
      kiro: { ready: false, models: [], issue: 'kiro-models-unavailable' },
    })
    const kiro = built.groups.find(entry => entry.providerId === 'kiro')

    assert.equal(kiro?.ready, false)
    assert.equal(kiro?.issue, 'kiro-models-unavailable')
    assert.deepEqual(kiro?.options, [])
  })

  test('publishes every Antigravity model id regardless of its vendor name', () => {
    const built = catalog({
      antigravity: {
        ready: true,
        models: [
          { id: 'claude-runtime-model', displayName: 'Claude Runtime Model' },
          { id: 'gpt-oss-runtime-model', displayName: 'GPT-OSS Runtime Model' },
        ],
      },
    })
    const antigravity = built.groups.find(entry => entry.providerId === 'antigravity')

    assert.deepEqual(
      antigravity?.options.map(option => ({
        providerId: option.providerId,
        modelId: option.modelId,
        label: option.label,
      })),
      [
        { providerId: 'antigravity', modelId: 'claude-runtime-model', label: 'Claude Runtime Model' },
        { providerId: 'antigravity', modelId: 'gpt-oss-runtime-model', label: 'GPT-OSS Runtime Model' },
      ],
    )

    for (const role of ['brain', 'participant', 'implementer', 'reviewer'] as const) {
      assert.deepEqual(
        listModelsForRole(role, { catalog: built, codexModels: [] })
          .filter(option => option.providerId === 'antigravity')
          .map(option => option.modelId),
        ['claude-runtime-model', 'gpt-oss-runtime-model'],
        role,
      )
    }
  })

  test('publishes Claude Code models for the CLI implementer/reviewer roles', () => {
    const built = catalog({
      claudeCode: {
        ready: true,
        models: [{ id: 'haiku', displayName: 'Haiku', supportedEfforts: ['low', 'medium'] }],
      },
    })
    const claudeCode = built.groups.find(entry => entry.providerId === 'claude-code')

    assert.deepEqual(claudeCode, {
      providerId: 'claude-code',
      providerLabel: 'Claude Code',
      role: 'claude-code',
      roles: ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'],
      ready: true,
      options: [{
        providerId: 'claude-code',
        modelId: 'haiku',
        label: 'Haiku',
        source: 'claude-code',
        supportedEfforts: ['low', 'medium'],
      }],
    })
    assert.deepEqual(
      listModelsForRole('brain', { catalog: built, codexModels: [] })
        .filter(option => option.providerId === 'claude-code')
        .map(option => option.modelId),
      ['haiku'],
    )
    assert.deepEqual(
      listModelsForRole('implementer', { catalog: built, codexModels: [] })
        .filter(option => option.providerId === 'claude-code')
        .map(option => option.modelId),
      ['haiku'],
    )
    assert.deepEqual(
      listModelsForRole('reviewer', { catalog: built, codexModels: [] })
        .filter(option => option.providerId === 'claude-code')
        .map(option => option.modelId),
      ['haiku'],
    )
    assert.deepEqual(
      buildImplementerChoices({ catalog: built, codexModels: [] })
        .map(choice => choice.runtime === 'claude'
          ? { runtime: choice.runtime, providerId: choice.providerId, modelId: choice.modelId }
          : undefined)
        .filter(choice => choice?.providerId === 'claude-code'),
      [{ runtime: 'claude', providerId: 'claude-code', modelId: 'haiku' }],
    )
  })

  test('publishes Codex in the provider catalog for every supported role', () => {
    const built = catalog({
      codex: {
        ready: true,
        models: [{
          id: 'gpt-5.6-luna',
          displayName: 'GPT-5.6 Luna',
          isDefault: true,
          supportedEfforts: ['low', 'medium'],
        }],
      },
    })
    const codex = built.groups.find(entry => entry.providerId === 'codex')

    assert.deepEqual(codex, {
      providerId: 'codex',
      providerLabel: 'Codex',
      role: 'codex',
      roles: ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'],
      ready: true,
      options: [{
        providerId: 'codex',
        modelId: 'gpt-5.6-luna',
        label: 'GPT-5.6 Luna',
        source: 'codex',
        isDefault: true,
        supportedEfforts: ['low', 'medium'],
      }],
    })

    for (const role of ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'] as const) {
      assert.deepEqual(
        listModelsForRole(role, {
          catalog: built,
          // An old caller must not duplicate the authoritative catalog group.
          codexModels: [{ id: 'gpt-5.6-luna', displayName: 'duplicado' }],
        }).filter(option => option.providerId === 'codex').map(option => option.modelId),
        ['gpt-5.6-luna'],
        role,
      )
    }
  })

  test('keeps Codex visible as unavailable while discovery is checking or fails', () => {
    const checking = catalog({
      codex: { ready: false, models: [], issue: 'codex-checking' },
    })
    const unavailable = catalog({
      codex: { ready: false, models: [], issue: 'codex-unavailable' },
    })

    assert.deepEqual(checking.groups.find(entry => entry.providerId === 'codex'), {
      providerId: 'codex',
      providerLabel: 'Codex',
      role: 'codex',
      roles: ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'],
      ready: false,
      issue: 'codex-checking',
      options: [],
    })
    assert.equal(unavailable.groups.find(entry => entry.providerId === 'codex')?.issue, 'codex-unavailable')
  })
})

describe('role-aware model catalog', () => {
  const roleCatalog = () => catalog({
    kiro: {
      ready: true,
      models: [{ id: 'kiro-a', displayName: 'Kiro A' }],
    },
    antigravity: {
      ready: true,
      models: [{ id: 'agy-a', displayName: 'Antigravity A' }],
    },
  })
  const codexModels = [{ id: 'codex-a', displayName: 'Codex A', supportedEfforts: ['low', 'medium'] }]

  test('keeps the enabled role matrix explicit for every runtime', () => {
    const roles: RoleId[] = ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer']
    const runtimes: RoleRuntime[] = ['claude', 'codex', 'kiro', 'antigravity']

    for (const runtime of runtimes) {
      for (const role of roles) {
        assert.equal(typeof ROLE_MATRIX[runtime][role], 'boolean', `${runtime}/${role}`)
      }
    }
    assert.deepEqual(ROLE_MATRIX, {
      claude: { brain: true, participant: true, 'brain-fallback': true, implementer: true, reviewer: true },
      codex: { brain: true, participant: true, 'brain-fallback': true, implementer: true, reviewer: true },
      kiro: { brain: true, participant: true, 'brain-fallback': false, implementer: true, reviewer: true },
      antigravity: { brain: true, participant: true, 'brain-fallback': false, implementer: true, reviewer: true },
    })
  })

  test('projects one catalog into the same runtime-qualified list for every enabled role', () => {
    const input = { catalog: roleCatalog(), codexModels }
    const expected = [
      'claude:primary/default',
      'claude:primary/sonnet',
      'claude:implementer/deepseek',
      'kiro:kiro/kiro-a',
      'antigravity:antigravity/agy-a',
      'codex:codex/codex-a',
    ]
    const enabledRoles: RoleId[] = ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer']

    for (const role of enabledRoles) {
      const listed = listModelsForRole(role, input)
      const expectedForRole = expected.filter(entry => {
        const runtime = entry.slice(0, entry.indexOf(':')) as RoleRuntime
        return ROLE_MATRIX[runtime][role]
      })
      assert.deepEqual(
        listed.map(option => `${option.runtime}:${option.providerId}/${option.modelId}`),
        expectedForRole,
        role,
      )
    }
  })

  test('resolves selections through the role matrix before execution', () => {
    const input = { catalog: roleCatalog(), codexModels }

    assert.equal(
      resolveRoleSelection('participant', {
        runtime: 'kiro',
        providerId: 'kiro',
        modelId: 'kiro-a',
      }, input).label,
      'Kiro A',
    )
    assert.equal(
      resolveRoleSelection('reviewer', {
        runtime: 'codex',
        providerId: 'codex',
        modelId: 'codex-a',
      }, input).label,
      'Codex A',
    )
    assert.equal(
      resolveRoleSelection('reviewer', {
        runtime: 'kiro',
        providerId: 'kiro',
        modelId: 'kiro-a',
      }, input).label,
      'Kiro A',
    )
    assert.equal(
      resolveRoleSelection('implementer', {
        runtime: 'antigravity',
        providerId: 'antigravity',
        modelId: 'agy-a',
      }, input).label,
      'Antigravity A',
    )
    assert.equal(
      resolveRoleSelection('reviewer', {
        runtime: 'antigravity',
        providerId: 'antigravity',
        modelId: 'agy-a',
      }, input).label,
      'Antigravity A',
    )
  })

  test('validates every runtime and role combination against the matrix', () => {
    const input = { catalog: roleCatalog(), codexModels }

    for (const runtime of ['claude', 'codex', 'kiro', 'antigravity'] as const) {
      for (const role of ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'] as const) {
        const candidate = listModelsForRole(role, input).find(option => option.runtime === runtime)
        if (ROLE_MATRIX[runtime][role]) {
          assert.ok(candidate, `${runtime}/${role} deveria ter um modelo selecionável`)
          assert.equal(
            resolveRoleSelection(role, {
              runtime,
              providerId: candidate.providerId,
              modelId: candidate.modelId,
            }, input).modelId,
            candidate.modelId,
          )
        } else {
          assert.throws(
            () => resolveRoleSelection(role, {
              runtime,
              providerId: runtime === 'kiro'
                ? 'kiro'
                : runtime === 'antigravity'
                  ? 'antigravity'
                  : candidate?.providerId,
              modelId: candidate?.modelId ?? 'kiro-a',
            }, input),
            (error: unknown) => error instanceof RoleSelectionError && error.code === 'role-disabled',
            `${runtime}/${role} deveria ser rejeitado pela matriz`,
          )
        }
      }
    }
  })

  test('resolves Kiro as the consensus brain when the matrix enables the role', () => {
    const input = { catalog: roleCatalog(), codexModels }

    assert.deepEqual(
      resolveRoleSelection('brain', {
        runtime: 'kiro',
        providerId: 'kiro',
        modelId: 'kiro-a',
      }, input),
      {
        providerId: 'kiro',
        modelId: 'kiro-a',
        label: 'Kiro A',
        providerLabel: 'Kiro',
        source: 'kiro',
        runtime: 'kiro',
      },
    )
  })

  test('makes implementer choices a projection of the implementer role', () => {
    const input = { catalog: roleCatalog(), codexModels }
    const projected = listModelsForRole('implementer', input)
      .map(option => `${option.runtime}:${option.providerId}/${option.modelId}`)
    const choices = implementerChoices(input)
      .map(choice => `${choice.runtime}:${choice.runtime === 'codex' ? 'codex' : choice.providerId}/${choice.modelId}`)

    assert.deepEqual(choices, projected)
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

  test('resolves models by displayName alias or resolvedModel case-insensitively', () => {
    const built = catalog()
    const byDisplayName = resolveProviderModelSelection(built, {
      providerId: 'primary',
      modelId: 'sonnet',
    })
    assert.equal(byDisplayName.modelId, 'sonnet')

    const byResolvedModel = resolveProviderModelSelection(built, {
      providerId: 'primary',
      modelId: 'claude-opus-5',
    })
    assert.equal(byResolvedModel.modelId, 'default')
  })

  test('reports when catalog is not yet loaded for empty groups', () => {
    const emptyCatalog = catalog({ primaryModels: [] })
    assert.throws(
      () => resolveProviderModelSelection(emptyCatalog, { providerId: 'primary', modelId: 'opus' }),
      /Modelo desconhecido para Assinatura Anthropic: opus \(catálogo ainda não carregado\)\./,
    )
  })

  test('lists available models when the requested model is not found in a populated group', () => {
    const built = catalog()
    assert.throws(
      () => resolveProviderModelSelection(built, { providerId: 'primary', modelId: 'unknown-model' }),
      /Modelo desconhecido para Assinatura Anthropic: unknown-model\. Disponíveis: default, sonnet\./,
    )
  })
})

describe('local model registry', () => {
  test('uses the configured gateway alias when the local registry does not exist', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'claudebr-models-'))
    const modelsPath = join(directory, 'models.json')
    const settingsPath = join(directory, 'settings.json')
    try {
      await writeFile(settingsPath, JSON.stringify({
        env: {
          ANTHROPIC_BASE_URL: 'http://localhost:20128',
          ANTHROPIC_AUTH_TOKEN: 'secret-sentinel',
        },
        model: 'deepseek',
      }))

      assert.deepEqual(await readLocalModels(modelsPath, settingsPath), {
        entries: [{ id: 'deepseek', label: 'deepseek' }],
      })

      await writeFile(modelsPath, '[]')
      assert.deepEqual(await readLocalModels(modelsPath, settingsPath), { entries: [] })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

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

  test('rejects the reserved Default alias in files and browser input', () => {
    const parsed = parseLocalModels('[{"id":"default","label":"Padrão"}]')

    assert.equal(parsed.issue, 'invalid-models-file')
    assert.throws(
      () => validateLocalModelInput([{ id: 'default', label: 'Padrão' }]),
      /default/i,
    )
  })

  test('rejects a file larger than the allowed size', () => {
    const parsed = parseLocalModels('x'.repeat(64 * 1024 + 1))

    assert.equal(parsed.issue, 'invalid-models-file')
  })

  test('validates browser input and never accepts a path', () => {
    assert.deepEqual(validateLocalModelInput([{ id: 'deepseek', label: 'DeepSeek' }]), [
      { id: 'deepseek', label: 'DeepSeek' },
    ])
    // An OmniRoute route is named by provider and model, separated by a slash:
    // `deepseek/deepseek-v4-flash`, `nvidia/nvidia/nemotron-3-super-120b-a12b`.
    // Without it the registry could only hold aliases, and the paid route this
    // project measured at 85% cache had no way in through the interface at all.
    assert.deepEqual(
      validateLocalModelInput([{ id: 'deepseek/deepseek-v4-flash', label: 'DeepSeek Flash V4' }]),
      [{ id: 'deepseek/deepseek-v4-flash', label: 'DeepSeek Flash V4' }],
    )
    assert.deepEqual(
      validateLocalModelInput([
        { id: 'nvidia/nvidia/nemotron-3-super-120b-a12b', label: 'Nemotron 3 Super' },
      ]),
      [{ id: 'nvidia/nvidia/nemotron-3-super-120b-a12b', label: 'Nemotron 3 Super' }],
    )
    // A separator is not a path. Every segment still has to start with a
    // letter or digit, so no traversal, no empty segment, no leading slash.
    for (const id of ['../etc/passwd', 'deepseek/../..', '/deepseek', 'deepseek/', 'a//b']) {
      assert.throws(() => validateLocalModelInput([{ id, label: 'X' }]), /identificador/i, id)
    }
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

describe('choosing who implements an agreed plan', () => {
  const catalog = (): ProviderModelCatalog => ({
    groups: [
      {
        providerId: 'primary',
        providerLabel: 'Assinatura Anthropic',
        role: 'subscription',
        ready: true,
        options: [
          { providerId: 'primary', modelId: 'opus', label: 'Opus', source: 'sdk' },
        ],
      },
      {
        providerId: 'implementer',
        providerLabel: 'Implementador econômico',
        role: 'gateway',
        ready: true,
        options: [
          { providerId: 'implementer', modelId: 'deepseek', label: 'DeepSeek Flash V4', source: 'local' },
          { providerId: 'implementer', modelId: 'glm', label: 'GLM 5.1', source: 'local' },
        ],
      },
    ],
  })

  const catalogWithCodex = () => ({
    catalog: catalog(),
    codexModels: [{ id: 'gpt-5.6', displayName: 'GPT-5.6' }],
  })

  test('offers the Claude SDK groups and the Codex app-server, qualified by runtime', () => {
    assert.deepEqual(implementerChoices(catalogWithCodex()), [
      {
        runtime: 'claude',
        providerId: 'primary',
        modelId: 'opus',
        label: 'Opus',
        providerLabel: 'Assinatura Anthropic',
      },
      {
        runtime: 'claude',
        providerId: 'implementer',
        modelId: 'deepseek',
        label: 'DeepSeek Flash V4',
        providerLabel: 'Implementador econômico',
      },
      {
        runtime: 'claude',
        providerId: 'implementer',
        modelId: 'glm',
        label: 'GLM 5.1',
        providerLabel: 'Implementador econômico',
      },
      { runtime: 'codex', modelId: 'gpt-5.6', label: 'GPT-5.6', providerLabel: 'Codex' },
    ])
  })

  test('lists the subscription only as one explicit option, never as a fallback', () => {
    const choices = implementerChoices(catalogWithCodex())
    assert.ok(choices.some(choice => choice.runtime === 'claude' && choice.providerId === 'primary'))
    assert.ok(choices.some(choice => choice.runtime === 'codex'))
  })

  test('skips a profile that is not ready', () => {
    const unavailable = catalog()
    unavailable.groups[0]!.ready = false
    unavailable.groups[1]!.ready = false
    assert.deepEqual(implementerChoices({ catalog: unavailable, codexModels: [] }), [])
  })

  test('resolves the option the user picked', () => {
    assert.equal(chosenImplementer(implementerChoices(catalogWithCodex()), { option: 2 })?.modelId, 'glm')
  })

  test('carries the effort levels each model declares into the choices', () => {
    const withEfforts = implementerChoices({
      catalog: catalog(),
      codexModels: [{ id: 'gpt-5.6', displayName: 'GPT-5.6', supportedEfforts: ['low', 'medium', 'ultra'] }],
    })
    const codexChoice = withEfforts.find(choice => choice.runtime === 'codex')
    assert.deepEqual(codexChoice?.supportedEfforts, ['low', 'medium', 'ultra'])
    // Um modelo que não declara níveis simplesmente não carrega o campo.
    const plain = implementerChoices(catalogWithCodex())
    assert.ok(plain.every(choice => choice.supportedEfforts === undefined))
  })

  test('accepts the picked effort only when the chosen model declares it', () => {
    const choices = implementerChoices({
      catalog: catalog(),
      codexModels: [{ id: 'gpt-5.6', displayName: 'GPT-5.6', supportedEfforts: ['low', 'medium'] }],
    })
    const codexChoice = choices.find(choice => choice.runtime === 'codex')!
    const claudeChoice = choices.find(choice => choice.runtime === 'claude' && choice.providerId === 'primary')!
    assert.equal(chosenImplementerEffort(codexChoice, 'ultra'), undefined)
    assert.equal(chosenImplementerEffort(codexChoice, 'medium'), 'medium')
    assert.equal(chosenImplementerEffort(codexChoice, undefined), undefined)
    // O nível é do modelo escolhido: um nível válido para o Codex não vale
    // para um assento Claude que não o declara.
    assert.equal(chosenImplementerEffort(claudeChoice, 'medium'), undefined)
  })

  test('implements nothing when the user declines or answers with nonsense', () => {
    const choices = implementerChoices(catalogWithCodex())
    // Silence must never be read as consent to spend another model's quota.
    assert.equal(chosenImplementer(choices, { choice: 'deny' }), undefined)
    assert.equal(chosenImplementer(choices, {}), undefined)
    assert.equal(chosenImplementer(choices, { option: 9 }), undefined)
    assert.equal(chosenImplementer(choices, { option: -1 }), undefined)
  })
})
