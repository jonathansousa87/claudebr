import { formatDurationMs, formatUsd } from '@/lib/format'
import type { ConversationItem, DebateMainItem, UsageTotalData } from '@/state/conversation'
import { DiffPreview } from './DiffPreview'

/**
 * Renderizadores dos itens da conversa — portados de `web/app.js`
 * (addAssistantMessage, addCodexMessage, updateCodexReasoning, activityCard,
 * addConsensusStatus, addReviewStatus, addImplementationReview, addPlanArtifact,
 * addUsage, updateCompaction, addError, showTranslationWarning).
 */

export function AssistantCard({ item }: { item: Extract<ConversationItem, { kind: 'assistant' }> }) {
  const differs = Boolean(item.requestedModel && item.model && item.requestedModel !== item.model)
  return (
    <div className="message-row assistant-row">
      <div className="avatar">C</div>
      <div className="message-card">
        {/* HTML higienizado no servidor, como hoje. */}
        <div dangerouslySetInnerHTML={{ __html: item.html }} />
        {item.model && (
          <div className={differs ? 'response-model model-routing' : 'response-model'} title="Nome devolvido pela API. Proxies e roteadores podem encaminhar a solicitação para outro backend.">
            {differs
              ? `Solicitado: ${item.requestedModel} · API reportou: ${item.model}`
              : `API reportou: ${item.model}`}
          </div>
        )}
      </div>
    </div>
  )
}

export function UserCard({ item }: { item: Extract<ConversationItem, { kind: 'user' }> }) {
  return (
    <div className={`message-row user-row${item.steering ? ' steering-user-row' : ''}`}>
      <div className="message-card">
        {item.instructions.length > 0 && (
          <div className="instruction-list instruction-list-static">
            {item.instructions.map((title, index) => (
              <div className="instruction-chip static" key={index}>
                <span>
                  <strong>{title}</strong>
                </span>
              </div>
            ))}
          </div>
        )}
        {item.attachments.length > 0 && (
          <div className="message-images">
            {item.attachments.map((attachment, index) =>
              attachment.previewUrl && attachment.mediaType?.startsWith('image/') ? (
                <img key={index} src={attachment.previewUrl} alt={attachment.name} title={attachment.name} />
              ) : (
                <div className="message-document" key={index}>
                  <span aria-hidden="true">{attachment.mediaType === 'application/pdf' ? 'PDF' : '</>'}</span>
                  <strong>{attachment.name}</strong>
                </div>
              ),
            )}
          </div>
        )}
        {item.text && <div>{item.text}</div>}
        {(item.delivery || item.deliveryFailed) && (
          <small className={item.deliveryFailed ? 'delivery-label delivery-failed-label' : 'delivery-label'}>
            {item.deliveryFailed ? 'Falha no envio' : item.delivery}
          </small>
        )}
      </div>
    </div>
  )
}

export function CodexMessageCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'codex-message' }>
}) {
  return (
    <div className="message-row assistant-row codex-row">
      <div className="avatar codex-avatar">X</div>
      <div className="message-card codex-message-card">
        <div dangerouslySetInnerHTML={{ __html: item.html }} />
        <div className="response-model codex-badge">
          Codex{item.model ? ` · ${item.model}` : ''} · rodada {item.round}
        </div>
      </div>
    </div>
  )
}

export function CodexReasoningCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'codex-reasoning' }>
}) {
  // Sem rodada é o raciocínio da implementação.
  const roundLabel = item.round === undefined || item.round === null ? 'implementação' : `rodada ${item.round}`
  return (
    <details className={`codex-reasoning${item.completed ? ' completed' : ''}`} open={!item.completed ? true : undefined}>
      <summary>
        <span className="reasoning-pulse" aria-hidden="true" />
        {item.completed
          ? `Raciocínio do Codex · ${roundLabel}`
          : `Raciocínio disponibilizado pelo Codex · ${roundLabel}`}
      </summary>
      <section className="reasoning-section reasoning-summary">
        <strong>Resumo</strong>
        <pre aria-live="off">{item.summary}</pre>
      </section>
      {(item.rawText || item.raw) && (
        <section className="reasoning-section reasoning-raw">
          <strong>Detalhes brutos disponibilizados</strong>
          <pre aria-live="off">{item.rawText ?? item.raw}</pre>
        </section>
      )}
    </details>
  )
}

export function ActivityCard({ item }: { item: Extract<ConversationItem, { kind: 'activity' }> }) {
  return (
    <details className={`activity-card${item.diff ? ' diff-activity' : ''}`} open={item.open || undefined}>
      {item.diff ? (
        <>
          <summary>
            {`${item.toolName} · ${item.diff.path}`}
          </summary>
          <DiffPreview diff={item.diff} />
        </>
      ) : (
        <>
          <summary>{`${item.agent || 'Claude'} usou ${item.toolName}`}</summary>
          <pre>{item.details}</pre>
        </>
      )}
    </details>
  )
}

export function ConsensusStatusCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'consensus-status' }>
}) {
  return <div className={`consensus-status ${item.phase}`}>{item.label}</div>
}

export function ReviewStatusCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'review-status' }>
}) {
  return (
    <div className="consensus-status review-start">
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
    <div className="consensus-status review-start">{`${item.modelLabel} revisando a implementação`}</div>
  )
}

export function ReviewCard({ item }: { item: Extract<ConversationItem, { kind: 'review-card' }> }) {
  return (
    <details className="review-card" open>
      <summary>{item.title}</summary>
      <div className="review-body">
        <pre>{item.parecer}</pre>
      </div>
    </details>
  )
}

export function PlanCard({ item }: { item: Extract<ConversationItem, { kind: 'plan' }> }) {
  return (
    <details className={`plan-card${item.agreed ? ' agreed' : ' draft'}`} open>
      <summary>{item.agreed ? `Plano acordado · rodada ${item.round}` : `Rascunho sem consenso · rodada ${item.round}`}</summary>
      <pre>{item.text}</pre>
    </details>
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
    <dl className="usage-total">
      {rows.map(([term, value]) => (
        <FragmentRow key={term} term={term} value={value} />
      ))}
    </dl>
  )
}

function FragmentRow({ term, value }: { term: string; value: string }) {
  return (
    <>
      <dt>{term}</dt>
      <dd>{value}</dd>
    </>
  )
}

export function UsageCard({ item }: { item: Extract<ConversationItem, { kind: 'usage' }> }) {
  const summary = item.total
    ? `Custo estimado ${formatUsd(item.total.estimatedCostUsd)} de um teto de ${formatUsd(item.total.limitUsd)}`
    : `Consumo parcial · ${item.partialLabel ?? ''}`
  return (
    <details className={`usage-card${item.total ? ' total' : ''}`}>
      <summary>{summary}</summary>
      {item.rounds.length > 0 && (
        <div className="usage-rounds">
          {item.rounds.map((line, index) => (
            <div className="usage-round" key={index}>
              {line}
            </div>
          ))}
        </div>
      )}
      {item.total && <UsageTotalRows total={item.total} />}
    </details>
  )
}

export function CompactionCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'compaction' }>
}) {
  return (
    <section className={`compaction-card ${item.phase === 'running' ? 'running' : item.phase}`}>
      <div className="compaction-heading">
        <span className="compaction-icon">◇</span>
        <strong>{item.heading}</strong>
      </div>
      <p>{item.body}</p>
      <div className="compaction-progress">
        <span />
      </div>
      <small className="compaction-meta">{item.meta}</small>
    </section>
  )
}

export function NoticeCard({ item }: { item: Extract<ConversationItem, { kind: 'notice' }> }) {
  return (
    <div className={`system-notice system-notice-${item.variant}`} role="note">
      {item.text}
      {item.omniRouteAction && (
        <button
          type="button"
          className="system-notice-action"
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
    <div className="error-card" role="alert">
      <span>{message}</span>
    </div>
  )
}

export function TranslationWarning({ message }: { message: string }) {
  return (
    <section className="translation-warning">
      <strong>A tradução do prompt falhou</strong>
      <span>O Google não concluiu a tradução para inglês. {message}</span>
    </section>
  )
}

export type TaskCostEvent = {
  estimatedCostUsd: number
  inputTokens?: number
  outputTokens?: number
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
      <aside className="task-cost-banner unavailable" aria-label="Custo por tarefa">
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
  }
  const tokensCount = (cost.inputTokens ?? 0) + (cost.outputTokens ?? 0)
  return (
    <aside className="task-cost-banner" aria-label="Custo por tarefa">
      <span className="task-cost-metric">
        Custo: <strong>{formatUsd(cost.estimatedCostUsd)}</strong>
      </span>
      <span className="task-cost-metric">
        Tokens: <strong>{tokensCount.toLocaleString('pt-BR')}</strong>
      </span>
      <span className="task-cost-metric">
        Tempo: <strong>{formatDurationMs(cost.wallMs)}</strong>
      </span>
      <span className="task-cost-metric">
        Rodadas: <strong>{cost.rounds ?? 1}</strong>
      </span>
      <span className="task-cost-metric">
        Desfecho: <strong>{OUTCOME_LABELS[cost.outcome ?? ''] ?? cost.outcome ?? 'Concluído'}</strong>
      </span>
      {cost.unpricedRounds && cost.unpricedRounds > 0 && (
        <span className="task-cost-unpriced">
          ({cost.unpricedRounds === 1 ? '1 rodada ficou' : `${cost.unpricedRounds} rodadas ficaram`} sem custo
          estimável)
        </span>
      )}
    </aside>
  )
}

/** U4 — fila de debate: as posições da mesma rodada, lado a lado. */
export function DebateRoundRow({ main }: { main: DebateMainItem[] }) {
  return (
    <div className="debate-round-row" role="list" aria-label={`Debate com ${main.length} participantes`}>
      {main.map(item =>
        item.kind === 'assistant' ? (
          <AssistantCard key={item.id} item={item} />
        ) : (
          <CodexMessageCard key={item.id} item={item} />
        ),
      )}
    </div>
  )
}
