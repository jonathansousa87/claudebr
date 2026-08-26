import { describe, expect, it } from 'vitest'

import { readNdjson, StreamConnectionError } from './api'
import { turnErrorMessage } from './turn-status'

describe('U8 — falhas de transporte do turno', () => {
  it('preserva uma mensagem acionável quando o stream cai no meio da rodada', async () => {
    const response = {
      body: {
        getReader: () => ({
          read: async () => {
            throw new Error('socket closed')
          },
        }),
      },
    } as unknown as Response

    await expect(readNdjson(response, () => {})).rejects.toBeInstanceOf(StreamConnectionError)
    expect(turnErrorMessage(new StreamConnectionError())).toBe(
      'A conexão com o servidor caiu no meio do turno. A resposta parcial foi preservada; envie uma nova mensagem para continuar.',
    )
  })

  it('não troca um erro de aplicação por uma mensagem genérica de conexão', () => {
    expect(turnErrorMessage(new Error('O servidor recusou o turno.'))).toBe('O servidor recusou o turno.')
  })
})
