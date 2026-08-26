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
})
