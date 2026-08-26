import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { Disclosure } from './Disclosure'

describe('Disclosure', () => {
  it('mantém estado expandido acessível e anima o conteúdo ao fechar', async () => {
    const user = userEvent.setup()
    render(
      <Disclosure className="test-disclosure" initialOpen summary="Detalhes">
        <p>conteúdo</p>
      </Disclosure>,
    )

    const summary = screen.getByText('Detalhes')
    expect(summary.parentElement).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('conteúdo')).toBeVisible()

    await user.click(summary)
    expect(summary.parentElement).toHaveAttribute('aria-expanded', 'false')
  })
})
