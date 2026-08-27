import { useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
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
  modelValue,
  parseIdentity,
  selectorOptions,
  supportedEffortsFor,
  type CodexModel,
  type ProviderCatalog,
} from '@/lib/models'
import { COMPOSER_TRIGGER_CLASS } from './types'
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
  runtime?: 'claude' | 'codex'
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
}: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const options = useMemo(() => {
    const all = selectorOptions(catalog, models, codexModels)
    if (!runtime) return all
    return all
      .filter(({ group }) => (runtime === 'codex' ? group.providerId === 'codex' : group.providerId !== 'codex'))
      .map(entry => ({ ...entry, options: entry.options }))
  }, [catalog, models, codexModels, runtime])
  const identity = useMemo(() => parseIdentity(selectedModelValue), [selectedModelValue])
  const supported = useMemo(
    () => supportedEffortsFor(catalog, codexModels, identity),
    [catalog, codexModels, identity],
  )

  const selectedLabel = useMemo(() => {
    for (const { options: groupOptions } of options) {
      const match = groupOptions.find(
        option => option.providerId === identity.providerId && option.modelId === identity.modelId,
      )
      if (match) return match.label || match.modelId
    }
    return placeholder
  }, [options, identity, placeholder])

  const normalizedQuery = query.trim().toLowerCase()

  const renderedGroups = options
    .map(({ group, options: groupOptions }) => {
      if (group.ready === false) {
        return (
          <ComboboxGroup key={`${group.providerId}:${group.providerLabel}`}>
            <ComboboxLabel>{`${group.providerLabel} — indisponível (${group.issue ?? 'sem configuração'})`}</ComboboxLabel>
            <div className="px-2 py-1.5 text-xs text-muted-foreground">
              Nenhum modelo registrado · abra Modelos para configurar o OmniRoute.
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
    .filter((node): node is JSX.Element => node !== null)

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
          className={cn(COMPOSER_TRIGGER_CLASS, triggerClassName)}
        >
          <span className="max-w-40 truncate">{selectedLabel}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
        </button>
      }
      popoverClassName="p-0"
      sheetClassName="p-4"
    >
        <Combobox
          inline
          open
          inputValue={query}
          onInputValueChange={setQuery}
          value={selectedModelValue || null}
          onValueChange={value => {
            if (typeof value === 'string' && value) {
              onModelChange(value)
              setQuery('')
              const newSupported = supportedEffortsFor(catalog, codexModels, parseIdentity(value))
              if (!showEffort || newSupported.length === 0) setOpen(false)
            }
          }}
        >
          <ComboboxInput
            autoFocus
            showTrigger={false}
            placeholder="Buscar modelo…"
            className="border-0 border-b border-border"
          />
          <ComboboxList className="max-h-64 overflow-y-auto">
            {renderedGroups.length === 0 && (
              <div className="px-2 py-4 text-center text-sm text-muted-foreground">Nenhum modelo encontrado.</div>
            )}
            {renderedGroups}
          </ComboboxList>
        </Combobox>
        {showEffort && supported.length > 0 && (
          <div className="border-t border-border p-2">
            <div className="mb-1.5 px-1 text-xs font-medium text-muted-foreground">Esforço</div>
            <div className="flex flex-wrap gap-1">
              {supported.map(level => (
                <button
                  key={level}
                  type="button"
                  onClick={() => {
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
