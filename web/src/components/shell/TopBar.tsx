import { NumberTicker, formatTokensCompact, formatUsdTicker } from '@/components/product/NumberTicker'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { shortenPath } from '@/lib/format'

/**
 * S1 — barra superior (U2). Projeto/sessão, modelo ativo e ⌘K. Custo ao vivo
 * e janela de contexto moram aqui, sempre visíveis — é o dado mais caro do
 * produto, não mora em modal. O seletor de modo (Chat/Planejamento/Consenso)
 * mora no composer (M4.1): é uma escolha por turno, não do produto inteiro.
 */
export function TopBar({
  workingDirectory,
  activeSessionLabel,
  statusText,
  codexAvailable,
  codexStatusLabel,
  codexTitle,
  activeModelLabel,
  nextTurnLabel,
  liveCostUsd,
  contextTokens,
  onOpenSessions,
  onOpenPalette,
  onToggleRightDrawer,
}: {
  workingDirectory: string
  activeSessionLabel: string
  statusText: string
  codexAvailable: boolean
  codexStatusLabel: string
  codexTitle: string
  activeModelLabel: string
  nextTurnLabel: string
  liveCostUsd: number | null
  contextTokens: number | null
  onOpenSessions: () => void
  onOpenPalette: () => void
  onToggleRightDrawer: () => void
}) {
  return (
    <header className="app-topbar">
      <div className="topbar-brand">
        <span className="brand-mark" aria-hidden="true">C</span>
        <strong>CONSENSO</strong>
      </div>

      <span className="topbar-sep" aria-hidden="true">/</span>

      <div className="topbar-crumb">
        <span className="topbar-project" title={workingDirectory}>
          {shortenPath(workingDirectory)}
        </span>
        <span className="strip-sep" aria-hidden="true">·</span>
        <button
          className="topbar-session"
          type="button"
          title="Histórico e troca de sessões"
          onClick={onOpenSessions}
        >
          <span className="indicator-label">SESSÃO</span>
          <span className="topbar-session-title">{activeSessionLabel}</span>
        </button>
        <span id="session-status" role="status" className="topbar-status">
          {statusText}
        </span>
      </div>

      <div className="topbar-metrics">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="topbar-metric metric-cost">
              <span className="meta-label">CUSTO</span>
              <span
                className={`topbar-metric-value${liveCostUsd === null ? ' text-ink-muted' : ''}`}
                data-testid="live-cost"
                data-value={liveCostUsd ?? undefined}
              >
                {liveCostUsd === null ? (
                  formatUsdTicker(0)
                ) : (
                  <NumberTicker value={liveCostUsd} format={formatUsdTicker} />
                )}
              </span>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {liveCostUsd === null
              ? 'Ainda não há medida deste turno. Custo por tarefa completo chega numa próxima versão do servidor.'
              : 'Custo acumulado neste turno.'}
          </TooltipContent>
        </Tooltip>
        <span className="topbar-sep" aria-hidden="true">·</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="topbar-metric metric-context">
              <span className="meta-label">CONTEXTO</span>
              <span className={`topbar-metric-value${contextTokens === null ? ' text-ink-muted' : ''}`}>
                {contextTokens === null ? (
                  formatTokensCompact(0)
                ) : (
                  <NumberTicker value={contextTokens} format={formatTokensCompact} />
                )}
              </span>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {contextTokens === null ? 'Ainda não há contexto medido neste turno.' : 'Tokens de contexto usados neste turno.'}
          </TooltipContent>
        </Tooltip>
        <span className="topbar-sep" aria-hidden="true">·</span>
        <span className="topbar-metric metric-codex">
          <span className="meta-label">CODEX</span>
          <span
            className="topbar-metric-value"
            aria-label={codexStatusLabel}
            style={!codexAvailable ? { color: 'var(--text-muted)' } : undefined}
          >
            {codexStatusLabel}
          </span>
        </span>
        <span className="topbar-sep" aria-hidden="true">·</span>
        <span
          className="topbar-metric metric-model"
          title={`Em execução: ${activeModelLabel} · Próximo envio: ${nextTurnLabel}${codexTitle ? ` · Codex: ${codexTitle}` : ''}`}
        >
          <span className="meta-label">MODELO</span>
          <span className="topbar-metric-value">{nextTurnLabel}</span>
        </span>
        <button className="kbd-hint" type="button" onClick={onOpenPalette} aria-label="Abrir paleta de comandos">
          <span aria-hidden="true">⌘</span>K
        </button>
        <button
          className="kbd-hint mobile-only"
          type="button"
          onClick={onToggleRightDrawer}
          aria-label="Abrir orquestração"
        >
          ◧
        </button>
      </div>
    </header>
  )
}
