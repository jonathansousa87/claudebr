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
  source?: string
}

export type ProviderGroup = {
  providerId: string
  providerLabel: string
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

export type ProviderCatalog = { groups: ProviderGroup[] }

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
  return groups
}

export function selectorOptions(
  catalog: ProviderCatalog,
  models: Array<{ value: string; displayName?: string }>,
  codexModels: CodexModel[],
): Array<{ group: ProviderGroup; options: ProviderOption[] }> {
  const rendered: Array<{ group: ProviderGroup; options: ProviderOption[] }> = []
  for (const group of buildSelectorGroups(catalog, models)) {
    const options = (group.options ?? []).filter(
      option => !(group.providerId === 'primary' && option.modelId === 'default'),
    )
    // Um grupo vazio só fica na lista quando indisponível: é o que explica por quê.
    if (!options.length && group.ready !== false) continue
    rendered.push({ group, options })
  }
  if (codexModels.length) {
    rendered.push({
      group: { providerId: 'codex', providerLabel: 'Codex', ready: true },
      options: codexModels.map(model => ({
        providerId: 'codex',
        modelId: model.id,
        label: `${model.displayName || model.id}${model.isDefault ? ' · padrão' : ''}`,
      })),
    })
  }
  return rendered
}

export function providerLabelOf(catalog: ProviderCatalog, providerId: string): string {
  return (
    catalog.groups?.find(group => group.providerId === providerId)?.providerLabel ??
    (providerId === 'implementer' ? 'OmniRoute' : 'Assinatura Anthropic')
  )
}

export const EFFORT_LABELS: Record<string, string> = {
  low: 'Baixo',
  medium: 'Médio',
  high: 'Alto',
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
  if (identity.providerId === 'codex') {
    return codexModels.find(entry => entry.id === identity.modelId)?.supportedEfforts ?? []
  }
  return (
    catalog.groups
      ?.find(group => group.providerId === identity.providerId)
      ?.options?.find(entry => entry.modelId === identity.modelId)?.supportedEfforts ?? []
  )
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
