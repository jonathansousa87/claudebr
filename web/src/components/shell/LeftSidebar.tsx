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
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/product/EmptyState'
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
            {!recents && recentsLoading && (
              <div className="grid gap-2 px-2 py-2" role="status" aria-label="Carregando conversas">
                {[0, 1, 2].map(index => (
                  <Skeleton className="h-7 w-full rounded-sm" key={index} />
                ))}
              </div>
            )}
            {recents?.length === 0 && (
              <EmptyState
                kind="conversation"
                title="Nenhuma conversa recente"
                description="Inicie uma nova conversa para registrar decisões neste projeto."
                className="min-h-[132px] border-0 bg-transparent p-2"
              />
            )}
            <SidebarMenu>
              {recents?.map(session => (
                <SidebarMenuItem key={`${session.sessionId}:${session.conversationId ?? ''}`}>
                  <SidebarMenuButton
                    isActive={session.active}
                    onClick={() => onOpenSession(session)}
                    tooltip={session.title}
                  >
                    <span
                      className={`session-dot size-1.5 shrink-0 rounded-full ${session.active ? 'session-dot-active bg-consensus shadow-[0_0_6px_rgba(16,185,129,0.5)]' : 'session-dot-idle border-[1.5px] border-ink-muted'}`}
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
