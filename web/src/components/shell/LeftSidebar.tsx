import { ArrowLeftRight, FolderGit2, Map as MapIcon, Plus } from 'lucide-react'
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
 * S1 — barra lateral esquerda (M4 do PLANO-UI-MELHORIAS): `Sidebar` de
 * verdade em vez de `<aside>` artesanal. `collapsible="icon"` encolhe pra
 * um rail de ícones — Conversas e Contexto não cabem como ícone, então
 * somem no rail; Projeto (navegação global) fica.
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
}: {
  workingDirectory: string
  recents: RecentSession[] | null
  recentsLoading: boolean
  ledger: LedgerEntry[] | null
  onNewSession: () => void
  onOpenSession: (session: { sessionId: string; conversationId?: string | null }) => void
  onOpenModels: () => void
  onToggleGraph: () => void
}) {
  return (
    <Sidebar collapsible="icon" className="top-[var(--topbar-h)]">
      <SidebarHeader className="flex-row items-center justify-between gap-1">
        <span
          className="flex min-w-0 items-center gap-1.5 truncate px-1 text-xs text-sidebar-foreground/70 group-data-[collapsible=icon]:hidden"
          title={workingDirectory}
        >
          <FolderGit2 aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{shortenPath(workingDirectory)}</span>
        </span>
        <SidebarTrigger />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>Conversas</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={onNewSession}>
                  <Plus aria-hidden="true" />
                  <span>Nova</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>Recentes</SidebarGroupLabel>
          <SidebarGroupContent>
            {!recents && recentsLoading && <p className="empty-pane-note px-2">Carregando conversas…</p>}
            {recents?.length === 0 && <p className="empty-pane-note px-2">Nenhuma conversa neste projeto ainda.</p>}
            <SidebarMenu>
              {recents?.map(session => (
                <SidebarMenuItem key={`${session.sessionId}:${session.conversationId ?? ''}`}>
                  <SidebarMenuButton
                    isActive={session.active}
                    onClick={() => onOpenSession(session)}
                    tooltip={session.title}
                  >
                    <span
                      className={`session-dot ${session.active ? 'session-dot-active' : 'session-dot-idle'}`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{session.title}</span>
                    <span className="ml-auto shrink-0 text-[10px] text-sidebar-foreground/50">
                      {formatRecentDate(session.lastModified)}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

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

        <SidebarGroup className="mt-auto group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>Contexto</SidebarGroupLabel>
          <SidebarGroupContent>
            <ContextLedger entries={ledger} />
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}
