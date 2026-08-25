import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { InteractionCard, type ReplyOutcome } from './InteractionCard'
import type { ConversationItem, PermissionEvent } from '@/state/conversation'

function permissionItem(event: Partial<PermissionEvent>): Extract<
  ConversationItem,
  { kind: 'interaction' }
> {
  return {
    kind: 'interaction',
    id: 1,
    interactionId: 'perm-1',
    status: 'active',
    event: {
      id: 'perm-1',
      kind: 'permission',
      toolName: 'Bash',
      canSession: true,
      canPersist: true,
      ...event,
    },
  }
}

describe('a permissão destaca a concessão de menor alcance', () => {
  it('oferece negar, permitir uma vez, nesta sessão e sempre neste projeto', () => {
    const onReply = vi.fn(async (_outcome: ReplyOutcome) => {})
    render(<InteractionCard item={permissionItem({})} onReply={onReply} />)
    expect(screen.getByText('Permissão necessária')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Negar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Permitir uma vez' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Permitir nesta sessão' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sempre neste projeto' })).toBeInTheDocument()
  })

  it('envia o motivo da recusa junto com a escolha', async () => {
    const user = userEvent.setup()
    const onReply = vi.fn(async (_outcome: ReplyOutcome) => {})
    render(<InteractionCard item={permissionItem({})} onReply={onReply} />)
    await user.type(screen.getByLabelText(/Motivo da recusa/), 'não confio nesse comando')
    await user.click(screen.getByRole('button', { name: 'Negar' }))
    expect(onReply).toHaveBeenCalledTimes(1)
    expect(onReply.mock.calls[0]![0]!.payload).toEqual({
      choice: 'deny',
      reason: 'não confio nesse comando',
    })
    expect(onReply.mock.calls[0]![0]!.status).toBe('denied')
  })

  it('o card resolvido desabilita os controles e mostra o resultado', () => {
    const item = { ...permissionItem({}), status: 'answered' as const, result: 'Permitido uma vez.' }
    render(<InteractionCard item={item} onReply={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Permitir uma vez' })).toBeNull()
    expect(screen.getByText('Permitido uma vez.')).toBeInTheDocument()
  })
})
