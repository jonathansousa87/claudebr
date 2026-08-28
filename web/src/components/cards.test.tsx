import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { AssistantCard, CodexMessageCard, DebateRoundRow, PlanCard, TaskCostBanner, UserCard } from './cards'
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

  it('renderiza as melhorias anexadas ao plano acordado', () => {
    render(
      <PlanCard
        item={{
          kind: 'plan',
          id: 101,
          agreed: true,
          round: 1,
          text: 'Plano acordado.',
          improvements: ['[Codex]: Melhoria 1', '[Revisor]: Melhoria 2'],
        }}
      />,
    )
    expect(screen.getByText('Melhorias dos participantes:')).toBeInTheDocument()
    expect(screen.getByText('[Codex]: Melhoria 1')).toBeInTheDocument()
    expect(screen.getByText('[Revisor]: Melhoria 2')).toBeInTheDocument()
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

describe('UserCard — imagens inline na ordem do marcador', () => {
  it('substitui o marcador [Image #N] pela prévia no lugar do texto, não acima', () => {
    const item: ConversationItem = {
      kind: 'user',
      id: nextId(),
      text: 'veja o erro [Image #1] e analise',
      attachments: [
        { name: 'erro.png', mediaType: 'image/png', previewUrl: 'blob:erro', marker: 1 },
        { name: 'doc.txt', mediaType: 'text/plain' },
      ],
      instructions: [],
    }
    const { container } = render(<UserCard item={item} />)

    // A imagem aparece no meio do texto (inline), não há marcador literal.
    const img = screen.getByRole('img', { name: 'erro.png' })
    expect(img).toHaveAttribute('src', 'blob:erro')
    expect(container.textContent).not.toContain('[Image #1]')
    // O texto antes e depois do marcador permanece.
    expect(container.textContent).toContain('veja o erro')
    expect(container.textContent).toContain('e analise')
    // Documento não-imagem continua como chip acima, não vira img inline.
    expect(screen.getByText('doc.txt')).toBeInTheDocument()
    // Garante que não sobrou um bloco separado empilhando só imagens.
    expect(container.querySelectorAll('.message-images img')).toHaveLength(0)
  })
})

describe('Identidade visual — Cérebro e Participantes', () => {
  it('mensagem de participante Claude mostra avatar com iniciais e selo com speakerLabel', () => {
    const item: ConversationItem = {
      kind: 'assistant',
      id: nextId(),
      html: '<p>Análise do consultor</p>',
      text: 'Análise do consultor',
      origin: 'participant',
      speakerLabel: 'Consultor Claude',
      model: 'claude-3-7-sonnet',
    }
    const { container } = render(<AssistantCard item={item} />)
    const avatar = container.querySelector('.avatar')!
    expect(avatar.textContent).toBe('CC')
    expect(screen.getAllByText('Consultor Claude').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('· claude-3-7-sonnet')).toBeInTheDocument()
  })

  it('mensagem do cérebro Claude mostra avatar C e selo Cérebro', () => {
    const item: ConversationItem = {
      kind: 'assistant',
      id: nextId(),
      html: '<p>Resposta do cérebro</p>',
      text: 'Resposta do cérebro',
      origin: 'brain',
      model: 'claude-3-7-sonnet',
    }
    const { container } = render(<AssistantCard item={item} />)
    const avatar = container.querySelector('.avatar')!
    expect(avatar.textContent).toBe('C')
    expect(screen.getByText('Cérebro')).toBeInTheDocument()
  })

  it('mensagem legada de Claude sem origin cai no visual neutro', () => {
    const item: ConversationItem = {
      kind: 'assistant',
      id: nextId(),
      html: '<p>Legado</p>',
      text: 'Legado',
      model: 'claude-3-7-sonnet',
    }
    render(<AssistantCard item={item} />)
    expect(screen.queryByText('Cérebro')).not.toBeInTheDocument()
    expect(screen.getByText('API reportou: claude-3-7-sonnet')).toBeInTheDocument()
  })

  it('mensagem de participante Codex mostra avatar com iniciais e selo com speakerLabel', () => {
    const item: ConversationItem = {
      kind: 'codex-message',
      id: nextId(),
      html: '<p>Análise do Codex</p>',
      text: 'Análise do Codex',
      origin: 'participant',
      speakerLabel: 'Revisor Codex',
      model: 'gpt-5.6-luna',
    }
    const { container } = render(<CodexMessageCard item={item} />)
    const avatar = container.querySelector('.avatar')!
    expect(avatar.textContent).toBe('RC')
    expect(screen.getAllByText('Revisor Codex').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('· gpt-5.6-luna')).toBeInTheDocument()
  })

  it('mensagem do cérebro Codex mostra avatar X e selo Cérebro', () => {
    const item: ConversationItem = {
      kind: 'codex-message',
      id: nextId(),
      html: '<p>Resposta do cérebro Codex</p>',
      text: 'Resposta do cérebro Codex',
      origin: 'brain',
      model: 'gpt-5.6-sol',
    }
    const { container } = render(<CodexMessageCard item={item} />)
    const avatar = container.querySelector('.avatar')!
    expect(avatar.textContent).toBe('X')
    expect(screen.getByText('Cérebro')).toBeInTheDocument()
  })
})
