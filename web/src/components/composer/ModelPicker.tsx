import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { ChevronDown, Cpu } from 'lucide-react'
import {
  Combobox,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} from '@/components/ui/combobox'
import { cn } from '@/lib/utils'
import {
  EFFORT_LABELS,
  listModelsForRole,
  modelValue,
  modelOptionMatchesId,
  parseIdentity,
  preferredEffort,
  runtimeForProviderId,
  supportedEffortsFor,
  resolveModelIdForEffort,
  type CodexModel,
  type ModelRole,
  type ProviderCatalog,
} from '@/lib/models'
import { COMPOSER_ICON_TRIGGER_CLASS, COMPOSER_TRIGGER_CLASS } from './types'
import { ResponsivePopover } from './ResponsivePopover'

type Props = {
  catalog: ProviderCatalog
  models: Array<{ value: string; displayName?: string }>
  codexModels: CodexModel[]
  selectedModelValue: string
  onModelChange: (value: string) => void
  effort?: string
  onEffortChange?: (level: string) => void
  showEffort?: boolean
  disabled?: boolean
  placeholder?: string
  triggerClassName?: string
  runtime?: 'claude' | 'codex' | 'kiro' | 'antigravity'
  role?: ModelRole
  /** Compatibility with callers from the Kiro participant rollout. */
  allowKiro?: boolean
}

/**
 * Gatilho compacto + busca — substitui o `<select>` de modelo em toda a tela
 * (composer principal e cada assento de participante). O efeito de "esforço"
 * mora aqui dentro quando `showEffort` está ligado; o assento desliga para
 * mostrar seu próprio controle ao lado.
 */
export function ModelPicker({
  catalog,
  models,
  codexModels,
  selectedModelValue,
  onModelChange,
  effort = '',
  onEffortChange,
  showEffort = true,
  disabled,
  placeholder = 'Selecionar modelo',
  triggerClassName,
  runtime,
  role,
  allowKiro = false,
}: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const options = useMemo(() => {
    const all = listModelsForRole(role ?? (allowKiro ? 'participant' : 'brain'), {
      catalog,
      models,
      codexModels,
    })
    return all
      .filter(({ group }) => !runtime || runtimeForProviderId(group.providerId) === runtime)
      .map(entry => ({ ...entry, options: entry.options }))
  }, [allowKiro, catalog, models, codexModels, role, runtime])
  const identity = useMemo(() => parseIdentity(selectedModelValue), [selectedModelValue])
  const selectedOption = useMemo(() => {
    const roleOptions = options.flatMap(entry => entry.options)
    return roleOptions.find(option =>
      option.providerId === identity.providerId && modelOptionMatchesId(option, identity.modelId))
  }, [identity, options])
  const supported = useMemo(
    () => supportedEffortsFor(catalog, codexModels, identity),
    [catalog, codexModels, identity],
  )
  const pickerValue = selectedOption
    ? modelValue(selectedOption.providerId, selectedOption.modelId)
    : selectedModelValue

  const selectedLabel = useMemo(() => {
    if (selectedOption) return selectedOption.label || selectedOption.modelId
    // A selection persisted before a catalog refresh may name a model the
    // runtime no longer announces. Keep it visible and marked, never silently
    // swapped: starting a turn with it is rejected by the server.
    if (identity.modelId) {
      return `${identity.modelId} · Indisponível no catálogo atual`
    }
    return placeholder
  }, [placeholder, selectedOption, identity.modelId])

  const normalizedQuery = query.trim().toLowerCase()

  const renderedGroups = options
    .map(({ group, options: groupOptions }) => {
      if (group.ready === false) {
        const unavailableDescription = group.providerId === 'kiro'
          ? 'Nenhum modelo listado pelo kiro-cli; verifique a autenticação do Kiro.'
          : group.providerId === 'antigravity'
            ? 'Nenhum modelo listado pelo Antigravity; verifique a autenticação oficial.'
            : group.providerId === 'codex'
              ? 'App Server do Codex indisponível; verifique a instalação e a autenticação oficial.'
          : 'Nenhum modelo registrado · abra Modelos para configurar o OmniRoute.'
        return (
          <ComboboxGroup key={`${group.providerId}:${group.providerLabel}`}>
            <ComboboxLabel>{`${group.providerLabel} — indisponível (${group.issue ?? 'sem configuração'})`}</ComboboxLabel>
            <div className="px-2 py-1.5 text-xs text-muted-foreground">
              {unavailableDescription}
            </div>
          </ComboboxGroup>
        )
      }
      const filtered = normalizedQuery
        ? groupOptions.filter(option => (option.label || option.modelId).toLowerCase().includes(normalizedQuery))
        : groupOptions
      if (!filtered.length) return null
      return (
        <ComboboxGroup key={`${group.providerId}:${group.providerLabel}`}>
          <ComboboxLabel>{group.providerLabel}</ComboboxLabel>
          {filtered.map(option => (
            <ComboboxItem key={option.modelId} value={modelValue(option.providerId, option.modelId)}>
              {option.label || option.modelId}
            </ComboboxItem>
          ))}
        </ComboboxGroup>
      )
    })
    .filter((node): node is ReactElement => node !== null)

  const allowEmpty = Boolean(placeholder && placeholder.toLowerCase().startsWith('nenhum'))

  return (
    <ResponsivePopover
      open={open}
      onOpenChange={next => {
        setOpen(next)
        if (!next) setQuery('')
      }}
      title="Selecionar modelo"
      trigger={
        <button
          type="button"
          disabled={disabled}
          className={cn(identity.modelId ? COMPOSER_ICON_TRIGGER_CLASS : COMPOSER_TRIGGER_CLASS, triggerClassName)}
          aria-label={identity.modelId ? selectedLabel : placeholder}
          title={`Modelo: ${identity.modelId ? selectedLabel : placeholder}`}
        >
          <Cpu aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
          {!identity.modelId && <span className="max-w-40 truncate">{selectedLabel}</span>}
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
        </button>
      }
      bodyClassName="p-0"
      sheetClassName="p-4"
    >
        <Combobox
          inline
          open
          inputValue={query}
          onInputValueChange={setQuery}
          value={pickerValue || (allowEmpty ? '__none__' : null)}
          onValueChange={value => {
            if (value === '__none__') {
              onModelChange('')
              onEffortChange?.('')
              setQuery('')
              setOpen(false)
              return
            }
            if (typeof value === 'string' && value) {
              const pickedIdentity = parseIdentity(value)
              const newSupported = supportedEffortsFor(catalog, codexModels, pickedIdentity)
              const nextEffort = newSupported.length ? preferredEffort(newSupported, effort) : ''
              const resolvedModelId = nextEffort
                ? resolveModelIdForEffort(catalog, codexModels, pickedIdentity, nextEffort)
                : pickedIdentity.modelId
              onModelChange(modelValue(pickedIdentity.providerId, resolvedModelId ?? pickedIdentity.modelId))
              setQuery('')
              if (!showEffort || newSupported.length === 0) setOpen(false)
            }
          }}
        >
          <ComboboxInput
            autoFocus
            showTrigger={false}
            placeholder="Buscar modelo…"
            className="composer-search-input h-9 rounded-none border-0 border-b border-line bg-transparent shadow-none dark:bg-transparent"
          />
          <ComboboxList className="max-h-64 overflow-y-auto">
            {allowEmpty && (!normalizedQuery || 'nenhum'.includes(normalizedQuery)) && (
              <ComboboxGroup key="__none_group__">
                <ComboboxItem key="__none__" value="__none__">
                  {placeholder || 'Nenhum'}
                </ComboboxItem>
              </ComboboxGroup>
            )}
            {renderedGroups.length === 0 && (!allowEmpty || (Boolean(normalizedQuery) && !'nenhum'.includes(normalizedQuery))) && (
              <div className="px-2 py-4 text-center text-sm text-muted-foreground">Nenhum modelo encontrado.</div>
            )}
            {renderedGroups}
          </ComboboxList>
        </Combobox>
        {showEffort && supported.length > 0 && (
          <div className="border-t border-line p-2">
            <div className="mb-1.5 px-1 text-xs font-medium text-muted-foreground">Esforço</div>
            <div className="flex flex-wrap gap-1">
              {supported.map(level => (
                <button
                  key={level}
                  type="button"
                  onClick={() => {
                    const resolvedModelId = resolveModelIdForEffort(catalog, codexModels, identity, level)
                    if (resolvedModelId && resolvedModelId !== identity.modelId) {
                      onModelChange(modelValue(identity.providerId, resolvedModelId))
                    }
                    onEffortChange?.(level)
                    setOpen(false)
                  }}
                  className={cn(
                    'rounded-md border px-2 py-1 text-xs',
                    level === effort
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-ink-secondary hover:bg-surface-hover',
                  )}
                >
                  {EFFORT_LABELS[level] ?? level}
                </button>
              ))}
            </div>
          </div>
        )}
    </ResponsivePopover>
  )
}
