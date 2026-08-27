export const MAX_PARTICIPANTS = 4

/**
 * Gatilho compartilhado pelos seletores da barra do composer (modo, modelo,
 * permissão, participantes) — texto + chevron, sem borda nem ícone
 * decorativo. Unificado depois que a revisão visual apontou que cada um
 * tinha sua própria caixa com borda e um glifo unicode diferente.
 */
export const COMPOSER_TRIGGER_CLASS =
  'inline-flex h-8 items-center gap-1 rounded-md px-2 text-sm text-ink-secondary hover:bg-surface-hover hover:text-ink-primary disabled:pointer-events-none disabled:opacity-50 data-[state=open]:bg-surface-hover data-[state=open]:text-ink-primary'

export type ParticipantSeat = {
  model: string
  effort: string
  access: 'repo' | 'opinion'
}

export type FallbackSelection = {
  model: string
  effort: string
}

/** Restores persisted seats to the same repo-first default as the server. */
export function normalizeParticipantSeats(value: unknown): ParticipantSeat[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, MAX_PARTICIPANTS).flatMap(entry => {
    if (!entry || typeof entry !== 'object') return []
    const seat = entry as Record<string, unknown>
    return [{
      model: typeof seat.model === 'string' ? seat.model : '',
      effort: typeof seat.effort === 'string' ? seat.effort : '',
      access: seat.access === 'opinion' ? 'opinion' as const : 'repo' as const,
    }]
  })
}
