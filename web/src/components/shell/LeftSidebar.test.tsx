import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { LeftSidebar } from './LeftSidebar'
import { SidebarProvider } from '@/components/ui/sidebar'

const baseProps = {
  workingDirectory: '/workspace/consenso',
  ledger: null,
  onNewSession: () => {},
  onOpenSession: () => {},
  onOpenModels: () => {},
  onToggleGraph: () => {},
}

function renderSidebar(props: Partial<React.ComponentProps<typeof LeftSidebar>> = {}) {
  return render(
    <SidebarProvider>
      <LeftSidebar
        {...baseProps}
        recents={null}
        recentsLoading
        {...props}
      />
    </SidebarProvider>,
  )
}

describe('barra lateral — conversas recentes', () => {
  it('usa Skeleton enquanto as conversas ainda carregam', () => {
    const { container } = renderSidebar()

    expect(screen.getByRole('status', { name: 'Carregando conversas' })).toBeInTheDocument()
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(3)
  })

  it('nomeia quando o projeto ainda não tem conversas', () => {
    const { container } = renderSidebar({ recents: [], recentsLoading: false })

    expect(screen.getByText('Nenhuma conversa recente')).toBeInTheDocument()
    expect(container.querySelector('[data-empty-state="conversation"]')).not.toBeNull()
  })
})
