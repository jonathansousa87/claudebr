import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ParticipantCard } from './ParticipantCard'

const base = {
  label: 'Padrão',
  runtime: 'claude' as const,
  access: 'repo' as const,
}

describe('ParticipantCard — estados ao vivo (U4)', () => {
  it('cartão queued não renderiza o loader dotmatrix', () => {
    const { container } = render(<ParticipantCard {...base} state="queued" />)
    expect(container.querySelector('.dmx-root')).toBeNull()
    expect(container.querySelector('.participant-border-beam')).toBeNull()
    expect(container.querySelector('.participant-card-queued')).not.toBeNull()
  })

  it('cartão running renderiza o loader dotmatrix na cor do runtime', () => {
    const { container } = render(<ParticipantCard {...base} state="running" />)
    expect(container.querySelector('.dmx-root')).not.toBeNull()
    expect(container.querySelector('.participant-border-beam')).not.toBeNull()
    expect(screen.getByRole('status', { name: 'Processando' })).toBeInTheDocument()
    expect(screen.getByText('Executando')).toBeInTheDocument()
  })

  it('cartão done mostra ponto cheio, veredito e contagem de evidências', () => {
    render(<ParticipantCard {...base} state="done" verdict="agreed" evidence={3} />)
    expect(screen.getByText(/✓ concorda/)).toBeInTheDocument()
    expect(screen.getByText(/3 evid\./)).toBeInTheDocument()
  })

  it('cartão done com melhorias mostra indicador de melhorias', () => {
    render(<ParticipantCard {...base} state="done" verdict="agreed_with_improvements" evidence={2} />)
    expect(screen.getByText(/✓ concorda · com melhorias/)).toBeInTheDocument()
    expect(screen.getByText(/2 evid\./)).toBeInTheDocument()
  })

  it('objeção usa o marcador △', () => {
    render(<ParticipantCard {...base} state="done" verdict="objected" access="opinion" />)
    expect(screen.getByText(/△ objeta/)).toBeInTheDocument()
  })
})
