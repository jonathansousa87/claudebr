import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ProviderModelsModal } from './modals'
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
