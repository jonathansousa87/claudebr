import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Modal, ProviderModelsModal, SessionsModal } from './modals'
import type { ProviderCatalog } from '@/lib/models'

const emptyOmniRouteCatalog: ProviderCatalog = {
  groups: [
    {
      providerId: 'implementer',
      providerLabel: 'OmniRoute',
      ready: false,
      issue: 'no-models',
      options: [],
    },
  ],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('modal — navegação acessível', () => {
  it('mantém o foco dentro do diálogo ao avançar e voltar com Tab', async () => {
    const user = userEvent.setup()
    render(
      <>
        <button type="button">Fora do diálogo</button>
        <Modal labelledBy="focus-title" onClose={() => {}}>
          <h2 id="focus-title">Teste de foco</h2>
          <button type="button">Primeiro controle</button>
          <button type="button">Último controle</button>
        </Modal>
      </>,
    )

    const first = screen.getByRole('button', { name: 'Primeiro controle' })
    const last = screen.getByRole('button', { name: 'Último controle' })
    expect(first).toHaveFocus()

    await user.tab({ shift: true })
    expect(last).toHaveFocus()

    await user.tab()
    expect(first).toHaveFocus()
  })
})

describe('primeira execução — registro do OmniRoute', () => {
  it('explica que nenhum modelo está registrado e aponta a próxima ação', () => {
    render(
      <ProviderModelsModal
        catalog={emptyOmniRouteCatalog}
        onClose={() => {}}
        onCatalogReplaced={() => {}}
        onModelsChanged={() => {}}
      />,
    )

    expect(screen.getByText('Nenhum modelo do OmniRoute está registrado ainda.')).toBeInTheDocument()
    expect(screen.getByText('Adicione um identificador de rota e salve o registro para habilitá-lo.')).toBeInTheDocument()
  })
})

describe('sessões — carregamento e vazio', () => {
  it('usa Skeleton enquanto a lista de sessões carrega', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))

    const { container } = render(
      <SessionsModal onClose={() => {}} onError={() => {}} onStatus={() => {}} />,
    )

    expect(screen.getByRole('status', { name: 'Carregando sessões' })).toBeInTheDocument()
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(3)
  })

  it('nomeia quando o projeto ainda não tem sessões', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ sessions: [], activeSessionId: null }), { status: 200 }),
      ),
    )

    render(<SessionsModal onClose={() => {}} onError={() => {}} onStatus={() => {}} />)

    expect(await screen.findByText('Nenhuma sessão encontrada')).toBeInTheDocument()
    expect(document.querySelector('[data-empty-state="conversation"]')).not.toBeNull()
  })
})
