/**
 * Catálogo combinado de provedores e modelos.
 *
 * A identidade do modelo é composta (`providerId` + separador + `modelId`)
 * porque um modelId só é ambíguo entre provedores. U+001F não aparece em id,
 * então a divisão é inequívoca. Portado de `web/app.js`.
 */

export type ProviderOption = {
  providerId: string
  modelId: string
  label: string
  resolvedModel?: string
  supportedEfforts?: string[]
  isDefault?: boolean
  /** Present when several runtime model ids are one logical model family. */
  family?: ModelFamily
  source?: string
}

export type ProviderGroup = {
  providerId: string
  providerLabel: string
  roles?: ModelRole[]
  ready?: boolean
  issue?: string
  options?: ProviderOption[]
}

export type CodexModel = {
  id: string
  displayName?: string
  isDefault?: boolean
  supportedEfforts?: string[]
}

/** A canonical effort key used only by the presentation/catalog layer. */
export type ModelEffort =
  | 'low'
  | 'medium'
  | 'high'
  | 'veryHigh'
  | 'max'
  | 'xhigh'
  | 'ultra'
  | (string & {})

/** One logical model with only the runtime-announced variants it owns. */
export type ModelFamily = {
  id: string
  label: string
  variants: Partial<Record<ModelEffort, string>>
}

export type ProviderCatalog = { groups: ProviderGroup[] }

export type ModelRole = 'brain' | 'participant' | 'brain-fallback' | 'implementer' | 'reviewer'

export type RuntimeName = 'claude' | 'codex' | 'kiro' | 'antigravity'

/** Presentation-side runtime registry shared by status, activity and selectors. */
export function runtimeForProviderId(providerId: string): RuntimeName | undefined {
  if (providerId === 'codex') return 'codex'
  if (providerId === 'kiro') return 'kiro'
  if (providerId === 'antigravity') return 'antigravity'
  if (providerId === 'primary' || providerId === 'implementer' || providerId === 'claude-code') return 'claude'
  return undefined
}

export function runtimeLabel(runtime: RuntimeName): string {
  return runtime === 'codex'
    ? 'Codex'
    : runtime === 'kiro'
      ? 'Kiro'
      : runtime === 'antigravity'
        ? 'Antigravity'
        : 'Claude'
}

const ALL_MODEL_ROLES: ModelRole[] = [
  'brain',
  'participant',
  'brain-fallback',
  'implementer',
  'reviewer',
]

export const IDENTITY_SEPARATOR = '\u001f'

export function modelValue(providerId: string, modelId: string): string {
  return `${providerId}${IDENTITY_SEPARATOR}${modelId}`
}

export function parseIdentity(raw: string): { providerId: string; modelId: string } {
  const index = raw.indexOf(IDENTITY_SEPARATOR)
  if (index < 0) return { providerId: raw, modelId: '' }
  return { providerId: raw.slice(0, index), modelId: raw.slice(index + 1) }
}

export const EMPTY_CATALOG: ProviderCatalog = { groups: [] }

const EFFORT_ORDER = ['low', 'medium', 'high', 'veryHigh', 'xhigh', 'ultra', 'max'] as const
const EFFORT_SUFFIX_PATTERN = /(very[\s_-]*high|xhigh|ultra|max|high|medium|low)$/i

function canonicalEffortKey(value: string): ModelEffort | undefined {
  const normalized = value.trim().replace(/[\s_-]+/g, '').toLowerCase()
  if (!normalized) return undefined
  if (normalized === 'veryhigh') return 'veryHigh'
  if (normalized === 'low' || normalized === 'medium' || normalized === 'high') return normalized
  if (normalized === 'xhigh' || normalized === 'ultra' || normalized === 'max') return normalized
  return undefined
}

function orderedEfforts(levels: readonly string[]): string[] {
  return [...new Set(levels)].sort((left, right) => {
    const leftIndex = EFFORT_ORDER.indexOf(left as (typeof EFFORT_ORDER)[number])
    const rightIndex = EFFORT_ORDER.indexOf(right as (typeof EFFORT_ORDER)[number])
    if (leftIndex < 0 && rightIndex < 0) return 0
    if (leftIndex < 0) return 1
    if (rightIndex < 0) return -1
    return leftIndex - rightIndex
  })
}

type EffortSuffix = {
  effort: ModelEffort
  base: string
}

function effortSuffix(value: string): EffortSuffix | undefined {
  const cleaned = value.trim().replace(/[)\]}]+$/g, '').trim()
  const match = cleaned.match(EFFORT_SUFFIX_PATTERN)
  if (!match || match.index === undefined) return undefined
  const effort = canonicalEffortKey(match[1] ?? '')
  if (!effort) return undefined
  const base = cleaned.slice(0, match.index).replace(/[\s([{:._-]+$/g, '').trim()
  return base ? { effort, base } : undefined
}

type ModelVariantDescriptor = {
  effort: ModelEffort
  familyLabel: string
}

function modelVariantDescriptor(option: ProviderOption): ModelVariantDescriptor | undefined {
  // Providers that already declare effort levels have a complete model option;
  // do not reinterpret its label as a separate family variant.
  if (option.family || option.supportedEfforts?.length) return undefined
  const fromLabel = effortSuffix(option.label)
  if (fromLabel) return { effort: fromLabel.effort, familyLabel: fromLabel.base }
  const fromId = effortSuffix(option.modelId)
  if (fromId) return { effort: fromId.effort, familyLabel: option.label.trim() || fromId.base }
  return undefined
}

function familyKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase()
}

function familyId(providerId: string, label: string): string {
  const slug = familyKey(label).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${providerId}:${slug || 'model'}`
}

type VariantGroup = {
  firstIndex: number
  label: string
  entries: Array<{
    index: number
    option: ProviderOption
    descriptor: ModelVariantDescriptor
  }>
  duplicateEffort: boolean
}

/**
 * Converts suffix-labelled runtime variants into presentation families. The
 * original runtime IDs remain the values in `family.variants`; no model is
 * synthesized and a duplicate/ambiguous family is left flat rather than
 * silently dropping an advertised option.
 */
export function normalizeProviderOptions(
  options: readonly ProviderOption[],
  providerId = '',
): ProviderOption[] {
  const groups = new Map<string, VariantGroup>()
  options.forEach((option, index) => {
    const descriptor = modelVariantDescriptor(option)
    if (!descriptor) return
    const key = familyKey(descriptor.familyLabel)
    const existing = groups.get(key)
    if (!existing) {
      groups.set(key, {
        firstIndex: index,
        label: descriptor.familyLabel,
        entries: [{ index, option, descriptor }],
        duplicateEffort: false,
      })
      return
    }
    if (existing.entries.some(entry => entry.descriptor.effort === descriptor.effort)) {
      existing.duplicateEffort = true
    }
    existing.entries.push({ index, option, descriptor })
  })

  const familyAt = new Map<number, ProviderOption>()
  const hidden = new Set<number>()
  for (const group of groups.values()) {
    if (group.duplicateEffort) continue
    const variants: Partial<Record<ModelEffort, string>> = {}
    for (const entry of group.entries) {
      variants[entry.descriptor.effort] = entry.option.modelId
    }
    const supportedEfforts = orderedEfforts(Object.keys(variants))
    const defaultEntry = group.entries.find(entry => entry.descriptor.effort === 'medium') ?? group.entries[0]
    if (!defaultEntry) continue
    const family: ModelFamily = {
      id: familyId(providerId, group.label),
      label: group.label,
      variants,
    }
    familyAt.set(group.firstIndex, {
      ...defaultEntry.option,
      label: group.label,
      supportedEfforts,
      family,
    })
    for (const entry of group.entries) {
      if (entry.index !== group.firstIndex) hidden.add(entry.index)
    }
  }

  return options.flatMap((option, index) => {
    if (hidden.has(index)) return []
    return [familyAt.get(index) ?? option]
  })
}

export function normalizeProviderCatalog(catalog: ProviderCatalog): ProviderCatalog {
  return {
    ...catalog,
    groups: catalog.groups.map(group => ({
      ...group,
      ...(group.options ? { options: normalizeProviderOptions(group.options, group.providerId) } : {}),
    })),
  }
}

/**
 * Grupos do seletor principal: catálogo de provedores, com fallback para o
 * grupo primário quando ainda não chegou, e o Codex por último — é segundo
 * runtime, não outra rota Anthropic.
 */
export function buildSelectorGroups(
  catalog: ProviderCatalog,
  models: Array<{ value: string; displayName?: string }>,
): ProviderGroup[] {
  const groups = catalog.groups?.length
    ? catalog.groups
    : [
        {
          providerId: 'primary',
          providerLabel: 'Assinatura Anthropic',
          ready: true,
          options: models
            .filter(model => model.value && model.value !== 'default')
            .map(model => ({
              providerId: 'primary',
              modelId: model.value,
              label: model.displayName || model.value,
            })),
        },
      ]
  return groups.map(group => ({
    ...group,
    ...(group.options ? { options: normalizeProviderOptions(group.options, group.providerId) } : {}),
  }))
}

function codexProviderOptions(codexModels: CodexModel[]): ProviderOption[] {
  return normalizeProviderOptions(codexModels.map(model => ({
    providerId: 'codex',
    modelId: model.id,
    label: `${model.displayName || model.id}${model.isDefault ? ' · padrão' : ''}`,
    ...(model.isDefault ? { isDefault: true } : {}),
    supportedEfforts: model.supportedEfforts,
  })), 'codex')
}

export function selectorOptions(
  catalog: ProviderCatalog,
  models: Array<{ value: string; displayName?: string }>,
  codexModels: CodexModel[],
): Array<{ group: ProviderGroup; options: ProviderOption[] }> {
  const rendered: Array<{ group: ProviderGroup; options: ProviderOption[] }> = []
  const groups = buildSelectorGroups(catalog, models)
  // Claude Code owns the CLI path for an announced model. Keep a model that
  // only the subscription exposes, but do not present two selectors for the
  // same runtime model id.
  const claudeCodeModelIds = new Set(
    groups.find(group => group.providerId === 'claude-code' && group.ready !== false)
      ?.options?.map(option => option.modelId) ?? [],
  )
  for (const group of groups) {
    const options = (group.options ?? []).filter(
      option => !(group.providerId === 'primary' && option.modelId === 'default'),
    ).filter(option => !(group.providerId === 'primary' && claudeCodeModelIds.has(option.modelId)))
    // Um grupo vazio só fica na lista quando indisponível: é o que explica por quê.
    if (!options.length && group.ready !== false) continue
    rendered.push({ group, options })
  }
  if (codexModels.length) {
    const alreadyPublished = rendered.some(({ group }) => group.providerId === 'codex')
    if (alreadyPublished) return rendered
    const options = codexProviderOptions(codexModels)
    rendered.push({
      group: { providerId: 'codex', providerLabel: 'Codex', roles: ALL_MODEL_ROLES, ready: true },
      options,
    })
  }
  return rendered
}

/**
 * Role filtering is applied to the server-published catalog metadata. The
 * fallback below keeps older in-memory catalogs usable during a hot reload;
 * new server responses always carry the explicit role projection.
 */
export function listModelsForRole(
  role: ModelRole,
  input: {
    catalog: ProviderCatalog
    models: Array<{ value: string; displayName?: string }>
    codexModels: CodexModel[]
  },
): Array<{ group: ProviderGroup; options: ProviderOption[] }> {
  return selectorOptions(input.catalog, input.models, input.codexModels).filter(({ group }) => {
    const roles = group.roles ?? (group.providerId === 'kiro'
      ? ['brain', 'participant', 'implementer', 'reviewer']
      : group.providerId === 'antigravity'
        ? ['brain', 'participant', 'implementer', 'reviewer']
        : ALL_MODEL_ROLES)
    return roles.includes(role)
  })
}

export function modelOptionMatchesId(option: ProviderOption, modelId: string): boolean {
  return option.modelId === modelId || Object.values(option.family?.variants ?? {}).some(id => id === modelId)
}

function normalizedOptionsForProvider(
  catalog: ProviderCatalog,
  codexModels: CodexModel[],
  providerId: string,
): ProviderOption[] {
  const group = catalog.groups.find(entry => entry.providerId === providerId)
  if (providerId === 'codex') {
    return group
      ? normalizeProviderOptions(group.options ?? [], providerId)
      : codexProviderOptions(codexModels)
  }
  return normalizeProviderOptions(group?.options ?? [], providerId)
}

/** Finds the normalized family that owns the selected runtime model id. */
export function findModelFamilyOption(
  catalog: ProviderCatalog,
  codexModels: CodexModel[],
  identity: { providerId: string; modelId: string },
): ProviderOption | undefined {
  if (!identity.providerId || !identity.modelId) return undefined
  return normalizedOptionsForProvider(catalog, codexModels, identity.providerId)
    .find(option => modelOptionMatchesId(option, identity.modelId))
}

/** Resolves a presentation family + effort back to an announced runtime id. */
export function resolveModelIdForEffort(
  catalog: ProviderCatalog,
  codexModels: CodexModel[],
  identity: { providerId: string; modelId: string },
  effort?: string,
): string | undefined {
  const option = findModelFamilyOption(catalog, codexModels, identity)
  if (!option) return undefined
  if (!option.family) return option.modelId
  const normalizedEffort = effort ? canonicalEffortKey(effort) ?? effort.trim() : ''
  return normalizedEffort ? option.family.variants[normalizedEffort] : option.modelId
}

/** Keeps effort persistence stable when a family has multiple runtime ids. */
export function effortKeyForSelection(
  catalog: ProviderCatalog,
  codexModels: CodexModel[],
  identity: { providerId: string; modelId: string },
): string {
  const option = findModelFamilyOption(catalog, codexModels, identity)
  return effortKey(option?.family?.id ?? identity.modelId)
}

export function providerLabelOf(catalog: ProviderCatalog, providerId: string): string {
  return (
    catalog.groups?.find(group => group.providerId === providerId)?.providerLabel ??
    (providerId === 'implementer'
      ? 'OmniRoute'
      : providerId === 'kiro'
        ? 'Kiro'
        : providerId === 'antigravity'
          ? 'Antigravity'
          : providerId === 'codex'
            ? 'Codex'
            : 'Assinatura Anthropic')
  )
}

export const EFFORT_LABELS: Record<string, string> = {
  low: 'Baixo',
  medium: 'Médio',
  high: 'Alto',
  veryHigh: 'Muito alto',
  xhigh: 'Muito alto',
  max: 'Máximo',
  ultra: 'Ultra',
}

/**
 * Esforço pertence ao modelo, não ao turno: cada escolha é lembrada sob o seu
 * próprio modelId para voltar ao que foi escolhido lá.
 */
export const effortKey = (modelId: string) => `claudebr:effort:${modelId || '(padrão)'}`

export function supportedEffortsFor(
  catalog: ProviderCatalog,
  codexModels: CodexModel[],
  identity: { providerId: string; modelId: string },
): string[] {
  const option = findModelFamilyOption(catalog, codexModels, identity)
  if (!option) return []
  return option.family ? orderedEfforts(Object.keys(option.family.variants)) : option.supportedEfforts ?? []
}

/**
 * Só os níveis que o modelo declarou. Médio é o padrão deliberado: o nível mais
 * confiável, e nunca o `high` do SDK, para onde uma omissão costumava resolver.
 */
export function preferredEffort(supported: readonly string[], savedLevel?: string | null): string {
  const candidates: Array<string | null | undefined> = [savedLevel, 'medium', supported[0]]
  return (
    candidates.find((level): level is string => typeof level === 'string' && supported.includes(level)) ?? ''
  )
}
