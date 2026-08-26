import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { RightPanel } from './RightPanel'

const baseProps = {
  seats: [
    { label: 'Padrão', runtime: 'claude' as const, access: 'repo' as const },
    { label: 'GPT-5', runtime: 'codex' as const, access: 'opinion' as const },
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
  it('em Chat mostra só contexto e custo — sem RODADA e sem cartões', () => {
    render(<RightPanel {...baseProps} mode="chat" />)
    expect(screen.getByText('CONTEXTO')).toBeInTheDocument()
    expect(screen.getByText('CUSTO')).toBeInTheDocument()
    expect(screen.queryByText('RODADA')).toBeNull()
    expect(screen.queryByText('Padrão')).toBeNull()
    expect(screen.getByText(/Conversa direta com o modelo/)).toBeInTheDocument()
  })

  it('em Consenso mostra rodada e os cartões dos participantes', () => {
    render(<RightPanel {...baseProps} mode="consensus" />)
    expect(screen.getByText('RODADA')).toBeInTheDocument()
    expect(screen.getByText('03 / 10')).toBeInTheDocument()
    expect(screen.getByText('Padrão')).toBeInTheDocument()
    expect(screen.getByText('GPT-5')).toBeInTheDocument()
    expect(screen.queryByText(/Conversa direta com o modelo/)).toBeNull()
    expect(screen.getByText('Estado ao vivo indisponível.')).toBeInTheDocument()
  })

  it('em Planejamento mostra os cartões (participantes visíveis, opcionais)', () => {
    render(<RightPanel {...baseProps} mode="planning" />)
    expect(screen.getByText('RODADA')).toBeInTheDocument()
    expect(screen.getByText('Padrão')).toBeInTheDocument()
  })

  it('mantém quatro participantes e a décima rodada representados', () => {
    render(
      <RightPanel
        {...baseProps}
        mode="consensus"
        round={10}
        seats={[
          { label: 'Cérebro', runtime: 'claude', access: 'opinion' },
          { label: 'Participante 1', runtime: 'claude', access: 'repo' },
          { label: 'Participante 2', runtime: 'codex', access: 'opinion' },
          { label: 'Participante 3', runtime: 'claude', access: 'opinion' },
          { label: 'Participante 4', runtime: 'codex', access: 'repo' },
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
        seats={[{ label: 'Padrão do settings.json', runtime: 'claude', access: 'opinion', hasModel: false }]}
      />,
    )
    expect(document.querySelectorAll('.participant-card')).toHaveLength(0)
    expect(screen.queryByText('Padrão do settings.json')).toBeNull()
  })

  it('liga o cérebro ao primeiro participante que está executando', () => {
    render(
      <RightPanel
        {...baseProps}
        liveAvailable
        mode="consensus"
        seats={[
          { label: 'Cérebro', runtime: 'claude', access: 'opinion' },
          { label: 'Participante 1', runtime: 'codex', access: 'repo' },
        ]}
        statuses={{ 'Participante 1': { state: 'running', round: 2 } }}
      />,
    )
    expect(document.querySelector('.orchestration-beam')).not.toBeNull()
    expect(document.querySelector('.orchestration-circuit')).not.toBeNull()
  })

  it('não liga efeitos visuais enquanto o evento participant_status não está disponível', () => {
    render(
      <RightPanel
        {...baseProps}
        mode="consensus"
        statuses={{ 'Participante 1': { state: 'running', round: 2 } }}
      />,
    )
    expect(document.querySelector('.orchestration-beam')).toBeNull()
    expect(document.querySelector('.orchestration-circuit')).toBeNull()
  })
})
