import { memo, type ReactNode } from 'react'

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

export const SPEAKER_THEMES = [
  { bg: 'bg-[#38bdf8]', text: 'text-[#38bdf8]', badgeBg: 'bg-[#38bdf8]/15', border: 'border-[#38bdf8]/30' },
  { bg: 'bg-[#a78bfa]', text: 'text-[#a78bfa]', badgeBg: 'bg-[#a78bfa]/15', border: 'border-[#a78bfa]/30' },
  { bg: 'bg-[#f472b6]', text: 'text-[#f472b6]', badgeBg: 'bg-[#f472b6]/15', border: 'border-[#f472b6]/30' },
  { bg: 'bg-[#fb923c]', text: 'text-[#fb923c]', badgeBg: 'bg-[#fb923c]/15', border: 'border-[#fb923c]/30' },
  { bg: 'bg-[#2dd4bf]', text: 'text-[#2dd4bf]', badgeBg: 'bg-[#2dd4bf]/15', border: 'border-[#2dd4bf]/30' },
  { bg: 'bg-[#e879f9]', text: 'text-[#e879f9]', badgeBg: 'bg-[#e879f9]/15', border: 'border-[#e879f9]/30' },
]

export function getSpeakerTheme(label?: string) {
  if (!label) return SPEAKER_THEMES[0]!
  let hash = 0
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) & 0xffffffff
  }
  const index = Math.abs(hash) % SPEAKER_THEMES.length
  return SPEAKER_THEMES[index]!
}

export function getSpeakerInitials(label?: string): string {
  if (!label) return 'P'
  const words = label.trim().split(/\s+/)
  if (words.length >= 2) {
    return (words[0]![0]! + words[1]![0]!).toUpperCase()
  }
  return label.slice(0, 2).toUpperCase()
}

function AssistantCardBase({ item, richMarkdown = true, streamReveal = true }: { item: Extract<ConversationItem, { kind: 'assistant' }>; richMarkdown?: boolean; streamReveal?: boolean }) {
  const differs = Boolean(item.requestedModel && item.model && item.requestedModel !== item.model)
  const isParticipant = item.origin === 'participant'
  const isBrain = item.origin === 'brain'
  const speakerTheme = isParticipant ? getSpeakerTheme(item.speakerLabel) : undefined

  return (
    <div className="message-row assistant-row group mx-auto mb-6 flex max-w-[var(--measure)] items-start gap-3">
      {isParticipant && speakerTheme ? (
        <div className={`avatar mt-0.5 grid size-7 shrink-0 place-items-center rounded-full ${speakerTheme.bg} font-mono text-[11px] font-bold text-canvas shadow-subtle`} title={item.speakerLabel ?? 'Participante'}>
          {getSpeakerInitials(item.speakerLabel)}
        </div>
      ) : (
        <div className="avatar mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-claude font-mono text-[11px] font-bold text-white shadow-subtle">C</div>
      )}
      <div className="message-card min-w-0 flex-1 text-[14.5px] leading-[1.68]">
        <RichMarkdown text={item.text} html={item.html} enabled={richMarkdown} live={item.live} instant={!streamReveal || item.streamed === true} streaming={item.live === true && item.streamed === true} />
        {isParticipant && speakerTheme ? (
          <div className={`response-model mt-2.5 inline-flex items-center gap-1.5 rounded-xs ${speakerTheme.badgeBg} ${speakerTheme.text} border ${speakerTheme.border} px-1.75 py-0.5 font-mono text-[10.5px]`}>
            <span>{item.speakerLabel ?? 'Participante'}</span>
            {item.model && <span className="opacity-75">· {item.model}</span>}
          </div>
        ) : isBrain ? (
          <div className="response-model mt-2.5 inline-flex items-center gap-1.5 rounded-xs bg-action-soft text-action-hover border border-action/30 px-1.75 py-0.5 font-mono text-[10.5px]">
            <strong className="font-semibold">Cérebro</strong>
            {item.model && <span className="opacity-75">· {item.model}</span>}
          </div>
        ) : item.model ? (
          <div className={`${differs ? 'response-model model-routing border-warning-soft text-warning' : 'response-model border-transparent bg-surface-subtle text-ink-muted'} mt-2.5 inline-block rounded-xs bg-surface px-1.75 py-0.5 font-mono text-[10.5px]`} title="Nome devolvido pela API. Proxies e roteadores podem encaminhar a solicitação para outro backend.">
            {differs
              ? `Solicitado: ${item.requestedModel} · API reportou: ${item.model}`
              : `API reportou: ${item.model}`}
          </div>
        ) : null}
        {item.text !== undefined && (
          <ResponseActions
            text={item.text}
            meta={isParticipant ? (item.speakerLabel ?? 'Participante') : isBrain ? `Cérebro (Claude${item.model ? ` · ${item.model}` : ''})` : `Claude${item.model ? ` · ${item.model}` : ''}`}
            timestamp={item.timestamp}
          />
        )}
      </div>
    </div>
  )
}

export const AssistantCard = memo(AssistantCardBase)

export function UserCard({ item }: { item: Extract<ConversationItem, { kind: 'user' }> }) {
  const images = item.attachments.filter(attachment => attachment.previewUrl && attachment.mediaType?.startsWith('image/'))
  const documents = item.attachments.filter(attachment => !attachment.previewUrl || !attachment.mediaType?.startsWith('image/'))
  // Mapa marcador -> imagem, para interpolar `[Image #N]` no texto.
  const imageByMarker = new Map<number, (typeof images)[number]>()
  for (const image of images) if (typeof image.marker === 'number') imageByMarker.set(image.marker, image)

  const textWithInlineImages = (() => {
    if (!item.text || imageByMarker.size === 0) return item.text
    const nodes: ReactNode[] = []
    const tokenPattern = /\[Image\s+#(\d+)\]/g
    let lastIndex = 0
    let match: RegExpExecArray | null
    let position = 0
    while ((match = tokenPattern.exec(item.text)) !== null) {
      const marker = Number(match[1])
      if (match.index > lastIndex) nodes.push(item.text.slice(lastIndex, match.index))
      const image = imageByMarker.get(marker)
      if (image && image.previewUrl) {
        nodes.push(
          <img
            key={`img-${position}`}
            className="inline-block max-h-64 max-w-full rounded-lg bg-surface object-contain align-middle"
            src={image.previewUrl}
            alt={image.name || `Imagem ${marker}`}
            title={image.name || `Imagem ${marker}`}
          />,
        )
      } else {
        nodes.push(match[0])
      }
      lastIndex = match.index + match[0].length
      position += 1
    }
    if (lastIndex < item.text.length) nodes.push(item.text.slice(lastIndex))
    return nodes
  })()

  return (
    <div className="message-row user-row mx-auto mb-7 flex max-w-[var(--measure)] flex-col items-end">
      {documents.length > 0 && (
        <div className="message-images mb-2 flex flex-wrap gap-2">
          {documents.map((attachment, index) => (
            <div className="message-document flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2" key={index}>
              <span className="grid size-8 shrink-0 place-items-center rounded-xs bg-action-soft text-[10px] font-extrabold text-action-hover" aria-hidden="true">{attachment.mediaType === 'application/pdf' ? 'PDF' : '</>'}</span>
              <strong className="text-[11.5px] text-ink-primary">{attachment.name}</strong>
            </div>
          ))}
        </div>
      )}
      <div
        className={`message-card max-w-[min(85%,42rem)] whitespace-pre-wrap rounded-2xl bg-surface px-[18px] py-3 text-[14.5px] leading-[1.6] text-ink-primary${item.steering ? ' border border-warning/40' : ''}`}
      >
        {item.instructions.length > 0 && (
          <div className="instruction-list instruction-list-static mb-2 flex flex-wrap gap-1.5">
            {item.instructions.map((title, index) => (
              <div className="instruction-chip static rounded-xs border border-consensus/30 bg-consensus-soft px-2 py-0.5 text-[11px] font-semibold text-[#6ee7b7]" key={index}>
                <span>
                  <strong>{title}</strong>
                </span>
              </div>
            ))}
          </div>
        )}
        {textWithInlineImages}
      </div>
      {(item.delivery || item.deliveryFailed) && (
        <small className={`${item.deliveryFailed ? 'delivery-label delivery-failed-label text-danger' : 'delivery-label text-ink-muted'} mt-1.5 inline-block rounded-xs px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.05em]`}>
          {item.deliveryFailed ? 'Falha no envio' : item.delivery}
        </small>
      )}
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
  const isParticipant = item.origin === 'participant'
  const isBrain = item.origin === 'brain'
  const speakerTheme = isParticipant ? getSpeakerTheme(item.speakerLabel) : undefined

  return (
    <div className="message-row assistant-row codex-row group mx-auto mb-6 flex max-w-[var(--measure)] items-start gap-3">
      {isParticipant && speakerTheme ? (
        <div className={`avatar codex-avatar mt-0.5 grid size-7 shrink-0 place-items-center rounded-full ${speakerTheme.bg} font-mono text-[11px] font-bold text-canvas shadow-subtle`} title={item.speakerLabel ?? 'Codex'}>
          {getSpeakerInitials(item.speakerLabel)}
        </div>
      ) : (
        <div className="avatar codex-avatar mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-codex font-mono text-[11px] font-bold text-white shadow-subtle">X</div>
      )}
      <div className="message-card codex-message-card min-w-0 flex-1 text-[14.5px] leading-[1.68]">
        <RichMarkdown text={item.text} html={item.html} enabled={richMarkdown} live={item.live} instant={!streamReveal || item.streamed === true} streaming={item.live === true && item.streamed === true} />
        {isParticipant && speakerTheme ? (
          <div className={`response-model codex-badge mt-2.5 inline-flex items-center gap-1.5 rounded-xs ${speakerTheme.badgeBg} ${speakerTheme.text} border ${speakerTheme.border} px-1.75 py-0.5 font-mono text-[10.5px]`}>
            <span>{item.speakerLabel ?? 'Participante'}</span>
            {item.model && <span className="opacity-75">· {item.model}</span>}
          </div>
        ) : isBrain ? (
          <div className="response-model codex-badge mt-2.5 inline-flex items-center gap-1.5 rounded-xs bg-action-soft text-action-hover border border-action/30 px-1.75 py-0.5 font-mono text-[10.5px]">
            <strong className="font-semibold">Cérebro</strong>
            {item.model && <span className="opacity-75">· {item.model}</span>}
          </div>
        ) : (
          <div className="response-model codex-badge mt-2.5 inline-block rounded-xs bg-codex-soft px-1.75 py-0.5 font-mono text-[10.5px] text-codex">
            Codex{item.model ? ` · ${item.model}` : ''}{item.round !== undefined ? ` · rodada ${item.round}` : ''}
          </div>
        )}
        {item.text !== undefined && (
          <ResponseActions
            text={item.text}
            meta={isParticipant ? (item.speakerLabel ?? 'Codex') : isBrain ? `Cérebro (Codex${item.model ? ` · ${item.model}` : ''})` : `Codex${item.model ? ` · ${item.model}` : ''}${item.round !== undefined ? ` · rodada ${item.round}` : ''}`}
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
      className={`codex-reasoning ml-9 mb-2 max-w-[calc(var(--measure)-36px)] rounded-md bg-codex-soft/60 px-3 py-2${item.completed ? ' completed' : ''}`}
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
      className={`activity-card ml-9 mb-1.5 max-w-[calc(var(--measure)-36px)] rounded-md text-[11.5px] transition-colors hover:bg-surface-hover${item.diff ? ' diff-activity overflow-hidden p-0' : ' px-2.5 py-1'}`}
      initialOpen={Boolean(item.open)}
      summary={<span className={`${item.diff ? 'overflow-hidden text-ellipsis whitespace-nowrap font-mono font-medium' : 'font-medium'} text-ink-muted hover:text-ink-secondary`}>{summary}</span>}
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
  const tone = settled ? 'text-consensus' : warning ? 'text-warning' : 'text-codex'
  return (
    <div className={`consensus-status ml-9 mb-2.5 flex w-fit max-w-[calc(var(--measure)-36px)] items-center gap-1.75 text-[11px] font-medium ${tone} ${item.phase}`} role="status">
      <span className={`size-1.5 shrink-0 rounded-full bg-current${settled || warning ? '' : ' animate-[pulse_1.1s_ease-in-out_infinite]'}`} aria-hidden="true" />
      {item.label}
    </div>
  )
}

export function ReviewStatusCard({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'review-status' }>
}) {
  return (
    <div className="consensus-status review-start ml-9 mb-2.5 flex w-fit max-w-[calc(var(--measure)-36px)] items-center gap-1.75 text-[11px] font-medium text-codex" role="status">
      <span className="size-1.5 shrink-0 rounded-full bg-current animate-[pulse_1.1s_ease-in-out_infinite]" aria-hidden="true" />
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
    <div className="consensus-status review-start ml-9 mb-2.5 flex w-fit max-w-[calc(var(--measure)-36px)] items-center gap-1.75 text-[11px] font-medium text-codex" role="status">
      <span className="size-1.5 shrink-0 rounded-full bg-current animate-[pulse_1.1s_ease-in-out_infinite]" aria-hidden="true" />
      {`${item.modelLabel} revisando a implementação`}
    </div>
  )
}

export function ReviewCard({ item }: { item: Extract<ConversationItem, { kind: 'review-card' }> }) {
  return (
    <Disclosure className="review-card ml-9 mb-2.5 min-w-0 max-w-[calc(var(--measure)-36px)] rounded-lg border border-line bg-surface-subtle px-3 py-2.25" initialOpen summary={<span className="font-medium text-ink-secondary hover:text-ink-primary">{item.title}</span>}>
      <div className="review-body">
        <pre className="mt-2 max-h-60 max-w-full overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-[1.5] text-ink-primary">{item.parecer}</pre>
      </div>
    </Disclosure>
  )
}

export function PlanCard({ item }: { item: Extract<ConversationItem, { kind: 'plan' }> }) {
  return (
    <Disclosure className={`plan-card ml-9 mb-2.5 min-w-0 max-w-[calc(var(--measure)-36px)] rounded-lg border bg-surface-subtle px-3 py-2.25 ${item.agreed ? 'agreed border-consensus/35' : 'draft border-warning/30'}`} initialOpen summary={<span className={`font-medium ${item.agreed ? 'text-consensus' : 'text-warning'}`}>{item.agreed ? `Plano acordado · rodada ${item.round}` : `Rascunho sem consenso · rodada ${item.round}`}</span>}>
      <pre className="mt-2 max-h-60 max-w-full overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-[1.5] text-ink-primary">{item.text}</pre>
      {item.improvements && item.improvements.length > 0 && (
        <div className="plan-card-improvements mt-2.5 border-t border-line/60 pt-2">
          <h4 className="m-0 mb-1 text-[11px] font-semibold text-ink-secondary">Melhorias dos participantes:</h4>
          <ul className="m-0 list-disc pl-4 text-[11.5px] text-ink-primary space-y-0.5">
            {item.improvements.map((imp, idx) => (
              <li key={idx}>{imp}</li>
            ))}
          </ul>
        </div>
      )}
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
    <Disclosure className={`usage-card ml-9 mb-1.5 w-fit max-w-full rounded-md text-ink-muted transition-colors hover:bg-surface-hover px-2.5 py-1 ${item.total ? 'total' : ''}`} summary={<span className={`text-[11px] font-medium ${item.total ? 'text-[#fde68a]' : 'text-ink-muted'}`}>{summary}</span>}>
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
    <section className={`compaction-card ml-9 mb-2.5 rounded-lg border border-line bg-surface-subtle px-3.5 py-2.5 ${item.phase === 'running' ? 'running' : item.phase}`}>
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
    <div className={`system-notice system-notice-${item.variant} mx-auto my-1.5 max-w-[min(44rem,100%)] rounded-md px-3 py-1.5 text-[11.5px] ${item.variant === 'failure' ? 'bg-danger-soft text-[#fca5a5] text-left' : item.variant === 'limit' ? 'bg-warning-soft text-[#fde68a] text-left' : 'bg-surface text-ink-muted'} `} role="note">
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
    <div className="error-card ml-9 mb-2.5 grid max-w-[calc(var(--measure)-36px)] grid-cols-[auto_minmax(0,1fr)] items-start gap-2 rounded-lg bg-danger-soft px-3 py-2" role="alert">
      <span className="grid size-4 place-items-center rounded-full bg-danger text-[10px] font-extrabold text-white" aria-hidden="true">!</span>
      <span className="[overflow-wrap:anywhere] text-xs leading-[1.45] text-[#fecaca]">{message}</span>
    </div>
  )
}

export function TranslationWarning({ message }: { message: string }) {
  return (
    <section className="translation-warning ml-9 mb-2.5 grid max-w-[calc(var(--measure)-36px)] gap-0.75 rounded-lg bg-warning-soft px-3 py-2 text-[11.5px] text-[#fde68a]">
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
    planned: 'Plano guardado sem implementação',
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
