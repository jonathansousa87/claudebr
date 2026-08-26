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
    <header className="app-topbar col-span-full row-start-1 flex min-w-0 items-center gap-4 overflow-hidden border-b border-line bg-surface-subtle px-4 py-2 text-xs">
      <div className="topbar-identity flex min-w-0 flex-1 items-center gap-2.5">
        <div className="topbar-brand flex shrink-0 items-center gap-2 text-ink-primary">
          <span className="brand-mark grid size-[22px] shrink-0 place-items-center rounded-sm bg-gradient-to-br from-[#2563eb] to-[#1d4ed8] font-mono text-xs font-bold text-white shadow-[0_0_12px_rgba(37,99,235,0.35)]" aria-hidden="true">C</span>
          <strong>CONSENSO</strong>
        </div>

        <span className="topbar-sep select-none text-ink-subtle" aria-hidden="true">/</span>

        <div className="topbar-crumb flex min-w-0 shrink items-center gap-1.5 overflow-hidden">
          <span className="topbar-project min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[13.5px] font-semibold text-ink-secondary" title={workingDirectory}>
            {shortenPath(workingDirectory)}
          </span>
          <span className="strip-sep select-none text-ink-subtle" aria-hidden="true">·</span>
          <button
            className="topbar-session inline-flex min-w-0 items-baseline gap-1.5 rounded-sm border-0 bg-transparent px-1.5 py-0.5 text-[13.5px] text-ink-primary hover:bg-surface-hover"
            type="button"
            title="Histórico e troca de sessões"
            onClick={onOpenSessions}
          >
            <span className="indicator-label shrink-0 text-xs tracking-[0.1em] text-ink-muted">SESSÃO</span>
            <span className="topbar-session-title max-w-45 overflow-hidden text-ellipsis whitespace-nowrap font-semibold">{activeSessionLabel}</span>
          </button>
          <span id="session-status" role="status" className="topbar-status max-w-50 shrink overflow-hidden text-ellipsis whitespace-nowrap text-[12.5px] text-ink-muted max-[980px]:hidden">
            {statusText}
          </span>
        </div>
      </div>

      <div className="topbar-usage flex shrink-0 items-center gap-3.5 text-[13px] text-ink-muted max-[820px]:gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="topbar-metric metric-cost inline-flex items-baseline gap-1 max-[820px]:text-[11px]" aria-label={`Custo do turno: ${liveCostUsd === null ? 'indisponível' : formatUsdTicker(liveCostUsd)}`}>
              <span className="meta-label text-xs font-bold tracking-[0.1em] text-ink-muted max-[820px]:hidden">CUSTO</span>
              <span
                className={`topbar-metric-value max-w-50 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[13px] tabular-nums text-ink-primary${liveCostUsd === null ? ' text-ink-muted' : ''}`}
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
        <span className="topbar-sep select-none text-ink-subtle max-[820px]:hidden" aria-hidden="true">·</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="topbar-metric metric-context inline-flex items-baseline gap-1 max-[820px]:text-[11px]" aria-label={`Contexto do turno: ${contextTokens === null ? 'indisponível' : formatTokensCompact(contextTokens)}`}>
              <span className="meta-label text-xs font-bold tracking-[0.1em] text-ink-muted max-[820px]:hidden">CONTEXTO</span>
              <span className={`topbar-metric-value max-w-50 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[13px] tabular-nums text-ink-primary${contextTokens === null ? ' text-ink-muted' : ''}`}>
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
      </div>

      <div className="topbar-runtime flex min-w-0 flex-1 items-center justify-end gap-3.5 text-[13px] text-ink-muted max-[820px]:gap-1">
        <span className="topbar-sep topbar-sep-codex select-none text-ink-subtle max-[1120px]:hidden" aria-hidden="true">·</span>
        <span className="topbar-metric metric-codex inline-flex items-baseline gap-1 max-[1120px]:hidden max-[820px]:hidden">
          <span className="meta-label text-xs font-bold tracking-[0.1em] text-ink-muted">CODEX</span>
          <span
            className={`topbar-metric-value max-w-50 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[13px] tabular-nums text-ink-primary${!codexAvailable ? ' text-ink-muted' : ''}`}
            aria-label={codexStatusLabel}
          >
            {codexStatusLabel}
          </span>
        </span>
        <span className="topbar-sep topbar-sep-model select-none text-ink-subtle max-[1280px]:hidden" aria-hidden="true">·</span>
        <span
          className="topbar-metric metric-model inline-flex items-baseline gap-1 max-[1280px]:hidden max-[820px]:hidden"
          title={`Em execução: ${activeModelLabel} · Próximo envio: ${nextTurnLabel}${codexTitle ? ` · Codex: ${codexTitle}` : ''}`}
        >
          <span className="meta-label text-xs font-bold tracking-[0.1em] text-ink-muted">MODELO</span>
          <span className="topbar-metric-value max-w-50 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[13px] tabular-nums text-ink-primary">{nextTurnLabel}</span>
        </span>
        <button className="kbd-hint inline-flex items-center gap-1 rounded-sm border border-line-strong bg-surface px-2.5 py-1 font-mono text-xs text-ink-muted hover:text-ink-primary max-[820px]:hidden" type="button" onClick={onOpenPalette} aria-label="Abrir paleta de comandos">
          <span aria-hidden="true">⌘</span>K
        </button>
        <button
          className="kbd-hint mobile-only hidden items-center gap-1 rounded-sm border border-line-strong bg-surface px-2.5 py-1 font-mono text-xs text-ink-muted hover:text-ink-primary max-[820px]:inline-flex"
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
