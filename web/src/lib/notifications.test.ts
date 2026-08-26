import { describe, expect, it, vi } from 'vitest'

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}))

vi.mock('sonner', () => ({ toast }))

import { notifyError, notifyInfo, notifyWarning } from './notifications'

describe('notificações Sonner — Parte 5', () => {
  it('preserva os três tons sem alterar a mensagem do produto', () => {
    notifyError('O turno falhou.')
    notifyWarning('A conexão foi interrompida.')
    notifyInfo('Transferindo para OmniRoute…')

    expect(toast.error).toHaveBeenCalledWith('O turno falhou.')
    expect(toast.warning).toHaveBeenCalledWith('A conexão foi interrompida.')
    expect(toast.info).toHaveBeenCalledWith('Transferindo para OmniRoute…')
  })
})
