import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { RichMarkdown } from './RichMarkdown'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('RichMarkdown', () => {
  it('copia o texto original do bloco e mostra feedback', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    expect(window.navigator.clipboard.writeText).toBe(writeText)

    render(<RichMarkdown text={'```typescript\nconst answer = 42\n```'} />)
    await user.click(screen.getByRole('button', { name: 'Copiar código' }))

    expect(writeText).toHaveBeenCalledWith('const answer = 42')
    expect(screen.getByRole('button', { name: 'Copiado' })).toBeInTheDocument()
  })

  it('oculta e reabre o corpo do bloco com estado acessível', async () => {
    const user = userEvent.setup()
    render(<RichMarkdown text={'```bash\nprintf olá\n```'} />)

    const body = screen.getByTestId('code-body')
    const collapse = screen.getByRole('button', { name: 'Recolher código' })
    expect(collapse).toHaveAttribute('aria-expanded', 'true')
    expect(body).not.toHaveAttribute('hidden')

    await user.click(collapse)
    expect(screen.getByRole('button', { name: 'Expandir código' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByTestId('code-content')).toHaveAttribute('aria-hidden', 'true')

    await user.click(screen.getByRole('button', { name: 'Expandir código' }))
    expect(screen.getByTestId('code-content')).toHaveAttribute('aria-hidden', 'false')
  })

  it('mantém histórico legado que só possui HTML', () => {
    render(<RichMarkdown html="<p>Resposta histórica</p>" />)

    expect(screen.getByText('Resposta histórica')).toBeInTheDocument()
    expect(screen.queryByTestId('code-body')).not.toBeInTheDocument()
  })
})
