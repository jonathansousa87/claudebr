import { useState } from 'react'
import { ChevronDown, Users } from 'lucide-react'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemSeparator } from '@/components/ui/item'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ModelPicker } from './ModelPicker'
import { COMPOSER_TRIGGER_CLASS, MAX_PARTICIPANTS, type FallbackSelection, type ParticipantSeat } from './types'
import { ResponsivePopover } from './ResponsivePopover'
import type { Mode } from '../Composer'
import {
  EFFORT_LABELS,
  effortKey,
  effortKeyForSelection,
  modelValue,
  parseIdentity,
  preferredEffort,
  resolveModelIdForEffort,
  supportedEffortsFor,
  type CodexModel,
  type ProviderCatalog,
} from '@/lib/models'

const ROLE_LABELS: Record<ParticipantSeat['access'], string> = {
  repo: 'Lê o código',
  'repo-read': 'Lê o repositório',
  opinion: 'Opina',
}

const STANDARD_ROLE_OPTIONS: ParticipantSeat['access'][] = ['repo', 'opinion']
const KIRO_ROLE_OPTIONS: ParticipantSeat['access'][] = ['repo-read', 'opinion']

function RoleDropdown({
  value,
  onChange,
  disabled,
  options,
}: {
  value: ParticipantSeat['access']
  onChange: (next: ParticipantSeat['access']) => void
  disabled: boolean
  options: ParticipantSeat['access'][]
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
        {options.map(role => (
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

type Props = {
  seats: ParticipantSeat[]
  onSeatsChange: (next: ParticipantSeat[]) => void
  catalog: ProviderCatalog
  models: Array<{ value: string; displayName?: string }>
  codexModels: CodexModel[]
  disabled: boolean
  mode: Mode
  showReviewer: boolean
  implementationReviewer: string
  implementationReviewerEffort: string
  onReviewerChange: (value: string) => void
  onReviewerEffortChange: (level: string) => void
  fallback: FallbackSelection
  fallbackRuntime: 'claude' | 'codex'
  onFallbackChange: (next: FallbackSelection) => void
}

/**
 * Assentos vivem aqui — zero por padrão, um `Item` por participante. Portado
 * de `Composer.tsx`'s `fieldset` (Parte 4.1 do PLANO-UI-MELHORIAS). No Chat os
 * mesmos assentos viram agentes consultados na conversa; no Consenso eles
 * debatem o plano.
 */
export function ParticipantsPopover({
  seats,
  onSeatsChange,
  catalog,
  models,
  codexModels,
  disabled,
  mode,
  showReviewer,
  implementationReviewer,
  implementationReviewerEffort,
  onReviewerChange,
  onReviewerEffortChange,
  fallback,
  fallbackRuntime,
  onFallbackChange,
}: Props) {
  const [open, setOpen] = useState(false)
  const configuredSeats = seats.filter(seat => Boolean(seat.model)).length
  const pendingSeats = seats.length - configuredSeats
  const pendingLabel = pendingSeats === 1 ? '1 pendente' : `${pendingSeats} pendentes`
  // O esforço do revisor só existe para o modelo que declara níveis: um
  // modelo sem catálogo não oferece o seletor, igual a qualquer outro assento.
  function updateSeat(index: number, next: ParticipantSeat) {
    onSeatsChange(seats.map((seat, seatIndex) => (seatIndex === index ? next : seat)))
  }

  function addSeat() {
    onSeatsChange([...seats, { model: '', effort: '', access: seats.length === 0 ? 'repo' : 'opinion' }])
  }

  return (
    <ResponsivePopover
      open={open}
      onOpenChange={setOpen}
      title={
        <span className="flex items-center justify-between gap-3">
          <span>{mode === 'chat' ? 'Agentes da conversa' : 'Quem debate o plano'}</span>
          <span className="text-xs font-normal text-muted-foreground">
            {configuredSeats} de {MAX_PARTICIPANTS}{pendingSeats > 0 ? ` · ${pendingLabel}` : ''}
          </span>
        </span>
      }
      trigger={
        <button
          type="button"
          disabled={disabled}
          className={COMPOSER_TRIGGER_CLASS}
          aria-label={`${configuredSeats} participante${configuredSeats === 1 ? '' : 's'}${pendingSeats > 0 ? ` · ${pendingLabel}` : ''}`}
          title={mode === 'chat' ? 'Agentes da conversa' : 'Quem debate o plano'}
        >
          <Users aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
          <span aria-hidden="true">{configuredSeats}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
        </button>
      }
      sheetClassName="p-4"
    >
        {seats.length === 0 ? (
          <Empty className="gap-2 border-none p-0 py-2">
            <EmptyHeader className="gap-1">
              <EmptyTitle className="text-sm">Só o cérebro conduz este turno.</EmptyTitle>
              <EmptyDescription className="text-xs leading-snug">
                Nenhum participante extra configurado. Adicione um quando quiser outra perspectiva.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="gap-1.5">
            {seats.map((seat, index) => {
              const identity = seat.model ? parseIdentity(seat.model) : null
              const isKiro = identity?.providerId === 'kiro'
              const isAntigravity = identity?.providerId === 'antigravity'
              const access = isKiro
                ? mode === 'consensus' && seat.access === 'repo-read' ? 'repo-read' : 'opinion'
                : isAntigravity
                  ? 'opinion'
                : seat.access === 'opinion' ? 'opinion' : 'repo'
              const roleOptions = isKiro
                ? mode === 'consensus' ? KIRO_ROLE_OPTIONS : ['opinion' as const]
                : isAntigravity
                  ? ['opinion' as const]
                : STANDARD_ROLE_OPTIONS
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
                      role="participant"
                      selectedModelValue={seat.model}
                      showEffort={false}
                      disabled={disabled}
                      placeholder="Nenhum"
                      triggerClassName="h-auto border-0 bg-transparent p-0 font-medium shadow-none hover:bg-transparent hover:underline"
                      onModelChange={model => {
                        const seatIdentity = model ? parseIdentity(model) : null
                        const levels = seatIdentity ? supportedEffortsFor(catalog, codexModels, seatIdentity) : []
                        const savedLevel = seatIdentity
                          ? localStorage.getItem(effortKeyForSelection(catalog, codexModels, seatIdentity))
                            ?? localStorage.getItem(effortKey(seatIdentity.modelId))
                          : null
                        updateSeat(index, {
                          ...seat,
                          model,
                          access: seatIdentity?.providerId === 'kiro'
                            ? seat.access === 'repo-read' ? 'repo-read' : 'opinion'
                            : seatIdentity?.providerId === 'antigravity'
                              ? 'opinion'
                            : seat.access === 'opinion' ? 'opinion' : 'repo',
                          effort: seatIdentity && levels.length ? preferredEffort(levels, savedLevel) : '',
                        })
                      }}
                    />
                  </ItemContent>
                  <ItemActions>
                    <RoleDropdown
                      value={access}
                      disabled={disabled || roleOptions.length < 2}
                      options={roleOptions}
                      onChange={access => updateSeat(index, { ...seat, access })}
                    />
                    <EffortDropdown
                      levels={supported}
                      value={seat.effort}
                      disabled={disabled || !supported.length}
                      onChange={level => {
                        const resolvedModelId = identity
                          ? resolveModelIdForEffort(catalog, codexModels, identity, level)
                          : undefined
                        const nextModel = identity && resolvedModelId
                          ? modelValue(identity.providerId, resolvedModelId)
                          : seat.model
                        if (identity) {
                          localStorage.setItem(effortKeyForSelection(catalog, codexModels, identity), level)
                        }
                        updateSeat(index, { ...seat, model: nextModel, effort: level })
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

        <div className="mt-2 flex flex-col gap-1.5">
          <button
            type="button"
            className="w-fit rounded-md border border-dashed border-line-strong px-2.5 py-1 text-xs text-ink-secondary hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
            disabled={disabled || seats.length >= MAX_PARTICIPANTS}
            onClick={addSeat}
          >
            ＋ Adicionar participante
          </button>
          <p className="text-xs leading-snug text-ink-muted">
            Quem <strong className="text-ink-secondary">opina</strong> julga pelo texto; quem{' '}
            <strong className="text-ink-secondary">lê o código</strong> abre o projeto e custa mais.
          </p>
        </div>

        <ItemSeparator className="my-2" />
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-xs text-ink-secondary">Fallback do cérebro</span>
            <span className="block text-[10.5px] leading-snug text-ink-muted">Usado uma vez se o runtime principal escalar.</span>
          </div>
          <ModelPicker
            catalog={catalog}
            models={models}
            codexModels={codexModels}
            role="brain-fallback"
            runtime={fallbackRuntime}
            selectedModelValue={fallback.model}
            effort={fallback.effort}
            placeholder="Nenhum fallback"
            triggerClassName="max-w-[10rem] justify-end"
            disabled={disabled}
            onModelChange={model => {
              const identity = model ? parseIdentity(model) : null
              const levels = identity ? supportedEffortsFor(catalog, codexModels, identity) : []
              const savedLevel = identity
                ? localStorage.getItem(effortKeyForSelection(catalog, codexModels, identity))
                  ?? localStorage.getItem(effortKey(identity.modelId))
                : null
              onFallbackChange({
                model,
                effort: identity && levels.length ? preferredEffort(levels, savedLevel) : '',
              })
            }}
            onEffortChange={level => {
              const identity = parseIdentity(fallback.model)
              const resolvedModelId = identity.modelId
                ? resolveModelIdForEffort(catalog, codexModels, identity, level)
                : undefined
              const nextModel = identity.modelId && resolvedModelId
                ? modelValue(identity.providerId, resolvedModelId)
                : fallback.model
              if (identity.modelId) {
                localStorage.setItem(effortKeyForSelection(catalog, codexModels, identity), level)
              }
              onFallbackChange({ ...fallback, model: nextModel, effort: level })
            }}
          />
        </div>

        {showReviewer && (
          <>
            <ItemSeparator className="my-2" />
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="block text-xs text-ink-secondary">Revisa o que foi implementado</span>
                <span className="block text-[10.5px] leading-snug text-ink-muted">Parecer independente após a implementação.</span>
              </div>
              <ModelPicker
                catalog={catalog}
                models={models}
                codexModels={codexModels}
                role="reviewer"
                selectedModelValue={implementationReviewer}
                effort={implementationReviewerEffort}
                placeholder="Nenhum"
                triggerClassName="max-w-[10rem] justify-end"
                disabled={disabled}
                onModelChange={model => {
                  onReviewerChange(model)
                  const identity = model ? parseIdentity(model) : null
                  const levels = identity ? supportedEffortsFor(catalog, codexModels, identity) : []
                  const savedLevel = identity?.modelId
                    ? localStorage.getItem(effortKeyForSelection(catalog, codexModels, identity))
                      ?? localStorage.getItem(effortKey(identity.modelId))
                    : null
                  onReviewerEffortChange(identity && levels.length ? preferredEffort(levels, savedLevel) : '')
                }}
                onEffortChange={level => {
                  const identity = parseIdentity(implementationReviewer)
                  if (identity.modelId) {
                    localStorage.setItem(effortKeyForSelection(catalog, codexModels, identity), level)
                  }
                  onReviewerEffortChange(level)
                }}
              />
            </div>
          </>
        )}
    </ResponsivePopover>
  )
}
