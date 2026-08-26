import { render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { applyLiveUsage } from '@/state/conversation'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TopBar } from './TopBar'
import type { Mode } from '@/components/Composer'

/** As métricas do topo vivem dentro de Tooltip (M4); precisam do provider. */
function render(ui: ReactElement) {
  return rtlRender(<TooltipProvider>{ui}</TooltipProvider>)
}

const baseProps = {
  workingDirectory: '/repo/consenso',
  activeSessionLabel: 'Nova conversa',
  statusText: 'Pronto',
  mode: 'consensus' as Mode,
  codexAvailable: true,
  codexStatusLabel: 'Disponível · padrão · somente leitura',
  codexTitle: '',
  activeModelLabel: 'Opus',
  onModeChange: (_mode: Mode) => {},
  nextTurnLabel: 'Assinatura Anthropic / Opus',
  liveCostUsd: null,
  contextTokens: null,
  onOpenSessions: () => {},
  onOpenPalette: () => {},
  onToggleRightDrawer: () => {},
}

describe('a barra superior (S1)', () => {
  it('os três modos são botões pressionáveis, nunca um <select>', async () => {
    const user = userEvent.setup()
    const onModeChange = vi.fn()
    render(<TopBar {...baseProps} onModeChange={onModeChange} />)
    for (const label of ['Chat', 'Planejamento', 'Consenso']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
    expect(screen.queryByRole('combobox', { name: /modo/i })).toBeNull()
    expect(screen.getByRole('button', { name: 'Consenso' }).getAttribute('aria-pressed')).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Chat' }))
    expect(onModeChange).toHaveBeenCalledWith('chat')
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

  it('com o Codex indisponível, Planejamento e Consenso ficam desabilitados', () => {
    render(<TopBar {...baseProps} codexAvailable={false} />)
    expect(screen.getByRole('button', { name: 'Chat' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Planejamento' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Consenso' })).toBeDisabled()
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
})
