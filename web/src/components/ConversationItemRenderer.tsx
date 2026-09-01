import { memo } from 'react'

import type { ReplyOutcome } from './InteractionCard'
import { InteractionCard } from './InteractionCard'
import {
  ActivityCard,
  AssistantCard,
  CompactionCard,
  ConsensusStatusCard,
  ErrorCard,
  ImplementationReviewStatusCard,
  NoticeCard,
  PlanCard,
  ReviewCard,
  ReviewStatusCard,
  TranslationWarning,
  UsageCard,
  UserCard,
  CodexMessageCard,
} from './cards'
import { ConversationItemMotion } from './ConversationItemMotion'
import type { ConversationItem, StreamEvent } from '@/state/conversation'

export type ConversationItemRendererProps = {
  item: ConversationItem
  richMarkdown: boolean
  streamReveal: boolean
  onInteractionReply: (
    item: Extract<StreamEvent, { type: 'interaction' }>,
    outcome: ReplyOutcome,
  ) => Promise<void>
  turnCostUsd?: number | null
}

function shouldAnimateItem(item: ConversationItem): boolean {
  switch (item.kind) {
    case 'user':
    case 'interaction':
      return true
    case 'assistant':
    case 'codex-message':
      return item.live === true || item.streamed === true
    default:
      return false
  }
}

/** Renderizador memoizado de uma linha solta da conversa. */
export const ConversationItemRenderer = memo(function ConversationItemRenderer({
  item,
  richMarkdown,
  streamReveal,
  onInteractionReply,
  turnCostUsd,
}: ConversationItemRendererProps) {
  const active = shouldAnimateItem(item)

  switch (item.kind) {
    case 'user':
      return <ConversationItemMotion active={active}><UserCard item={item} /></ConversationItemMotion>
    case 'assistant':
      return <ConversationItemMotion active={active}><AssistantCard item={item} richMarkdown={richMarkdown} streamReveal={streamReveal} /></ConversationItemMotion>
    case 'codex-message':
      return <ConversationItemMotion active={active}><CodexMessageCard item={item} richMarkdown={richMarkdown} streamReveal={streamReveal} /></ConversationItemMotion>
    case 'activity':
      return <ConversationItemMotion active={active}><ActivityCard item={item} /></ConversationItemMotion>
    case 'consensus-status':
      return <ConversationItemMotion active={active} variant="resolution"><ConsensusStatusCard item={item} /></ConversationItemMotion>
    case 'review-status':
      return <ConversationItemMotion active={active} variant="resolution"><ReviewStatusCard item={item} /></ConversationItemMotion>
    case 'implementation-review-status':
      return <ConversationItemMotion active={active} variant="resolution"><ImplementationReviewStatusCard item={item} /></ConversationItemMotion>
    case 'review-card':
      return <ConversationItemMotion active={active} variant="panel"><ReviewCard item={item} /></ConversationItemMotion>
    case 'plan':
      return <ConversationItemMotion active={active} variant="resolution"><PlanCard item={item} /></ConversationItemMotion>
    case 'usage':
      return <ConversationItemMotion active={active} variant="panel"><UsageCard item={item} /></ConversationItemMotion>
    case 'compaction':
      return <ConversationItemMotion active={active} variant="panel"><CompactionCard item={item} /></ConversationItemMotion>
    case 'interaction':
      return (
        <ConversationItemMotion active={active} variant="panel">
          <InteractionCard
            item={item}
            turnCostUsd={turnCostUsd}
            onReply={outcome => onInteractionReply({ ...item.event, id: item.interactionId } as unknown as Extract<StreamEvent, { type: 'interaction' }>, outcome)}
          />
        </ConversationItemMotion>
      )
    case 'notice':
      return <ConversationItemMotion active={active} variant="resolution"><NoticeCard item={item} /></ConversationItemMotion>
    case 'error':
      return <ConversationItemMotion active={active} variant="resolution"><ErrorCard message={item.message} /></ConversationItemMotion>
    case 'translation-warning':
      return <ConversationItemMotion active={active} variant="resolution"><TranslationWarning message={item.message} /></ConversationItemMotion>
    case 'session-empty':
      return (
        <ConversationItemMotion active={active} variant="panel">
          <div className="session-empty px-2 py-6 text-center text-sm text-ink-muted">
            Esta sessão ainda não possui mensagens visíveis.
          </div>
        </ConversationItemMotion>
      )
    default:
      return null
  }
}, (previous, next) => {
  if (previous.item !== next.item || previous.richMarkdown !== next.richMarkdown || previous.streamReveal !== next.streamReveal) return false
  // O custo ao vivo só pertence à interação; não force as 300 linhas já
  // desenhadas a renderizar de novo a cada métrica recebida.
  return previous.item.kind !== 'interaction' || previous.turnCostUsd === next.turnCostUsd
})
