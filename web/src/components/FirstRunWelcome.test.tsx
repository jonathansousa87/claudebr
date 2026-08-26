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
})
