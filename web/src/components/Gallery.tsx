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
import { modelValue, type CodexModel, type ProviderCatalog } from '@/lib/models'
import type { Mode } from './Composer'
import { Toaster } from '@/components/ui/sonner'
import { toast } from 'sonner'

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

const GALLERY_CODEX_MODELS: CodexModel[] = [
  { id: 'gpt-5', displayName: 'GPT-5', isDefault: true, supportedEfforts: ['low', 'medium', 'high'] },
]

/**
 * Galeria de componentes (U1) — rota só de desenvolvimento (`/galeria`).
 * Cada componente que o produto vai usar, vestido com os tokens do projeto e
 * em todos os seus estados. As três decisões que restam fecham aqui, olhando:
 * quanta luminosidade a borda carrega antes de virar neon; quão curto é o
 * movimento padrão e onde ele não existe; qual face carrega número.
 */
export function Gallery() {
  const [selectOpen, setSelectOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [decisionText, setDecisionText] = useState('')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [galleryMode, setGalleryMode] = useState<Mode>('consensus')
  const beamContainerRef = useRef<HTMLDivElement>(null)
  const beamSourceRef = useRef<HTMLDivElement>(null)
  const beamTargetRef = useRef<HTMLDivElement>(null)

  return (
    <TooltipProvider delayDuration={0}>
      <div className="gallery mx-auto min-w-0 max-w-[1080px] px-6 pb-24 pt-8 max-[480px]:px-3">
      <h1 className="text-xl tracking-[0.02em] text-ink-primary">Galeria de componentes</h1>
      <p className="gallery-subtitle mb-7 text-[13px] text-ink-secondary">
        Referência viva do front do Consenso. Toda tela compõe a partir daqui.
      </p>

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
            <ModeDropdown mode={galleryMode} codexAvailable onModeChange={setGalleryMode} />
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
            showReviewer
            implementationReviewer=""
            reviewerOptions={GALLERY_CODEX_MODELS}
            onReviewerChange={() => undefined}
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
