import type { ReactNode } from 'react'
import {
  Activity,
  FolderOpen,
  MessageSquarePlus,
  RadioTower,
  Sparkles,
  UsersRound,
  Waypoints,
  type LucideIcon,
} from 'lucide-react'

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyContent,
} from '@/components/ui/empty'
import { cn } from '@/lib/utils'

export type EmptyStateKind =
  | 'conversation'
  | 'participants'
  | 'context'
  | 'activity'
  | 'skills'
  | 'degraded'
  | 'files'

export const EMPTY_STATE_COPY = {
  conversation: {
    title: 'Nova conversa',
    description: 'Escreva uma solicitação técnica para iniciar um turno com o Consenso.',
  },
  participants: {
    title: 'Nenhum participante extra',
    description: 'Adicione outra perspectiva quando o turno precisar de debate.',
  },
  context: {
    title: 'Sem contexto registrado',
    description: 'Decisões, invariantes e próximos passos aparecerão aqui durante a conversa.',
  },
  activity: {
    title: 'Nenhuma atividade neste turno',
    description: 'As ações dos agentes aparecerão aqui enquanto o turno estiver em execução.',
  },
  skills: {
    title: 'Nenhuma skill encontrada',
    description: 'Ajuste o filtro para encontrar uma ação ou skill disponível.',
  },
  degraded: {
    title: 'Estado ao vivo indisponível',
    description: 'Os participantes continuam visíveis, mas o servidor ainda não enviou eventos ao vivo.',
  },
  files: {
    title: 'Nenhum arquivo tocado',
    description: 'Os arquivos acessados ou alterados aparecerão aqui durante o turno.',
  },
} as const satisfies Record<EmptyStateKind, { title: string; description: string }>

const EMPTY_STATE_ICONS: Record<EmptyStateKind, LucideIcon> = {
  conversation: MessageSquarePlus,
  participants: UsersRound,
  context: Waypoints,
  activity: Activity,
  skills: Sparkles,
  degraded: RadioTower,
  files: FolderOpen,
}

export function EmptyState({
  kind,
  title = EMPTY_STATE_COPY[kind].title,
  description = EMPTY_STATE_COPY[kind].description,
  id,
  className,
  headerClassName,
  titleClassName,
  descriptionClassName,
  children,
}: {
  kind: EmptyStateKind
  title?: ReactNode
  description?: ReactNode
  id?: string
  className?: string
  headerClassName?: string
  titleClassName?: string
  descriptionClassName?: string
  children?: ReactNode
}) {
  const Icon = EMPTY_STATE_ICONS[kind]
  const isDegraded = kind === 'degraded'

  return (
    <Empty
      className={cn(
        'min-h-[112px] gap-3 rounded-sm border border-line bg-surface-subtle p-4 md:p-4',
        className,
      )}
      data-empty-state={kind}
      id={id}
    >
      <EmptyHeader className={cn('gap-1.5', headerClassName)}>
        <EmptyMedia
          variant="icon"
          className={cn(
            'mb-1 size-8 rounded-sm',
            isDegraded ? 'bg-warning-soft text-warning' : 'bg-action-soft text-action',
          )}
        >
          <Icon className="size-4" aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle className={cn('text-[13px] font-semibold text-ink-primary', titleClassName)}>{title}</EmptyTitle>
        <EmptyDescription className={cn('max-w-[34rem] text-[11.5px] leading-[1.45] text-ink-muted', descriptionClassName)}>
          {description}
        </EmptyDescription>
      </EmptyHeader>
      {children !== undefined && <EmptyContent className="max-w-[34rem] gap-2">{children}</EmptyContent>}
    </Empty>
  )
}
