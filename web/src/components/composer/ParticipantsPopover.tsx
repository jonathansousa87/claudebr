import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemSeparator } from '@/components/ui/item'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ModelPicker } from './ModelPicker'
import { MAX_PARTICIPANTS, type ParticipantSeat } from './types'
import {
  EFFORT_LABELS,
  effortKey,
  parseIdentity,
  preferredEffort,
  selectorOptions,
  supportedEffortsFor,
  type CodexModel,
  type ProviderCatalog,
} from '@/lib/models'

const ROLE_LABELS: Record<ParticipantSeat['access'], string> = {
  repo: 'Lê o código',
  opinion: 'Opina',
}

function RoleDropdown({
  value,
  onChange,
  disabled,
}: {
  value: ParticipantSeat['access']
  onChange: (next: ParticipantSeat['access']) => void
  disabled: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="inline-flex items-center gap-1 rounded-md border border-transparent px-1.5 py-1 text-xs text-ink-secondary hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
        >
          {ROLE_LABELS[value]}
          <ChevronDown aria-hidden="true" className="size-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(Object.keys(ROLE_LABELS) as Array<ParticipantSeat['access']>).map(role => (
          <DropdownMenuItem key={role} onSelect={() => onChange(role)}>
            {ROLE_LABELS[role]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function EffortDropdown({
  levels,
  value,
  onChange,
  disabled,
}: {
  levels: string[]
  value: string
  onChange: (level: string) => void
  disabled: boolean
}) {
  if (!levels.length) {
    return <span className="px-1.5 py-1 text-xs text-ink-muted">Não configurável</span>
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="inline-flex items-center gap-1 rounded-md border border-transparent px-1.5 py-1 text-xs text-ink-secondary hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
        >
          {EFFORT_LABELS[value] ?? (value || 'Esforço')}
          <ChevronDown aria-hidden="true" className="size-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {levels.map(level => (
          <DropdownMenuItem key={level} onSelect={() => onChange(level)}>
            {EFFORT_LABELS[level] ?? level}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ReviewerDropdown({
  value,
  options,
  onChange,
  disabled,
}: {
  value: string
  options: CodexModel[]
  onChange: (value: string) => void
  disabled: boolean
}) {
  const selected = options.find(model => model.id === value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="inline-flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 text-xs text-ink-primary hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
        >
          {selected ? selected.displayName || selected.id : 'Nenhum'}
          <ChevronDown aria-hidden="true" className="size-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onChange('')}>Nenhum</DropdownMenuItem>
        {options.map(model => (
          <DropdownMenuItem key={model.id} onSelect={() => onChange(model.id)}>
            {model.displayName || model.id}
            {model.isDefault ? ' · padrão' : ''}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type Props = {
  seats: ParticipantSeat[]
  onSeatsChange: (next: ParticipantSeat[]) => void
  catalog: ProviderCatalog
  models: Array<{ value: string; displayName?: string }>
  codexModels: CodexModel[]
  disabled: boolean
  showReviewer: boolean
  implementationReviewer: string
  reviewerOptions: CodexModel[]
  onReviewerChange: (value: string) => void
}

/**
 * Assentos vivem aqui — zero por padrão, um `Item` por participante. Portado
 * de `Composer.tsx`'s `fieldset` (Parte 4.1 do PLANO-UI-MELHORIAS).
 */
export function ParticipantsPopover({
  seats,
  onSeatsChange,
  catalog,
  models,
  codexModels,
  disabled,
  showReviewer,
  implementationReviewer,
  reviewerOptions,
  onReviewerChange,
}: Props) {
  const [open, setOpen] = useState(false)
  const options = selectorOptions(catalog, models, codexModels)

  function updateSeat(index: number, next: ParticipantSeat) {
    onSeatsChange(seats.map((seat, seatIndex) => (seatIndex === index ? next : seat)))
  }

  function addSeat() {
    onSeatsChange([...seats, { model: '', effort: '', access: seats.length === 0 ? 'repo' : 'opinion' }])
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="inline-flex h-9 items-center gap-1.5 border border-line-strong bg-transparent px-3 text-sm text-ink-primary shadow-sm hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
        >
          <span aria-hidden="true">◆</span>
          <span>{seats.length} participante{seats.length === 1 ? '' : 's'}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96">
        <div className="mb-2 flex items-center justify-between">
          <PopoverTitle>Quem debate o plano</PopoverTitle>
          <span className="text-xs text-muted-foreground">
            {seats.length} de {MAX_PARTICIPANTS}
          </span>
        </div>

        {seats.length === 0 ? (
          <Empty className="gap-3 border-none p-0 py-4">
            <EmptyHeader className="gap-1.5">
              <EmptyTitle className="text-sm">Só o cérebro conduz este turno.</EmptyTitle>
              <EmptyDescription>
                Nenhum participante extra configurado. O cérebro principal conduz o turno sozinho; adicione um
                quando quiser outra perspectiva.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="gap-1.5">
            {seats.map((seat, index) => {
              const identity = seat.model ? parseIdentity(seat.model) : null
              const supported = identity ? supportedEffortsFor(catalog, codexModels, identity) : []
              return (
                <Item key={index} variant="outline" size="sm" className="gap-2">
                  <ItemMedia variant="icon">
                    <span aria-hidden="true">⬢</span>
                  </ItemMedia>
                  <ItemContent>
                    <ModelPicker
                      catalog={catalog}
                      models={models}
                      codexModels={codexModels}
                      selectedModelValue={seat.model}
                      showEffort={false}
                      disabled={disabled}
                      placeholder="Nenhum"
                      triggerClassName="h-auto border-0 bg-transparent p-0 font-medium shadow-none hover:bg-transparent hover:underline"
                      onModelChange={model => {
                        const seatIdentity = model ? parseIdentity(model) : null
                        const levels = seatIdentity ? supportedEffortsFor(catalog, codexModels, seatIdentity) : []
                        const savedLevel = seatIdentity ? localStorage.getItem(effortKey(seatIdentity.modelId)) : null
                        updateSeat(index, {
                          ...seat,
                          model,
                          effort: seatIdentity && levels.length ? preferredEffort(levels, savedLevel) : '',
                        })
                      }}
                    />
                  </ItemContent>
                  <ItemActions>
                    <RoleDropdown
                      value={seat.access}
                      disabled={disabled}
                      onChange={access => updateSeat(index, { ...seat, access })}
                    />
                    <EffortDropdown
                      levels={supported}
                      value={seat.effort}
                      disabled={disabled || !supported.length}
                      onChange={level => {
                        if (identity) localStorage.setItem(effortKey(identity.modelId), level)
                        updateSeat(index, { ...seat, effort: level })
                      }}
                    />
                    <button
                      type="button"
                      className="rounded-md p-1 text-ink-muted hover:bg-surface-hover hover:text-ink-primary disabled:pointer-events-none disabled:opacity-50"
                      title="Remover participante"
                      aria-label="Remover participante"
                      disabled={disabled}
                      onClick={() => onSeatsChange(seats.filter((_, seatIndex) => seatIndex !== index))}
                    >
                      <span aria-hidden="true">✕</span>
                    </button>
                  </ItemActions>
                </Item>
              )
            })}
          </ItemGroup>
        )}

        <div className="mt-2 flex flex-col gap-2">
          <button
            type="button"
            className="w-fit rounded-md border border-dashed border-line-strong px-3 py-1.5 text-sm text-ink-secondary hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
            disabled={disabled || seats.length >= MAX_PARTICIPANTS}
            onClick={addSeat}
          >
            ＋ Adicionar participante
          </button>
          <p className="text-xs text-ink-muted">
            Quem <strong className="text-ink-secondary">opina</strong> julga pelo texto que recebeu. Quem{' '}
            <strong className="text-ink-secondary">lê o código</strong> abre o projeto — traz evidência melhor e
            custa mais.
          </p>
        </div>

        {showReviewer && (
          <>
            <ItemSeparator className="my-3" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-ink-secondary">Revisa o que foi implementado</span>
              <ReviewerDropdown
                value={implementationReviewer}
                options={reviewerOptions}
                onChange={onReviewerChange}
                disabled={disabled}
              />
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
