import { render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Composer } from './Composer'
import { EMPTY_SELECTION, PromptLibraryPanel, type LibrarySelection } from './PromptLibrary'
import { MOCK_SKILLS, SKILL_STAGES } from '@/data/prompts'
import { EMPTY_CATALOG } from '@/lib/models'
import { TooltipProvider } from '@/components/ui/tooltip'

/** O botão Enviar do Composer vive dentro de Tooltip (M4.2); precisa do provider. */
function render(ui: ReactElement) {
  return rtlRender(<TooltipProvider>{ui}</TooltipProvider>)
}

const baseComposerProps = {
  busy: false,
  codexAvailable: true,
  catalog: EMPTY_CATALOG,
  models: [],
  codexModels: [],
  selectedModelValue: '',
  effort: '',
  permissionMode: 'default',
  mode: 'chat' as const,
  onModeChange: () => {},
  seats: [],
  groundProof: 'off' as const,
  libraryOpen: true,
  taskCost: { kind: 'hidden' } as const,
  onToggleLibrary: () => {},
  onModelChange: () => {},
  onEffortChange: () => {},
  onPermissionModeChange: () => {},
  onGroundProofChange: () => {},
  onSeatsChange: () => {},
  onStop: async () => {},
  onError: () => {},
}

function StatefulLibrary() {
  const [selection, setSelection] = useState<LibrarySelection>(EMPTY_SELECTION)
  return (
    <PromptLibraryPanel
      open
      onOpenChange={() => {}}
      selection={selection}
      onSelectionChange={setSelection}
      onAttachPrompt={() => {}}
    />
  )
}

describe('U7 — skills por etapa', () => {
  it('renderiza cada etapa na ordem do catálogo e liga uma skill', async () => {
    const user = userEvent.setup()
    render(<StatefulLibrary />)

    expect(screen.getAllByText(/Pesquisa|Planejamento|Implementação|Revisão|Investigação/)).toHaveLength(
      SKILL_STAGES.length,
    )

    const skill = MOCK_SKILLS[0]!
    const card = screen.getByRole('option', { name: new RegExp(skill.title) })
    await user.click(card)

    expect(card).toHaveClass('selected')
    expect(screen.getByRole('status')).toHaveTextContent('Skill anexada ao envio.')
  })

  it('mantém o chip e envia o id de uma skill sem instrução preparada', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async () => {})
    render(
      <Composer
        {...baseComposerProps}
        librarySelection={{ templates: [], skills: [MOCK_SKILLS[0]!] }}
        onLibrarySelectionChange={() => {}}
        onSubmit={onSubmit}
      />,
    )

    expect(screen.getByText('Context Engineering')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remover skill Context Engineering' })).toBeInTheDocument()

    await user.type(screen.getByLabelText('Mensagem ou instrução técnica'), 'investigue o contexto')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ skills: [MOCK_SKILLS[0]!.id] }))
  })

  it('nomeia quando o filtro não encontra skills ou ações', async () => {
    const user = userEvent.setup()
    render(<StatefulLibrary />)

    await user.type(screen.getByPlaceholderText('Filtrar ações e skills…'), 'resultado inexistente')

    expect(await screen.findByText('Nenhuma skill encontrada')).toBeInTheDocument()
    expect(document.querySelector('[data-empty-state="skills"]')).not.toBeNull()
  })
})
