import { ContextLedger, type LedgerEntry } from '@/components/Sidebar'
import { shortenPath } from '@/lib/format'

export type RecentSession = {
  sessionId: string
  conversationId?: string | null
  title: string
  lastModified: number | string
  active?: boolean
}

function formatRecentDate(value: number | string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const now = Date.now()
  const sameDay = new Date(now).toDateString() === date.toDateString()
  return new Intl.DateTimeFormat('pt-BR', sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: '2-digit' },
  ).format(date)
}

/**
 * S1 — barra lateral esquerda (U2): Conversas (recentes com ponto de estado),
 * Projeto e o ledger de contexto. Colapsa e lembra o estado.
 */
export function LeftSidebar({
  workingDirectory,
  recents,
  recentsLoading,
  ledger,
  onNewSession,
  onOpenSession,
  onOpenModels,
  onToggleGraph,
  onOpenSkills,
}: {
  workingDirectory: string
  recents: RecentSession[] | null
  recentsLoading: boolean
  ledger: LedgerEntry[] | null
  onNewSession: () => void
  onOpenSession: (session: { sessionId: string; conversationId?: string | null }) => void
  onOpenModels: () => void
  onToggleGraph: () => void
  onOpenSkills: () => void
}) {
  return (
    <div className="left-content">
      <div className="left-section-label">Conversas</div>
      <button className="new-session-button-inline" type="button" onClick={onNewSession}>
        <span aria-hidden="true">＋</span> Nova
      </button>

      <div className="left-section-label">Recentes</div>
      <div className="session-recent-list">
        {!recents && recentsLoading && (
          <p className="empty-pane-note">Carregando conversas…</p>
        )}
        {recents?.length === 0 && (
          <p className="empty-pane-note">Nenhuma conversa neste projeto ainda.</p>
        )}
        {recents?.map(session => (
          <button
            key={`${session.sessionId}:${session.conversationId ?? ''}`}
            className="session-recent-entry"
            type="button"
            onClick={() => onOpenSession(session)}
            title={session.title}
          >
            <span className={`session-dot ${session.active ? 'session-dot-active' : 'session-dot-idle'}`} aria-hidden="true" />
            <span className="session-recent-title">{session.title}</span>
            <span className="session-recent-meta">{formatRecentDate(session.lastModified)}</span>
          </button>
        ))}
      </div>

      <div className="left-section-label">Projeto</div>
      <nav className="project-tools-vertical">
        <span className="project-tool-item" title={workingDirectory} style={{ cursor: 'default' }}>
          <span className="project-tool-icon-sm" aria-hidden="true">▸</span>
          <span className="session-recent-title">{shortenPath(workingDirectory)}</span>
        </span>
        <button className="project-tool-item" type="button" onClick={onOpenSkills}>
          <span className="project-tool-icon-sm" aria-hidden="true">✦</span> Skills
        </button>
        <button className="project-tool-item" type="button" onClick={onOpenModels}>
          <span className="project-tool-icon-sm" aria-hidden="true">⇄</span> Modelos
        </button>
        <button className="project-tool-item" type="button" onClick={onToggleGraph}>
          <span className="project-tool-icon-sm" aria-hidden="true">⌗</span> Mapa
        </button>
      </nav>

      <div className="left-section-label">Contexto</div>
      <ContextLedger entries={ledger} />
    </div>
  )
}
