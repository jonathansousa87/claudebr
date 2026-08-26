import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { AnimatedBeam } from './effects'
import { ParticipantCard } from './ParticipantCard'

const base = {
  label: 'Padrão',
  runtime: 'claude' as const,
  access: 'repo' as const,
}

describe('ParticipantCard — estados ao vivo (U4)', () => {
  it('cartão queued não renderiza o loader dotmatrix', () => {
    const { container } = render(<ParticipantCard {...base} state="queued" />)
    expect(container.querySelector('.dotmatrix')).toBeNull()
    expect(container.querySelector('.participant-card-queued')).not.toBeNull()
  })

  it('cartão running renderiza o loader dotmatrix na cor do runtime', () => {
    const { container } = render(<ParticipantCard {...base} state="running" />)
    expect(container.querySelector('.dotmatrix')).not.toBeNull()
    expect(screen.getByText('Executando')).toBeInTheDocument()
  })

  it('cartão done mostra ponto cheio, veredito e contagem de evidências', () => {
    render(<ParticipantCard {...base} state="done" verdict="agreed" evidence={3} />)
    expect(screen.getByText(/✓ concorda/)).toBeInTheDocument()
    expect(screen.getByText(/3 evid\./)).toBeInTheDocument()
  })

  it('objeção usa o marcador △', () => {
    render(<ParticipantCard {...base} state="done" verdict="objected" access="opinion" />)
    expect(screen.getByText(/△ objeta/)).toBeInTheDocument()
  })

  it('Animated Beam identifica o cérebro e o participante ativo', () => {
    render(
      <AnimatedBeam
        active
        source="Cérebro"
        target="Participante 1"
        runtime="codex"
        targetIndex={1}
      />,
    )
    expect(screen.getByRole('img', { name: 'Cérebro → Participante 1' })).toHaveAttribute(
      'data-source',
      'Cérebro',
    )
    expect(screen.getByRole('img', { name: 'Cérebro → Participante 1' })).toHaveClass('animated-beam-active')
  })
})
