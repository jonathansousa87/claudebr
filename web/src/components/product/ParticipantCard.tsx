import { forwardRef } from 'react'
import { ChevronDown, Circle, CircleAlert, CircleCheck, Loader2 } from 'lucide-react'

import { BorderBeam } from '@/components/ui/border-beam'
import { DotmSquare3 } from '@/components/ui/dotm-square-3'
import { cn } from '@/lib/utils'

/**
 * Separador de rodada (padrão componentry — circuit board): marca onde uma
 * rodada do debate começa e quem entrou nela. Fundo circuito também serve ao
 * estado vazio do contexto.
 */
export function RoundSeparator({
  round,
  participants = [],
}: {
  round: number
  participants?: Array<{ label: string; role: string }>
}) {
  const padded = String(round).padStart(2, '0')
  return (
    <div className="round-separator relative flex min-w-0 flex-wrap items-center gap-2.5 py-2.5 text-ink-muted" data-round={round} role="separator" aria-label={`Rodada ${padded}`}>
      <span className="round-separator-circuit inline-flex h-6 w-[120px]" aria-hidden="true">
        <svg className="size-full" viewBox="0 0 120 24" fill="none">
          <path d="M2 12h28M38 12h8M54 12h20M82 12h10M100 12h18" stroke="currentColor" strokeWidth="1" opacity="0.5" />
          <circle cx="34" cy="12" r="3" stroke="currentColor" strokeWidth="1" />
          <circle cx="78" cy="12" r="3" stroke="currentColor" strokeWidth="1" />
        </svg>
      </span>
      <span className="round-separator-label font-mono text-[12.5px] tracking-[0.14em] text-ink-secondary">RODADA {padded}</span>
      {participants.length > 0 && (
        <span className="round-separator-participants ml-auto inline-flex gap-2">
          {participants.map(participant => (
              <span key={participant.label} className="round-participant inline-flex flex-col rounded-xs border border-line bg-surface-subtle px-2 py-0.5 text-[11px] text-ink-secondary">
              {participant.label}
              <small className="text-ink-muted">{participant.role}</small>
            </span>
          ))}
        </span>
      )}
    </div>
  )
}

export type ParticipantState = 'queued' | 'running' | 'done'
export type ParticipantVerdict = 'agreed' | 'agreed_with_improvements' | 'objected'

/**
 * Cartão de participante ao vivo. Alimentado por `participant_status`:
 * queued é apagado com ponto oco, running acende borda + loader na cor do
 * runtime, done mostra ponto cheio e a contagem de evidências ou objeções.
 */
export type ParticipantCardProps = {
  label: string
  runtime: 'claude' | 'codex' | 'kiro' | 'antigravity'
  access: 'opinion' | 'repo' | 'repo-read' | 'repo-write'
  state: ParticipantState
  verdict?: ParticipantVerdict
  evidence?: number
  /** Compact mode is used by the evidence inspector rail. */
  compact?: boolean
}

const STATE_LABELS: Record<ParticipantState, string> = {
  queued: 'Na fila',
  running: 'Executando',
  done: 'Concluído',
}

export const ParticipantCard = forwardRef<HTMLDivElement, ParticipantCardProps>(function ParticipantCard({
  label,
  runtime,
  access,
  state,
  verdict,
  evidence = 0,
  compact = false,
}, ref) {
  // Kiro has no dedicated design token yet; action keeps it distinct from
  // Claude/Codex without pretending it is either runtime.
  const runtimeColor = runtime === 'claude' ? 'claude' : runtime === 'codex' ? 'codex' : 'action'
  const runtimeLabel = runtime === 'claude' ? 'Claude' : runtime === 'codex' ? 'Codex' : runtime === 'kiro' ? 'Kiro' : 'Antigravity'
  const stateLabel = STATE_LABELS[state]
  const accessLabel = access === 'repo'
    ? 'Lê o código'
    : access === 'repo-read'
      ? 'Lê o repositório'
      : access === 'repo-write'
        ? 'Lê e altera o código'
        : 'Opina'
  const StateIcon = state === 'running' ? Loader2 : state === 'done' ? (verdict === 'objected' ? CircleAlert : CircleCheck) : Circle
  const verdictLabel = verdict === 'agreed'
    ? '✓ concorda'
    : verdict === 'agreed_with_improvements'
      ? '✓ concorda · com melhorias'
      : verdict === 'objected'
        ? '△ objeta'
        : null
  return (
    <div
      ref={ref}
      className={cn(
        'participant-card relative z-10 min-w-0 overflow-hidden rounded-sm border border-line bg-surface',
        `participant-card-${state}`,
        `runtime-${runtimeColor}`,
        state === 'queued' && 'opacity-65',
        state === 'running' && 'border-line-strong',
        compact ? 'participant-card-compact' : 'participant-card-expanded',
      )}
      data-participant-state={state}
      data-participant-verdict={verdict ?? 'pending'}
      data-participant-runtime={runtime}
      aria-label={`${label}: ${stateLabel}`}
    >
      <header className="participant-card-head flex items-center gap-2 border-b border-line px-3 py-2">
        <span className={cn('state-dot grid size-5 shrink-0 place-items-center rounded-full border', state === 'queued' ? 'border-line-strong text-ink-muted' : runtime === 'claude' ? 'border-claude/55 bg-claude-soft text-claude' : runtime === 'codex' ? 'border-codex/55 bg-codex-soft text-codex' : 'border-action/55 bg-action-soft text-action')} aria-hidden="true">
          <StateIcon className={cn('size-3', state === 'running' && 'animate-none')} strokeWidth={2.1} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <strong className="participant-card-label truncate font-mono text-[12px] tracking-[0.02em] text-ink-primary">{label}</strong>
          <span className="participant-card-runtime text-[10px] uppercase tracking-[0.1em] text-ink-muted">{runtimeLabel}</span>
        </span>
        {state === 'running' && (
          <DotmSquare3
            size={16}
            dotSize={2}
            speed={1.35}
            color={`var(--color-${runtimeColor})`}
            ariaLabel="Processando"
            pattern="full"
            className="ml-auto shrink-0"
          />
        )}
      </header>
      <div className="participant-card-body flex items-center gap-2 px-3 py-2 text-[12px] text-ink-secondary">
        <span className="participant-card-status font-medium" aria-hidden="true">Estado: <span>{stateLabel}</span></span>
        <span className="sr-only">Estado: {stateLabel}</span>
        {state === 'done' && verdictLabel && (
          <span className={cn('participant-card-verdict ml-auto text-right', verdict === 'objected' ? 'verdict-objected text-warning' : 'verdict-agreed text-consensus')}>
            {verdictLabel}
            {(access === 'repo' || access === 'repo-read') && evidence > 0 ? ` · ${evidence} evid.` : ''}
          </span>
        )}
      </div>
      <details className="participant-evidence border-t border-line/70">
        <summary className="disclosure-summary flex cursor-pointer list-none items-center gap-1.5 px-3 py-1.5 text-[10.5px] font-medium text-ink-muted hover:text-ink-secondary">
          <ChevronDown className="size-3 transition-transform [details[open]>&]:rotate-180" aria-hidden="true" />
          <span>Revelar evidência</span>
        </summary>
        <div className="participant-evidence-content grid gap-1 px-3 pb-2.5 text-[11px] text-ink-muted">
          <span>Papel: {accessLabel}</span>
          <span>{evidence > 0 ? `${evidence} registro${evidence === 1 ? '' : 's'} de evidência` : 'Nenhum registro de evidência ainda'}</span>
        </div>
      </details>
      {state === 'running' && (
        <BorderBeam
          className="participant-border-beam"
          size={72}
          duration={2.8}
          colorFrom={`var(--color-${runtimeColor})`}
          colorTo="var(--color-consensus)"
          borderWidth={1}
        />
      )}
    </div>
  )
})

const BAND_VARIANTS = {
  warning: { icon: '△', label: 'Aviso', tone: 'warning' },
  limit: { icon: '⏸', label: 'Limite atingido', tone: 'warning' },
  error: { icon: '✕', label: 'Erro', tone: 'danger' },
  impasse: { icon: '⊘', label: 'Impasse', tone: 'danger' },
} as const

/** Faixa de estado do sistema: aviso, limite atingido, erro, impasse. */
export function StatusBand({
  variant,
  message,
}: {
  variant: keyof typeof BAND_VARIANTS
  message: string
}) {
  const band = BAND_VARIANTS[variant]
  return (
    <div className={cn('status-band flex items-center gap-2.5 rounded-md border border-line-strong bg-surface px-4 py-2.5 text-sm', `status-band-${band.tone}`, band.tone === 'warning' ? 'border-warning/35 bg-warning-soft' : 'border-danger/35 bg-danger-soft')} role="status">
      <span className={cn('status-band-icon text-[13px]', band.tone === 'warning' ? 'text-warning' : 'text-danger')} aria-hidden="true">
        {band.icon}
      </span>
      <strong>{band.label}</strong>
      <span className="status-band-message text-ink-secondary">{message}</span>
    </div>
  )
}
