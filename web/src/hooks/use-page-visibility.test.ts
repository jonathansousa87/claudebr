import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { usePageVisibility } from './use-page-visibility'

const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden')

afterEach(() => {
  if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden)
})

describe('usePageVisibility', () => {
  it('pausa a superfície quando o documento fica oculto', async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    const { result } = renderHook(() => usePageVisibility())
    expect(result.current).toBe(true)

    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))

    await waitFor(() => expect(result.current).toBe(false))
  })
})
