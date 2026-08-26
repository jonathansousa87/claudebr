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

function planDecisionItem(): Extract<ConversationItem, { kind: 'interaction' }> {
  return {
    kind: 'interaction',
    id: 7,
    interactionId: 'plan-dec-1',
    status: 'active',
    event: {
      id: 'plan-dec-1',
      kind: 'plan_decision',
      plan: '1. Migrar a fila para Redis\n2. Instrumentar métricas',
      message: 'O plano está pronto para sua decisão.',
    },
  }
}

describe('plan_decision — U6: a decisão que pode gastar dinheiro', () => {
  it('explicita que aprovar o plano não inicia a implementação', () => {
    render(<InteractionCard item={planDecisionItem()} onReply={vi.fn()} />)
    expect(screen.getByText('Fim do Planejamento · decisão sua')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Aprovar plano' })).toBeInTheDocument()
    expect(screen.getByText('Aprovar o plano encerra o planejamento; a implementação ainda não começa.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Corrigir' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Redirecionar' })).toBeInTheDocument()
  })

  it('aprova sem texto — approve não carrega nada, pelo contrato', async () => {
    const user = userEvent.setup()
    const onReply = vi.fn(async (_outcome: ReplyOutcome) => {})
    render(<InteractionCard item={planDecisionItem()} onReply={onReply} />)
    await user.click(screen.getByRole('button', { name: 'Aprovar plano' }))
    expect(onReply).toHaveBeenCalledTimes(1)
    expect(onReply.mock.calls[0]![0]!.payload).toEqual({ choice: 'approve' })
  })

  it('corrigir e redirecionar exigem texto; sem ele, nada é enviado', async () => {
    const user = userEvent.setup()
    const onReply = vi.fn(async (_outcome: ReplyOutcome) => {})
    render(<InteractionCard item={planDecisionItem()} onReply={onReply} />)
    await user.click(screen.getByRole('button', { name: 'Corrigir' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Descreva o que corrigir')
    expect(onReply).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Redirecionar' }))
    expect(screen.getByRole('alert')).toHaveTextContent('para onde redirecionar')
    expect(onReply).not.toHaveBeenCalled()
    // Com texto, a correção vai com o choice revise.
    await user.type(screen.getByLabelText(/Se corrigir ou redirecionar/), 'trocar a fila por Redis')
    await user.click(screen.getByRole('button', { name: 'Corrigir' }))
    expect(onReply).toHaveBeenCalledTimes(1)
    expect(onReply.mock.calls[0]![0]!.payload).toEqual({ choice: 'revise', text: 'trocar a fila por Redis' })
  })

  it('a faixa de decisão mostra o custo acumulado do turno ao lado dos botões', () => {
    const { container } = render(
      <InteractionCard item={planDecisionItem()} onReply={vi.fn()} turnCostUsd={1.234} />,
    )
    const band = container.querySelector('.decision-cost-band')!
    expect(band.textContent).toContain('Custo acumulado do turno')
    expect(band.textContent).toContain('US$ 1,23')
    // Ao lado dos botões: mesma faixa de ações.
    expect(band.closest('.interaction-actions')).not.toBeNull()
    expect(band.closest('.interaction-actions')!.querySelector('[data-choice="approve"]')).not.toBeNull()
  })

  it('sem custo disponível, a faixa diz e não inventa número', () => {
    const { container } = render(<InteractionCard item={planDecisionItem()} onReply={vi.fn()} />)
    expect(container.querySelector('.decision-cost-band')!.textContent).toContain('indisponível')
  })
})
