import { describe, expect, it } from 'vitest'

import {
  listModelsForRole,
  effortKeyForSelection,
  resolveModelIdForEffort,
  runtimeForProviderId,
  runtimeLabel,
  selectorOptions,
  supportedEffortsFor,
  type ProviderCatalog,
} from './models'

describe('catálogo de modelos no front', () => {
  it('resolve o runtime visual pelo registry de providers', () => {
    expect(runtimeForProviderId('codex')).toBe('codex')
    expect(runtimeForProviderId('kiro')).toBe('kiro')
    expect(runtimeForProviderId('antigravity')).toBe('antigravity')
    expect(runtimeForProviderId('primary')).toBe('claude')
    expect(runtimeForProviderId('unknown-provider')).toBeUndefined()
    expect(runtimeLabel('codex')).toBe('Codex')
  })

  it('mantém o grupo Kiro e os ids descobertos pelo servidor', () => {
    const catalog: ProviderCatalog = {
      groups: [
        {
          providerId: 'kiro',
          providerLabel: 'Kiro',
          ready: true,
          options: [
            { providerId: 'kiro', modelId: 'claude-haiku-4.5', label: 'Claude Haiku 4.5', supportedEfforts: ['medium'] },
          ],
        },
      ],
    }

    expect(selectorOptions(catalog, [], [])).toEqual([
      {
        group: { providerId: 'kiro', providerLabel: 'Kiro', ready: true, options: catalog.groups[0]!.options },
        options: [
          { providerId: 'kiro', modelId: 'claude-haiku-4.5', label: 'Claude Haiku 4.5', supportedEfforts: ['medium'] },
        ],
      },
    ])
  })

  it('preserva o estado nomeado quando o Kiro está instalado sem modelos listáveis', () => {
    const catalog: ProviderCatalog = {
      groups: [{ providerId: 'kiro', providerLabel: 'Kiro', ready: false, issue: 'kiro-models-unavailable', options: [] }],
    }

    expect(selectorOptions(catalog, [], [])).toEqual([
      {
        group: catalog.groups[0],
        options: [],
      },
    ])
  })

  it('projeta o catálogo por papel sem perder a lista comum de Claude e Codex', () => {
    const catalog: ProviderCatalog = {
      groups: [
        {
          providerId: 'primary',
          providerLabel: 'Assinatura Anthropic',
          roles: ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'],
          ready: true,
          options: [{ providerId: 'primary', modelId: 'opus', label: 'Opus' }],
        },
        {
          providerId: 'kiro',
          providerLabel: 'Kiro',
          roles: ['brain', 'participant', 'implementer', 'reviewer'],
          ready: true,
          options: [{ providerId: 'kiro', modelId: 'kiro-a', label: 'Kiro A' }],
        },
      ],
    }
    const input = { catalog, models: [], codexModels: [{ id: 'gpt-5', displayName: 'GPT-5' }] }

    expect(listModelsForRole('brain', input).flatMap(entry => entry.options.map(option => option.modelId))).toEqual([
      'opus',
      'kiro-a',
      'gpt-5',
    ])
    expect(listModelsForRole('participant', input).flatMap(entry => entry.options.map(option => option.modelId))).toEqual([
      'opus',
      'kiro-a',
      'gpt-5',
    ])
    expect(listModelsForRole('reviewer', input).flatMap(entry => entry.options.map(option => option.modelId))).toEqual([
      'opus',
      'kiro-a',
      'gpt-5',
    ])
  })

  it('usa o grupo Codex do catálogo sem duplicá-lo com o snapshot legado', () => {
    const catalog: ProviderCatalog = {
      groups: [{
        providerId: 'codex',
        providerLabel: 'Codex',
        roles: ['brain', 'participant', 'brain-fallback', 'implementer', 'reviewer'],
        ready: true,
        options: [{
          providerId: 'codex',
          modelId: 'gpt-5.6-luna',
          label: 'GPT-5.6 Luna',
          isDefault: true,
          supportedEfforts: ['low', 'medium'],
        }],
      }],
    }

    const input = {
      catalog,
      codexModels: [{ id: 'gpt-5.6-luna', displayName: 'Duplicado' }],
      models: [],
    }
    expect(selectorOptions(catalog, [], input.codexModels)).toHaveLength(1)
    expect(listModelsForRole('reviewer', input)).toEqual([{
      group: catalog.groups[0],
      options: catalog.groups[0]!.options,
    }])
  })

  it('prefere Claude Code e não duplica no seletor os modelos da assinatura', () => {
    const catalog: ProviderCatalog = {
      groups: [
        {
          providerId: 'primary',
          providerLabel: 'Assinatura Anthropic',
          ready: true,
          options: [
            { providerId: 'primary', modelId: 'default', label: 'Padrão' },
            { providerId: 'primary', modelId: 'haiku', label: 'Claude Haiku' },
            { providerId: 'primary', modelId: 'sonnet', label: 'Claude Sonnet' },
          ],
        },
        {
          providerId: 'claude-code',
          providerLabel: 'Claude Code',
          ready: true,
          options: [
            { providerId: 'claude-code', modelId: 'haiku', label: 'Claude Haiku', supportedEfforts: ['low', 'medium'] },
            { providerId: 'claude-code', modelId: 'sonnet', label: 'Claude Sonnet', supportedEfforts: ['low', 'medium'] },
          ],
        },
      ],
    }

    expect(selectorOptions(catalog, [], [])).toEqual([{
      group: catalog.groups[1],
      options: catalog.groups[1]!.options,
    }])
    expect(catalog.groups).toHaveLength(2)
  })

  it('mantém modelos exclusivos da assinatura quando não são anunciados pelo Claude Code', () => {
    const catalog: ProviderCatalog = {
      groups: [
        {
          providerId: 'primary',
          providerLabel: 'Assinatura Anthropic',
          ready: true,
          options: [
            { providerId: 'primary', modelId: 'opus', label: 'Claude Opus' },
            { providerId: 'primary', modelId: 'sonnet', label: 'Claude Sonnet' },
          ],
        },
        {
          providerId: 'claude-code',
          providerLabel: 'Claude Code',
          ready: true,
          options: [{ providerId: 'claude-code', modelId: 'sonnet', label: 'Claude Sonnet' }],
        },
      ],
    }

    expect(selectorOptions(catalog, [], []).map(({ group, options }) => ({
      providerId: group.providerId,
      modelIds: options.map(option => option.modelId),
    }))).toEqual([
      { providerId: 'primary', modelIds: ['opus'] },
      { providerId: 'claude-code', modelIds: ['sonnet'] },
    ])
  })

  it('preserva o modelo padrão no fallback legado do snapshot Codex', () => {
    const options = selectorOptions({ groups: [] }, [], [{
      id: 'gpt-5.6-luna',
      displayName: 'GPT-5.6 Luna',
      isDefault: true,
      supportedEfforts: ['low', 'medium'],
    }])[0]?.options

    expect(options?.[0]).toMatchObject({
      modelId: 'gpt-5.6-luna',
      isDefault: true,
      supportedEfforts: ['low', 'medium'],
    })
  })

  it('mantém o fallback de hot reload do Antigravity para implementador e revisor', () => {
    const catalog: ProviderCatalog = {
      groups: [{
        providerId: 'antigravity',
        providerLabel: 'Antigravity',
        ready: true,
        options: [{ providerId: 'antigravity', modelId: 'agy-a', label: 'Antigravity A' }],
      }],
    }
    const input = { catalog, models: [], codexModels: [] }

    expect(listModelsForRole('implementer', input).flatMap(entry => entry.options.map(option => option.modelId))).toEqual(['agy-a'])
    expect(listModelsForRole('reviewer', input).flatMap(entry => entry.options.map(option => option.modelId))).toEqual(['agy-a'])
  })

  it('normaliza variantes anunciadas em uma família e preserva cada id ACP', () => {
    const catalog: ProviderCatalog = {
      groups: [{
        providerId: 'antigravity',
        providerLabel: 'Antigravity',
        ready: true,
        options: [
          { providerId: 'antigravity', modelId: 'gemini-3.7-flash-high', label: 'Gemini 3.7 Flash (High)' },
          { providerId: 'antigravity', modelId: 'gemini-3.7-flash-medium', label: 'Gemini 3.7 Flash (Medium)' },
          { providerId: 'antigravity', modelId: 'gemini-3.7-flash-low', label: 'Gemini 3.7 Flash (Low)' },
          { providerId: 'antigravity', modelId: 'gemini-3.5-flash-extra-low', label: 'Gemini 3.5 Flash (Low)' },
          { providerId: 'antigravity', modelId: 'gemini-3.5-flash-low', label: 'Gemini 3.5 Flash (Medium)' },
          { providerId: 'antigravity', modelId: 'gemini-3-flash-agent', label: 'Gemini 3.5 Flash (High)' },
          { providerId: 'antigravity', modelId: 'gemini-3.1-pro-low', label: 'Gemini 3.1 Pro (Low)' },
          { providerId: 'antigravity', modelId: 'gemini-pro-agent', label: 'Gemini 3.1 Pro (High)' },
        ],
      }],
    }

    const options = selectorOptions(catalog, [], [])[0]!.options
    expect(options.map(option => option.label)).toEqual([
      'Gemini 3.7 Flash',
      'Gemini 3.5 Flash',
      'Gemini 3.1 Pro',
    ])

    const flash37 = options[0]!
    expect(flash37.supportedEfforts).toEqual(['low', 'medium', 'high'])
    expect(flash37.family?.variants).toEqual({
      low: 'gemini-3.7-flash-low',
      medium: 'gemini-3.7-flash-medium',
      high: 'gemini-3.7-flash-high',
    })
    expect(flash37.modelId).toBe('gemini-3.7-flash-medium')

    const flash35 = options[1]!
    expect(flash35.family?.variants).toEqual({
      low: 'gemini-3.5-flash-extra-low',
      medium: 'gemini-3.5-flash-low',
      high: 'gemini-3-flash-agent',
    })
    expect(resolveModelIdForEffort(catalog, [], { providerId: 'antigravity', modelId: 'gemini-3-flash-agent' }, 'low'))
      .toBe('gemini-3.5-flash-extra-low')
    expect(resolveModelIdForEffort(catalog, [], { providerId: 'antigravity', modelId: 'gemini-3-flash-agent' }, 'medium'))
      .toBe('gemini-3.5-flash-low')
    expect(resolveModelIdForEffort(catalog, [], { providerId: 'antigravity', modelId: 'gemini-3-flash-agent' }, 'high'))
      .toBe('gemini-3-flash-agent')

    const pro31 = options[2]!
    expect(pro31.supportedEfforts).toEqual(['low', 'high'])
    expect(pro31.family?.variants).toEqual({
      low: 'gemini-3.1-pro-low',
      high: 'gemini-pro-agent',
    })
    expect(pro31.family?.variants.medium).toBeUndefined()
    expect(effortKeyForSelection(catalog, [], { providerId: 'antigravity', modelId: 'gemini-3.7-flash-low' }))
      .toBe(effortKeyForSelection(catalog, [], { providerId: 'antigravity', modelId: 'gemini-3.7-flash-high' }))
  })

  it('resolve o id real pela família e deixa esforço não anunciado indisponível', () => {
    const catalog: ProviderCatalog = {
      groups: [{
        providerId: 'antigravity',
        providerLabel: 'Antigravity',
        ready: true,
        options: [
          { providerId: 'antigravity', modelId: 'vendor/model-high', label: 'Vendor Model (High)' },
          { providerId: 'antigravity', modelId: 'vendor/model-low', label: 'Vendor Model (Low)' },
        ],
      }],
    }

    expect(resolveModelIdForEffort(catalog, [], { providerId: 'antigravity', modelId: 'vendor/model-high' }, 'low'))
      .toBe('vendor/model-low')
    expect(resolveModelIdForEffort(catalog, [], { providerId: 'antigravity', modelId: 'vendor/model-high' }, 'medium'))
      .toBeUndefined()
    expect(supportedEffortsFor(catalog, [], { providerId: 'antigravity', modelId: 'vendor/model-low' }))
      .toEqual(['low', 'high'])
  })

  it('preserva famílias futuras não-Gemini sem filtro por prefixo', () => {
    const catalog: ProviderCatalog = {
      groups: [{
        providerId: 'antigravity',
        providerLabel: 'Antigravity',
        ready: true,
        options: [
          { providerId: 'antigravity', modelId: 'claude-sonnet-runtime-high', label: 'Claude Sonnet Runtime (High)' },
          { providerId: 'antigravity', modelId: 'claude-sonnet-runtime-low', label: 'Claude Sonnet Runtime (Low)' },
          { providerId: 'antigravity', modelId: 'gpt-oss-runtime-medium', label: 'GPT-OSS Runtime (Medium)' },
        ],
      }],
    }

    const options = selectorOptions(catalog, [], [])[0]!.options
    expect(options.map(option => option.label)).toEqual(['Claude Sonnet Runtime', 'GPT-OSS Runtime'])
    expect(options[0]!.family?.variants).toEqual({
      low: 'claude-sonnet-runtime-low',
      high: 'claude-sonnet-runtime-high',
    })
    expect(options[1]!.family?.variants).toEqual({ medium: 'gpt-oss-runtime-medium' })
  })
})
