import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeSelector } from './ThemeSelector'

function jsonResponse(body: unknown, ok = true) {
  return {
    ok,
    json: async () => body,
  }
}

describe('ThemeSelector', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { theme: string }
        return jsonResponse({ theme: body.theme }) as Response
      }
      return jsonResponse({ theme: 'obsidian' }) as Response
    }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('offers four named radio choices and changes theme by keyboard', async () => {
    const user = userEvent.setup()
    render(<ThemeSelector />)

    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/preferences'))
    await user.click(screen.getByRole('button', { name: /tema atual/i }))

    const group = screen.getByRole('radiogroup', { name: 'Tema da interface' })
    expect(group).toBeInTheDocument()
    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(4)
    expect(screen.getByRole('radio', { name: /^Atual:/i })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Instrumento escuro e preciso')).toBeInTheDocument()

    const vision = screen.getByRole('radio', { name: /^Vision:/i })
    vision.focus()
    await user.keyboard('{Enter}')

    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('apple'))
    expect(screen.getByRole('radio', { name: /^Vision:/i })).toHaveAttribute('aria-checked', 'true')
    expect(vi.mocked(fetch)).toHaveBeenLastCalledWith('/api/preferences', expect.objectContaining({ method: 'PUT' }))
  })

  it('names a failed synchronization without reverting the selected theme', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockImplementationOnce(async () => jsonResponse({ theme: 'obsidian' }) as Response)
    fetchMock.mockImplementationOnce(async () => { throw new Error('offline') })
    const user = userEvent.setup()
    render(<ThemeSelector />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await user.click(screen.getByRole('button', { name: /tema atual/i }))
    await user.click(screen.getByRole('radio', { name: /^Claro:/i }))

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/pendente/i))
    expect(document.documentElement.dataset.theme).toBe('light')
  })
})
