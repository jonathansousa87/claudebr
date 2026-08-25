import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { describe, expect, it } from 'vitest'

import { useConversationScroll } from './useConversationScroll'

function setScrollMetrics(element: HTMLElement, scrollHeight: number, clientHeight: number, scrollTop: number) {
  Object.defineProperty(element, 'scrollHeight', { configurable: true, value: scrollHeight })
  Object.defineProperty(element, 'clientHeight', { configurable: true, value: clientHeight })
  element.scrollTop = scrollTop
}

function Harness({ onFollowing }: { onFollowing?: (following: boolean) => void }) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const { following, scrollToBottom } = useConversationScroll(containerRef)
  return (
    <div>
      <div ref={containerRef} data-testid="container" />
      <span data-testid="following">{String(following)}</span>
      <button onClick={() => scrollToBottom(true)}>fim</button>
      <button onClick={() => scrollToBottom(false)}>suave</button>
      {onFollowing?.(following)}
    </div>
  )
}

describe('a rolagem não puxa o leitor no meio de uma leitura', () => {
  it('rolar para cima pausa o acompanhamento antes mesmo do evento scroll', async () => {
    const user = userEvent.setup()
    const { getByTestId } = render(<Harness />)
    const container = getByTestId('container')
    setScrollMetrics(container, 2000, 500, 0)
    expect(getByTestId('following').textContent).toBe('true')

    // Roda para cima: pausa imediata.
    container.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
    await act(async () => {})
    expect(getByTestId('following').textContent).toBe('false')
  })

  it('com o acompanhamento pausado, nova rolagem suave não move o leitor', () => {
    const { getByTestId, getByText } = render(<Harness />)
    const container = getByTestId('container')
    let scrollTop = 0
    Object.defineProperty(container, 'scrollTop', {
      get: () => scrollTop,
      set: (value: number) => {
        if (!container.dataset.force) scrollTop = value
      },
    })
    container.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
    getByText('suave').click()
    expect(scrollTop).toBe(0)
  })

  it('o retorno ao fim é sempre possível e religa o acompanhamento', () => {
    const { getByTestId, getByText } = render(<Harness />)
    const container = getByTestId('container')
    setScrollMetrics(container, 2000, 500, 0)
    let scrollTop = 0
    Object.defineProperty(container, 'scrollTop', {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value
      },
    })
    container.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
    getByText('fim').click()
    expect(scrollTop).toBe(2000)
    expect(getByTestId('following').textContent).toBe('true')
  })
})
