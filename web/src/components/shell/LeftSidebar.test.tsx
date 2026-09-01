import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { LeftSidebar } from './LeftSidebar'
import { SidebarProvider } from '@/components/ui/sidebar'

const baseProps = {
  workingDirectory: '/workspace/consenso',
  ledger: null,
  onOpenModels: () => {},
  onToggleGraph: () => {},
}

function renderSidebar(props: Partial<React.ComponentProps<typeof LeftSidebar>> = {}) {
  return render(
    <SidebarProvider>
      <LeftSidebar
        {...baseProps}
        {...props}
      />
    </SidebarProvider>,
  )
}

describe('barra lateral — conversas recentes', () => {
  it('não renderiza uma lista de Recentes nem duplica a ação de nova conversa', () => {
    renderSidebar()

    expect(screen.queryByText('Conversas')).toBeNull()
    expect(screen.queryByText('Recentes')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Nova' })).toBeNull()
  })

  it('deixa o Contexto ocupar o espaço restante da sidebar', () => {
    const { container } = renderSidebar()
    const label = screen.getByText('Contexto')
    const group = label.closest('[data-slot="sidebar-group"]')

    expect(group).toHaveClass('min-h-0', 'flex-1')
    expect(group).not.toHaveClass('mt-auto')
    expect(group?.querySelector('[data-slot="sidebar-group-content"]')).toHaveClass('min-h-0', 'flex-1')
    expect(container.querySelector('.min-h-0.flex-1.overflow-y-auto')).not.toBeNull()
  })

  it('mantém o estado da sessão legível no rail sem depender da cor', () => {
    const { container } = renderSidebar({
      sessionState: 'active',
      sessionStatusText: 'Debatando rodada 2',
    })

    const status = screen.getByRole('status', { name: /estado da sessão: em andamento/i })
    expect(status).toHaveAttribute('data-session-state', 'active')
    expect(status).toHaveTextContent('Em andamento')
    expect(status).toHaveTextContent('Debatando rodada 2')
    expect(container.querySelector('[data-session-rail-signal]')).not.toBeNull()
  })

  it('expõe disponibilidade dos runtimes por texto e sinal, incluindo estado de verificação', () => {
    renderSidebar({
      runtimeStatuses: {
        claude: { status: 'checking' },
        codex: { status: 'available' },
        kiro: { status: 'available', detail: 'kiro-cli 2.19.0' },
        antigravity: { status: 'available', detail: 'Antigravity RC01' },
      },
    })

    expect(screen.getByRole('status', { name: /claude.*verificando/i })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: /codex.*disponível/i })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: /kiro.*disponível.*kiro-cli 2\.19\.0/i })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: /antigravity.*disponível.*rc01/i })).toBeInTheDocument()
    expect(screen.getAllByText('Em construção')[0]).toHaveClass('text-ink-muted')
  })

  it('nomeia runtime indisponível e não depende somente do ponto vermelho', () => {
    const { container } = renderSidebar({
      runtimeStatuses: {
        claude: { status: 'unavailable', detail: 'CLI não encontrado' },
        codex: { status: 'unavailable', detail: 'não configurado' },
        kiro: { status: 'unavailable', detail: 'kiro-cli não encontrado' },
        antigravity: { status: 'unavailable', detail: 'agy_acp_server.par não encontrado' },
      },
    })

    expect(screen.getByRole('status', { name: /claude.*indisponível.*cli não encontrado/i })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: /codex.*indisponível.*não configurado/i })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: /kiro.*indisponível.*kiro-cli não encontrado/i })).toBeInTheDocument()
    expect(container.querySelectorAll('[data-runtime-status]')).toHaveLength(6)
    expect(screen.getByRole('status', { name: /antigravity.*indisponível.*agy_acp_server/i })).toBeInTheDocument()
  })

  it('expõe a ação explícita de instalação do agente', () => {
    let clicked = false
    renderSidebar({
      runtimeStatuses: {
        antigravity: {
          status: 'unavailable',
          detail: 'Não instalado',
          action: { label: 'Instalar Antigravity', onClick: () => { clicked = true } },
        },
      },
    })

    fireEvent.click(screen.getByRole('button', { name: 'Instalar Antigravity' }))
    expect(clicked).toBe(true)
  })
})
