import { describe, expect, it } from 'vitest'

import { applyConversationEvent, groupDebateItems, initialConversation } from './conversation'

describe('sessões longas', () => {
  it('mantém ids, texto bruto e agrupamento estáveis em 300 respostas', () => {
    const state = Array.from({ length: 300 }, (_, index) => ({
      type: 'message',
      html: `<p>Resposta ${index}</p>`,
      text: `Resposta ${index}`,
      timestamp: 1_700_000_000_000 + index,
    })).reduce((current, event) => applyConversationEvent(current, event), initialConversation)

    expect(state.items).toHaveLength(300)
    expect(state.items[0]).toMatchObject({ id: 1, text: 'Resposta 0' })
    expect(state.items[299]).toMatchObject({ id: 300, text: 'Resposta 299' })
    expect(groupDebateItems(state.items)).toHaveLength(1)
  })
})
