import { useRef } from 'react'
import { Info } from 'lucide-react'

import { AnimatedBeam } from '@/components/ui/animated-beam'
import { CircuitBoard } from '@/components/ui/circuit-board'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { EmptyState } from '@/components/product/EmptyState'
import { ParticipantCard, type ParticipantState } from '@/components/product/ParticipantCard'
import type { Mode } from '@/components/Composer'

export type SeatSummary = {
  /** Server-assigned seat; the brain is always 0. */
  seat: number
  label: string
  runtime: 'claude' | 'codex'
  access: 'opinion' | 'repo'
  /** `false` só quando o assento ainda não tem modelo escolhido — sem cartão. */
  hasModel?: boolean
}

export type ParticipantStatusMap = Record<
  string,
  { state: ParticipantState; verdict?: 'agreed' | 'objected'; evidence?: number; round?: number }
>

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

  const nodes = circuitSeats.map((seat, index) => {
    const status = statuses[String(seat.seat)]?.state
    const x = circuitSeats.length === 1 ? 160 : 28 + (index * 264) / (circuitSeats.length - 1)
    return {
      id: `seat-${index}`,
      x,
      y: 54,
      label: seat.label,
      size: index === 0 ? 'lg' as const : 'sm' as const,
      status: status === 'running' ? 'processing' as const : status === 'done' ? 'active' as const : 'inactive' as const,
    }
  })

  const connections = nodes.slice(1).map((node, index) => ({
    from: nodes[0]!.id,
    to: node.id,
    animated: statuses[String(circuitSeats[index + 1]!.seat)]?.state === 'running',
    color: 'var(--color-graph-trace)',
    pulseColor: 'var(--color-consensus)',
  }))

  return (
    <CircuitBoard
      aria-label="Diagrama do turno"
      className="orchestration-circuit mb-2 rounded-md border border-line bg-surface-subtle"
      nodes={nodes}
      connections={connections}
      width={320}
      height={112}
      gridSize={16}
      gridColor="var(--color-graph-grid)"
      traceColor="var(--color-graph-trace-strong)"
      pulseColor="var(--color-consensus)"
      nodeColor="var(--color-graph-node)"
      pulseSpeed={2.8}
      traceWidth={1}
      variant="dark"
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
            <dt className="tracking-[0.1em]">RODADA</dt>
            <dd className="text-right font-mono tabular-nums text-ink-primary">{round === null ? '—' : `${String(round).padStart(2, '0')} / 10`}</dd>
          </>
        )}
        <dt className="tracking-[0.1em]">CONTEXTO</dt>
        <dd className="text-right font-mono tabular-nums text-ink-primary">{contextTokens === null ? '—' : formatTokens(contextTokens)}</dd>
        <dt className="tracking-[0.1em]">CUSTO</dt>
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
function ActivityPane({ feed }: { feed: Array<{ agent: 'claude' | 'codex'; text: string }> }) {
  if (!feed.length) {
    return <EmptyState kind="activity" className="min-h-[180px] border-0 bg-transparent px-1 py-2" />
  }
  return (
    <div className="activity-feed flex flex-col gap-1.5">
      {feed.map((entry, index) => (
        <div className="activity-feed-row flex gap-2 rounded-sm border border-line bg-surface px-2.5 py-1.5 text-[13px] text-ink-secondary" key={index}>
          <span className={`activity-feed-agent shrink-0 font-semibold ${entry.agent === 'claude' ? 'text-claude' : 'text-codex'}`}>{entry.agent === 'claude' ? 'Claude' : 'Codex'}</span>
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
  activityFeed: Array<{ agent: 'claude' | 'codex'; text: string }>
  touchedFiles: string[]
  mode: Mode
}) {
  return (
    <Tabs defaultValue="orchestration" className="right-tabs flex h-full flex-col">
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
  )
}
