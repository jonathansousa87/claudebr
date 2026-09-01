import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ConversationItemMotion } from './ConversationItemMotion'

describe('ConversationItemMotion', () => {
  it('renderiza o wrapper sem exigir um ciclo de presença', () => {
    render(
      <ConversationItemMotion>
        <span>conteúdo</span>
      </ConversationItemMotion>,
    )

    expect(screen.getByText('conteúdo')).toBeInTheDocument()
    expect(screen.getByText('conteúdo').parentElement).toHaveAttribute('data-motion-enabled')
  })

  it('pode revelar uma superfície de forma estática quando o item é histórico', () => {
    const { container } = render(
      <ConversationItemMotion active={false} variant="panel">
        <span>painel histórico</span>
      </ConversationItemMotion>,
    )

    const wrapper = container.querySelector('[data-motion-variant="panel"]')
    expect(wrapper).toHaveAttribute('data-motion-enabled', 'false')
    expect(wrapper).toHaveAttribute('data-motion-paused', 'false')
  })
})
