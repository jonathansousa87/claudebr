import { render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CircuitBoard } from './circuit-board'

const originalMatchMedia = window.matchMedia

afterEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: originalMatchMedia })
  vi.restoreAllMocks()
})

describe('CircuitBoard — movimento reduzido', () => {
  it('mantém a conexão visível e remove o pulso infinito quando solicitado', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn((query: string) => ({
        media: query,
        matches: query.includes('prefers-reduced-motion'),
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {
          return false
        },
      })) as typeof window.matchMedia,
    })

    const { container } = render(
      <CircuitBoard
        nodes={[
          { id: 'source', x: 40, y: 40, status: 'active' },
          { id: 'target', x: 120, y: 40, status: 'processing' },
        ]}
        connections={[{ from: 'source', to: 'target', animated: true, bidirectional: true }]}
        width={160}
        height={80}
        variant="dark"
      />,
    )

    await waitFor(() => expect(container.querySelectorAll('path[filter="url(#glow)"]')).toHaveLength(0))
    expect(container.querySelector('svg path')).not.toBeNull()
  })
})
