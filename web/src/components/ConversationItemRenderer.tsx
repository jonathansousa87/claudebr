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

/** Renderizador memoizado de uma linha solta da conversa. */
export const ConversationItemRenderer = memo(function ConversationItemRenderer({
  item,
  richMarkdown,
  streamReveal,
  onInteractionReply,
  turnCostUsd,
}: ConversationItemRendererProps) {
  switch (item.kind) {
    case 'user':
      return <ConversationItemMotion><UserCard item={item} /></ConversationItemMotion>
    case 'assistant':
      return <ConversationItemMotion><AssistantCard item={item} richMarkdown={richMarkdown} streamReveal={streamReveal} /></ConversationItemMotion>
    case 'codex-message':
      return <ConversationItemMotion><CodexMessageCard item={item} richMarkdown={richMarkdown} streamReveal={streamReveal} /></ConversationItemMotion>
    case 'activity':
      return <ConversationItemMotion><ActivityCard item={item} /></ConversationItemMotion>
    case 'consensus-status':
      return <ConversationItemMotion><ConsensusStatusCard item={item} /></ConversationItemMotion>
    case 'review-status':
      return <ConversationItemMotion><ReviewStatusCard item={item} /></ConversationItemMotion>
    case 'implementation-review-status':
      return <ConversationItemMotion><ImplementationReviewStatusCard item={item} /></ConversationItemMotion>
    case 'review-card':
      return <ConversationItemMotion><ReviewCard item={item} /></ConversationItemMotion>
    case 'plan':
      return <ConversationItemMotion><PlanCard item={item} /></ConversationItemMotion>
    case 'usage':
      return <ConversationItemMotion><UsageCard item={item} /></ConversationItemMotion>
    case 'compaction':
      return <ConversationItemMotion><CompactionCard item={item} /></ConversationItemMotion>
    case 'interaction':
      return (
        <ConversationItemMotion>
          <InteractionCard
            item={item}
            turnCostUsd={turnCostUsd}
            onReply={outcome => onInteractionReply({ ...item.event, id: item.interactionId } as unknown as Extract<StreamEvent, { type: 'interaction' }>, outcome)}
          />
        </ConversationItemMotion>
      )
    case 'notice':
      return <ConversationItemMotion><NoticeCard item={item} /></ConversationItemMotion>
    case 'error':
      return <ConversationItemMotion><ErrorCard message={item.message} /></ConversationItemMotion>
    case 'translation-warning':
      return <ConversationItemMotion><TranslationWarning message={item.message} /></ConversationItemMotion>
    case 'session-empty':
      return (
        <ConversationItemMotion>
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
