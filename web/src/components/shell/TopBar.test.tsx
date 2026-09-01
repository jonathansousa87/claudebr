import { render as rtlRender, screen, within } from '@testing-library/react'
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

  it('distribui identidade, métricas e ações em grupos equilibrados', () => {
    const { container } = render(<TopBar {...baseProps} />)

    expect(container.querySelector('.topbar-identity')).toHaveClass('min-w-0', 'flex-1')
    expect(container.querySelector('.topbar-usage')).toHaveClass('shrink-0')
    expect(container.querySelector('.topbar-actions')).toHaveClass('min-w-0', 'flex-1', 'justify-end')
    expect(container.querySelector('.topbar-runtime')).toBeNull()
  })

  it('mantém o chrome superior com raio compacto entre temas', () => {
    const { container } = render(<TopBar {...baseProps} />)

    expect(container.querySelector('.app-topbar')).toHaveClass('rounded-[7px]')
  })

  it('usa metadados compactos, um separador único e não corta telemetria', () => {
    const { container } = render(
      <TopBar
        {...baseProps}
        liveCostUsd={123456.78}
        contextTokens={123456789}
      />,
    )

    expect(screen.queryByText('SESSÃO')).toBeNull()
    for (const label of ['CUSTO', 'CONTEXTO']) {
      expect(screen.getByText(label)).toHaveClass(
        'text-[10px]',
        'font-medium',
        'tracking-[0.06em]',
        'text-ink-subtle',
      )
    }

    const separators = container.querySelectorAll('.topbar-separator')
    expect(separators.length).toBeGreaterThan(0)
    expect([...separators].every(separator => separator.textContent === '·')).toBe(true)

    expect(screen.getByTestId('live-cost')).not.toHaveClass('max-w-50', 'overflow-hidden', 'text-ellipsis')
    expect(container.querySelector('.metric-context .topbar-metric-value')).not.toHaveClass(
      'max-w-50',
      'overflow-hidden',
      'text-ellipsis',
    )

    expect(within(container).queryByText('CODEX')).toBeNull()
    expect(within(container).queryByText('MODELO')).toBeNull()
    expect(within(container).getByRole('button', { name: 'Nova conversa' })).toBeInTheDocument()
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

  it('mantém o histórico como a única ação de sessão no topo', async () => {
    const user = userEvent.setup()
    const onOpenSessions = vi.fn()
    render(<TopBar {...baseProps} onOpenSessions={onOpenSessions} />)
    await user.click(screen.getByRole('button', { name: 'Nova conversa' }))
    expect(onOpenSessions).toHaveBeenCalledOnce()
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

  it('expõe o estado da sessão por texto e sinal visual redundante', () => {
    const { container } = render(<TopBar {...baseProps} sessionState="active" />)

    const status = screen.getByRole('status', { name: /sessão: em andamento/i })
    expect(status).toHaveAttribute('data-session-state', 'active')
    expect(status).toHaveTextContent('Em andamento')
    expect(status).toHaveTextContent('Pronto')
    expect(container.querySelector('[data-session-signal]')).not.toBeNull()
  })
})
