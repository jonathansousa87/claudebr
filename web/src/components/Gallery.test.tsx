import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Gallery } from './Gallery'

describe('galeria de componentes', () => {
  it('mostra todas as famílias da U1 em seus estados', () => {
    render(<Gallery />)
    for (const family of [
      'Botão',
      'Select e Command (⌘K)',
      'Diálogo e faixa de decisão',
      'Abas',
      'Cartão de participante',
      'Animated Beam',
      'Loader dotmatrix — cinco cores semânticas',
      'Number Ticker',
      'Sonner',
      'Borda animada — ligada e desligada, lado a lado',
      'Separador de rodada',
      'Faixa de estado do sistema',
      'Estados vazios',
    ]) {
      expect(screen.getByRole('heading', { name: family })).toBeInTheDocument()
    }
  })

  it('os quatro estados do cartão de participante estão presentes', () => {
    const { container } = render(<Gallery />)
    for (const state of ['queued', 'running', 'done']) {
      expect(container.querySelector(`.participant-card-${state}`)).not.toBeNull()
    }
    expect(screen.getAllByText(/✓ concorda/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/△ objeta/).length).toBeGreaterThan(0)
  })

  it('galeria usa os efeitos reais instalados e não o wrapper artesanal', () => {
    const { container } = render(<Gallery />)
    expect(container.querySelector('.gallery-beam')).not.toBeNull()
    expect(container.querySelector('.gallery-border-beam')).not.toBeNull()
    expect(container.querySelector('.gallery-dotmatrix-loader')).not.toBeNull()
    expect(container.querySelector('.gallery-dot-pattern')).not.toBeNull()
    expect(container.querySelector('.animated-border')).toBeNull()
  })

  it('o separador de rodada mostra RODADA 01 e RODADA 10', () => {
    render(<Gallery />)
    expect(screen.getByText('RODADA 01')).toBeInTheDocument()
    expect(screen.getByText('RODADA 10')).toBeInTheDocument()
  })

  it('a faixa de estado cobre aviso, limite, erro e impasse', () => {
    render(<Gallery />)
    expect(screen.getByText('Aviso')).toBeInTheDocument()
    expect(screen.getByText('Limite atingido')).toBeInTheDocument()
    expect(screen.getByText('Erro')).toBeInTheDocument()
    expect(screen.getByText('Impasse')).toBeInTheDocument()
  })

  it('mostra os seis estados vazios canônicos com o componente real', () => {
    const { container } = render(<Gallery />)
    for (const kind of ['conversation', 'participants', 'context', 'activity', 'skills', 'degraded']) {
      expect(container.querySelector(`[data-empty-state="${kind}"]`)).not.toBeNull()
    }
  })
})
