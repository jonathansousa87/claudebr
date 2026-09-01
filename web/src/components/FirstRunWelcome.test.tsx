import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { FIRST_RUN_NEXT_STEP, FirstRunWelcome } from './FirstRunWelcome'

describe('primeira execução — conversa vazia', () => {
  it('explica o que acontece e aponta onde começar', () => {
    const { container } = render(<FirstRunWelcome />)
    expect(container.querySelector('[data-empty-state="conversation"]')).not.toBeNull()
    expect(screen.getByText('Nova conversa')).toBeInTheDocument()
    expect(screen.getByText(FIRST_RUN_NEXT_STEP)).toBeInTheDocument()
  })

  it('apresenta as dicas como orientação leve, sem cards numerados', () => {
    const { container } = render(<FirstRunWelcome />)

    expect(screen.getByText('Nova conversa')).toHaveClass('text-[28px]', 'tracking-[-0.02em]')
    expect(screen.getByText(FIRST_RUN_NEXT_STEP)).toHaveClass('text-ink-muted')
    expect(container.querySelectorAll('.hint-card')).toHaveLength(0)
    expect(container.querySelectorAll('.hint-num')).toHaveLength(0)
    expect(container.querySelectorAll('[data-hint-icon]')).toHaveLength(3)
    expect(screen.getByText('Planejar & Investigar')).toHaveClass('text-[13px]', 'font-medium')
    expect(screen.getByText(/Analisa repositório/)).toHaveClass('text-ink-muted')
  })
})
