import { useRef } from 'react'
import { Info } from 'lucide-react'

import { AnimatedBeam } from '@/components/ui/animated-beam'
import { CircuitBoard } from '@/components/ui/circuit-board'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { EmptyState } from '@/components/product/EmptyState'
import { ParticipantCard, type ParticipantState, type ParticipantVerdict } from '@/components/product/ParticipantCard'
import type { Mode } from '@/components/Composer'
import { ThemeSelector } from './ThemeSelector'

export type SeatSummary = {
  /** Server-assigned seat; the brain is always 0. */
  seat: number
  label: string
  runtime: 'claude' | 'codex' | 'kiro' | 'antigravity'
  access: 'opinion' | 'repo' | 'repo-read' | 'repo-write'
  /** `false` só quando o assento ainda não tem modelo escolhido — sem cartão. */
  hasModel?: boolean
}

export type ParticipantStatusMap = Record<
  string,
  { state: ParticipantState; verdict?: ParticipantVerdict; evidence?: number; round?: number }
>

export type TopologySummary = {
  total: number
  completed: number
  running: number
  queued: number
  agreed: number
  objected: number
}

export function summarizeTopology(
  seats: SeatSummary[],
  statuses: ParticipantStatusMap,
  liveAvailable: boolean,
): TopologySummary {
  const visibleSeats = seats.filter(seat => seat.hasModel !== false)
  // The brain is a real node in participant_status too; counting it keeps
  // the summary truthful when the whole topology reaches a settled state.
  const trackedSeats = visibleSeats
  const stateFor = (seat: SeatSummary): ParticipantStatusMap[string] | undefined => (
    liveAvailable ? statuses[String(seat.seat)] : undefined
  )
  return {
    total: visibleSeats.length,
    completed: trackedSeats.filter(seat => stateFor(seat)?.state === 'done').length,
    running: trackedSeats.filter(seat => stateFor(seat)?.state === 'running').length,
    queued: trackedSeats.filter(seat => (stateFor(seat)?.state ?? 'queued') === 'queued').length,
    agreed: trackedSeats.filter(seat => {
      const verdict = stateFor(seat)?.verdict
      return stateFor(seat)?.state === 'done' && (verdict === 'agreed' || verdict === 'agreed_with_improvements')
    }).length,
    objected: trackedSeats.filter(seat => stateFor(seat)?.state === 'done' && stateFor(seat)?.verdict === 'objected').length,
  }
}

function TurnCircuit({
  seats,
  statuses,
}: {
  seats: SeatSummary[]
  statuses: ParticipantStatusMap
}) {
  const circuitSeats = seats.slice(0, 5)
  const firstSeat = circuitSeats[0]
  if (!firstSeat) return null
  const circuitWidth = 256
  const nodeInset = 28

  const nodes = circuitSeats.map((seat, index) => {
    const participantStatus = statuses[String(seat.seat)]
    const status = participantStatus?.state ?? 'queued'
    const semanticStatus = status === 'done'
      ? participantStatus?.verdict === 'objected'
        ? 'objected' as const
        : participantStatus?.verdict === 'agreed' || participantStatus?.verdict === 'agreed_with_improvements'
          ? 'agreed' as const
          : 'done' as const
      : status
    const x = circuitSeats.length === 1
      ? circuitWidth / 2
      : nodeInset + (index * (circuitWidth - nodeInset * 2)) / (circuitSeats.length - 1)
    return {
      id: `seat-${index}`,
      x,
      y: 54,
      label: index === 0 ? 'C' : `P${seat.seat}`,
      size: index === 0 ? 'lg' as const : 'sm' as const,
      status: semanticStatus,
      accentColor: seat.runtime === 'claude'
        ? 'var(--color-claude)'
        : seat.runtime === 'codex'
          ? 'var(--color-codex)'
          : 'var(--color-action)',
    }
  })

  const connections = nodes.slice(1).map((node, index) => ({
    from: nodes[0]!.id,
    to: node.id,
    animated: statuses[String(circuitSeats[index + 1]!.seat)]?.state === 'running',
    color: 'var(--color-graph-trace)',
    pulseColor: circuitSeats[index + 1]?.runtime === 'claude'
      ? 'var(--color-claude)'
      : circuitSeats[index + 1]?.runtime === 'codex'
        ? 'var(--color-codex)'
        : 'var(--color-action)',
  }))

  return (
    <CircuitBoard
      aria-label="Diagrama do turno"
      className="orchestration-circuit mb-2 rounded-md border border-line bg-surface-subtle"
      nodes={nodes}
      connections={connections}
      width={circuitWidth}
      height={112}
      gridSize={16}
      gridColor="var(--color-graph-grid)"
      traceColor="var(--color-graph-trace-strong)"
      pulseColor="var(--color-consensus)"
      nodeColor="var(--color-graph-node)"
      pulseSpeed={2.8}
      traceWidth={1}
      variant="auto"
    />
  )
}

/**
 * S4 — painel de orquestração (U2). Alimentado por `participant_status`.
 * Sem o evento, os cartões ficam em `queued` a conversa inteira com a nota
 * "Estado ao vivo indisponível" — degradação nomeada, nunca painel que some.
 *
 * U3 — em Chat o painel mostra só contexto e custo: sem rodada, sem cartões.
 */
function OrchestrationPane({
  seats,
  statuses,
  liveAvailable,
  round,
  contextTokens,
  costUsd,
  mode,
}: {
  seats: SeatSummary[]
  statuses: ParticipantStatusMap
  liveAvailable: boolean
  round: number | null
  contextTokens: number | null
  costUsd: number | null
  mode: Mode
}) {
  const orchestrationRef = useRef<HTMLDivElement>(null)
  const brainCardRef = useRef<HTMLDivElement>(null)
  const runningCardRef = useRef<HTMLDivElement>(null)
  const chat = mode === 'chat'
  const brain = seats[0]
  const visibleSeats = seats.filter(seat => seat.hasModel !== false)
  const beamSource = brain && brain.hasModel !== false ? brain : undefined
  const runningParticipant = !chat && liveAvailable && beamSource
    ? visibleSeats
        .slice(1)
        .map(seat => ({ seat, status: statuses[String(seat.seat)] }))
        .find(entry => entry.status?.state === 'running')
    : undefined
  return (
    <div>
      {!chat && liveAvailable && visibleSeats.length > 0 && (
        <div className="orchestration-circuit-scroll max-w-full overflow-x-auto">
          <TurnCircuit seats={visibleSeats} statuses={statuses} />
        </div>
      )}
      <dl className="orchestration-meta grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 py-2.5 pb-1 text-[13px] text-ink-muted">
        {!chat && (
          <>
            <dt className="text-[10px] font-medium tracking-[0.06em] text-ink-subtle">RODADA</dt>
            <dd className="text-right font-mono tabular-nums text-ink-primary">{round === null ? '—' : `${String(round).padStart(2, '0')} / 10`}</dd>
          </>
        )}
        <dt className="text-[10px] font-medium tracking-[0.06em] text-ink-subtle">CONTEXTO</dt>
        <dd className="text-right font-mono tabular-nums text-ink-primary">{contextTokens === null ? '—' : formatTokens(contextTokens)}</dd>
        <dt className="text-[10px] font-medium tracking-[0.06em] text-ink-subtle">CUSTO</dt>
        <dd className="text-right font-mono tabular-nums text-ink-primary">{costUsd === null ? '—' : formatUsd(costUsd)}</dd>
      </dl>
      {chat ? (
        visibleSeats.length > 1 ? (
          // Chat com agentes: os assentos configurados aparecem como
          // consultados na conversa — sem rodada, sem veredito, sem debate.
          <div ref={orchestrationRef} className="orchestration-list relative flex flex-col gap-2 [--participant-row-step:82px]">
            {visibleSeats.slice(1).map(seat => {
              const status = liveAvailable ? statuses[String(seat.seat)] : undefined
              return (
                <ParticipantCard
                  key={seat.seat}
                  label={seat.label}
                  runtime={seat.runtime}
                  access={seat.access}
                  state={status?.state ?? 'queued'}
                  verdict={status?.verdict}
                  evidence={status?.evidence ?? 0}
                  compact
                />
              )
            })}
            {!liveAvailable && <EmptyState kind="degraded" className="mt-1 min-h-0 border-0 bg-transparent px-1 py-3" />}
          </div>
        ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className="orchestration-chat-note mt-3 inline-flex items-center gap-1.5 rounded-xs border-0 bg-transparent p-0 text-[12.5px] leading-normal text-ink-muted hover:text-ink-primary"
              type="button"
              aria-label="Sobre o modo Chat"
            >
              <Info className="size-3.5" aria-hidden="true" />
              <span>Chat direto</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="start">
            Conversa direta com o modelo. Agentes são opcionais: configurados, entram na conversa com a
            perspectiva deles.
          </TooltipContent>
        </Tooltip>
        )
      ) : (
        <div ref={orchestrationRef} className="orchestration-list relative flex flex-col gap-2 [--participant-row-step:82px]">
          {visibleSeats.length === 0 ? (
            <EmptyState kind="participants" className="min-h-[180px] border-0 bg-transparent px-1" />
          ) : (
            <>
              {runningParticipant && beamSource && (
                <AnimatedBeam
                  className="orchestration-beam z-0"
                  containerRef={orchestrationRef}
                  fromRef={brainCardRef}
                  toRef={runningCardRef}
                  curvature={-24}
                  pathColor={`var(--color-${runningParticipant.seat.runtime})`}
                  pathOpacity={0.32}
                  pathWidth={1.5}
                  gradientStartColor={`var(--color-${runningParticipant.seat.runtime})`}
                  gradientStopColor="var(--color-consensus)"
                  duration={2.8}
                />
              )}
              {visibleSeats.map(seat => {
                const status = liveAvailable ? statuses[String(seat.seat)] : undefined
                return (
                  <ParticipantCard
                    key={seat.seat}
                    ref={seat.seat === beamSource?.seat ? brainCardRef : seat.seat === runningParticipant?.seat.seat ? runningCardRef : undefined}
                    label={seat.label}
                    runtime={seat.runtime}
                    access={seat.access}
                    state={status?.state ?? 'queued'}
                    verdict={status?.verdict}
                    evidence={status?.evidence ?? 0}
                    compact
                  />
                )
              })}
              {!liveAvailable && <EmptyState kind="degraded" className="mt-1 min-h-0 border-0 bg-transparent px-1 py-3" />}
            </>
          )}
        </div>
      )}
    </div>
  )
}

function formatUsd(value: number): string {
  return `US$ ${value.toFixed(2).replace('.', ',')}`
}

function formatTokens(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
  return String(Math.round(value))
}

/** S4 auxiliar — feed de atividade dos agentes. */
function ActivityPane({ feed }: { feed: Array<{ agent: 'claude' | 'codex' | 'kiro' | 'antigravity'; text: string }> }) {
  if (!feed.length) {
    return <EmptyState kind="activity" className="min-h-[180px] border-0 bg-transparent px-1 py-2" />
  }
  return (
    <div className="activity-feed flex flex-col gap-1.5">
      {feed.map((entry, index) => (
        <div className="activity-feed-row flex gap-2 rounded-sm border border-line bg-surface px-2.5 py-1.5 text-[13px] text-ink-secondary" key={index}>
          <span className={`activity-feed-agent shrink-0 font-semibold ${entry.agent === 'claude' ? 'text-claude' : entry.agent === 'codex' ? 'text-codex' : 'text-action'}`}>{entry.agent === 'claude' ? 'Claude' : entry.agent === 'codex' ? 'Codex' : entry.agent === 'kiro' ? 'Kiro' : 'Antigravity'}</span>
          <span>{entry.text}</span>
        </div>
      ))}
    </div>
  )
}

/** S4 auxiliar — arquivos tocados no turno. */
function FilesPane({ files }: { files: string[] }) {
  if (!files.length) {
    return <EmptyState kind="files" className="min-h-[180px] border-0 bg-transparent px-1 py-2" />
  }
  return (
    <div className="files-feed flex flex-col gap-1">
      {files.map(file => (
        <code className="overflow-hidden text-ellipsis whitespace-nowrap rounded-xs border border-line bg-surface px-2 py-1 text-[11.5px] text-ink-secondary" key={file} title={file}>
          {file}
        </code>
      ))}
    </div>
  )
}

export function RightPanel({
  seats,
  statuses,
  liveAvailable,
  round,
  contextTokens,
  costUsd,
  activityFeed,
  touchedFiles,
  mode,
}: {
  seats: SeatSummary[]
  statuses: ParticipantStatusMap
  liveAvailable: boolean
  round: number | null
  contextTokens: number | null
  costUsd: number | null
  activityFeed: Array<{ agent: 'claude' | 'codex' | 'kiro' | 'antigravity'; text: string }>
  touchedFiles: string[]
  mode: Mode
}) {
  const topology = summarizeTopology(seats, statuses, liveAvailable)

  return (
    <div
      className="evidence-inspector flex h-full min-h-0 flex-col bg-surface-subtle"
      data-testid="evidence-inspector"
      data-live-available={String(liveAvailable)}
      aria-label="Inspetor de evidências"
    >
      <header className="evidence-inspector-header shrink-0 border-b border-line px-3.5 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <span className="block text-[9.5px] font-bold tracking-[0.16em] text-ink-muted">TOPOLOGIA DO TURNO</span>
            <h2 className="mt-0.5 truncate text-[13.5px] font-semibold text-ink-primary">Inspetor de evidências</h2>
          </div>
          <span className={`shrink-0 rounded-xs border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.1em] ${liveAvailable ? 'border-consensus/35 bg-consensus-soft text-consensus' : 'border-warning/35 bg-warning-soft text-warning'}`}>
            {liveAvailable ? 'Ao vivo' : 'Estado nomeado'}
          </span>
        </div>
        <div className="topology-summary mt-2 flex items-baseline justify-between gap-2 rounded-sm border border-line bg-surface px-2.5 py-2" data-testid="topology-summary">
          <strong className="text-[12px] font-semibold text-ink-secondary">{topology.completed} de {topology.total} concluídos</strong>
          <span className="text-right text-[10.5px] text-ink-muted">{topology.running} executando · {topology.queued} na fila</span>
        </div>
        {topology.objected > 0 && (
          <p className="mt-1.5 mb-0 text-[10.5px] text-warning">
            {topology.objected} objeção{topology.objected === 1 ? '' : 'ões'} exige{topology.objected === 1 ? '' : 'm'} revisão.
          </p>
        )}
        {!liveAvailable && (
          <p className="mt-1.5 mb-0 text-[10.5px] leading-snug text-ink-muted" data-degradation-label>
            Estado ao vivo indisponível · exibindo a topologia nomeada até o próximo evento.
          </p>
        )}
      </header>
      <Tabs defaultValue="orchestration" className="right-tabs flex min-h-0 flex-1 flex-col">
        <TabsList className="w-full justify-between gap-1 p-1">
          <TabsTrigger className="whitespace-nowrap px-2.5" value="orchestration">Orquestração</TabsTrigger>
          <TabsTrigger className="whitespace-nowrap px-2.5" value="activity">Atividade</TabsTrigger>
          <TabsTrigger className="whitespace-nowrap px-2.5" value="files">Arquivos</TabsTrigger>
        </TabsList>
        <TabsContent value="orchestration" className="right-tab-body min-h-0 flex-1 overflow-y-auto pt-2.5 [scrollbar-width:thin]" asChild>
          <div>
            <OrchestrationPane
              seats={seats}
              statuses={statuses}
              liveAvailable={liveAvailable}
              round={round}
              contextTokens={contextTokens}
              costUsd={costUsd}
              mode={mode}
            />
          </div>
        </TabsContent>
        <TabsContent value="activity" className="right-tab-body min-h-0 flex-1 overflow-y-auto pt-2.5 [scrollbar-width:thin]" asChild>
          <div>
            <ActivityPane feed={activityFeed} />
          </div>
        </TabsContent>
        <TabsContent value="files" className="right-tab-body min-h-0 flex-1 overflow-y-auto pt-2.5 [scrollbar-width:thin]" asChild>
          <div>
            <FilesPane files={touchedFiles} />
          </div>
        </TabsContent>
      </Tabs>
      <ThemeSelector />
    </div>
  )
}
