import { describe, expect, it } from 'vitest'

import {
  applyConversationEvent,
  expireInteractions,
  initialConversation,
  markDelivery,
  resolveInteraction,
  type ConversationState,
} from './conversation'

function reduce(state: ConversationState, events: Array<Record<string, unknown>>): ConversationState {
  return events.reduce<ConversationState>(
    (current, event) => applyConversationEvent(current, event as any),
    state,
  )
}

describe('conversation reducer', () => {
  it('preserva markdown bruto quando o evento novo o fornece', () => {
    const state = reduce(initialConversation, [
      { type: 'message', html: '<p>Resposta</p>', text: '**Resposta**', model: 'sonnet' },
      { type: 'codex_message', html: '<p>Posição</p>', text: '```ts\nconst x = 1\n```', round: 1 },
    ])

    expect(state.items[0]).toMatchObject({ kind: 'assistant', text: '**Resposta**', html: '<p>Resposta</p>' })
    expect(state.items[1]).toMatchObject({ kind: 'codex-message', text: '```ts\nconst x = 1\n```' })
  })

  it('mantém o caminho HTML para eventos históricos sem texto bruto', () => {
    const state = reduce(initialConversation, [{ type: 'message', html: '<p>Histórico</p>' }])

    expect(state.items[0]).toEqual({ kind: 'assistant', id: 1, html: '<p>Histórico</p>', model: undefined, requestedModel: undefined })
  })

  it('o raciocínio do Codex é chaveado por rodada e substituído no lugar', () => {
    const state = reduce(initialConversation, [
      { type: 'codex_reasoning_delta', round: 1, delta: 'pensando' },
      { type: 'codex_message', html: '<p>posição</p>', round: 1 },
      { type: 'codex_reasoning_complete', round: 1, text: 'resumo final' },
    ])
    const reasoning = state.items.filter(item => item.kind === 'codex-reasoning')
    expect(reasoning).toHaveLength(1)
    const card = reasoning[0]!
    if (card.kind !== 'codex-reasoning') throw new Error()
    expect(card.summary).toBe('resumo final')
    expect(card.completed).toBe(true)
    // O card continua na posição original da conversa.
    expect(state.items[0]!.kind).toBe('codex-reasoning')
    expect(state.items[1]!.kind).toBe('codex-message')
  })

  it('sem rodada, o rótulo do raciocínio cai para a implementação', () => {
    const state = reduce(initialConversation, [{ type: 'codex_reasoning_delta', delta: 'x' }])
    const card = state.items[0]
    if (card?.kind !== 'codex-reasoning') throw new Error(String(card?.kind))
    expect(card.key).toBe('reasoning:impl')
  })

  it('o cartão de consumo acumula rodadas até o total fechar', () => {
    let state = reduce(initialConversation, [
      { type: 'usage', scope: 'round', text: 'rodada 1 · US$ 0,10', label: 'Rodada 1' },
      { type: 'usage', scope: 'round', text: 'rodada 2 · US$ 0,20', label: 'Rodada 2' },
    ])
    expect(state.items.filter(item => item.kind === 'usage')).toHaveLength(1)
    state = reduce(state, [
      {
        type: 'usage',
        estimatedCostUsd: 0.3,
        limitUsd: 2,
        contextTokens: 1000,
        cacheReadTokens: 500,
        outputTokens: 100,
      },
    ])
    expect(state.activeUsageId).toBeNull()
    const usage = state.items.find(item => item.kind === 'usage')
    if (usage?.kind !== 'usage') throw new Error()
    expect(usage.rounds).toHaveLength(2)
    expect(usage.total?.estimatedCostUsd).toBe(0.3)
    expect(usage.closed).toBe(true)
  })

  it('uma compactação ativa por vez; um novo started abre outro card', () => {
    let state = reduce(initialConversation, [
      { type: 'compaction', phase: 'started' },
      { type: 'compaction', phase: 'completed', preTokens: 90000, postTokens: 20000 },
      { type: 'compaction', phase: 'started' },
    ])
    const cards = state.items.filter(item => item.kind === 'compaction')
    expect(cards).toHaveLength(2)
    expect(state.activeCompactionId).not.toBeNull()
  })

  it('a interação resolvida mostra o resultado e expira com o turno', () => {
    let state = reduce(initialConversation, [
      { type: 'interaction', id: 'i-1', kind: 'permission', toolName: 'Bash' },
    ])
    state = resolveInteraction(state, 'i-1', 'Permitido uma vez.', 'answered')
    const card = state.items[0]
    if (card?.kind !== 'interaction') throw new Error()
    expect(card.status).toBe('answered')
    expect(card.result).toBe('Permitido uma vez.')
  })

  it('expirar interações não cria itens novos quando não há pendentes', () => {
    const before = reduce(initialConversation, [])
    expect(expireInteractions(before)).toBe(before)
  })

  it('o aviso de falha de provedor carrega a ação de continuar com OmniRoute', () => {
    const state = reduce(initialConversation, [
      {
        type: 'provider_failure',
        providerId: 'primary',
        modelId: 'claude-x',
        message: 'overloaded',
        canContinueWithImplementer: true,
      },
    ])
    const notice = state.items[0]
    if (notice?.kind !== 'notice') throw new Error()
    expect(notice.variant).toBe('failure')
    expect(notice.omniRouteAction).toBe(true)
  })

  it('mostra escalonamento no stream sem depender do rótulo do modelo', () => {
    const state = reduce(initialConversation, [
      { type: 'escalation', trigger: 'divergence', round: 3, from: 'Barato', to: 'Forte' },
    ])
    expect(state.items[0]).toMatchObject({
      kind: 'consensus-status',
      phase: 'escalation',
      label: 'Fallback acionado após divergence: Barato → Forte',
    })
  })

  it('mantém eventos de planejamento e a decisão humana como itens distintos', () => {
    const state = reduce(initialConversation, [
      { type: 'consensus_plan', round: 1, plan: '1. Validar contrato' },
      {
        type: 'interaction',
        id: 'plan-1',
        kind: 'plan_decision',
        plan: '1. Validar contrato',
        message: 'Escolha o próximo passo.',
      },
    ])
    expect(state.items.map(item => item.kind)).toEqual(['plan', 'interaction'])
    expect(state.items[1]).toMatchObject({ kind: 'interaction', interactionId: 'plan-1', status: 'active' })
  })

  it('a entrega de uma mensagem guiada atualiza o rótulo e registra falha', () => {
    let state = applyConversationEvent(
      { ...initialConversation, nextId: -5 },
      { type: 'user', id: -6, text: 'continua', attachments: [], instructions: [] } as any,
    )
    // A linha otimista usa ids negativos; markDelivery localiza pelo id.
    state = markDelivery({ ...initialConversation, items: [...state.items], nextId: state.nextId }, -6, 'Enviando…')
    const row = state.items[0]
    if (row?.kind !== 'user') throw new Error()
    expect(row.delivery).toBe('Enviando…')
  })
})
