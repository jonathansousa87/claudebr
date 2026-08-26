import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ContextLedger } from './Sidebar'

describe('painel de contexto da conversa', () => {
  it('o estado vazio aparece sem nenhum evento e é nomeado', () => {
    const { container } = render(<ContextLedger entries={null} />)
    expect(container.querySelector('[data-empty-state="context"]')).not.toBeNull()
    expect(screen.getByText('Sem contexto registrado')).toBeInTheDocument()
    expect(container.querySelector('.context-ledger-dot-pattern')).not.toBeNull()
  })

  it('um context_ledger com uma entrada de cada kind renderiza os cinco grupos na ordem correta', () => {
    const entries = [
      { kind: 'next-step', text: 'rodar testes' },
      { kind: 'refuted', text: 'usar sqlite' },
      { kind: 'frozen', text: 'protocolo sse' },
      { kind: 'decision', text: 'arquitetura em três colunas' },
      { kind: 'invariant', text: 'nunca quebrar o contrato' },
    ]
    const { container } = render(<ContextLedger entries={entries} />)
    const groups = container.querySelectorAll('.context-ledger-group summary')
    expect([...groups].map(summary => summary.textContent)).toEqual([
      'Invariantes (1)',
      'Decisões vigentes (1)',
      'Partes congeladas (1)',
      'Já refutado (1)',
      'Próximos passos (1)',
    ])
  })

  it('aposentadas ficam no fim do grupo; só aposentadas deixa o grupo fechado', () => {
    const entries = [
      { kind: 'decision', text: 'velha', superseded: true },
      { kind: 'decision', text: 'nova', superseded: false },
    ]
    const { container } = render(<ContextLedger entries={entries} />)
    const items = container.querySelectorAll('.context-ledger-item')
    expect(items[0]!.textContent).toBe('nova')
    expect(items[0]!.className).toContain('active')
    expect(items[1]!.textContent).toBe('velha')
    expect(items[1]!.className).toContain('superseded')
    expect((container.querySelector('.context-ledger-group') as HTMLDetailsElement).open).toBe(true)

    const onlyOld = render(
      <ContextLedger entries={[{ kind: 'decision', text: 'aposentada', superseded: true }]} />,
    )
    expect(
      (onlyOld.container.querySelector('.context-ledger-group') as HTMLDetailsElement).open,
    ).toBe(false)
  })
})
