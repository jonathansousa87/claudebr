export type SessionVisualState = 'idle' | 'active' | 'resolved' | 'objected' | 'degraded'

export const SESSION_STATE_LABELS: Record<SessionVisualState, string> = {
  idle: 'Pronto',
  active: 'Em andamento',
  resolved: 'Consenso resolvido',
  objected: 'Objeção aberta',
  degraded: 'Estado degradado',
}

export function getSessionStateLabel(state: SessionVisualState): string {
  return SESSION_STATE_LABELS[state]
}

/** Converte o estado já observado pelo App em um estado visual redundante. */
export function deriveSessionVisualState({
  busy,
  statusText,
}: {
  busy: boolean
  statusText: string
}): SessionVisualState {
  if (busy) return 'active'

  const normalized = statusText.toLocaleLowerCase('pt-BR')
  if (/(impasse|objeção|objeta|veto)/.test(normalized)) return 'objected'
  if (/(indispon|falha|erro|limite|degrad)/.test(normalized)) return 'degraded'
  if (/(consenso|acordad|alcançad|resolvid|concluíd)/.test(normalized)) return 'resolved'
  return 'idle'
}
