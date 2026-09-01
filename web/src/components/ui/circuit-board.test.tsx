import { render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CircuitBoard, CircuitNode } from './circuit-board'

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

  it('preserva estados semânticos no nó e só marca running como animável', () => {
    const { container } = render(
      <CircuitBoard
        nodes={[
          { id: 'queued', x: 24, y: 24, label: 'Fila', status: 'queued' },
          { id: 'running', x: 80, y: 24, label: 'Executando', status: 'running', accentColor: 'var(--color-codex)' },
          { id: 'agreed', x: 136, y: 24, label: 'Acordo', status: 'agreed' },
          { id: 'objected', x: 192, y: 24, label: 'Objeção', status: 'objected' },
          { id: 'done', x: 248, y: 24, label: 'Concluído', status: 'done' },
        ]}
        connections={[
          { from: 'queued', to: 'running', animated: false },
          { from: 'running', to: 'agreed', animated: true },
          { from: 'agreed', to: 'objected', animated: false },
          { from: 'objected', to: 'done', animated: false },
        ]}
        width={280}
        height={64}
        variant="dark"
      />,
    )

    expect(container.querySelector('[data-circuit-state="queued"]')).not.toBeNull()
    expect(container.querySelector('[data-circuit-state="running"]')).not.toBeNull()
    expect(container.querySelector('[data-circuit-state="agreed"]')).not.toBeNull()
    expect(container.querySelector('[data-circuit-state="objected"]')).not.toBeNull()
    expect(container.querySelector('[data-circuit-state="done"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-circuit-motion="pulse"]')).toHaveLength(1)
  })

  it('mantém o glow válido quando a cor vem de um token CSS', () => {
    const { container } = render(<CircuitNode status="active"><span>Ativo</span></CircuitNode>)

    expect(container.querySelector('[style*="color-mix"]')).not.toBeNull()
  })
})
