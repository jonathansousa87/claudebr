import { forwardRef } from 'react'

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
    <div className="round-separator flex items-center gap-2.5 py-2.5 text-ink-muted" role="separator" aria-label={`Rodada ${padded}`}>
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

/**
 * Cartão de participante ao vivo. Alimentado por `participant_status`:
 * queued é apagado com ponto oco, running acende borda + loader na cor do
 * runtime, done mostra ponto cheio e a contagem de evidências ou objeções.
 */
export type ParticipantCardProps = {
  label: string
  runtime: 'claude' | 'codex'
  access: 'opinion' | 'repo'
  state: ParticipantState
  verdict?: 'agreed' | 'agreed_with_improvements' | 'objected'
  evidence?: number
}

export const ParticipantCard = forwardRef<HTMLDivElement, ParticipantCardProps>(function ParticipantCard({
  label,
  runtime,
  access,
  state,
  verdict,
  evidence = 0,
}, ref) {
  const runtimeColor = runtime === 'claude' ? 'claude' : 'codex'
  const accessLabel = access === 'repo' ? 'Lê o código' : 'Opina'
  return (
    <div ref={ref} className={cn('participant-card relative z-10 min-w-[180px] overflow-hidden rounded-lg border border-line bg-surface', `participant-card-${state}`, `runtime-${runtimeColor}`, state === 'queued' && 'opacity-55', state === 'running' && 'border-line-strong')}>
      <header className="participant-card-head flex items-center gap-2 border-b border-line px-3.5 py-2.5">
        <span className={cn('state-dot size-2 shrink-0 rounded-full border-[1.5px] border-ink-muted', state !== 'queued' && (runtime === 'claude' ? 'border-claude bg-claude' : 'border-codex bg-codex'))} aria-hidden="true" />
        <strong className="participant-card-label font-mono text-[12.5px] tracking-[0.02em] text-ink-primary">{label}</strong>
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
      <div className="participant-card-body flex items-center gap-2 px-4 py-2.5 text-sm text-ink-secondary">
        <span className="participant-card-role text-ink-muted">{accessLabel}</span>
        {state === 'running' && <span className="participant-card-status">Executando</span>}
        {state === 'queued' && <span className="participant-card-status">Na fila</span>}
        {state === 'done' && verdict && (
          <span className={cn('participant-card-verdict', (verdict === 'agreed' || verdict === 'agreed_with_improvements') ? 'verdict-agreed text-consensus' : 'verdict-objected text-warning')}>
            {verdict === 'agreed' ? '✓ concorda' : verdict === 'agreed_with_improvements' ? '✓ concorda · com melhorias' : '△ objeta'}
            {access === 'repo' && evidence > 0 ? ` · ${evidence} evid.` : ''}
          </span>
        )}
      </div>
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
