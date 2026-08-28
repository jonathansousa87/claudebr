import { render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Composer, MAX_PARTICIPANTS, normalizeParticipantSeats, type ParticipantSeat, type TurnPayload } from './Composer'
import { EMPTY_SELECTION, type LibrarySelection } from './PromptLibrary'
import { EMPTY_CATALOG, type ProviderCatalog } from '@/lib/models'
import { TooltipProvider } from '@/components/ui/tooltip'

/** O botão Enviar vive dentro de Tooltip (M4.2); precisa do provider. */
function render(ui: ReactElement) {
  return rtlRender(<TooltipProvider>{ui}</TooltipProvider>)
}

const baseProps = {
  busy: false,
  codexAvailable: true,
  catalog: EMPTY_CATALOG,
  models: [],
  codexModels: [{ id: 'gpt-5', displayName: 'GPT-5', isDefault: true, supportedEfforts: ['low', 'medium', 'high'] }],
  selectedModelValue: '',
  effort: '',
  permissionMode: 'default',
  mode: 'consensus' as const,
  onModeChange: (_mode: 'chat' | 'planning' | 'consensus') => {},
  groundProof: 'off' as const,
  libraryOpen: false,
  librarySelection: EMPTY_SELECTION as LibrarySelection,
  taskCost: { kind: 'hidden' } as const,
  onToggleLibrary: () => {},
  onLibrarySelectionChange: () => {},
  onModelChange: () => {},
  onEffortChange: () => {},
  onPermissionModeChange: () => {},
  onGroundProofChange: () => {},
  seats: [],
  onSeatsChange: () => {},
  onSubmit: async (_payload: TurnPayload) => {},
  onStop: async () => {},
  onError: () => {},
}

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
}

afterEach(() => {
  setViewport(1024)
})

/** Assentos são controlados pelo App; os testes precisam de estado real. */
function StatefulComposer(props: Partial<typeof baseProps>) {
  const [seats, setSeats] = useState<ParticipantSeat[]>([])
  return <Composer {...baseProps} {...props} seats={seats} onSeatsChange={setSeats} />
}

async function openParticipants(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /participante/ }))
}

describe('composer — comandos slash', () => {
  const commands = [
    { name: 'compact', description: 'Resume a sessão.' },
    { name: 'context', description: 'Mostra o uso do contexto.' },
  ]

  it('lista e filtra comandos ao digitar / sem enviar a mensagem', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async (_payload: TurnPayload) => {})
    render(<Composer {...baseProps} commands={commands} onSubmit={onSubmit} />)
    const textarea = screen.getByLabelText('Mensagem ou instrução técnica')

    await user.type(textarea, '/cont')

    expect(screen.getByRole('listbox', { name: 'Comandos' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /\/context/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /\/compact/ })).toBeNull()

    await user.keyboard('{Enter}')

    expect(textarea).toHaveValue('/context ')
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox', { name: 'Comandos' })).toBeNull()
  })

  it('navega pela lista e seleciona o comando mantendo o foco no composer', async () => {
    const user = userEvent.setup()
    render(<Composer {...baseProps} commands={commands} />)
    const textarea = screen.getByLabelText('Mensagem ou instrução técnica')

    await user.type(textarea, '/')
    await user.keyboard('{ArrowDown}{Enter}')

    expect(textarea).toHaveValue('/context ')
    expect(document.activeElement).toBe(textarea)
  })
})

describe('composer — participantes', () => {
  it('normaliza assentos persistidos sem acesso para repo', () => {
    expect(normalizeParticipantSeats([
      { model: 'primary\u001fclaude-sonnet-4', effort: 'medium' },
      { model: 'codex\u001fgpt-5', effort: 'high', access: 'opinion' },
    ])).toEqual([
      { model: 'primary\u001fclaude-sonnet-4', effort: 'medium', access: 'repo' },
      { model: 'codex\u001fgpt-5', effort: 'high', access: 'opinion' },
    ])
  })

  it('o primeiro assento nasce "Lê o código" e o segundo "Opina"', async () => {
    const user = userEvent.setup()
    render(<StatefulComposer />)
    await openParticipants(user)
    await user.click(screen.getByText('＋ Adicionar participante'))
    await user.click(screen.getByText('＋ Adicionar participante'))
    expect(screen.getByRole('button', { name: 'Lê o código' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Opina' })).toBeInTheDocument()
  })

  it(`o quinto botão de adicionar fica desabilitado (máximo ${MAX_PARTICIPANTS})`, async () => {
    const user = userEvent.setup()
    render(<StatefulComposer />)
    await openParticipants(user)
    const add = screen.getByText('＋ Adicionar participante')
    for (let index = 0; index < MAX_PARTICIPANTS; index += 1) {
      await user.click(add)
    }
    expect(add.closest('button')).toBeDisabled()
  })

  it('em Chat a prova do plano desaparece, mas os agentes da conversa ficam', async () => {
    const user = userEvent.setup()
    render(<Composer {...baseProps} mode="chat" />)
    expect(screen.getByRole('button', { name: /participante/ })).toBeInTheDocument()
    await user.click(screen.getByText('Manual'))
    expect(screen.queryByText('Prova do plano')).toBeNull()
  })

  it('em Consenso o revisor da implementação aparece dentro dos participantes', async () => {
    const user = userEvent.setup()
    render(<Composer {...baseProps} mode="consensus" />)
    await openParticipants(user)
    expect(screen.getByText('Quem debate o plano')).toBeInTheDocument()
    expect(screen.getByText('Revisa o que foi implementado')).toBeInTheDocument()
  })

  it('nomeia o estado sem participantes extras e explica a próxima ação', async () => {
    const user = userEvent.setup()
    render(<Composer {...baseProps} seats={[]} />)
    await openParticipants(user)
    expect(
      screen.getByText('Nenhum participante extra configurado. Adicione um quando quiser outra perspectiva.'),
    ).toBeInTheDocument()
  })

  it('não envia enquanto houver um assento sem modelo e explica como corrigir', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async (_payload: TurnPayload) => {})
    render(<StatefulComposer onSubmit={onSubmit} />)
    await openParticipants(user)
    await user.click(screen.getByText('＋ Adicionar participante'))
    expect(screen.getByRole('button', { name: '0 participantes · 1 pendente' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Mensagem ou instrução técnica'), 'debata o plano')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('Configure um modelo para cada participante ou remova os assentos pendentes.')
  })

  it('envia repo quando um assento antigo não tinha acesso', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async (_payload: TurnPayload) => {})
    const catalog: ProviderCatalog = {
      groups: [{
        providerId: 'primary',
        providerLabel: 'Assinatura Anthropic',
        ready: true,
        options: [{ providerId: 'primary', modelId: 'claude-sonnet-4', label: 'Sonnet 4' }],
      }],
    }
    render(
      <Composer
        {...baseProps}
        catalog={catalog}
        seats={[{ model: 'primary\u001fclaude-sonnet-4', effort: '', access: undefined } as unknown as ParticipantSeat]}
        onSubmit={onSubmit}
      />,
    )
    await user.type(screen.getByLabelText('Mensagem ou instrução técnica'), 'considere o participante')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(onSubmit.mock.calls[0]![0]!.participants).toEqual([
      { providerId: 'primary', modelId: 'claude-sonnet-4', access: 'repo' },
    ])
  })

  it('explica como habilitar o OmniRoute quando o catálogo não tem modelos', async () => {
    const user = userEvent.setup()
    const catalog: ProviderCatalog = {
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
    render(<Composer {...baseProps} catalog={catalog} mode="chat" />)
    await user.click(screen.getByText('Selecionar modelo'))
    expect(
      await screen.findByText('Nenhum modelo registrado · abra Modelos para configurar o OmniRoute.'),
    ).toBeInTheDocument()
  })

  it('o corpo do turno leva identidade composta e modo coerentes', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async (_payload: TurnPayload) => {})
    const catalog: ProviderCatalog = {
      groups: [
        {
          providerId: 'primary',
          providerLabel: 'Assinatura Anthropic',
          ready: true,
          options: [
            { providerId: 'primary', modelId: 'claude-opus-4', label: 'Opus 4', supportedEfforts: ['medium', 'high'] },
          ],
        },
      ],
    }
    render(
      <Composer
        {...baseProps}
        catalog={catalog}
        selectedModelValue={`primary\u001fclaude-opus-4`}
        effort="high"
        onSubmit={onSubmit}
      />,
    )
    const textarea = screen.getByLabelText('Mensagem ou instrução técnica')
    await user.type(textarea, 'debata o plano')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    const payload = onSubmit.mock.calls[0]![0]!
    expect(payload.providerId).toBe('primary')
    // Identidade composta: nunca só o modelId.
    expect(payload.modelId).toBe('claude-opus-4')
    expect(payload.mode).toBe('consensus')
    expect(payload).not.toHaveProperty('consensus')
  })

  it('modo chat envia somente mode=chat', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async (_payload: TurnPayload) => {})
    render(<Composer {...baseProps} mode="chat" onSubmit={onSubmit} />)
    await user.type(screen.getByLabelText('Mensagem ou instrução técnica'), 'olá')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    const payload = onSubmit.mock.calls[0]![0]!
    expect(payload.mode).toBe('chat')
    expect(payload).not.toHaveProperty('consensus')
  })

  it('modo consenso envia somente mode=consensus', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async (_payload: TurnPayload) => {})
    render(<Composer {...baseProps} mode="planning" onSubmit={onSubmit} />)
    await user.type(screen.getByLabelText('Mensagem ou instrução técnica'), 'planeje a refatoração')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    const payload = onSubmit.mock.calls[0]![0]!
    expect(payload.mode).toBe('planning')
    expect(payload).not.toHaveProperty('consensus')
  })

  it('envia o esforço escolhido para o revisor da implementação', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async (_payload: TurnPayload) => {})
    localStorage.setItem('claudebr:implementation-reviewer', 'gpt-5.6')
    localStorage.setItem('claudebr:implementation-reviewer-effort', 'high')
    try {
      render(<Composer {...baseProps} mode="consensus" onSubmit={onSubmit} />)
      await user.type(screen.getByLabelText('Mensagem ou instrução técnica'), 'debata o plano')
      await user.click(screen.getByRole('button', { name: 'Enviar' }))
      const payload = onSubmit.mock.calls[0]![0]!
      expect(payload.implementationReviewer).toBe('gpt-5.6')
      expect(payload.implementationReviewerEffort).toBe('high')
    } finally {
      localStorage.removeItem('claudebr:implementation-reviewer')
      localStorage.removeItem('claudebr:implementation-reviewer-effort')
    }
  })

  it('inclui a identidade do fallback escolhido no mesmo runtime', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async (_payload: TurnPayload) => {})
    render(
      <Composer
        {...baseProps}
        fallback={{ model: 'primary\u001fclaude-haiku-4', effort: 'medium' }}
        onSubmit={onSubmit}
      />,
    )
    await user.type(screen.getByLabelText('Mensagem ou instrução técnica'), 'use o fallback se necessário')
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(onSubmit.mock.calls[0]![0]!.fallback).toEqual({
      providerId: 'primary',
      modelId: 'claude-haiku-4',
      effort: 'medium',
    })
  })
})

describe('composer — modo (M4.2)', () => {
  it('o modo é um seletor único, igual aos outros do composer — nunca um <select>', async () => {
    const user = userEvent.setup()
    const onModeChange = vi.fn()
    render(<Composer {...baseProps} onModeChange={onModeChange} />)
    expect(screen.queryByRole('combobox', { name: /modo/i })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Consenso' }))
    // Só dois modos: o Planejamento foi absorvido pelo Consenso.
    for (const label of ['Chat', 'Consenso']) {
      expect(screen.getByRole('menuitemradio', { name: label })).toBeInTheDocument()
    }
    expect(screen.queryByRole('menuitemradio', { name: 'Planejamento' })).toBeNull()
    expect(screen.getByRole('menuitemradio', { name: 'Consenso' }).getAttribute('aria-checked')).toBe('true')
    await user.click(screen.getByRole('menuitemradio', { name: 'Chat' }))
    expect(onModeChange).toHaveBeenCalledWith('chat')
  })

  it('com o Codex indisponível e sem agentes, só o Chat fica habilitado', async () => {
    const user = userEvent.setup()
    render(<Composer {...baseProps} codexAvailable={false} seats={[]} />)
    await user.click(screen.getByRole('button', { name: 'Consenso' }))
    expect(screen.getByRole('menuitemradio', { name: 'Chat' })).not.toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitemradio', { name: 'Consenso' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('com agentes configurados, o Consenso fica habilitado mesmo sem Codex', async () => {
    const user = userEvent.setup()
    render(
      <Composer
        {...baseProps}
        codexAvailable={false}
        seats={[{ model: 'primary\u001fclaude-sonnet-4', effort: 'medium', access: 'repo' }]}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Consenso' }))
    expect(screen.getByRole('menuitemradio', { name: 'Consenso' })).not.toHaveAttribute('aria-disabled', 'true')
  })
})

describe('composer — anexos', () => {
  function png(name: string) {
    return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: 'image/png' })
  }

  async function upload(user: ReturnType<typeof userEvent.setup>, input: HTMLInputElement, ...files: File[]) {
    await user.upload(input, ...files)
    input.value = ''
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  it('aceita novas seleções depois da primeira e depois de remover um anexo', async () => {
    const user = userEvent.setup()
    render(<StatefulComposer />)
    const input = document.getElementById('file-input') as HTMLInputElement
    const textarea = screen.getByLabelText('Mensagem ou instrução técnica')

    await upload(user, input, png('a.png'))
    expect(screen.getByAltText('a.png')).toBeInTheDocument()
    // O marcador textual é inserido no prompt junto do anexo (não só o chip).
    expect(textarea).toHaveValue('[Image #1]')

    await upload(user, input, png('b.png'))
    expect(screen.getAllByAltText(/\.png/)).toHaveLength(2)
    expect(textarea).toHaveValue('[Image #1] [Image #2]')

    // Remover a imagem também retira o marcador correspondente do texto.
    await user.click(screen.getByRole('button', { name: 'Remover a.png' }))
    expect(screen.getAllByAltText(/\.png/)).toHaveLength(1)
    expect(textarea).toHaveValue('[Image #2]')

    await upload(user, input, png('c.png'))
    expect(screen.getAllByAltText(/\.png/)).toHaveLength(2)
    expect(textarea).toHaveValue('[Image #2] [Image #3]')
  })
})

describe('composer — adaptação em telas estreitas (M8)', () => {
  it('mantém área de toque de 44px com superfície visual opaca de 36px', () => {
    const { rerender } = render(<Composer {...baseProps} />)
    const sendButton = screen.getByRole('button', { name: 'Enviar' })
    expect(sendButton).toHaveClass('size-11')
    expect(sendButton.querySelector('span')).toHaveClass('size-9', 'opacity-80')

    rerender(
      <TooltipProvider>
        <Composer {...baseProps} busy />
      </TooltipProvider>,
    )
    const stopButton = screen.getByRole('button', { name: 'Parar' })
    expect(stopButton).toHaveClass('size-11')
    expect(stopButton.querySelector('span')).toHaveClass('size-9', 'opacity-80')
  })

  it('abre o seletor de modelo como Sheet em 390px', async () => {
    setViewport(390)
    const user = userEvent.setup()
    render(<Composer {...baseProps} mode="chat" />)

    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Selecionar modelo' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Buscar modelo…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeInTheDocument()
    expect(document.querySelector('[data-slot="sheet-content"]')).not.toBeNull()
    expect(document.querySelector('[data-slot="popover-content"]')).toBeNull()
  })

  it('mantém o seletor de modelo como Popover no desktop', async () => {
    setViewport(1024)
    const user = userEvent.setup()
    render(<Composer {...baseProps} mode="chat" />)

    await user.click(screen.getByRole('button', { name: 'Selecionar modelo' }))

    expect(document.querySelector('[data-slot="popover-content"]')).not.toBeNull()
    expect(document.querySelector('[data-slot="sheet-content"]')).toBeNull()
  })

  it('abre participantes como Sheet em 390px sem perder o vazio nomeado', async () => {
    setViewport(390)
    const user = userEvent.setup()
    render(<StatefulComposer />)

    await openParticipants(user)

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Quem debate o plano')).toBeInTheDocument()
    expect(screen.getByText('Só o cérebro conduz este turno.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeInTheDocument()
    expect(document.querySelector('[data-slot="sheet-content"]')).not.toBeNull()
    expect(document.querySelector('[data-slot="popover-content"]')).toBeNull()
  })
})
