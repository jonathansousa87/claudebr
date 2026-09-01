import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { THEME_STORAGE_KEY, useTheme } from './useTheme'

function response(body: unknown, ok = true) {
  return {
    ok,
    json: async () => body,
  }
}

describe('useTheme', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.style.removeProperty('color-scheme')
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses the cached theme immediately and lets a successful GET overwrite it authoritatively', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(response({ theme: 'apple' }) as Response)

    const { result } = renderHook(() => useTheme())

    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')

    await waitFor(() => expect(result.current.theme).toBe('apple'))
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('apple')
    expect(document.documentElement.dataset.theme).toBe('apple')
    expect(fetchMock).toHaveBeenCalledWith('/api/preferences')
  })

  it('keeps the local cache when the authoritative GET fails', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'apple')
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockRejectedValueOnce(new Error('servidor indisponível'))

    const { result } = renderHook(() => useTheme())

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(result.current.theme).toBe('apple')
    expect(result.current.pending).toBe(false)
    expect(document.documentElement.dataset.theme).toBe('apple')
  })

  it('does not let a slow authoritative GET overwrite a newer user choice', async () => {
    let resolveGet!: (value: Response) => void
    const getPromise = new Promise<Response>(resolve => {
      resolveGet = resolve
    })
    const fetchMock = vi.mocked(fetch)
    fetchMock
      .mockReturnValueOnce(getPromise)
      .mockResolvedValueOnce(response({ theme: 'apple' }) as Response)

    const { result } = renderHook(() => useTheme())

    act(() => result.current.setTheme('light'))
    await act(async () => {
      resolveGet(response({ theme: 'obsidian' }) as Response)
      await getPromise
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    })

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(result.current.theme).toBe('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
  })

  it('keeps an optimistic choice and marks it pending when PUT fails', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock
      .mockResolvedValueOnce(response({ theme: 'obsidian' }) as Response)
      .mockRejectedValueOnce(new Error('servidor indisponível'))

    const { result } = renderHook(() => useTheme())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    act(() => result.current.setTheme('apple'))

    expect(result.current.theme).toBe('apple')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('apple')
    expect(document.documentElement.dataset.theme).toBe('apple')
    await waitFor(() => expect(result.current.pending).toBe(true))
    expect(fetchMock).toHaveBeenLastCalledWith('/api/preferences', expect.objectContaining({ method: 'PUT' }))
  })

  it('retries a pending choice on a later mount without reverting the applied theme', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'apple')
    localStorage.setItem(`${THEME_STORAGE_KEY}:pending`, 'apple')
    const fetchMock = vi.mocked(fetch)
    fetchMock
      .mockResolvedValueOnce(response({ theme: 'obsidian' }) as Response)
      .mockResolvedValueOnce(response({ theme: 'apple' }) as Response)

    const { result } = renderHook(() => useTheme())

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.pending).toBe(false))
    expect(result.current.theme).toBe('apple')
    expect(localStorage.getItem(`${THEME_STORAGE_KEY}:pending`)).toBeNull()
  })

  it('reflects a valid theme changed by another tab and ignores invalid storage values', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(response({ theme: 'obsidian' }) as Response)
    const { result } = renderHook(() => useTheme())
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'light' }))
    })
    expect(result.current.theme).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'system' }))
    })
    expect(result.current.theme).toBe('light')
  })
})
