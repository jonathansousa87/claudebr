import { useRef, useState } from 'react'
import { Check, CircleAlert, FileCode2, Info, PanelRight, Search, Sparkles } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ButtonGroup, ButtonGroupSeparator, ButtonGroupText } from '@/components/ui/button-group'
import { AnimatedList } from '@/components/ui/animated-list'
import { Badge } from '@/components/ui/badge'
import { CircuitBoard } from '@/components/ui/circuit-board'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AnimatedBeam } from '@/components/ui/animated-beam'
import { BorderBeam } from '@/components/ui/border-beam'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { DotPattern } from '@/components/ui/dot-pattern'
import { DotmSquare3 } from '@/components/ui/dotm-square-3'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from '@/components/ui/field'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
} from '@/components/ui/input-group'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from '@/components/ui/item'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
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
  SidebarProvider,
} from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { NumberTicker, formatTokensCompact, formatUsdTicker } from '@/components/product/NumberTicker'
import { EmptyState } from '@/components/product/EmptyState'
import { ParticipantCard, RoundSeparator, StatusBand } from '@/components/product/ParticipantCard'
import { ModelPicker } from '@/components/composer/ModelPicker'
import { ModeDropdown } from '@/components/composer/ModeDropdown'
import { ParticipantsPopover } from '@/components/composer/ParticipantsPopover'
import { PermissionPicker } from '@/components/composer/PermissionPicker'
import { DiffPreview } from '@/components/DiffPreview'
import { RichMarkdown } from '@/components/RichMarkdown'
import { modelValue, type CodexModel, type ProviderCatalog } from '@/lib/models'
import type { Mode } from './Composer'
import { Toaster } from '@/components/ui/sonner'
import { toast } from 'sonner'

import { FirstRunWelcome } from '@/components/FirstRunWelcome'
import { TopBar } from '@/components/shell/TopBar'
import { LeftSidebar } from '@/components/shell/LeftSidebar'
import { RightPanel } from '@/components/shell/RightPanel'
import { Composer } from '@/components/Composer'
import { ConversationItemRenderer } from '@/components/ConversationItemRenderer'
import { GenerationIndicator } from '@/components/GenerationIndicator'
import { EMPTY_SELECTION } from '@/components/PromptLibrary'

const DEMO_BUTTON =
  'gallery-demo-button inline-flex h-9 items-center gap-1.5 rounded-md border border-line-strong bg-transparent px-4 text-sm text-ink-primary hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45'
const DEMO_PRIMARY = `${DEMO_BUTTON} primary border-consensus bg-consensus font-semibold text-[#04110a] hover:brightness-105`
const DEMO_DANGER = `${DEMO_BUTTON} danger border-danger bg-danger font-semibold text-white hover:brightness-105`
const GALLERY_SECTION = 'gallery-section mb-9'
const GALLERY_HEADING =
  'mb-3 border-b border-line pb-1.5 text-[11.5px] font-semibold uppercase tracking-[0.1em] text-ink-muted'
const GALLERY_ROW = 'gallery-row flex min-w-0 flex-wrap items-center gap-3.5'

const GALLERY_CATALOG: ProviderCatalog = {
  groups: [
    {
      providerId: 'primary',
      providerLabel: 'Assinatura Anthropic',
      ready: true,
      options: [
        {
          providerId: 'primary',
          modelId: 'claude-opus-4',
          label: 'Opus 4',
          supportedEfforts: ['medium', 'high'],
        },
      ],
    },
  ],
}

// The approval surface is a visual fixture, so relative timestamps must not
// drift while a screenshot suite is running.
const GALLERY_NOW = Date.parse('2026-08-28T18:00:00-03:00')

const GALLERY_CODEX_MODELS: CodexModel[] = [
  { id: 'gpt-5', displayName: 'GPT-5', isDefault: true, supportedEfforts: ['low', 'medium', 'high'] },
]

/**
 * Galeria de componentes e cenas canônicas — rota de desenvolvimento e verificação Playwright (`/galeria`).
 * Todas as cenas canônicas utilizam a árvore de componentes reais de produção (TopBar, LeftSidebar,
 * RightPanel, Composer, ConversationItemRenderer, etc.).
 */
export function Gallery() {
  const [selectOpen, setSelectOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [decisionText, setDecisionText] = useState('')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [mobileInspectorScene, setMobileInspectorScene] = useState<'idle' | 'active' | 'resolved' | null>(null)
  const [galleryMode, setGalleryMode] = useState<Mode>('consensus')
  const beamContainerRef = useRef<HTMLDivElement>(null)
  const beamSourceRef = useRef<HTMLDivElement>(null)
  const beamTargetRef = useRef<HTMLDivElement>(null)

  const toggleMobileInspector = (scene: 'idle' | 'active' | 'resolved') => {
    setMobileInspectorScene(current => current === scene ? null : scene)
  }

  return (
    <TooltipProvider delayDuration={0}>
      <div className="gallery mx-auto min-w-0 max-w-[1240px] px-6 pb-24 pt-8 max-[480px]:px-3">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink-primary">Liquid Instrument · Consensus Lattice</h1>
          <p className="gallery-subtitle text-[13px] text-ink-secondary">
            Galeria viva e superfície de aprovação canônica do Consenso (componentes reais de produção).
          </p>
        </div>
        <Badge variant="outline" className="font-mono text-xs text-consensus border-consensus/30 bg-consensus/10">
          ● Mesa Operacional 2026
        </Badge>
      </div>

      {/* Cenas canônicas de estado real */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Cenas Canônicas de Produção (Liquid Instrument)</h2>

        {/* 1. Cena Ociosa (idle) - Shell real com FirstRunWelcome e Composer em repouso */}
        <div className="mb-10">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-ink-muted">Cena 1 · Ociosa (idle)</span>
            <Badge variant="secondary" className="font-mono text-[10px]">data-visual-state="idle"</Badge>
          </div>
          <div
            data-visual-state="idle"
            className="app-shell relative grid h-[640px] min-h-0 w-full grid-cols-[auto_minmax(0,1fr)_var(--right-w,280px)] grid-rows-[var(--topbar-h)_minmax(0,1fr)] rounded-xl border border-line bg-canvas overflow-hidden shadow-panel [--topbar-h:45px] max-[820px]:grid-cols-[minmax(0,1fr)] max-[820px]:[--topbar-h:80px]"
          >
            <SidebarProvider defaultOpen={true} className="app-left row-start-2 h-full min-h-0 w-auto">
              <LeftSidebar
                workingDirectory="/repo/consenso"
                recents={[]}
                recentsLoading={false}
                ledger={[]}
                sessionState="idle"
                sessionStatusText="Pronto"
                onOpenSession={() => {}}
                onOpenModels={() => {}}
                onToggleGraph={() => {}}
              />
            </SidebarProvider>

            <TopBar
              workingDirectory="/repo/consenso"
              activeSessionLabel="Nova conversa"
              statusText="Pronto"
              liveCostUsd={null}
              contextTokens={null}
              sessionState="idle"
              onOpenSessions={() => {}}
              onToggleRightDrawer={() => toggleMobileInspector('idle')}
            />

            <main className="app-center row-start-2 flex min-w-0 min-h-0 flex-col overflow-hidden">
              <div className="workspace relative grid min-w-0 min-h-0 grid-cols-[minmax(0,1fr)_0] grid-rows-[minmax(0,1fr)_auto]">
                <div className="relative col-start-1 row-start-1 min-w-0 min-h-0">
                  <section
                    className="conversation h-full min-w-0 min-h-0 overflow-y-auto px-[max(24px,calc((100%-var(--measure))/2))] pb-5 pt-6 text-sm max-[820px]:px-3"
                    role="log"
                    aria-label="Conversa"
                  >
                    <FirstRunWelcome />
                  </section>
                </div>
                <Composer
                  busy={false}
                  taskCost={{ kind: 'hidden' }}
                  codexAvailable={true}
                  catalog={GALLERY_CATALOG}
                  commands={[{ name: '/planejar', description: 'Investiga o repositório e elabora o plano' }]}
                  models={[]}
                  codexModels={GALLERY_CODEX_MODELS}
                  selectedModelValue={modelValue('primary', 'claude-opus-4')}
                  effort="medium"
                  permissionMode="default"
                  mode="consensus"
                  onModeChange={() => {}}
                  seats={[]}
                  onSeatsChange={() => {}}
                  groundProof="off"
                  onGroundProofChange={() => {}}
                  libraryOpen={false}
                  librarySelection={EMPTY_SELECTION}
                  onToggleLibrary={() => {}}
                  onLibrarySelectionChange={() => {}}
                  onModelChange={() => {}}
                  onEffortChange={() => {}}
                  onPermissionModeChange={() => {}}
                  onSubmit={async () => {}}
                  onStop={async () => {}}
                  onError={() => {}}
                />
              </div>
            </main>

            <aside className={`app-right relative row-start-2 flex min-h-0 flex-col overflow-hidden border-l border-line bg-surface-subtle${mobileInspectorScene === 'idle' ? ' open' : ''}`}>
              <div className="right-content flex min-h-0 flex-1 flex-col px-3 py-3.5">
                <RightPanel
                  seats={[{ seat: 0, label: 'Cérebro (Opus 4)', runtime: 'claude', access: 'repo', hasModel: true }]}
                  statuses={{}}
                  liveAvailable={false}
                  round={null}
                  contextTokens={null}
                  costUsd={null}
                  activityFeed={[]}
                  touchedFiles={[]}
                  mode="consensus"
                />
              </div>
            </aside>
          </div>
        </div>

        {/* 2. Cena Ativa (active) - Shell real com rodada ativa, streaming e RightPanel ao vivo */}
        <div className="mb-10">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-ink-muted">Cena 2 · Ativa (active)</span>
            <Badge variant="secondary" className="font-mono text-[10px]">data-visual-state="active"</Badge>
          </div>
          <div
            data-visual-state="active"
            className="app-shell relative grid h-[640px] min-h-0 w-full grid-cols-[auto_minmax(0,1fr)_var(--right-w,280px)] grid-rows-[var(--topbar-h)_minmax(0,1fr)] rounded-xl border border-line bg-canvas overflow-hidden shadow-panel [--topbar-h:45px] max-[820px]:grid-cols-[minmax(0,1fr)] max-[820px]:[--topbar-h:80px]"
          >
            <SidebarProvider defaultOpen={true} className="app-left row-start-2 h-full min-h-0 w-auto">
              <LeftSidebar
                workingDirectory="/repo/consenso"
                recents={[
                  { sessionId: 's1', title: 'Isolamento de Runtimes', lastModified: GALLERY_NOW - 1200000, active: true },
                  { sessionId: 's2', title: 'Testes do SDK', lastModified: GALLERY_NOW - 86400000 },
                ]}
                recentsLoading={false}
                ledger={[{ kind: 'decision', text: 'Preservar ambiente limpo', createdAt: GALLERY_NOW - 1800000 }]}
                sessionState="active"
                sessionStatusText="Debatando rodada 2"
                onOpenSession={() => {}}
                onOpenModels={() => {}}
                onToggleGraph={() => {}}
              />
            </SidebarProvider>

            <TopBar
              workingDirectory="/repo/consenso"
              activeSessionLabel="Isolamento de Runtimes"
              statusText="Debatendo rodada 2"
              liveCostUsd={0.42}
              contextTokens={18400}
              sessionState="active"
              onOpenSessions={() => {}}
              onToggleRightDrawer={() => toggleMobileInspector('active')}
            />

            <main className="app-center row-start-2 flex min-w-0 min-h-0 flex-col overflow-hidden">
              <div className="workspace relative grid min-w-0 min-h-0 grid-cols-[minmax(0,1fr)_0] grid-rows-[minmax(0,1fr)_auto]">
                <div className="relative col-start-1 row-start-1 min-w-0 min-h-0">
                  <section
                    className="conversation h-full min-w-0 min-h-0 overflow-y-auto px-[max(24px,calc((100%-var(--measure))/2))] pb-5 pt-6 text-sm max-[820px]:px-3"
                    role="log"
                    aria-label="Conversa"
                  >
                    <ConversationItemRenderer
                      item={{
                        kind: 'user',
                        id: 1,
                        text: 'Proponha uma arquitetura para isolar os perfis de ambiente Claude e Codex sem colisão.',
                        attachments: [],
                        instructions: [],
                      }}
                      richMarkdown={true}
                      streamReveal={false}
                      onInteractionReply={async () => {}}
                    />

                    <RoundSeparator
                      round={1}
                      participants={[
                        { label: 'Claude (Opus 4)', role: 'Sintetizando proposta' },
                        { label: 'Codex (GPT-5)', role: 'Lendo código' },
                      ]}
                    />

                    <ConversationItemRenderer
                      item={{
                        kind: 'assistant',
                        id: 2,
                        origin: 'brain',
                        model: 'claude-opus-4',
                        html: '<p>A spec isola credenciais e configurações em diretórios dedicados (<code>~/.claude</code> e <code>~/.claudebr/profiles/implementer</code>). Nenhuma variável é compartilhada.</p>',
                        text: 'A spec isola credenciais e configurações em diretórios dedicados (`~/.claude` e `~/.claudebr/profiles/implementer`). Nenhuma variável é compartilhada.',
                      }}
                      richMarkdown={true}
                      streamReveal={false}
                      onInteractionReply={async () => {}}
                    />

                    <RoundSeparator
                      round={2}
                      participants={[{ label: 'Codex (GPT-5)', role: 'Executando verificação' }]}
                    />

                    <ConversationItemRenderer
                      item={{
                        kind: 'codex-message',
                        id: 3,
                        speakerLabel: 'Codex (GPT-5)',
                        model: 'gpt-5',
                        html: '<p>Concordo com a separação. Realizando verificação estática das variáveis de ambiente e checagem de colisões nos testes.</p>',
                        text: 'Concordo com a separação. Realizando verificação estática das variáveis de ambiente e checagem de colisões nos testes.',
                      }}
                      richMarkdown={true}
                      streamReveal={false}
                      onInteractionReply={async () => {}}
                    />

                    <GenerationIndicator busy={true} status="Codex executando rodada 2..." responseRevealing={true} />
                  </section>
                </div>
                <Composer
                  busy={true}
                  taskCost={{ kind: 'hidden' }}
                  codexAvailable={true}
                  catalog={GALLERY_CATALOG}
                  commands={[]}
                  models={[]}
                  codexModels={GALLERY_CODEX_MODELS}
                  selectedModelValue={modelValue('primary', 'claude-opus-4')}
                  effort="medium"
                  permissionMode="default"
                  mode="consensus"
                  onModeChange={() => {}}
                  seats={[{ model: modelValue('codex', 'gpt-5'), effort: 'medium', access: 'repo' }]}
                  onSeatsChange={() => {}}
                  groundProof="off"
                  onGroundProofChange={() => {}}
                  libraryOpen={false}
                  librarySelection={EMPTY_SELECTION}
                  onToggleLibrary={() => {}}
                  onLibrarySelectionChange={() => {}}
                  onModelChange={() => {}}
                  onEffortChange={() => {}}
                  onPermissionModeChange={() => {}}
                  onSubmit={async () => {}}
                  onStop={async () => {}}
                  onError={() => {}}
                />
              </div>
            </main>

            <aside className={`app-right relative row-start-2 flex min-h-0 flex-col overflow-hidden border-l border-line bg-surface-subtle${mobileInspectorScene === 'active' ? ' open' : ''}`}>
              <div className="right-content flex min-h-0 flex-1 flex-col px-3 py-3.5">
                <RightPanel
                  seats={[
                    { seat: 0, label: 'Cérebro (Opus 4)', runtime: 'claude', access: 'repo', hasModel: true },
                    { seat: 1, label: 'Codex (GPT-5)', runtime: 'codex', access: 'repo', hasModel: true },
                  ]}
                  statuses={{
                    '0': { state: 'done', verdict: 'agreed' },
                    '1': { state: 'running' },
                  }}
                  liveAvailable={true}
                  round={2}
                  contextTokens={18400}
                  costUsd={0.42}
                  activityFeed={[
                    { agent: 'claude', text: 'Proposta inicial elaborada' },
                    { agent: 'codex', text: 'Executando verificação de arquivos' },
                  ]}
                  touchedFiles={['src/provider-profiles.ts', 'src/provider-profiles.test.ts']}
                  mode="consensus"
                />
              </div>
            </aside>
          </div>
        </div>

        {/* 3. Cena Resolvida (resolved) - Shell real com consenso unânime, plano acordado e prova */}
        <div className="mb-10">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-xs font-semibold uppercase tracking-wider text-ink-muted">Cena 3 · Resolvida (resolved)</span>
            <Badge variant="secondary" className="font-mono text-[10px]">data-visual-state="resolved"</Badge>
          </div>
          <div
            data-visual-state="resolved"
            className="app-shell relative grid h-[640px] min-h-0 w-full grid-cols-[auto_minmax(0,1fr)_var(--right-w,280px)] grid-rows-[var(--topbar-h)_minmax(0,1fr)] rounded-xl border border-line bg-canvas overflow-hidden shadow-panel [--topbar-h:45px] max-[820px]:grid-cols-[minmax(0,1fr)] max-[820px]:[--topbar-h:80px]"
          >
            <SidebarProvider defaultOpen={true} className="app-left row-start-2 h-full min-h-0 w-auto">
              <LeftSidebar
                workingDirectory="/repo/consenso"
                recents={[
                  { sessionId: 's1', title: 'Isolamento de Runtimes', lastModified: GALLERY_NOW - 3600000, active: true },
                ]}
                recentsLoading={false}
                ledger={[{ kind: 'decision', text: 'Concluído com prova executável', createdAt: GALLERY_NOW - 600000 }]}
                sessionState="resolved"
                sessionStatusText="Consenso alcançado"
                onOpenSession={() => {}}
                onOpenModels={() => {}}
                onToggleGraph={() => {}}
              />
            </SidebarProvider>

            <TopBar
              workingDirectory="/repo/consenso"
              activeSessionLabel="Isolamento de Runtimes"
              statusText="Consenso alcançado"
              liveCostUsd={0.68}
              contextTokens={24600}
              sessionState="resolved"
              onOpenSessions={() => {}}
              onToggleRightDrawer={() => toggleMobileInspector('resolved')}
            />

            <main className="app-center row-start-2 flex min-w-0 min-h-0 flex-col overflow-hidden">
              <div className="workspace relative grid min-w-0 min-h-0 grid-cols-[minmax(0,1fr)_0] grid-rows-[minmax(0,1fr)_auto]">
                <div className="relative col-start-1 row-start-1 min-w-0 min-h-0">
                  <section
                    className="conversation h-full min-w-0 min-h-0 overflow-y-auto px-[max(24px,calc((100%-var(--measure))/2))] pb-5 pt-6 text-sm max-[820px]:px-3"
                    role="log"
                    aria-label="Conversa"
                  >
                    <ConversationItemRenderer
                      item={{
                        kind: 'user',
                        id: 1,
                        text: 'Proponha uma arquitetura para isolar os perfis de ambiente Claude e Codex sem colisão.',
                        attachments: [],
                        instructions: [],
                      }}
                      richMarkdown={true}
                      streamReveal={false}
                      onInteractionReply={async () => {}}
                    />

                    <RoundSeparator round={3} />

                    <ConversationItemRenderer
                      item={{
                        kind: 'consensus-status',
                        id: 2,
                        phase: 'reached',
                        label: 'Consenso alcançado na rodada 3',
                      }}
                      richMarkdown={true}
                      streamReveal={false}
                      onInteractionReply={async () => {}}
                    />

                    <ConversationItemRenderer
                      item={{
                        kind: 'plan',
                        id: 3,
                        agreed: true,
                        round: 3,
                        text: '## Plano de implementação: perfis isolados\n\n- [x] Tarefa 1: tipos e resolução\n- [x] Tarefa 2: validação segura\n- [x] Tarefa 3: integração no SDK\n\nPROVA: execute `npm test` para validar o isolamento.',
                        improvements: ['Prova executável registrada no plano acordado.'],
                      }}
                      richMarkdown={true}
                      streamReveal={false}
                      onInteractionReply={async () => {}}
                    />

                    <ConversationItemRenderer
                      item={{
                        kind: 'notice',
                        id: 4,
                        variant: 'success',
                        text: 'O plano técnico foi aprovado e a prova executável passou.',
                      }}
                      richMarkdown={true}
                      streamReveal={false}
                      onInteractionReply={async () => {}}
                    />
                  </section>
                </div>
                <Composer
                  busy={false}
                  taskCost={{ kind: 'hidden' }}
                  codexAvailable={true}
                  catalog={GALLERY_CATALOG}
                  commands={[]}
                  models={[]}
                  codexModels={GALLERY_CODEX_MODELS}
                  selectedModelValue={modelValue('primary', 'claude-opus-4')}
                  effort="medium"
                  permissionMode="default"
                  mode="consensus"
                  onModeChange={() => {}}
                  seats={[{ model: modelValue('codex', 'gpt-5'), effort: 'medium', access: 'repo' }]}
                  onSeatsChange={() => {}}
                  groundProof="on"
                  onGroundProofChange={() => {}}
                  libraryOpen={false}
                  librarySelection={EMPTY_SELECTION}
                  onToggleLibrary={() => {}}
                  onLibrarySelectionChange={() => {}}
                  onModelChange={() => {}}
                  onEffortChange={() => {}}
                  onPermissionModeChange={() => {}}
                  onSubmit={async () => {}}
                  onStop={async () => {}}
                  onError={() => {}}
                />
              </div>
            </main>

            <aside className={`app-right relative row-start-2 flex min-h-0 flex-col overflow-hidden border-l border-line bg-surface-subtle${mobileInspectorScene === 'resolved' ? ' open' : ''}`}>
              <div className="right-content flex min-h-0 flex-1 flex-col px-3 py-3.5">
                <RightPanel
                  seats={[
                    { seat: 0, label: 'Cérebro (Opus 4)', runtime: 'claude', access: 'repo', hasModel: true },
                    { seat: 1, label: 'Codex (GPT-5)', runtime: 'codex', access: 'repo', hasModel: true },
                  ]}
                  statuses={{
                    '0': { state: 'done', verdict: 'agreed' },
                    '1': { state: 'done', verdict: 'agreed' },
                  }}
                  liveAvailable={true}
                  round={3}
                  contextTokens={24600}
                  costUsd={0.68}
                  activityFeed={[
                    { agent: 'claude', text: 'Convergência técnica alcançada' },
                    { agent: 'codex', text: 'Prova executada com exit code 0' },
                  ]}
                  touchedFiles={['src/provider-profiles.ts', 'src/provider-profiles.test.ts']}
                  mode="consensus"
                />
              </div>
            </aside>
          </div>
        </div>

        {/* Casos Auxiliares */}
        <div className="grid gap-4 md:grid-cols-2">
          {/* Objeção */}
          <div data-visual-state="objected" className="rounded-xl border border-line bg-canvas p-4">
            <div className="mb-2 flex items-center justify-between border-b border-line pb-1">
              <span className="font-mono text-xs font-semibold text-warning">Caso Auxiliar · Objeção</span>
              <Badge variant="outline" className="text-[10px] text-warning border-warning/30">objected</Badge>
            </div>
            <ParticipantCard label="Codex" runtime="codex" access="repo" state="done" verdict="objected" evidence={2} />
            <p className="mt-2 text-xs text-ink-muted">A rota é interrompida com diagnóstico claro e contagem de evidências.</p>
          </div>

          {/* Comparação de Materiais */}
          <div data-visual-state="materials-compare" className="rounded-xl border border-line bg-canvas p-4">
            <div className="mb-2 flex items-center justify-between border-b border-line pb-1">
              <span className="font-mono text-xs font-semibold text-ink-secondary">Comparação de Materiais</span>
              <Badge variant="outline" className="text-[10px]">sólido vs chrome</Badge>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="material-solid rounded p-2 text-center">
                <span className="block font-semibold text-ink-primary">Superfície Sólida</span>
                <span className="text-[10px] text-ink-muted">Conversa, Markdown, Código</span>
              </div>
              <div className="material-chrome rounded p-2 text-center">
                <span className="block font-semibold text-ink-primary">Chrome Flutuante</span>
                <span className="text-[10px] text-ink-muted">TopBar, Composer, ⌘K</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Auditoria do conteúdo sólido em cada tema: markdown, código e diff são
          superfícies reais de produção e devem permanecer legíveis sem blur. */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Auditoria de conteúdo · Markdown e diff</h2>
        <div data-gallery-component="theme-content-audit" className="grid min-w-0 gap-4 md:grid-cols-2">
          <div className="min-w-0 rounded-lg border border-line bg-surface p-4">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-muted">Markdown sólido</div>
            <RichMarkdown
              instant
              text={'### Evidência do turno\n\nA alteração mantém o contrato e deixa a prova próxima da decisão.\n\n```ts\nconst theme = "apple"\nreturn theme\n```'}
            />
          </div>
          <DiffPreview
            diff={{
              path: 'src/theme.css',
              operation: 'edit',
              removed: ['--color-canvas: oklch(0.12 0.01 260);'],
              added: ['--color-canvas: oklch(0.17 0.008 255);'],
              truncated: false,
            }}
          />
        </div>
      </section>

      {/* Botão */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Botão</h2>
        <div className={GALLERY_ROW}>
          <Button data-gallery-component="button" variant="outline">Padrão</Button>
          <Button variant="default">Primário</Button>
          <Button variant="destructive">Perigo</Button>
          <Button variant="outline" disabled>
            Desabilitado
          </Button>
          <Button disabled>
            <DotmSquare3 size={16} dotSize={2} color="currentColor" ariaLabel="Carregando" pattern="full" />
            Carregando
          </Button>
        </div>
        <p className="gallery-note mt-2 text-xs text-ink-muted">Carregando usa o loader da própria família — nunca um spinner genérico.</p>
      </section>

      {/* Controles reais do composer */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Controles reais do composer</h2>
        <div
          data-gallery-component="composer-controls"
          className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-subtle p-3 max-[480px]:flex-col max-[480px]:items-stretch"
        >
          <div data-gallery-component="popover" className="min-w-0 max-[480px]:w-full">
            <ModelPicker
              catalog={GALLERY_CATALOG}
              models={[]}
              codexModels={GALLERY_CODEX_MODELS}
              selectedModelValue={modelValue('primary', 'claude-opus-4')}
              effort="medium"
              onModelChange={() => undefined}
              onEffortChange={() => undefined}
              triggerClassName="max-[480px]:w-full max-[480px]:justify-between"
            />
          </div>
          <div data-gallery-component="combobox" className="min-w-0 max-[480px]:w-full">
            <ModelPicker
              catalog={GALLERY_CATALOG}
              models={[]}
              codexModels={GALLERY_CODEX_MODELS}
              selectedModelValue={modelValue('codex', 'gpt-5')}
              effort="medium"
              onModelChange={() => undefined}
              onEffortChange={() => undefined}
              triggerClassName="max-[480px]:w-full max-[480px]:justify-between"
            />
          </div>
          <div data-gallery-component="dropdown-menu" className="max-[480px]:w-full">
            <ModeDropdown mode={galleryMode} consensusAvailable onModeChange={setGalleryMode} />
          </div>
          <div className="max-[480px]:w-full">
            <PermissionPicker
              permissionMode="default"
              onPermissionModeChange={() => undefined}
              showGroundProof
              groundProof="off"
              onGroundProofChange={() => undefined}
            />
          </div>
          <ParticipantsPopover
            seats={[]}
            onSeatsChange={() => undefined}
            catalog={GALLERY_CATALOG}
            models={[]}
            codexModels={GALLERY_CODEX_MODELS}
            disabled={false}
            mode={galleryMode}
            showReviewer
            implementationReviewer=""
            implementationReviewerEffort=""
            onReviewerChange={() => undefined}
            onReviewerEffortChange={() => undefined}
            fallback={{ model: '', effort: '' }}
            fallbackRuntime="codex"
            onFallbackChange={() => undefined}
          />
        </div>
        <p className="gallery-note mt-2 text-xs text-ink-muted">
          Estes são os mesmos seletores do composer: toque em modelo ou participantes para conferir o Sheet em 390px.
        </p>
      </section>

      {/* Primitivas instaladas */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Primitivas instaladas — estados úteis</h2>
        <div className="grid min-w-0 gap-3 md:grid-cols-2">
          <div data-gallery-component="badge" className="min-w-0 rounded-lg border border-line bg-surface-subtle p-3">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge>Em execução</Badge>
              <Badge variant="outline">Aguardando</Badge>
              <Badge variant="destructive">Falhou</Badge>
            </div>
            <ButtonGroup className="max-w-full" data-gallery-component="button-group">
              <Button variant="outline" size="sm">
                <Check aria-hidden="true" /> Aprovar
              </Button>
              <ButtonGroupSeparator />
              <ButtonGroupText>US$ 0,42</ButtonGroupText>
            </ButtonGroup>
          </div>

          <div data-gallery-component="field" className="min-w-0 rounded-lg border border-line bg-surface-subtle p-3">
            <FieldSet className="gap-3">
              <FieldLegend variant="label">Entrada de contexto</FieldLegend>
              <Field orientation="responsive">
                <FieldLabel htmlFor="gallery-target">Arquivo</FieldLabel>
                <FieldContent>
                  <Input data-gallery-component="input" id="gallery-target" defaultValue="src/App.tsx" />
                  <FieldDescription>O caminho fica disponível para quem lê o código.</FieldDescription>
                </FieldContent>
              </Field>
              <FieldSeparator>ou</FieldSeparator>
              <InputGroup data-gallery-component="input-group">
                <InputGroupAddon>
                  <InputGroupText><Search aria-hidden="true" /> Buscar</InputGroupText>
                </InputGroupAddon>
                <InputGroupInput aria-label="Buscar arquivo" placeholder="Nome do arquivo" />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton aria-label="Limpar busca">Limpar</InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              <Label data-gallery-component="label" htmlFor="gallery-notes">Notas</Label>
              <Textarea data-gallery-component="textarea" id="gallery-notes" placeholder="Uma instrução curta…" />
            </FieldSet>
          </div>

          <div data-gallery-component="item" className="min-w-0 rounded-lg border border-line bg-surface-subtle p-3">
            <ItemGroup>
              <Item variant="outline" size="sm">
                <ItemMedia variant="icon"><FileCode2 aria-hidden="true" /></ItemMedia>
                <ItemContent>
                  <ItemTitle>App.tsx</ItemTitle>
                  <ItemDescription>Arquivo incluído na prova do plano.</ItemDescription>
                </ItemContent>
                <ItemActions><Badge variant="secondary">3 KB</Badge></ItemActions>
              </Item>
              <ItemSeparator />
              <Item variant="muted" size="sm">
                <ItemMedia variant="icon"><Sparkles aria-hidden="true" /></ItemMedia>
                <ItemContent>
                  <ItemTitle>Contexto pronto</ItemTitle>
                  <ItemDescription>Uma linha de estado, sem ruído adicional.</ItemDescription>
                </ItemContent>
              </Item>
            </ItemGroup>
          </div>

          <div data-gallery-component="scroll-area" className="min-w-0 rounded-lg border border-line bg-surface-subtle p-3">
            <div className="mb-2 text-xs font-semibold uppercase tracking-[0.08em] text-ink-muted">Atividade recente</div>
            <ScrollArea className="h-24 rounded-md border border-line bg-surface px-2">
              <div className="space-y-2 py-2 text-xs text-ink-secondary">
                <p>Turno 04 · consenso alcançado</p>
                <p>Turno 03 · prova do plano concluída</p>
                <p>Turno 02 · Codex entrou na rodada</p>
                <p>Turno 01 · conversa iniciada</p>
              </div>
            </ScrollArea>
            <Separator data-gallery-component="separator" className="my-3" />
            <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
              <SheetTrigger asChild>
                <Button variant="outline" size="sm" data-gallery-component="sheet">
                  <PanelRight aria-hidden="true" /> Abrir Sheet
                </Button>
              </SheetTrigger>
              <SheetContent side="right">
                <SheetHeader>
                  <SheetTitle>Detalhes da rodada</SheetTitle>
                  <SheetDescription>Superfície lateral para contexto secundário.</SheetDescription>
                </SheetHeader>
                <div className="px-4 text-sm text-ink-secondary">O painel pode ser fechado sem perder o rascunho.</div>
              </SheetContent>
            </Sheet>
          </div>

          <div data-gallery-component="skeleton" className="min-w-0 rounded-lg border border-line bg-surface-subtle p-3">
            <div className="flex items-center gap-3">
              <Skeleton className="size-8 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-3 w-2/3" />
                <Skeleton className="h-3 w-full" />
              </div>
              <span data-gallery-component="spinner"><Spinner aria-label="Carregando atividade" /></span>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <div data-gallery-component="tooltip">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label="Sobre a atividade"><Info aria-hidden="true" /></Button>
                  </TooltipTrigger>
                  <TooltipContent>Dados chegam em tempo real.</TooltipContent>
                </Tooltip>
              </div>
              <div data-gallery-component="hover-card">
                <HoverCard openDelay={0}>
                  <HoverCardTrigger asChild>
                    <button type="button" className="text-xs text-ink-secondary underline underline-offset-2">ver prova</button>
                  </HoverCardTrigger>
                  <HoverCardContent align="start" className="text-xs">A prova guarda o resultado antes da aprovação.</HoverCardContent>
                </HoverCard>
              </div>
            </div>
          </div>

          <div data-gallery-component="animated-list" className="min-w-0 rounded-lg border border-line bg-surface-subtle p-3">
            <AnimatedList delay={160} className="gap-1.5">
              <div className="w-full rounded-md border border-line bg-surface px-3 py-2 text-xs">Cérebro · consenso</div>
              <div className="w-full rounded-md border border-line bg-surface px-3 py-2 text-xs">Codex · prova concluída</div>
              <div className="w-full rounded-md border border-line bg-surface px-3 py-2 text-xs">SOL · concorda</div>
            </AnimatedList>
          </div>

          <div data-gallery-component="circuit-board" className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface-subtle p-3">
            <CircuitBoard
              width={320}
              height={140}
              variant="light"
              className="max-w-full rounded-md border border-line bg-surface"
              nodes={[
                { id: 'plan', x: 52, y: 70, label: 'Plano', status: 'active', size: 'sm' },
                { id: 'proof', x: 160, y: 35, label: 'Prova', status: 'processing' },
                { id: 'consensus', x: 268, y: 70, label: 'Consenso', status: 'active', size: 'sm' },
              ]}
              connections={[
                { from: 'plan', to: 'proof', animated: true },
                { from: 'proof', to: 'consensus', animated: true },
              ]}
            />
          </div>

          <div data-gallery-component="sidebar" className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface-subtle">
            <SidebarProvider
              defaultOpen
              className="h-44 !min-h-0 overflow-hidden"
              style={{ minHeight: '176px' }}
            >
              <Sidebar collapsible="none" className="w-full">
                <SidebarHeader className="p-2">
                  <div className="text-xs font-semibold text-sidebar-foreground">Consenso</div>
                </SidebarHeader>
                <SidebarContent>
                  <SidebarGroup className="p-1.5">
                    <SidebarGroupLabel className="h-6 px-1.5 text-[10px]">Workspace</SidebarGroupLabel>
                    <SidebarGroupContent>
                      <SidebarMenu>
                        <SidebarMenuItem>
                          <SidebarMenuButton isActive size="sm"><FileCode2 aria-hidden="true" /><span>Debate atual</span></SidebarMenuButton>
                        </SidebarMenuItem>
                        <SidebarMenuItem>
                          <SidebarMenuButton size="sm"><CircleAlert aria-hidden="true" /><span>Modelos</span></SidebarMenuButton>
                        </SidebarMenuItem>
                      </SidebarMenu>
                    </SidebarGroupContent>
                  </SidebarGroup>
                </SidebarContent>
              </Sidebar>
            </SidebarProvider>
          </div>
        </div>
      </section>

      {/* Select e Command */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Select e Command (⌘K)</h2>
        <div className={GALLERY_ROW}>
          <Select defaultValue="opus">
            <SelectTrigger aria-label="Seletor fechado">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Assinatura Anthropic</SelectLabel>
                <SelectItem value="opus">Opus</SelectItem>
                <SelectItem value="sonnet">Sonnet</SelectItem>
              </SelectGroup>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Codex</SelectLabel>
                <SelectItem value="gpt-5">GPT-5 · padrão</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          <button className={DEMO_BUTTON} onClick={() => setSelectOpen(true)}>
            Abrir select
          </button>
          {selectOpen && (
            // Estado "aberto", controlado, para inspeção na galeria.
            <Dialog open onOpenChange={setSelectOpen}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Select aberto · com grupos e indisponível</DialogTitle>
                  <DialogDescription>Grupo vazio só aparece quando indisponível — é o que explica por quê.</DialogDescription>
                </DialogHeader>
                <Select defaultValue="gpt-5">
                  <SelectTrigger aria-label="Seletor aberto">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectLabel>Assinatura Anthropic</SelectLabel>
                      <SelectItem value="opus">Opus</SelectItem>
                      <SelectItem value="sonnet">Sonnet</SelectItem>
                    </SelectGroup>
                    <SelectGroup>
                      <SelectLabel>OmniRoute — indisponível (sem configuração)</SelectLabel>
                    </SelectGroup>
                    <SelectGroup>
                      <SelectLabel>Codex</SelectLabel>
                      <SelectItem value="gpt-5">GPT-5 · padrão</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </DialogContent>
            </Dialog>
          )}

          <Command shouldFilter={false} className="command-inline min-w-[260px] rounded-md border border-line-strong bg-surface">
            <CommandInput placeholder="Filtrando…" value="grafo" />
            <CommandList>
              <CommandEmpty>Nenhum comando encontrado.</CommandEmpty>
            </CommandList>
          </Command>

          <button className={DEMO_BUTTON} onClick={() => setCommandOpen(true)}>
            Abrir ⌘K
          </button>
          <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
            <CommandInput placeholder="Digite um comando ou pesquise…" />
            <CommandList>
              <CommandEmpty>Nada encontrado.</CommandEmpty>
              <CommandGroup heading="Sugestões">
                <CommandItem>/planejar</CommandItem>
                <CommandItem>/implementar</CommandItem>
                <CommandItem>/revisar</CommandItem>
              </CommandGroup>
            </CommandList>
          </CommandDialog>
        </div>
      </section>

      {/* Diálogo e faixa de decisão */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Diálogo e faixa de decisão</h2>
        <div className={GALLERY_ROW}>
          <Dialog>
            <DialogTrigger asChild>
              <button className={DEMO_BUTTON}>Uma ação</button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Instalar Impeccable</DialogTitle>
                <DialogDescription>Adiciona orientação de design ao Claude Code e ao Codex neste projeto.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <button className={DEMO_PRIMARY}>Instalar</button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog>
            <DialogTrigger asChild>
              <button className={DEMO_BUTTON}>Três ações</button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Plano acordado</DialogTitle>
                <DialogDescription>O plano está pronto. Decidir aqui é decidir gasto: aprovar libera a implementação.</DialogDescription>
              </DialogHeader>
              <div className="status-band flex items-center gap-2.5 rounded-md border border-warning/35 bg-warning-soft px-4 py-2.5 text-sm" role="status">
                <span aria-hidden="true">◇</span>
                Custo acumulado do turno: <strong className="ticker-figure font-mono text-sm tabular-nums text-ink-primary">US$ 0,42</strong>
              </div>
              <DialogFooter>
                <button className={DEMO_DANGER}>Redirecionar</button>
                <button className={DEMO_BUTTON}>Corrigir</button>
                <button className={DEMO_PRIMARY}>Aprovar</button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog>
            <DialogTrigger asChild>
              <button className={DEMO_BUTTON}>Texto obrigatório</button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Redirecionar o debate</DialogTitle>
                <DialogDescription>Diga ao debate para onde ir. O texto vai junto com a decisão.</DialogDescription>
              </DialogHeader>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary" htmlFor="gallery-decision-text">
                Sua correção
              </label>
              <input
                id="gallery-decision-text"
                type="text"
                value={decisionText}
                onChange={event => setDecisionText(event.target.value)}
                className="h-[34px] w-full rounded-md border border-line-strong bg-surface px-2.5 text-ink-primary outline-none focus:border-action"
              />
              <DialogFooter>
                <button className={DEMO_BUTTON} disabled={decisionText.trim().length === 0}>
                  Enviar
                </button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </section>

      {/* Abas */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Abas</h2>
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">Orquestração</TabsTrigger>
            <TabsTrigger value="b">Atividade</TabsTrigger>
          </TabsList>
          <TabsContent value="a">Duas abas.</TabsContent>
          <TabsContent value="b">Conteúdo da segunda.</TabsContent>
        </Tabs>
        <div className="h-2.5" />
        <Tabs defaultValue="one">
          <TabsList>
            <TabsTrigger value="one">Arquivos</TabsTrigger>
            <TabsTrigger value="two">Histórico</TabsTrigger>
            <TabsTrigger value="three">Rascunho</TabsTrigger>
            <TabsTrigger value="four" disabled>
              Bloqueada
            </TabsTrigger>
          </TabsList>
          <TabsContent value="one">Quatro abas, uma desabilitada.</TabsContent>
          <TabsContent value="two">—</TabsContent>
          <TabsContent value="three">—</TabsContent>
          <TabsContent value="four">—</TabsContent>
        </Tabs>
      </section>

      {/* Cartão de participante */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Cartão de participante</h2>
        <div className="gallery-row flex flex-wrap items-stretch gap-3.5">
          <ParticipantCard label="GLM 5.3" runtime="codex" access="repo" state="queued" />
          <ParticipantCard label="Opus 5" runtime="claude" access="repo" state="running" />
          <ParticipantCard label="SOL" runtime="claude" access="opinion" state="done" verdict="agreed" />
          <ParticipantCard label="Codex" runtime="codex" access="repo" state="done" verdict="objected" evidence={3} />
        </div>
        <p className="gallery-note mt-2 text-xs text-ink-muted">
          A borda animada existe num evento só: `participant_status` vira `running`. Loader some quando vira `done`.
        </p>
      </section>

      {/* Animated Beam */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Animated Beam</h2>
        <div ref={beamContainerRef} className="orchestration-list gallery-beam-demo relative flex flex-col gap-2 overflow-hidden [--participant-row-step:82px]">
          <AnimatedBeam
            className="gallery-beam z-0"
            containerRef={beamContainerRef}
            fromRef={beamSourceRef}
            toRef={beamTargetRef}
            curvature={-24}
            pathColor="var(--color-codex)"
            pathOpacity={0.32}
            pathWidth={1.5}
            gradientStartColor="var(--color-codex)"
            gradientStopColor="var(--color-consensus)"
            duration={2.8}
          />
          <ParticipantCard ref={beamSourceRef} label="Cérebro" runtime="claude" access="opinion" state="done" verdict="agreed" />
          <ParticipantCard ref={beamTargetRef} label="GLM 5.3" runtime="codex" access="repo" state="running" />
        </div>
        <p className="gallery-note mt-2 text-xs text-ink-muted">A luz percorre o caminho enquanto o participante está em execução.</p>
      </section>

      {/* Sonner */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Sonner</h2>
        <div className={GALLERY_ROW}>
          <button
            className={DEMO_BUTTON}
            type="button"
            onClick={() => toast.warning('A conexão foi interrompida.')}
          >
            Mostrar aviso
          </button>
          <button
            className={DEMO_DANGER}
            type="button"
            onClick={() => toast.error('O turno falhou.')}
          >
            Mostrar erro
          </button>
          <button
            className={DEMO_BUTTON}
            type="button"
            onClick={() => toast.info('Transferindo para OmniRoute…')}
          >
            Mostrar informação
          </button>
        </div>
        <p className="gallery-note mt-2 text-xs text-ink-muted">Avisos transitórios saem da conversa e aparecem sem interromper o fluxo.</p>
        <Toaster position="bottom-right" />
      </section>

      {/* Loader dotmatrix */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Loader dotmatrix — cinco cores semânticas</h2>
        <div className={GALLERY_ROW}>
          {[
            ['Claude', 'var(--color-claude)'],
            ['Codex', 'var(--color-codex)'],
            ['Consenso', 'var(--color-consensus)'],
            ['Aviso', 'var(--color-warning)'],
            ['Erro', 'var(--color-danger)'],
          ].map(([label, color]) => (
            <DotmSquare3
              key={label}
              className="gallery-dotmatrix-loader"
              size={24}
              dotSize={3}
              speed={1.35}
              color={color}
              ariaLabel={`Processando ${label}`}
              pattern="full"
            />
          ))}
        </div>
      </section>

      {/* Number Ticker */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Number Ticker</h2>
        <div className={GALLERY_ROW}>
          <div>
            <div className="ticker-figure font-mono text-xl tabular-nums text-ink-primary">
              <NumberTicker value={0.42} format={formatUsdTicker} />
            </div>
            <small className="gallery-note mt-2 text-xs text-ink-muted">Custo ao vivo — sobe quando `usage` chega</small>
          </div>
          <div>
            <div className="ticker-figure font-mono text-xl tabular-nums text-ink-primary">
              <NumberTicker value={18400} format={formatTokensCompact} />
            </div>
            <small className="gallery-note mt-2 text-xs text-ink-muted">Janela de contexto</small>
          </div>
        </div>
      </section>

      {/* Borda animada */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Borda animada — ligada e desligada, lado a lado</h2>
        <div className="gallery-row flex flex-wrap items-stretch gap-3.5">
          <div className="relative overflow-hidden rounded-lg border border-line bg-surface p-[18px] text-[13px]">
            Em execução
            <BorderBeam
              className="gallery-border-beam"
              size={72}
              duration={2.8}
              colorFrom="var(--color-claude)"
              colorTo="var(--color-consensus)"
            />
          </div>
          <div className="relative rounded-lg border border-line bg-surface p-[18px] text-[13px]">Parado</div>
        </div>
      </section>

      {/* Separador de rodada */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Separador de rodada</h2>
        <RoundSeparator round={1} participants={[{ label: 'GLM 5.3', role: 'Lê o código' }, { label: 'SOL', role: 'Opina' }]} />
        <RoundSeparator round={10} participants={[{ label: 'Opus 5', role: 'Sintetizando' }]} />
      </section>

      {/* Faixa de estado do sistema */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Faixa de estado do sistema</h2>
        <div className="grid gap-2">
          <StatusBand variant="warning" message="A prova do plano não pôde ser executada." />
          <StatusBand variant="limit" message="Teto configurado atingido na rodada 4." />
          <StatusBand variant="error" message="Não foi possível conversar com o Claude." />
          <StatusBand variant="impasse" message="Sem consenso após 6 rodadas." />
        </div>
      </section>

      {/* Fundo de pontos — estado vazio */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Fundo de pontos — estado vazio do contexto</h2>
        <div className="relative min-h-[112px] overflow-hidden rounded-lg border border-line bg-surface-subtle">
          <DotPattern className="gallery-dot-pattern text-ink-muted/20" width={18} height={18} />
          <EmptyState kind="context" className="relative z-10 min-h-[112px] border-0 bg-transparent p-3" />
        </div>
      </section>

      {/* Estados vazios */}
      <section className={GALLERY_SECTION}>
        <h2 className={GALLERY_HEADING}>Estados vazios</h2>
        <div className="grid grid-cols-3 gap-3 max-[820px]:grid-cols-1">
          {(['conversation', 'participants', 'context', 'activity', 'skills', 'degraded'] as const).map(kind => (
            <EmptyState key={kind} kind={kind} className="min-h-[176px] p-3" />
          ))}
        </div>
      </section>
      </div>
    </TooltipProvider>
  )
}
