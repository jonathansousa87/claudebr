import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { Gallery } from './Gallery'

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
}

afterEach(() => setViewport(1024))

describe('galeria de componentes e cenas canônicas', () => {
  it('renderiza as três cenas canônicas (idle, active, resolved) e casos auxiliares', () => {
    const { container } = render(<Gallery />)
    expect(container.querySelector('[data-visual-state="idle"]')).not.toBeNull()
    expect(container.querySelector('[data-visual-state="active"]')).not.toBeNull()
    expect(container.querySelector('[data-visual-state="resolved"]')).not.toBeNull()
    expect(container.querySelector('[data-visual-state="objected"]')).not.toBeNull()
    expect(container.querySelector('[data-visual-state="materials-compare"]')).not.toBeNull()
  })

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

  it('mantém Markdown, código destacado e diff na auditoria de temas', () => {
    const { container } = render(<Gallery />)
    const audit = container.querySelector('[data-gallery-component="theme-content-audit"]')

    expect(audit).not.toBeNull()
    expect(audit?.querySelector('.message-prose')).not.toBeNull()
    expect(audit?.querySelector('.code-block .hljs')).not.toBeNull()
    expect(audit?.querySelector('.diff-preview')).not.toBeNull()
  })

  it('o separador de rodada mostra RODADA 01 e RODADA 10', () => {
    render(<Gallery />)
    expect(screen.getAllByText('RODADA 01').length).toBeGreaterThan(0)
    expect(screen.getByText('RODADA 10')).toBeInTheDocument()
  })

  it('a faixa de estado cobre aviso, limite, erro e impasse', () => {
    render(<Gallery />)
    expect(screen.getAllByText('Aviso').length).toBeGreaterThan(0)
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

  it('mantém o inventário M0 visível com as primitivas reais instaladas', () => {
    const { container } = render(<Gallery />)

    for (const component of [
      'badge',
      'button-group',
      'combobox',
      'dropdown-menu',
      'field',
      'hover-card',
      'input-group',
      'input',
      'item',
      'label',
      'popover',
      'scroll-area',
      'separator',
      'sheet',
      'sidebar',
      'skeleton',
      'spinner',
      'textarea',
      'tooltip',
      'animated-list',
      'circuit-board',
    ]) {
      expect(container.querySelector(`[data-gallery-component="${component}"]`)).not.toBeNull()
    }
  })

  it('expõe os controles reais do composer e preserva a contenção estreita', () => {
    const { container } = render(<Gallery />)
    const gallery = container.querySelector('.gallery')

    expect(container.querySelector('[data-gallery-component="composer-controls"]')).not.toBeNull()
    expect(gallery).toHaveClass('min-w-0', 'max-[480px]:px-3')
  })

  it('abre o seletor real como Sheet quando a galeria está em 390px', async () => {
    setViewport(390)
    render(<Gallery />)

    fireEvent.click(screen.getAllByRole('button', { name: 'Opus 4' })[0])

    expect(await screen.findByRole('heading', { name: 'Selecionar modelo' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
