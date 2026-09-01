import { render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import userEvent from '@testing-library/user-event'

import { RightPanel } from './RightPanel'
import { TooltipProvider } from '@/components/ui/tooltip'

function render(ui: ReactElement) {
  return rtlRender(<TooltipProvider delayDuration={0}>{ui}</TooltipProvider>)
}

const baseProps = {
  seats: [
    { seat: 0, label: 'Padrão', runtime: 'claude' as const, access: 'repo' as const },
    { seat: 1, label: 'GPT-5', runtime: 'codex' as const, access: 'opinion' as const },
  ],
  statuses: {},
  liveAvailable: false,
  round: 3,
  contextTokens: 18400,
  costUsd: 0.42,
  activityFeed: [],
  touchedFiles: [],
}

describe('RightPanel — U3: painel direito acompanha o modo', () => {
  it('distribui as abas da sidebar sem comprimir os rótulos', () => {
    render(<RightPanel {...baseProps} mode="chat" />)

    expect(screen.getByRole('tablist')).toHaveClass('w-full', 'justify-between', 'gap-1', 'p-1')
    for (const label of ['Orquestração', 'Atividade', 'Arquivos']) {
      expect(screen.getByRole('tab', { name: label })).toHaveClass('px-2.5', 'whitespace-nowrap')
    }
  })

  it('em Chat mostra só contexto e custo — sem RODADA e sem cartões', async () => {
    const user = userEvent.setup()
    render(<RightPanel {...baseProps} mode="chat" seats={[baseProps.seats[0]!]} />)
    expect(screen.getByText('CONTEXTO')).toBeInTheDocument()
    expect(screen.getByText('CUSTO')).toBeInTheDocument()
    expect(screen.queryByText('RODADA')).toBeNull()
    expect(screen.queryByText('Padrão')).toBeNull()
    const chatHelp = screen.getByRole('button', { name: 'Sobre o modo Chat' })
    expect(chatHelp).toBeInTheDocument()
    await user.hover(chatHelp)
    expect(await screen.findByText(/Conversa direta com o modelo/)).toBeInTheDocument()
  })

  it('em Chat com agentes, os cartões dos agentes aparecem — sem RODADA', () => {
    render(<RightPanel {...baseProps} mode="chat" />)
    expect(screen.queryByText('RODADA')).toBeNull()
    expect(screen.queryByText('Padrão')).toBeNull()
    expect(screen.getByText('GPT-5')).toBeInTheDocument()
  })

  it('em Consenso mostra rodada e os cartões dos participantes', () => {
    render(<RightPanel {...baseProps} mode="consensus" />)
    expect(screen.getByText('RODADA')).toBeInTheDocument()
    expect(screen.getByText('03 / 10')).toBeInTheDocument()
    expect(screen.getByText('Padrão')).toBeInTheDocument()
    expect(screen.getByText('GPT-5')).toBeInTheDocument()
    expect(screen.queryByText(/Conversa direta com o modelo/)).toBeNull()
    expect(screen.getByText('Estado ao vivo indisponível')).toBeInTheDocument()
    expect(document.querySelector('[data-empty-state="degraded"]')).not.toBeNull()
  })

  it('usa rótulos de telemetria compactos sem alterar seus textos', () => {
    render(<RightPanel {...baseProps} mode="consensus" />)

    for (const label of ['RODADA', 'CONTEXTO', 'CUSTO']) {
      expect(screen.getByText(label)).toHaveClass(
        'text-[10px]',
        'font-medium',
        'tracking-[0.06em]',
        'text-ink-subtle',
      )
    }
  })

  it('mantém quatro participantes e a décima rodada representados', () => {
    render(
      <RightPanel
        {...baseProps}
        mode="consensus"
        round={10}
        seats={[
          { seat: 0, label: 'Cérebro', runtime: 'claude', access: 'repo' },
          { seat: 1, label: 'Participante 1', runtime: 'claude', access: 'repo' },
          { seat: 2, label: 'Participante 2', runtime: 'codex', access: 'opinion' },
          { seat: 3, label: 'Participante 3', runtime: 'claude', access: 'opinion' },
          { seat: 4, label: 'Participante 4', runtime: 'codex', access: 'repo' },
        ]}
      />,
    )
    expect(screen.getByText('10 / 10')).toBeInTheDocument()
    expect(document.querySelectorAll('.participant-card')).toHaveLength(5)
    expect(screen.getByText('Participante 4')).toBeInTheDocument()
  })

  it('conversa nova, sem modelo escolhido em lugar nenhum, não mostra nenhum cartão', () => {
    render(
      <RightPanel
        {...baseProps}
        mode="consensus"
        seats={[{ seat: 0, label: 'Padrão do settings.json', runtime: 'claude', access: 'repo', hasModel: false }]}
      />,
    )
    expect(document.querySelectorAll('.participant-card')).toHaveLength(0)
    expect(screen.queryByText('Padrão do settings.json')).toBeNull()
    expect(screen.getByText('Nenhum participante extra')).toBeInTheDocument()
    expect(document.querySelector('[data-empty-state="participants"]')).not.toBeNull()
  })

  it('nomeia a ausência de atividade no turno', async () => {
    const user = userEvent.setup()
    render(<RightPanel {...baseProps} mode="chat" />)
    await user.click(screen.getByRole('tab', { name: 'Atividade' }))
    expect(await screen.findByText('Nenhuma atividade neste turno')).toBeInTheDocument()
    expect(document.querySelector('[data-empty-state="activity"]')).not.toBeNull()
  })

  it('nomeia a ausência de arquivos tocados no turno', async () => {
    const user = userEvent.setup()
    render(<RightPanel {...baseProps} mode="chat" />)
    await user.click(screen.getByRole('tab', { name: 'Arquivos' }))
    expect(await screen.findByText('Nenhum arquivo tocado')).toBeInTheDocument()
    expect(document.querySelector('[data-empty-state="files"]')).not.toBeNull()
  })

  it('liga o cérebro ao primeiro participante que está executando', () => {
    render(
      <RightPanel
        {...baseProps}
        liveAvailable
        mode="consensus"
        seats={[
          { seat: 0, label: 'Cérebro', runtime: 'claude', access: 'repo' },
          { seat: 1, label: 'Participante 1', runtime: 'codex', access: 'repo' },
        ]}
        statuses={{ '1': { state: 'running', round: 2 } }}
      />,
    )
    expect(document.querySelector('.orchestration-beam')).not.toBeNull()
    expect(document.querySelector('.orchestration-circuit')).not.toBeNull()
    expect(document.querySelector('.orchestration-circuit-scroll')).toHaveClass('max-w-full', 'overflow-x-auto')
  })

  it('não liga efeitos visuais enquanto o evento participant_status não está disponível', () => {
    render(
      <RightPanel
        {...baseProps}
        mode="consensus"
        statuses={{ '1': { state: 'running', round: 2 } }}
      />,
    )
    expect(document.querySelector('.orchestration-beam')).toBeNull()
    expect(document.querySelector('.orchestration-circuit')).toBeNull()
  })

  it('usa o seat do servidor quando dois modelos compartilham o mesmo rótulo', () => {
    render(
      <RightPanel
        {...baseProps}
        mode="consensus"
        seats={[
          { seat: 0, label: 'Mesmo modelo', runtime: 'claude', access: 'repo' },
          { seat: 1, label: 'Mesmo modelo', runtime: 'claude', access: 'opinion' },
        ]}
        liveAvailable
        statuses={{
          '0': { state: 'done', verdict: 'agreed' },
          '1': { state: 'running' },
        }}
      />,
    )
    expect(document.querySelectorAll('.participant-card-done')).toHaveLength(1)
    expect(document.querySelectorAll('.participant-card-running')).toHaveLength(1)
  })

  it('resume a topologia e deixa a evidência dos participantes para revelação progressiva', () => {
    render(
      <RightPanel
        {...baseProps}
        mode="consensus"
        liveAvailable
        seats={[
          { seat: 0, label: 'Cérebro', runtime: 'claude', access: 'repo' },
          { seat: 1, label: 'Revisor', runtime: 'codex', access: 'repo' },
          { seat: 2, label: 'Opinião', runtime: 'claude', access: 'opinion' },
        ]}
        statuses={{
          '0': { state: 'done', verdict: 'agreed', evidence: 2 },
          '1': { state: 'running' },
          '2': { state: 'done', verdict: 'objected', evidence: 1 },
        }}
      />,
    )

    const inspector = screen.getByTestId('evidence-inspector')
    expect(inspector).toHaveAttribute('data-live-available', 'true')
    expect(screen.getByText('Inspetor de evidências')).toBeInTheDocument()
    expect(screen.getByTestId('topology-summary')).toHaveTextContent('2 de 3 concluídos')
    expect(screen.getAllByText('Revelar evidência').length).toBeGreaterThan(0)
    expect(screen.getByText('Estado: Executando')).toBeInTheDocument()
  })
})
