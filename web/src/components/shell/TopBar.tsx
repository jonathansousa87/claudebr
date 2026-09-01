import { Circle, CircleAlert, CircleCheck, PanelRight } from 'lucide-react'

import { NumberTicker, formatTokensCompact, formatUsdTicker } from '@/components/product/NumberTicker'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { shortenPath } from '@/lib/format'
import {
  getSessionStateLabel,
  type SessionVisualState,
} from './session-state'

function SessionStateSignal({ state }: { state: SessionVisualState }) {
  const Icon = state === 'active' || state === 'objected' || state === 'degraded'
    ? CircleAlert
    : state === 'resolved'
      ? CircleCheck
      : Circle
  return (
    <span
      data-session-signal
      className={`session-state-signal session-state-signal-${state} grid size-5 shrink-0 place-items-center rounded-full border ${
        state === 'active'
          ? 'border-action/50 bg-action-soft text-action-hover'
          : state === 'resolved'
            ? 'border-consensus/50 bg-consensus-soft text-consensus'
            : state === 'objected' || state === 'degraded'
              ? 'border-warning/50 bg-warning-soft text-warning'
              : 'border-line-strong bg-surface-elevated text-ink-muted'
      }`}
      aria-hidden="true"
    >
      <Icon className="size-3" strokeWidth={2.2} />
    </span>
  )
}

/**
 * S1 — barra superior (U2). Projeto/sessão e telemetria curta. Custo ao vivo
 * e janela de contexto moram aqui, sempre visíveis — é o dado mais caro do
 * produto, não mora em modal. O modelo fica no Composer e a disponibilidade
 * dos CLIs fica na sidebar, para que o topo não vire painel de configuração.
 * mora no composer (M4.1): é uma escolha por turno, não do produto inteiro.
 */
export function TopBar({
  workingDirectory,
  activeSessionLabel,
  statusText,
  liveCostUsd,
  contextTokens,
  sessionState = 'idle',
  onOpenSessions,
  onToggleRightDrawer,
}: {
  workingDirectory: string
  activeSessionLabel: string
  statusText: string
  liveCostUsd: number | null
  contextTokens: number | null
  sessionState?: SessionVisualState
  onOpenSessions: () => void
  onToggleRightDrawer: () => void
}) {
  const sessionStateLabel = getSessionStateLabel(sessionState)

  return (
    <header className="app-topbar material-chrome sticky top-0 z-30 col-span-full row-start-1 mx-2 my-1.5 flex min-w-0 flex-wrap content-center items-center gap-3 overflow-x-auto overflow-y-hidden rounded-[7px] px-3.5 py-1.5 text-xs max-[820px]:mx-1.5 max-[820px]:gap-1.5 max-[820px]:px-2.5">
      <div className="topbar-identity flex min-w-0 flex-1 items-center gap-2.5 max-[820px]:basis-full max-[820px]:flex-[1_1_100%] max-[820px]:gap-1.5">
        <div className="topbar-brand flex shrink-0 items-center gap-2 text-ink-primary">
          <span className="brand-mark grid size-[22px] shrink-0 place-items-center rounded-xs border border-line-strong bg-surface-elevated text-xs font-bold text-consensus shadow-[0_0_12px_rgba(16,185,129,0.25)]" aria-hidden="true">
            <svg viewBox="0 0 16 16" className="size-3.5 fill-current">
              <circle cx="4" cy="4" r="2" />
              <circle cx="12" cy="4" r="2" />
              <circle cx="8" cy="12" r="2.5" />
              <line x1="4" y1="4" x2="8" y2="12" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
              <line x1="12" y1="4" x2="8" y2="12" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
              <line x1="4" y1="4" x2="12" y2="4" stroke="currentColor" strokeWidth="1.2" opacity="0.6" />
            </svg>
          </span>
          <strong className="tracking-wide">CONSENSO</strong>
        </div>

        <span className="topbar-separator topbar-sep topbar-identity-sep select-none text-ink-subtle max-[820px]:hidden" aria-hidden="true">·</span>

        <div className="topbar-crumb flex min-w-0 shrink items-center gap-1.5 overflow-hidden">
          <span className="topbar-project min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[13.5px] font-semibold text-ink-secondary max-[820px]:hidden" title={workingDirectory}>
            {shortenPath(workingDirectory)}
          </span>
          <span className="topbar-separator strip-sep select-none text-ink-subtle" aria-hidden="true">·</span>
          <button
            className="topbar-session inline-flex min-w-0 items-baseline gap-1.5 rounded-sm border-0 bg-transparent px-1.5 py-0.5 text-[13.5px] text-ink-primary hover:bg-surface-hover"
            type="button"
            title="Histórico e troca de sessões"
            aria-label={activeSessionLabel}
            onClick={onOpenSessions}
          >
            <span className="topbar-session-title max-w-45 overflow-hidden text-ellipsis whitespace-nowrap font-semibold">{activeSessionLabel}</span>
          </button>
          <span className="topbar-separator topbar-session-separator select-none text-ink-subtle max-[820px]:hidden" aria-hidden="true">·</span>
          <span className="topbar-session-state inline-flex min-w-0 shrink items-center gap-1.5 max-[820px]:ml-auto" data-session-state-group={sessionState}>
            <SessionStateSignal state={sessionState} />
            <span
              id="session-status"
              role="status"
              data-session-state={sessionState}
              aria-label={`Sessão: ${sessionStateLabel}. ${statusText}`}
              className="topbar-status flex min-w-0 max-w-52 flex-col overflow-hidden text-ellipsis whitespace-nowrap text-[11px] leading-tight text-ink-muted max-[820px]:max-w-36"
            >
              <strong className="topbar-status-label truncate text-[11.5px] font-semibold text-ink-secondary">{sessionStateLabel}</strong>
              <span className="topbar-status-detail truncate">{statusText}</span>
            </span>
          </span>
        </div>
      </div>

      <div className="topbar-usage order-2 flex shrink-0 items-center gap-3.5 text-[13px] text-ink-muted max-[820px]:flex-1 max-[820px]:gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="topbar-metric metric-cost inline-flex items-baseline gap-1 max-[820px]:text-[11px]" aria-label={`Custo do turno: ${liveCostUsd === null ? 'indisponível' : formatUsdTicker(liveCostUsd)}`}>
              <span className="meta-label text-[10px] font-medium tracking-[0.06em] text-ink-subtle">CUSTO</span>
              <span
                className={`topbar-metric-value shrink-0 whitespace-nowrap font-mono text-[13px] tabular-nums text-ink-primary${liveCostUsd === null ? ' text-ink-muted' : ''}`}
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
        <span className="topbar-separator topbar-sep select-none text-ink-subtle max-[820px]:hidden" aria-hidden="true">·</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="topbar-metric metric-context inline-flex items-baseline gap-1 max-[820px]:text-[11px]" aria-label={`Contexto do turno: ${contextTokens === null ? 'indisponível' : formatTokensCompact(contextTokens)}`}>
              <span className="meta-label text-[10px] font-medium tracking-[0.06em] text-ink-subtle">CONTEXTO</span>
              <span className={`topbar-metric-value shrink-0 whitespace-nowrap font-mono text-[13px] tabular-nums text-ink-primary${contextTokens === null ? ' text-ink-muted' : ''}`}>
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

      <div className="topbar-actions order-3 flex min-w-0 flex-1 items-center justify-end gap-3.5 text-[13px] text-ink-muted max-[820px]:flex-none max-[820px]:gap-1">
        <button
          className="kbd-hint mobile-only hidden items-center gap-1 rounded-sm border border-line-strong bg-surface px-2.5 py-1 font-mono text-xs text-ink-muted hover:text-ink-primary max-[820px]:inline-flex"
          type="button"
          onClick={onToggleRightDrawer}
          aria-label="Abrir orquestração"
        >
          <PanelRight className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </header>
  )
}
