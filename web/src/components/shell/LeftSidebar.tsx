import { ArrowLeftRight, Circle, CircleAlert, CircleCheck, CircleDashed, CircleX, Construction, FolderGit2, Map as MapIcon } from 'lucide-react'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { ContextLedger, type LedgerEntry } from '@/components/Sidebar'
import { shortenPath } from '@/lib/format'
import {
  getSessionStateLabel,
  type SessionVisualState,
} from './session-state'

export type RuntimeAvailability = 'checking' | 'available' | 'unavailable'

export type RuntimeStatus = {
  status: RuntimeAvailability
  label?: string
  detail?: string
  action?: {
    label: string
    onClick: () => void
    disabled?: boolean
  }
}

export type RuntimeStatuses = {
  claude?: RuntimeStatus
  claudeCode?: RuntimeStatus
  codex?: RuntimeStatus
  kiro?: RuntimeStatus
  antigravity?: RuntimeStatus
}

const RUNTIME_LABELS: Record<RuntimeAvailability, string> = {
  checking: 'Verificando',
  available: 'Disponível',
  unavailable: 'Indisponível',
}

function RuntimeStatusRow({ label, status }: { label: string; status: RuntimeStatus }) {
  const Icon = status.status === 'checking'
    ? CircleDashed
    : status.status === 'available'
      ? CircleCheck
      : CircleX
  const stateLabel = status.label ?? RUNTIME_LABELS[status.status]

  return (
    <div
      className="flex min-w-0 items-center gap-2 rounded-sm px-2 py-1.5 text-xs text-sidebar-foreground/75"
      role="listitem"
      aria-label={`${label}: ${stateLabel}${status.detail ? `. ${status.detail}` : ''}`}
    >
      <Icon
        data-runtime-icon
        className={`size-3.5 shrink-0 ${status.status === 'checking' ? 'animate-pulse text-ink-muted' : status.status === 'available' ? 'text-consensus' : 'text-danger'}`}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span
        data-runtime-status
        className={`shrink-0 text-[10.5px] font-medium ${status.status === 'checking' ? 'text-ink-muted' : status.status === 'available' ? 'text-consensus' : 'text-danger'}`}
        role="status"
        aria-live="polite"
        aria-label={`${label}: ${stateLabel}${status.detail ? `. ${status.detail}` : ''}`}
      >
        {stateLabel}
      </span>
      {status.action && (
        <button
          type="button"
          data-runtime-action
          className="shrink-0 rounded border border-line-strong bg-surface-elevated px-1.5 py-0.5 text-[10px] font-medium text-action hover:border-action/60 hover:text-action-hover disabled:cursor-wait disabled:opacity-50"
          onClick={status.action.onClick}
          disabled={status.action.disabled}
        >
          {status.action.label}
        </button>
      )}
    </div>
  )
}

function BuildingRuntimeRow({ label }: { label: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-sm px-2 py-1.5 text-xs text-sidebar-foreground/55" role="listitem" aria-label={`${label}: Em construção`}>
      <Construction data-runtime-icon className="size-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span data-runtime-status className="shrink-0 text-[10.5px] font-medium text-ink-muted" role="status" aria-label={`${label}: Em construção`}>
        Em construção
      </span>
    </div>
  )
}

/**
 * S1 — barra lateral esquerda (M4 do PLANO-UI-MELHORIAS): `Sidebar` de
 * verdade em vez de `<aside>` artesanal. `collapsible="icon"` encolhe pra
 * um rail de ícones — o histórico fica no topo e não é repetido no rail;
 * Projeto continua identificável quando recolhido.
 */
export function LeftSidebar({
  workingDirectory,
  ledger,
  sessionState = 'idle',
  sessionStatusText = 'Pronto',
  runtimeStatuses,
  onOpenModels,
  onToggleGraph,
}: {
  workingDirectory: string
  ledger: LedgerEntry[] | null
  sessionState?: SessionVisualState
  sessionStatusText?: string
  runtimeStatuses?: RuntimeStatuses
  onOpenModels: () => void
  onToggleGraph: () => void
}) {
  const sessionStateLabel = getSessionStateLabel(sessionState)
  const SessionIcon = sessionState === 'active' || sessionState === 'objected' || sessionState === 'degraded'
    ? CircleAlert
    : sessionState === 'resolved'
      ? CircleCheck
      : Circle

  return (
    <Sidebar collapsible="icon" className="top-[var(--topbar-h)] border-r border-line bg-surface-subtle/80">
      <SidebarHeader className="gap-2 border-b border-line/70 pb-2">
        <div className="flex min-w-0 items-center justify-between gap-1">
          <span
            className="flex min-w-0 items-center gap-1.5 truncate px-1 text-xs text-sidebar-foreground/65 group-data-[collapsible=icon]:hidden"
            title={workingDirectory}
          >
            <FolderGit2 aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">{shortenPath(workingDirectory)}</span>
          </span>
          <SidebarTrigger />
        </div>
        <div
          className="session-rail-summary flex min-w-0 items-center gap-2 rounded-sm border border-line bg-surface/45 px-2 py-1.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:px-0"
          data-session-state-group={sessionState}
        >
          <span
            data-session-rail-signal
            className={`session-rail-signal grid size-5 shrink-0 place-items-center rounded-full border ${
              sessionState === 'active'
                ? 'border-action/50 bg-action-soft text-action-hover'
                : sessionState === 'resolved'
                  ? 'border-consensus/50 bg-consensus-soft text-consensus'
                  : sessionState === 'objected' || sessionState === 'degraded'
                    ? 'border-warning/50 bg-warning-soft text-warning'
                    : 'border-line-strong bg-surface-elevated text-ink-muted'
            }`}
            aria-hidden="true"
          >
            <SessionIcon className="size-3" strokeWidth={2.2} />
          </span>
          <span
            className="flex min-w-0 flex-col leading-tight group-data-[collapsible=icon]:hidden"
            role="status"
            aria-label={`Estado da sessão: ${sessionStateLabel}. ${sessionStatusText}`}
            data-session-state={sessionState}
          >
            <span className="truncate text-[9.5px] font-bold tracking-[0.14em] text-ink-muted">ESTADO DA SESSÃO</span>
            <strong className="truncate text-[12px] font-semibold text-ink-secondary">{sessionStateLabel}</strong>
            <span className="truncate text-[10.5px] text-ink-muted">{sessionStatusText}</span>
          </span>
        </div>
      </SidebarHeader>
      <SidebarContent className="min-h-0 flex-1 overflow-hidden bg-transparent">
        <SidebarGroup>
          <SidebarGroupLabel>Projeto</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={onOpenModels} tooltip="Modelos">
                  <ArrowLeftRight aria-hidden="true" />
                  <span>Modelos</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={onToggleGraph} tooltip="Mapa">
                  <MapIcon aria-hidden="true" />
                  <span>Mapa</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>Runtimes</SidebarGroupLabel>
          <SidebarGroupContent>
            <div className="grid gap-0.5" role="list" aria-label="Disponibilidade dos runtimes">
              <RuntimeStatusRow label="Claude" status={runtimeStatuses?.claude ?? { status: 'checking' }} />
              {runtimeStatuses?.claudeCode && (
                <RuntimeStatusRow label="Claude Code CLI" status={runtimeStatuses.claudeCode} />
              )}
              <RuntimeStatusRow label="Codex" status={runtimeStatuses?.codex ?? { status: 'checking' }} />
              <RuntimeStatusRow label="Kiro" status={runtimeStatuses?.kiro ?? { status: 'checking' }} />
              <RuntimeStatusRow label="Antigravity" status={runtimeStatuses?.antigravity ?? { status: 'checking' }} />
              <BuildingRuntimeRow label="PI" />
              <BuildingRuntimeRow label="Cline" />
            </div>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup className="min-h-0 flex-1 group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>Contexto</SidebarGroupLabel>
          <SidebarGroupContent className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ContextLedger entries={ledger} />
            </div>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
