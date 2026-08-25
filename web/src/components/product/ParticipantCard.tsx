import * as React from 'react'

import { cn } from '@/lib/utils'
import { DotMatrixLoader } from './effects'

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
    <div className="round-separator" role="separator" aria-label={`Rodada ${padded}`}>
      <span className="round-separator-circuit" aria-hidden="true">
        <svg viewBox="0 0 120 24" fill="none">
          <path d="M2 12h28M38 12h8M54 12h20M82 12h10M100 12h18" stroke="currentColor" strokeWidth="1" opacity="0.5" />
          <circle cx="34" cy="12" r="3" stroke="currentColor" strokeWidth="1" />
          <circle cx="78" cy="12" r="3" stroke="currentColor" strokeWidth="1" />
        </svg>
      </span>
      <span className="round-separator-label">RODADA {padded}</span>
      {participants.length > 0 && (
        <span className="round-separator-participants">
          {participants.map(participant => (
            <span key={participant.label} className="round-participant">
              {participant.label}
              <small>{participant.role}</small>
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
export function ParticipantCard({
  label,
  runtime,
  access,
  state,
  verdict,
  evidence = 0,
}: {
  label: string
  runtime: 'claude' | 'codex'
  access: 'opinion' | 'repo'
  state: ParticipantState
  verdict?: 'agreed' | 'objected'
  evidence?: number
}) {
  const runtimeColor = runtime === 'claude' ? 'claude' : 'codex'
  const accessLabel = access === 'repo' ? 'Lê o código' : 'Opina'
  return (
    <div className={cn('participant-card', `participant-card-${state}`, `runtime-${runtimeColor}`)}>
      <header className="participant-card-head">
        <span className={cn('state-dot', state === 'done' && 'state-dot-filled')} aria-hidden="true" />
        <strong className="participant-card-label">{label}</strong>
        {state === 'running' && <DotMatrixLoader color={runtimeColor} />}
      </header>
      <div className="participant-card-body">
        <span className="participant-card-role">{accessLabel}</span>
        {state === 'running' && <span className="participant-card-status">Executando</span>}
        {state === 'queued' && <span className="participant-card-status">Na fila</span>}
        {state === 'done' && verdict && (
          <span className={cn('participant-card-verdict', verdict === 'agreed' ? 'verdict-agreed' : 'verdict-objected')}>
            {verdict === 'agreed' ? `✓ concorda` : `△ objeta`}
            {access === 'repo' && evidence > 0 ? ` · ${evidence} evid.` : ''}
          </span>
        )}
      </div>
    </div>
  )
}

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
    <div className={cn('status-band', `status-band-${band.tone}`)} role="status">
      <span className="status-band-icon" aria-hidden="true">
        {band.icon}
      </span>
      <strong>{band.label}</strong>
      <span className="status-band-message">{message}</span>
    </div>
  )
}
