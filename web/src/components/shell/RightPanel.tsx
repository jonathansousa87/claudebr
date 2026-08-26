import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AnimatedBeam } from '@/components/product/effects'
import { ParticipantCard, type ParticipantState } from '@/components/product/ParticipantCard'
import type { Mode } from '@/components/Composer'

export type SeatSummary = {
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
  const chat = mode === 'chat'
  const brain = seats[0]
  const visibleSeats = seats.filter(seat => seat.hasModel !== false)
  const runningParticipant = !chat && liveAvailable && brain?.hasModel !== false
    ? visibleSeats
        .slice(1)
        .map((seat, offset) => ({ seat, index: offset + 1, status: statuses[seat.label] }))
        .find(entry => entry.status?.state === 'running')
    : undefined
  return (
    <div>
      <dl className="orchestration-meta">
        {!chat && (
          <>
            <dt>RODADA</dt>
            <dd>{round === null ? '—' : `${String(round).padStart(2, '0')} / 10`}</dd>
          </>
        )}
        <dt>CONTEXTO</dt>
        <dd>{contextTokens === null ? '—' : formatTokens(contextTokens)}</dd>
        <dt>CUSTO</dt>
        <dd>{costUsd === null ? '—' : formatUsd(costUsd)}</dd>
      </dl>
      {chat ? (
        <p className="orchestration-chat-note">Conversa direta com o modelo — sem debate entre agentes.</p>
      ) : (
        <div className="orchestration-list">
          {runningParticipant && (
            <AnimatedBeam
              active
              source={brain.label}
              target={runningParticipant.seat.label}
              runtime={runningParticipant.seat.runtime}
              targetIndex={runningParticipant.index}
            />
          )}
          {visibleSeats.map(seat => {
            const status = liveAvailable ? statuses[seat.label] : undefined
            return (
              <ParticipantCard
                key={seat.label}
                label={seat.label}
                runtime={seat.runtime}
                access={seat.access}
                state={status?.state ?? 'queued'}
                verdict={status?.verdict}
                evidence={status?.evidence ?? 0}
              />
            )
          })}
          {!liveAvailable && <p className="live-unavailable-note">Estado ao vivo indisponível.</p>}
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
    return <p className="empty-pane-note">Nenhuma atividade neste turno ainda.</p>
  }
  return (
    <div className="activity-feed">
      {feed.map((entry, index) => (
        <div className="activity-feed-row" key={index}>
          <span className={`activity-feed-agent agent-${entry.agent}`}>{entry.agent === 'claude' ? 'Claude' : 'Codex'}</span>
          <span>{entry.text}</span>
        </div>
      ))}
    </div>
  )
}

/** S4 auxiliar — arquivos tocados no turno. */
function FilesPane({ files }: { files: string[] }) {
  if (!files.length) {
    return <p className="empty-pane-note">Nenhum arquivo tocado neste turno.</p>
  }
  return (
    <div className="files-feed">
      {files.map(file => (
        <code key={file} title={file}>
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
    <Tabs defaultValue="orchestration" className="right-tabs">
      <TabsList>
        <TabsTrigger value="orchestration">Orquestração</TabsTrigger>
        <TabsTrigger value="activity">Atividade</TabsTrigger>
        <TabsTrigger value="files">Arquivos</TabsTrigger>
      </TabsList>
      <TabsContent value="orchestration" className="right-tab-body" asChild>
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
      <TabsContent value="activity" className="right-tab-body" asChild>
        <div>
          <ActivityPane feed={activityFeed} />
        </div>
      </TabsContent>
      <TabsContent value="files" className="right-tab-body" asChild>
        <div>
          <FilesPane files={touchedFiles} />
        </div>
      </TabsContent>
    </Tabs>
  )
}
