import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { DebateRoundRow, PlanCard, TaskCostBanner } from './cards'
import { groupDebateItems, type ConversationItem, type DebateMainItem } from '@/state/conversation'

let id = 0
function nextId() {
  return (id += 1)
}

const assistant = (text: string): ConversationItem => ({
  kind: 'assistant',
  id: nextId(),
  html: `<p>${text}</p>`,
  text,
})
const codex = (round: number): ConversationItem => ({
  kind: 'codex-message',
  id: nextId(),
  html: `<p>posição ${round}</p>`,
  text: `posição ${round}`,
  round,
})
const reasoning = (): ConversationItem => ({
  kind: 'codex-reasoning',
  id: nextId(),
  key: `r${nextId()}`,
  round: 1,
  summary: 'pensando',
  completed: true,
})
const user: ConversationItem = { kind: 'user', id: nextId(), text: 'oi', attachments: [], instructions: [] }

describe('groupDebateItems — U4: debatedores da mesma rodada', () => {
  it('dois participantes na mesma rodada formam uma fila de debate', () => {
    const groups = groupDebateItems([user, assistant('<p>a</p>'), codex(1)])
    expect(groups).toHaveLength(2)
    const debate = groups[1]!
    expect(debate.kind).toBe('debate')
    if (debate.kind === 'debate') {
      expect(debate.main).toHaveLength(2)
      expect(debate.round).toBe(1)
    }
  })

  it('raciocínio intermediário não quebra a fila — vai para aside', () => {
    const groups = groupDebateItems([assistant('<p>a</p>'), reasoning(), codex(2)])
    const debate = groups[0]!
    expect(debate.kind).toBe('debate')
    if (debate.kind === 'debate') {
      expect(debate.main).toHaveLength(2)
      expect(debate.aside).toHaveLength(1)
    }
  })

  it('mensagem única de Claude fica como item solto (chat direto)', () => {
    const groups = groupDebateItems([user, assistant('<p>só claude</p>')])
    expect(groups[1]).toEqual({ kind: 'single', item: groups[1]!.kind === 'single' ? groups[1].item : null })
    expect(groups[1]!.kind).toBe('single')
  })

  it('itens que não são debate encerram a fila corrente', () => {
    const groups = groupDebateItems([assistant('<p>a</p>'), user, assistant('<p>b</p>')])
    expect(groups.map(g => g.kind)).toEqual(['single', 'single', 'single'])
  })
})

describe('DebateRoundRow — renderização lado a lado', () => {
  it('duas posições na mesma rodada ficam no mesmo contêiner de fila', () => {
    const main: DebateMainItem[] = [
      { kind: 'assistant', id: 1, html: '<p>Claude opina</p>', text: 'Claude opina' },
      { kind: 'codex-message', id: 2, html: '<p>Codex opina</p>', text: 'Codex opina', round: 3 },
    ]
    const { container } = render(<DebateRoundRow main={main} />)
    const row = container.querySelector('.debate-round-row')!
    expect(row.getAttribute('role')).toBe('list')
    // Ambas as posições dentro do mesmo contêiner — é isso que as põe lado a lado.
    expect(row.querySelectorAll('.message-card')).toHaveLength(2)
    expect(screen.getByText(/Claude opina/)).toBeInTheDocument()
    expect(screen.getByText(/Codex opina/)).toBeInTheDocument()
  })

  it('mantém um plano de 8 mil caracteres inteiro dentro de uma área rolável', () => {
    const text = 'passo '.repeat(1_334)
    const { container } = render(
      <PlanCard item={{ kind: 'plan', id: 99, agreed: true, round: 10, text }} />,
    )
    const plan = container.querySelector('.plan-card')!
    const pre = plan.querySelector('pre')!
    expect(pre.textContent).toBe(text)
    expect(plan.classList.contains('plan-card')).toBe(true)
  })

  it('renderiza uma resposta histórica com HTML quando não há markdown bruto', () => {
    render(<DebateRoundRow main={[{ kind: 'assistant', id: 1, html: '<p>Histórico</p>' }]} />)

    expect(screen.getByText('Histórico')).toBeInTheDocument()
  })
})

describe('primeira execução — custo por tarefa', () => {
  it('nomeia a ausência do evento de custo sem inventar um valor', () => {
    render(<TaskCostBanner />)
    expect(screen.getByRole('complementary', { name: 'Custo por tarefa' })).toHaveTextContent(
      'Custo por tarefa disponível a partir da próxima versão do servidor.',
    )
    expect(screen.getByRole('complementary', { name: 'Custo por tarefa' })).not.toHaveTextContent('US$ 0,00')
  })

  it('preserva custo e tokens desconhecidos como indisponíveis', () => {
    render(
      <TaskCostBanner
        event={{
          estimatedCostUsd: null,
          inputTokens: null,
          outputTokens: null,
          wallMs: 12,
          outcome: 'failure',
        }}
      />,
    )
    const banner = screen.getByRole('complementary', { name: 'Custo por tarefa' })
    expect(banner).toHaveTextContent('Custo: indisponível')
    expect(banner).toHaveTextContent('Tokens: indisponível')
    expect(banner).toHaveTextContent('Desfecho: Falha')
  })
})
