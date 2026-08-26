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
