import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { GenerationIndicator } from './GenerationIndicator'

describe('GenerationIndicator', () => {
  it('só aparece enquanto o turno está ocupado', () => {
    const { rerender } = render(<GenerationIndicator busy={false} status="Claude está trabalhando…" />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    rerender(<GenerationIndicator busy status="Claude está trabalhando…" />)
    expect(screen.getByRole('status')).toHaveTextContent('Claude está trabalhando…')
    expect(screen.getAllByTestId('generation-dot')).toHaveLength(3)
  })

  it('cede o lugar enquanto a última resposta ainda está sendo revelada', () => {
    render(<GenerationIndicator busy responseRevealing status="Resposta recebida" />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
