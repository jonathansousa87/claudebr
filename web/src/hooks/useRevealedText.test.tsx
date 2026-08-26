import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useRevealedText } from './useRevealedText'

const visibleState = () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  visibleState()
})

describe('useRevealedText', () => {
  it('libera o texto em partes e termina no conteúdo integral', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useRevealedText({ text: 'a'.repeat(80), live: true }))

    expect(result.current).toEqual({ text: '', done: false })
    act(() => vi.advanceTimersByTime(16))
    expect(result.current.text.length).toBeGreaterThan(0)
    expect(result.current.text.length).toBeLessThan(80)

    act(() => vi.advanceTimersByTime(2_000))
    expect(result.current).toEqual({ text: 'a'.repeat(80), done: true })
  })

  it('pula a animação para replay ou quando reduced-motion está ativo', () => {
    const instant = renderHook(() => useRevealedText({ text: 'histórico', live: true, instant: true }))
    expect(instant.result.current).toEqual({ text: 'histórico', done: true })
    instant.unmount()

    vi.spyOn(window, 'matchMedia').mockImplementation(() => ({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false
      },
    }))
    const reduced = renderHook(() => useRevealedText({ text: 'sem animação', live: true }))
    expect(reduced.result.current).toEqual({ text: 'sem animação', done: true })
  })

  it('acelera proporcionalmente quando o buffer é grande', () => {
    vi.useFakeTimers()
    const small = renderHook(() => useRevealedText({ text: 'x'.repeat(100), live: true }))
    act(() => vi.advanceTimersByTime(16))
    const smallLength = small.result.current.text.length
    small.unmount()

    const large = renderHook(() => useRevealedText({ text: 'x'.repeat(5_000), live: true }))
    act(() => vi.advanceTimersByTime(16))
    expect(large.result.current.text.length).toBeGreaterThan(smallLength)
  })

  it('pausa enquanto a aba está oculta e retoma quando ela volta', () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    const { result } = renderHook(() => useRevealedText({ text: 'x'.repeat(50), live: true }))

    act(() => vi.advanceTimersByTime(100))
    expect(result.current.text).toBe('')

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    act(() => vi.advanceTimersByTime(16))
    expect(result.current.text.length).toBeGreaterThan(0)
  })

  it('não reinicia uma resposta completa se reduced-motion for alternado', () => {
    vi.useFakeTimers()
    let onChange: ((event: MediaQueryListEvent) => void) | undefined
    vi.spyOn(window, 'matchMedia').mockImplementation(() => ({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener(_type: string, listener: (event: MediaQueryListEvent) => void) {
        onChange = listener
      },
      removeEventListener() {},
      dispatchEvent() {
        return false
      },
    }))
    const { result } = renderHook(() => useRevealedText({ text: 'resposta completa', live: true }))

    act(() => vi.advanceTimersByTime(1_000))
    expect(result.current).toEqual({ text: 'resposta completa', done: true })

    act(() => onChange?.({ matches: true } as MediaQueryListEvent))
    expect(result.current).toEqual({ text: 'resposta completa', done: true })
    act(() => onChange?.({ matches: false } as MediaQueryListEvent))
    expect(result.current).toEqual({ text: 'resposta completa', done: true })
  })
})
