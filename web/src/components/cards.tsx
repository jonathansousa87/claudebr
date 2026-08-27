import { memo } from 'react'

import { formatDurationMs, formatUsd } from '@/lib/format'
import type { ConversationItem, DebateMainItem, UsageTotalData } from '@/state/conversation'
import { DiffPreview } from './DiffPreview'
import { Disclosure } from './Disclosure'
import { RichMarkdown } from './RichMarkdown'
import { ResponseActions } from './ResponseActions'

/**
 * Renderizadores dos itens da conversa — portados de `web/app.js`
 * (addAssistantMessage, addCodexMessage, updateCodexReasoning, activityCard,
 * addConsensusStatus, addReviewStatus, addImplementationReview, addPlanArtifact,
 * addUsage, updateCompaction, addError, showTranslationWarning).
 */

function AssistantCardBase({ item, richMarkdown = true, streamReveal = true }: { item: Extract<ConversationItem, { kind: 'assistant' }>; richMarkdown?: boolean; streamReveal?: boolean }) {
  const differs = Boolean(item.requestedModel && item.model && item.requestedModel !== item.model)
  return (
    <div className="message-row assistant-row group mx-auto mb-5 flex max-w-[var(--measure)] items-start gap-3">
      <div className="avatar mt-0.5 grid size-6 shrink-0 place-items-center rounded-xs bg-claude font-mono text-[11px] font-bold text-white">C</div>
      <div className="message-card min-w-0 flex-1 text-[14.5px] leading-[1.68]">
        <RichMarkdown text={item.text} html={item.html} enabled={richMarkdown} live={item.live} instant={!streamReveal} />
        {item.model && (
          <div className={`${differs ? 'response-model model-routing border-warning-soft text-warning' : 'response-model border-line text-ink-muted'} mt-2.5 inline-block rounded-xs border bg-surface px-1.75 py-0.5 font-mono text-[10.5px]`} title="Nome devolvido pela API. Proxies e roteadores podem encaminhar a solicitação para outro backend.">
            {differs
              ? `Solicitado: ${item.requestedModel} · API reportou: ${item.model}`
              : `API reportou: ${item.model}`}
          </div>
        )}
        {item.text !== undefined && (
          <ResponseActions
            text={item.text}
            meta={`Claude${item.model ? ` · ${item.model}` : ''}`}
            timestamp={item.timestamp}
          />
        )}
      </div>
    </div>
  )
}

export const AssistantCard = memo(AssistantCardBase)

export function UserCard({ item }: { item: Extract<ConversationItem, { kind: 'user' }> }) {
  return (
    <div className={`message-row user-row mx-auto mb-6 flex max-w-[var(--measure)] flex-col items-start rounded-xs border-l-2 border-action bg-surface-subtle px-[18px] py-3.5${item.steering ? ' steering-user-row border-warning' : ''}`}>
      <span className="mb-1.5 block text-[9.5px] font-bold tracking-[0.1em] text-action">HUMAN / INTENT</span>
      <div className="message-card max-w-full whitespace-pre-wrap text-[14.5px] leading-[1.6] text-ink-primary">
        {item.instructions.length > 0 && (
          <div className="instruction-list instruction-list-static flex flex-wrap gap-1.5">
            {item.instructions.map((title, index) => (
              <div className="instruction-chip static rounded-xs border border-consensus/30 bg-consensus-soft px-2 py-0.5 text-[11px] font-semibold text-[#6ee7b7]" key={index}>
                <span>
                  <strong>{title}</strong>
                </span>
              </div>
            ))}
          </div>
        )}
        {item.attachments.length > 0 && (
          <div className="message-images mb-2 grid grid-cols-[repeat(auto-fit,minmax(0,200px))] gap-2">
            {item.attachments.map((attachment, index) =>
              attachment.previewUrl && attachment.mediaType?.startsWith('image/') ? (
                <img className="block max-h-60 w-full rounded-sm bg-surface object-contain" key={index} src={attachment.previewUrl} alt={attachment.name} title={attachment.name} />
              ) : (
                <div className="message-document flex items-center gap-2 rounded-sm border border-line bg-surface px-2.5 py-2" key={index}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-xs bg-action-soft text-[10px] font-extrabold text-action-hover" aria-hidden="true">{attachment.mediaType === 'application/pdf' ? 'PDF' : '</>'}</span>
                  <strong className="text-[11.5px] text-ink-primary">{attachment.name}</strong>
                </div>
              ),
            )}
          </div>
        )}
        {item.text && <div>{item.text}</div>}
        {(item.delivery || item.deliveryFailed) && (
          <small className={`${item.deliveryFailed ? 'delivery-label delivery-failed-label text-danger' : 'delivery-label text-white'} mt-1.5 inline-block rounded-xs bg-surface px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.05em]`}>
            {item.deliveryFailed ? 'Falha no envio' : item.delivery}
          </small>
        )}
      </div>
    </div>
  )
}

function CodexMessageCardBase({
  item,
  richMarkdown = true,
  streamReveal = true,
}: {
  item: Extract<ConversationItem, { kind: 'codex-message' }>
  richMarkdown?: boolean
  streamReveal?: boolean
}) {
  return (
    <div className="message-row assistant-row codex-row group mx-auto mb-5 flex max-w-[var(--measure)] items-start gap-3">
      <div className="avatar codex-avatar mt-0.5 grid size-6 shrink-0 place-items-center rounded-xs bg-codex font-mono text-[11px] font-bold text-white">X</div>
      <div className="message-card codex-message-card min-w-0 flex-1 rounded-sm border border-[rgba(129,140,248,0.2)] bg-[rgba(129,140,248,0.03)] px-4 py-3">
        <RichMarkdown text={item.text} html={item.html} enabled={richMarkdown} live={item.live} instant={!streamReveal} />
        <div className="response-model codex-badge mt-2.5 inline-block rounded-xs border border-[rgba(129,140,248,0.25)] bg-codex-soft px-1.75 py-0.5 font-mono text-[10.5px] text-codex">
          Codex{item.model ? ` · ${item.model}` : ''} · rodada {item.round}
        </div>
        {item.text !== undefined && (
          <ResponseActions
            text={item.text}
            meta={`Codex${item.model ? ` · ${item.model}` : ''}${item.round !== undefined ? ` · rodada ${item.round}` : ''}`}
            timestamp={item.timestamp}
          />
        )}
      </div>
    </div>
  )
}

export const CodexMessageCard = memo(CodexMessageCardBase)

export const CodexReasoningCard = memo(function CodexReasoningCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'codex-reasoning' }>
}) {
  // Sem rodada é o raciocínio da implementação.
  const roundLabel = item.round === undefined || item.round === null ? 'implementação' : `rodada ${item.round}`
  return (
    <Disclosure
      className={`codex-reasoning ml-[38px] mb-3 max-w-[calc(var(--measure)-38px)] rounded-sm border border-[rgba(129,140,248,0.2)] bg-[rgba(129,140,248,0.04)] px-3 py-2${item.completed ? ' completed' : ''}`}
      initialOpen={!item.completed}
      summary={(
        <>
          <span className={`reasoning-pulse mr-1.5 inline-block size-1.25 rounded-full bg-codex shadow-[0_0_6px_rgba(129,140,248,0.6)]${item.completed ? ' bg-consensus animate-none' : ' animate-[pulse_1.1s_ease-in-out_infinite]'}`} aria-hidden="true" />
          {item.completed
            ? `Raciocínio do Codex · ${roundLabel}`
            : `Raciocínio disponibilizado pelo Codex · ${roundLabel}`}
        </>
      )}
    >
      <section className="reasoning-section reasoning-summary mt-2">
        <strong className="mb-1 block text-[10px] uppercase tracking-[0.06em] text-ink-muted">Resumo</strong>
        <pre className="max-h-55 overflow-auto whitespace-pre-wrap text-[11px] leading-[1.5] text-ink-secondary" aria-live="off">{item.summary}</pre>
      </section>
      {(item.rawText || item.raw) && (
        <section className="reasoning-section reasoning-raw mt-2">
          <strong className="mb-1 block text-[10px] uppercase tracking-[0.06em] text-ink-muted">Detalhes brutos disponibilizados</strong>
          <pre className="max-h-55 overflow-auto whitespace-pre-wrap text-[11px] leading-[1.5] text-ink-secondary" aria-live="off">{item.rawText ?? item.raw}</pre>
        </section>
      )}
    </Disclosure>
  )
})

export const ActivityCard = memo(function ActivityCard({ item }: { item: Extract<ConversationItem, { kind: 'activity' }> }) {
  const summary = item.diff ? `${item.toolName} · ${item.diff.path}` : `${item.agent || 'Claude'} usou ${item.toolName}`
  return (
    <Disclosure
      className={`activity-card ml-[38px] mb-3 max-w-[calc(var(--measure)-38px)] rounded-xs border border-line bg-surface px-2.5 py-1.5 text-[11.5px]${item.diff ? ' diff-activity overflow-hidden p-0' : ''}`}
      initialOpen={Boolean(item.open)}
      summary={<span className={`${item.diff ? 'overflow-hidden text-ellipsis whitespace-nowrap font-mono font-medium' : 'font-semibold'} text-ink-secondary hover:text-ink-primary`}>{summary}</span>}
    >
      {item.diff ? (
        <DiffPreview diff={item.diff} />
      ) : (
        <pre className="mt-2 max-h-50 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-[1.45] text-ink-muted">{item.details}</pre>
      )}
    </Disclosure>
  )
})

export function ConsensusStatusCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'consensus-status' }>
}) {
  const settled = ['reached', 'finalizing', 'implementing'].includes(item.phase)
  const warning = ['impasse', 'unavailable', 'implementation_unavailable', 'preparation_incomplete', 'plan_invalid'].includes(item.phase)
  return <div className={`consensus-status ml-[38px] mb-3 w-fit max-w-[calc(var(--measure)-38px)] rounded-xs border px-2.5 py-1 text-[11px] font-semibold ${settled ? 'border-consensus/30 bg-consensus-soft text-consensus' : warning ? 'border-warning/30 bg-warning-soft text-warning' : 'border-[rgba(129,140,248,0.24)] bg-codex-soft text-codex'} ${item.phase}`}>{item.label}</div>
}

export function ReviewStatusCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'review-status' }>
}) {
  return (
    <div className="consensus-status review-start ml-[38px] mb-3 w-fit max-w-[calc(var(--measure)-38px)] rounded-xs border border-[rgba(129,140,248,0.24)] bg-codex-soft px-2.5 py-1 text-[11px] font-semibold text-codex">
      {`Revisor ${item.index + 1} revisando o plano · ${item.providerLabel} / ${item.label}`}
    </div>
  )
}

export function ImplementationReviewStatusCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'implementation-review-status' }>
}) {
  return (
    <div className="consensus-status review-start ml-[38px] mb-3 w-fit max-w-[calc(var(--measure)-38px)] rounded-xs border border-[rgba(129,140,248,0.24)] bg-codex-soft px-2.5 py-1 text-[11px] font-semibold text-codex">{`${item.modelLabel} revisando a implementação`}</div>
  )
}

export function ReviewCard({ item }: { item: Extract<ConversationItem, { kind: 'review-card' }> }) {
  return (
    <Disclosure className="review-card ml-[38px] mb-3 min-w-0 max-w-[calc(var(--measure)-38px)] rounded-sm border border-line bg-surface px-3 py-2.25" initialOpen summary={<span className="font-semibold text-ink-secondary hover:text-ink-primary">{item.title}</span>}>
      <div className="review-body">
        <pre className="mt-2 max-h-60 max-w-full overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-[1.5] text-ink-primary">{item.parecer}</pre>
      </div>
    </Disclosure>
  )
}

export function PlanCard({ item }: { item: Extract<ConversationItem, { kind: 'plan' }> }) {
  return (
    <Disclosure className={`plan-card ml-[38px] mb-3 min-w-0 max-w-[calc(var(--measure)-38px)] rounded-sm border bg-surface px-3 py-2.25 ${item.agreed ? 'agreed border-consensus/35' : 'draft border-warning/30'}`} initialOpen summary={<span className={`font-semibold ${item.agreed ? 'text-consensus' : 'text-warning'}`}>{item.agreed ? `Plano acordado · rodada ${item.round}` : `Rascunho sem consenso · rodada ${item.round}`}</span>}>
      <pre className="mt-2 max-h-60 max-w-full overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-[1.5] text-ink-primary">{item.text}</pre>
    </Disclosure>
  )
}

/** O total mantém custo, teto e rodadas sem preço estimável separados. */
function UsageTotalRows({ total }: { total: UsageTotalData }) {
  const rows: Array<[string, string]> = [
    ['Custo estimado', formatUsd(total.estimatedCostUsd)],
    ['Teto configurado', formatUsd(total.limitUsd)],
  ]
  if (total.unpricedRounds) rows.push(['Rodadas sem custo estimável', String(total.unpricedRounds)])
  if (total.stoppedByBudget)
    rows.push(['Rodadas paradas pelo orçamento', String(total.stoppedByBudget)])
  rows.push(['Contexto', `${total.contextTokens} tokens`])
  if (total.contextTokens > 0) {
    rows.push([
      'Servido de cache',
      `${Math.round((100 * (total.cacheReadTokens ?? 0)) / total.contextTokens)}% em cache`,
    ])
  }
  rows.push(['Saída', `${total.outputTokens} tokens`])
  return (
    <dl className="usage-total mt-1.5 grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5">
      {rows.map(([term, value]) => (
        <FragmentRow key={term} term={term} value={value} />
      ))}
    </dl>
  )
}

function FragmentRow({ term, value }: { term: string; value: string }) {
  return (
    <>
      <dt className="text-[10.5px] text-ink-muted">{term}</dt>
      <dd className="m-0 text-right font-mono text-[10.5px] leading-[1.4] text-ink-primary">{value}</dd>
    </>
  )
}

export function UsageCard({ item }: { item: Extract<ConversationItem, { kind: 'usage' }> }) {
  const summary = item.total
    ? `Custo estimado ${formatUsd(item.total.estimatedCostUsd)} de um teto de ${formatUsd(item.total.limitUsd)}`
    : `Consumo parcial · ${item.partialLabel ?? ''}`
  return (
    <Disclosure className={`usage-card ml-[38px] mb-3 w-fit max-w-full rounded-xs border border-line bg-surface px-2.5 py-1.25 ${item.total ? 'total' : ''}`} summary={<span className={`text-[11px] font-semibold ${item.total ? 'text-[#fde68a]' : 'text-ink-muted'}`}>{summary}</span>}>
      {item.rounds.length > 0 && (
        <div className="usage-rounds mt-1.5 grid gap-0.75">
          {item.rounds.map((line, index) => (
            <div className="usage-round font-mono text-[10.5px] leading-[1.4] text-ink-muted" key={index}>
              {line}
            </div>
          ))}
        </div>
      )}
      {item.total && <UsageTotalRows total={item.total} />}
    </Disclosure>
  )
}

export function CompactionCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'compaction' }>
}) {
  return (
    <section className={`compaction-card ml-[38px] mb-3 rounded-sm border border-line bg-surface px-3.5 py-2.5 ${item.phase === 'running' ? 'running' : item.phase}`}>
      <div className="compaction-heading flex items-center gap-1.75">
        <span className="compaction-icon text-action-hover animate-[compact-spin_1.6s_linear_infinite]">◇</span>
        <strong className="text-[13px] font-semibold">{item.heading}</strong>
      </div>
      <p className="my-1 mb-2 text-[11.5px] text-ink-secondary">{item.body}</p>
      <div className="compaction-progress h-0.75 overflow-hidden rounded-full bg-canvas">
        <span className="block h-full w-[38%] rounded-[inherit] bg-action animate-[compact-progress_1.25s_ease-in-out_infinite]" />
      </div>
      <small className="compaction-meta mt-1.25 block text-[10.5px] text-ink-muted">{item.meta}</small>
    </section>
  )
}

export function NoticeCard({ item }: { item: Extract<ConversationItem, { kind: 'notice' }> }) {
  return (
    <div className={`system-notice system-notice-${item.variant} mx-auto my-1.5 max-w-[min(44rem,100%)] rounded-xs border bg-surface px-3 py-1.5 text-center text-[11.5px] text-ink-secondary ${item.variant === 'failure' ? 'border-danger text-[#fca5a5] text-left' : item.variant === 'limit' ? 'border-warning text-[#fde68a] text-left' : 'border-line'}`} role="note">
      {item.text}
      {item.omniRouteAction && (
        <button
          type="button"
          className="system-notice-action mt-1 inline-block rounded-xs border border-line bg-transparent px-2 py-0.75 text-[11px] text-inherit"
          onClick={() => window.dispatchEvent(new CustomEvent('consenso:continue-omniroute'))}
        >
          Continuar com OmniRoute
        </button>
      )}
    </div>
  )
}

export function ErrorCard({ message }: { message: string }) {
  // Assertivo: a conversa é uma região polida e um erro enfileirado atrás de
  // uma resposta longa chegaria tarde demais.
  return (
    <div className="error-card ml-[38px] mb-3 grid max-w-[calc(var(--measure)-38px)] grid-cols-[auto_minmax(0,1fr)] items-start gap-2 rounded-sm border border-danger/30 bg-danger-soft px-3 py-2" role="alert">
      <span className="grid size-4 place-items-center rounded-full bg-danger text-[10px] font-extrabold text-white" aria-hidden="true">!</span>
      <span className="[overflow-wrap:anywhere] text-xs leading-[1.45] text-[#fecaca]">{message}</span>
    </div>
  )
}

export function TranslationWarning({ message }: { message: string }) {
  return (
    <section className="translation-warning ml-[38px] mb-3 grid max-w-[calc(var(--measure)-38px)] gap-0.75 rounded-sm border border-warning/30 bg-warning-soft px-3 py-2 text-[11.5px] text-[#fde68a]">
      <strong className="text-[11.5px]">A tradução do prompt falhou</strong>
      <span className="leading-[1.4] text-ink-secondary">O Google não concluiu a tradução para inglês. {message}</span>
    </section>
  )
}

export type TaskCostEvent = {
  estimatedCostUsd: number | null
  inputTokens?: number | null
  outputTokens?: number | null
  wallMs: number
  rounds?: number
  outcome?: string
  unpricedRounds?: number
}

export function TaskCostBanner({
  event,
  unavailable,
}: {
  event?: TaskCostEvent
  unavailable?: boolean
}) {
  if (unavailable || !event) {
    return (
      <aside className="task-cost-banner unavailable mb-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-sm border border-line bg-surface px-3 py-1.5 text-[11.5px] italic text-ink-muted" aria-label="Custo por tarefa">
        Custo por tarefa disponível a partir da próxima versão do servidor.
      </aside>
    )
  }
  const cost = event
  const OUTCOME_LABELS: Record<string, string> = {
    reached: 'Consenso atingido',
    impasse: 'Sem consenso',
    chat: 'Chat concluído',
    planned: 'Plano proposto',
    failure: 'Falha',
    cancelled: 'Interrompido',
  }
  const tokensKnown = cost.inputTokens !== null && cost.inputTokens !== undefined && cost.outputTokens !== null && cost.outputTokens !== undefined
  const tokensCount = tokensKnown ? (cost.inputTokens ?? 0) + (cost.outputTokens ?? 0) : null
  return (
    <aside className="task-cost-banner mb-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-sm border border-line bg-surface px-3 py-1.5 text-[11.5px] text-ink-secondary" aria-label="Custo por tarefa">
      <span className="task-cost-metric inline-flex items-center gap-1">
        Custo: <strong className="font-semibold text-ink-primary">{cost.estimatedCostUsd === null ? 'indisponível' : formatUsd(cost.estimatedCostUsd)}</strong>
      </span>
      <span className="task-cost-metric inline-flex items-center gap-1">
        Tokens: <strong className="font-semibold text-ink-primary">{tokensCount === null ? 'indisponível' : tokensCount.toLocaleString('pt-BR')}</strong>
      </span>
      <span className="task-cost-metric inline-flex items-center gap-1">
        Tempo: <strong className="font-semibold text-ink-primary">{formatDurationMs(cost.wallMs)}</strong>
      </span>
      <span className="task-cost-metric inline-flex items-center gap-1">
        Rodadas: <strong className="font-semibold text-ink-primary">{cost.rounds ?? 1}</strong>
      </span>
      <span className="task-cost-metric inline-flex items-center gap-1">
        Desfecho: <strong className="font-semibold text-ink-primary">{OUTCOME_LABELS[cost.outcome ?? ''] ?? cost.outcome ?? 'Concluído'}</strong>
      </span>
      {cost.unpricedRounds && cost.unpricedRounds > 0 && (
        <span className="task-cost-unpriced text-[10.5px] text-warning">
          ({cost.unpricedRounds === 1 ? '1 rodada ficou' : `${cost.unpricedRounds} rodadas ficaram`} sem custo
          estimável)
        </span>
      )}
    </aside>
  )
}

/** U4 — fila de debate: as posições da mesma rodada, lado a lado. */
function DebateRoundRowBase({ main, richMarkdown = true, streamReveal = true }: { main: DebateMainItem[]; richMarkdown?: boolean; streamReveal?: boolean }) {
  return (
    <div className="debate-round-row grid min-w-0 grid-cols-[repeat(auto-fit,minmax(300px,1fr))] items-start gap-2.5 mb-3.5 max-[720px]:grid-cols-1" role="list" aria-label={`Debate com ${main.length} participantes`}>
      {main.map(item =>
        item.kind === 'assistant' ? (
          <AssistantCard key={item.id} item={item} richMarkdown={richMarkdown} streamReveal={streamReveal} />
        ) : (
          <CodexMessageCard key={item.id} item={item} richMarkdown={richMarkdown} streamReveal={streamReveal} />
        ),
      )}
    </div>
  )
}

export const DebateRoundRow = memo(DebateRoundRowBase, (previous, next) => {
  if (previous.richMarkdown !== next.richMarkdown || previous.streamReveal !== next.streamReveal || previous.main.length !== next.main.length) return false
  return previous.main.every((item, index) => item === next.main[index])
})
