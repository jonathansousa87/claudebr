import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CodeGraphPanel } from './CodeGraphPanel'

describe('primeira execução — mapa do código', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('explica quando o índice está desatualizado e oferece recalcular o impacto', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            state: 'stale',
            graph: { nodes: 4, edges: 3, files: 2, lastUpdated: '2026-08-25T15:38:33.000Z' },
            analysis: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    )

    render(
      <CodeGraphPanel
        open
        busy={() => false}
        agentActivity={{ claude: 'Aguardando', codex: 'Aguardando' }}
        onClose={() => {}}
        onError={() => {}}
      />,
    )

    await waitFor(() => expect(screen.getByText(/O índice está atrás das alterações atuais/)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Atualizar grafo' })).toBeInTheDocument()
  })

  it('usa Skeleton enquanto o mapa ainda carrega', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))

    const { container } = render(
      <CodeGraphPanel
        open
        busy={() => false}
        agentActivity={{ claude: 'Aguardando', codex: 'Aguardando' }}
        onClose={() => {}}
        onError={() => {}}
      />,
    )

    expect(screen.getByRole('status', { name: 'Carregando mapa do código' })).toBeInTheDocument()
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(4)
  })

  it('permite que o conteúdo se ajuste à largura da gaveta em telas estreitas', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))

    const { container } = render(
      <CodeGraphPanel
        open
        busy={() => false}
        agentActivity={{ claude: 'Aguardando', codex: 'Aguardando' }}
        onClose={() => {}}
        onError={() => {}}
      />,
    )

    const body = container.querySelector('.graph-panel-body')
    expect(body).toHaveClass('min-w-0')
    expect(body).not.toHaveClass('min-w-80')
  })
})
