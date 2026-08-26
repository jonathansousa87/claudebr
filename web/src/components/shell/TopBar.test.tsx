import { render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { applyLiveUsage } from '@/state/conversation'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TopBar } from './TopBar'

/** As métricas do topo vivem dentro de Tooltip (M4); precisam do provider. */
function render(ui: ReactElement) {
  return rtlRender(<TooltipProvider>{ui}</TooltipProvider>)
}

const baseProps = {
  workingDirectory: '/repo/consenso',
  activeSessionLabel: 'Nova conversa',
  statusText: 'Pronto',
  codexAvailable: true,
  codexStatusLabel: 'Disponível · padrão · somente leitura',
  codexTitle: '',
  activeModelLabel: 'Opus',
  nextTurnLabel: 'Assinatura Anthropic / Opus',
  liveCostUsd: null,
  contextTokens: null,
  onOpenSessions: () => {},
  onToggleRightDrawer: () => {},
}

describe('a barra superior (S1)', () => {
  it('não exibe um botão separado para comandos', () => {
    render(<TopBar {...baseProps} />)

    expect(screen.queryByRole('button', { name: 'Abrir paleta de comandos' })).toBeNull()
  })

  it('distribui identidade, métricas e runtime em grupos equilibrados', () => {
    const { container } = render(<TopBar {...baseProps} />)

    expect(container.querySelector('.topbar-identity')).toHaveClass('min-w-0', 'flex-1')
    expect(container.querySelector('.topbar-usage')).toHaveClass('shrink-0')
    expect(container.querySelector('.topbar-runtime')).toHaveClass('min-w-0', 'flex-1', 'justify-end')
    expect(container.querySelector('.topbar-sep-codex')).toHaveClass('max-[1120px]:hidden')
    expect(container.querySelector('.topbar-sep-model')).toHaveClass('max-[1280px]:hidden')
  })

  it('um evento usage move o custo ao vivo na barra', () => {
    // Redução pura: o mesmo cálculo que o App aplica ao evento.
    let metrics = applyLiveUsage(
      { costUsd: null, contextTokens: null },
      { type: 'usage', scope: 'round', costUsd: 0.21, contextTokens: 9200 },
    )
    metrics = applyLiveUsage(metrics, {
      type: 'usage',
      scope: 'round',
      costUsd: 0.21,
      contextTokens: 18400,
    })
    expect(metrics.costUsd).toBeCloseTo(0.42)
    expect(metrics.contextTokens).toBe(18400)

    // A barra reflete o valor corrente no DOM.
    const { rerender } = render(<TopBar {...baseProps} liveCostUsd={null} />)
    expect(screen.getByTestId('live-cost').textContent).toBe('US$ 0,00')
    rerender(<TooltipProvider><TopBar {...baseProps} liveCostUsd={metrics.costUsd} /></TooltipProvider>)
    expect(screen.getByTestId('live-cost').getAttribute('data-value')).toBe('0.42')
    expect(screen.getByTestId('live-cost')).toHaveTextContent('US$')
  })

  it('explica o próximo passo quando o Codex não está disponível', () => {
    render(
      <TopBar
        {...baseProps}
        codexAvailable={false}
        codexStatusLabel="Indisponível · use Chat ou configure o Codex"
      />,
    )
    expect(screen.getByText('Indisponível · use Chat ou configure o Codex')).toBeInTheDocument()
  })

  it('expõe o painel de orquestração como gaveta acionável em telas estreitas', async () => {
    const user = userEvent.setup()
    const onToggleRightDrawer = vi.fn()
    render(<TopBar {...baseProps} onToggleRightDrawer={onToggleRightDrawer} />)
    await user.click(screen.getByRole('button', { name: 'Abrir orquestração' }))
    expect(onToggleRightDrawer).toHaveBeenCalledOnce()
  })

  it('mantém custo e contexto disponíveis no topo em telas estreitas', () => {
    const { container } = render(<TopBar {...baseProps} />)
    expect(container.querySelector('.metric-cost')).not.toHaveClass('max-[820px]:hidden')
    expect(container.querySelector('.metric-context')).not.toHaveClass('max-[820px]:hidden')
  })
})
