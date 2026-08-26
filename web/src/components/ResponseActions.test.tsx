import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ResponseActions } from './ResponseActions'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ResponseActions', () => {
  it('copia o markdown bruto e confirma a ação', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const user = userEvent.setup()
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    render(<ResponseActions text="**resposta**" meta="Claude · sonnet" />)
    await user.click(screen.getByRole('button', { name: 'Copiar markdown' }))

    expect(writeText).toHaveBeenCalledWith('**resposta**')
    expect(screen.getByRole('button', { name: 'Markdown copiado' })).toBeInTheDocument()
  })

  it('baixa um arquivo markdown sem abrir outra janela', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:resposta')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(window.URL, 'createObjectURL', { configurable: true, value: createObjectURL })
    Object.defineProperty(window.URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const user = userEvent.setup()

    render(<ResponseActions text="# resposta" meta="Claude · sonnet" />)
    await user.click(screen.getByRole('button', { name: 'Baixar markdown' }))

    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob))
    expect(click).toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:resposta')
  })
})
