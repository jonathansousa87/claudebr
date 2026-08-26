import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { EMPTY_STATE_COPY, EmptyState, type EmptyStateKind } from './EmptyState'

const sixEmptyStates: EmptyStateKind[] = [
  'conversation',
  'participants',
  'context',
  'activity',
  'skills',
  'degraded',
]

describe('estados vazios do produto', () => {
  it('nomeia cada vazio com título e próximo contexto', () => {
    const { container } = render(
      <div>
        {sixEmptyStates.map(kind => (
          <EmptyState key={kind} kind={kind} />
        ))}
      </div>,
    )

    for (const kind of sixEmptyStates) {
      expect(container.querySelector(`[data-empty-state="${kind}"]`)).not.toBeNull()
      expect(screen.getByText(EMPTY_STATE_COPY[kind].title)).toBeInTheDocument()
      expect(screen.getByText(EMPTY_STATE_COPY[kind].description)).toBeInTheDocument()
    }
  })

  it('permite conteúdo de ação sem perder a composição Empty', () => {
    render(
      <EmptyState kind="participants">
        <button type="button">Adicionar participante</button>
      </EmptyState>,
    )

    expect(screen.getByRole('button', { name: 'Adicionar participante' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Adicionar participante' }).closest('[data-slot="empty-content"]')).not.toBeNull()
  })
})
