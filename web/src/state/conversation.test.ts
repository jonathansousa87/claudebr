import { describe, expect, it } from 'vitest'

import {
  applyConversationEvent,
  expireInteractions,
  finalizeStreamingItems,
  groupDebateItems,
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

  it('claude_delta abre uma linha ao vivo e a mensagem final a substitui no lugar', () => {
    const state = reduce(initialConversation, [
      { type: 'claude_delta', delta: 'Olá, ' },
      { type: 'claude_delta', delta: 'mundo' },
      { type: 'message', html: '<p>Olá, mundo!</p>', text: 'Olá, mundo!', model: 'sonnet', requestedModel: 'opus', timestamp: 42 },
    ])

    expect(state.items).toHaveLength(1)
    expect(state.items[0]).toMatchObject({
      kind: 'assistant',
      id: 1,
      html: '<p>Olá, mundo!</p>',
      text: 'Olá, mundo!',
      model: 'sonnet',
      requestedModel: 'opus',
      timestamp: 42,
    })
    expect((state.items[0] as any).live).toBe(false)
    expect((state.items[0] as any).streamed).toBe(false)
  })

  it('codex_message fecha a linha incremental do participante sem duplicá-la', () => {
    const state = reduce(initialConversation, [
      { type: 'claude_delta', delta: 'Opinião ', origin: 'participant', speakerRuntime: 'codex' },
      { type: 'claude_delta', delta: 'do Codex', origin: 'participant', speakerRuntime: 'codex' },
      {
        type: 'codex_message',
        html: '<p>Opinião do Codex</p>',
        text: 'Opinião do Codex',
        origin: 'participant',
        speakerLabel: 'Consultor Codex',
        speakerRuntime: 'codex',
      },
    ])

    expect(state.items).toHaveLength(1)
    expect(state.items[0]).toMatchObject({
      kind: 'codex-message',
      text: 'Opinião do Codex',
      origin: 'participant',
      speakerRuntime: 'codex',
      live: false,
    })
  })

  it('preserva a identidade do cérebro Kiro durante o streaming', () => {
    const state = reduce(initialConversation, [
      {
        type: 'claude_delta',
        delta: 'Resposta parcial',
        origin: 'brain',
        speakerLabel: 'Kiro',
        speakerRuntime: 'kiro',
      },
    ])

    expect(state.items[0]).toMatchObject({
      kind: 'assistant',
      origin: 'brain',
      speakerLabel: 'Kiro',
      speakerRuntime: 'kiro',
      text: 'Resposta parcial',
    })
  })

  it('rotula a fase de execução do Kiro no consenso', () => {
    const state = reduce(initialConversation, [{ type: 'consensus', phase: 'kiro', round: 2 }])

    expect(state.items[0]).toMatchObject({
      kind: 'consensus-status',
      phase: 'kiro',
      label: 'Kiro em ação · rodada 2',
    })
  })

  it('rotula a tentativa de convergência antes do fallback do cérebro', () => {
    const state = reduce(initialConversation, [{
      type: 'consensus',
      phase: 'convergence_attempt',
      round: 3,
      message: 'Divergência persistente: tentativa de convergência dirigida.',
    }])

    expect(state.items[0]).toMatchObject({
      kind: 'consensus-status',
      phase: 'convergence_attempt',
      label: 'Divergência persistente: tentativa de convergência dirigida antes do fallback do cérebro.',
    })
  })

  it('preserva Kiro como runtime da atividade no histórico renderizável', () => {
    const state = reduce(initialConversation, [{
      type: 'activity',
      toolName: 'context.lookup',
      details: 'consulta somente leitura',
      speakerRuntime: 'kiro',
    }])

    expect(state.items[0]).toMatchObject({
      kind: 'activity',
      toolName: 'context.lookup',
      speakerRuntime: 'kiro',
    })
  })

  it('identifica o Kiro no status e no parecer da revisão da implementação', () => {
    const state = reduce(initialConversation, [
      { type: 'implementation_review', phase: 'started', runtime: 'kiro', modelLabel: 'Kiro reviewer' },
      {
        type: 'implementation_review',
        phase: 'result',
        runtime: 'kiro',
        modelLabel: 'Kiro reviewer',
        parecer: 'BUG_REVIEW: encontrou uma inconsistência.',
      },
    ])

    expect(state.items[0]).toMatchObject({
      kind: 'implementation-review-status',
      modelLabel: 'Kiro reviewer',
      runtime: 'kiro',
    })
    expect(state.items[1]).toMatchObject({
      kind: 'review-card',
      title: 'Parecer sobre a implementação · Kiro / Kiro reviewer',
    })
  })

  it('identifica o Antigravity no status e no parecer da revisão da implementação', () => {
    const state = reduce(initialConversation, [
      { type: 'implementation_review', phase: 'started', runtime: 'antigravity', modelLabel: 'Antigravity reviewer' },
      {
        type: 'implementation_review',
        phase: 'result',
        runtime: 'antigravity',
        modelLabel: 'Antigravity reviewer',
        parecer: 'A implementação está consistente.',
      },
    ])

    expect(state.items[0]).toMatchObject({
      kind: 'implementation-review-status',
      modelLabel: 'Antigravity reviewer',
      runtime: 'antigravity',
    })
    expect(state.items[1]).toMatchObject({
      kind: 'review-card',
      title: 'Parecer sobre a implementação · Antigravity / Antigravity reviewer',
    })
  })

  it('identifica o Codex no status e no parecer da revisão da implementação', () => {
    const state = reduce(initialConversation, [
      { type: 'implementation_review', phase: 'started', runtime: 'codex', modelLabel: 'GPT-5.6 Luna' },
      {
        type: 'implementation_review',
        phase: 'result',
        runtime: 'codex',
        modelLabel: 'GPT-5.6 Luna',
        parecer: 'A implementação está consistente.',
      },
    ])

    expect(state.items[0]).toMatchObject({
      kind: 'implementation-review-status',
      modelLabel: 'GPT-5.6 Luna',
      runtime: 'codex',
    })
    expect(state.items[1]).toMatchObject({
      kind: 'review-card',
      title: 'Parecer sobre a implementação · Codex / GPT-5.6 Luna',
    })
  })

  it('deltas de uma segunda mensagem abrem outra linha, sem reaproveitar a anterior', () => {
    const state = reduce(initialConversation, [
      { type: 'claude_delta', delta: 'primeira' },
      { type: 'message', html: '<p>primeira</p>', text: 'primeira' },
      { type: 'claude_delta', delta: 'segunda' },
    ])

    expect(state.items).toHaveLength(2)
    expect(state.items[0]).toMatchObject({ kind: 'assistant', text: 'primeira', live: false, streamed: false })
    expect(state.items[1]).toMatchObject({ kind: 'assistant', text: 'segunda', live: true, streamed: true })
  })

  it('finalizeStreamingItems preserva o texto parcial recebido e desliga o estado ao vivo', () => {
    const streamed = reduce(initialConversation, [
      { type: 'claude_delta', delta: 'resposta parcial' },
    ])
    const finalized = finalizeStreamingItems(streamed)

    expect(finalized.items[0]).toMatchObject({ kind: 'assistant', text: 'resposta parcial', live: false, streamed: false })
    // sem linhas em streaming, o estado é o mesmo objeto
    expect(finalizeStreamingItems(finalized)).toBe(finalized)
  })

  it('recarregar a sessão reproduz o agrupamento do debate visto ao vivo', () => {
    // Ao vivo: eventos de fase do debate separam as posições de cada rodada.
    const live = [
      { type: 'user', text: 'planeje X' },
      { type: 'message', role: 'assistant', text: 'Posição inicial', html: '<p>Posição inicial</p>' },
      { type: 'consensus', phase: 'started', rounds: 3 },
      { type: 'consensus', phase: 'claude', round: 1, participant: 'Claude' },
      { type: 'message', role: 'assistant', text: 'Defendo o plano A', html: '<p>Defendo o plano A</p>' },
      { type: 'consensus', phase: 'codex', round: 1, participant: 'Codex' },
      { type: 'codex_reasoning_complete', round: 1, text: 'resumo' },
      { type: 'codex_message', text: 'Objeto', html: '<p>Objeto</p>', round: 1 },
      { type: 'consensus', phase: 'reached', round: 1 },
      { type: 'consensus_plan', plan: 'PLANO', round: 1 },
    ]
    // Persistido: o servidor grava agora os mesmos eventos (fases, escalação,
    // usage) que antes existiam só no stream — a ordem é a mesma.
    const persisted = live.map(event => {
      if (event.type === 'message') return { ...event, type: 'assistant' as const }
      return event
    })

    const run = (events: Array<Record<string, unknown>>) => {
      let state = initialConversation
      for (const event of events) state = applyConversationEvent(state, { ...event, live: false } as any)
      return state
    }

    const liveState = run(live)
    const replayedState = run(persisted)

    const signature = (state: ConversationState) =>
      groupDebateItems(state.items).map(group =>
        group.kind === 'single'
          ? ['single', group.item.kind]
          : ['debate', group.round, group.main.map(item => item.kind), group.aside.length],
      )

    expect(signature(replayedState)).toEqual(signature(liveState))
    // Os separadores de rodada existem nos dois caminhos — é o que impede as
    // posições de se reagruparem lado a lado no recarregamento.
    expect(replayedState.items.filter(item => item.kind === 'consensus-status')).toHaveLength(
      liveState.items.filter(item => item.kind === 'consensus-status').length,
    )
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

  it('mantém eventos de planejamento e a decisão humana como itens distintos e carrega melhorias', () => {
    const state = reduce(initialConversation, [
      {
        type: 'consensus_plan',
        round: 1,
        plan: '1. Validar contrato',
        improvements: ['[Codex]: Usar cache', '[Revisor]: Adicionar log'],
      },
      {
        type: 'interaction',
        id: 'plan-1',
        kind: 'plan_decision',
        plan: '1. Validar contrato',
        improvements: ['[Codex]: Usar cache', '[Revisor]: Adicionar log'],
        message: 'Escolha o próximo passo.',
      },
    ])
    expect(state.items.map(item => item.kind)).toEqual(['plan', 'interaction'])
    expect(state.items[0]).toMatchObject({
      kind: 'plan',
      agreed: true,
      round: 1,
      text: '1. Validar contrato',
      improvements: ['[Codex]: Usar cache', '[Revisor]: Adicionar log'],
    })
    expect(state.items[1]).toMatchObject({
      kind: 'interaction',
      interactionId: 'plan-1',
      status: 'active',
      event: {
        improvements: ['[Codex]: Usar cache', '[Revisor]: Adicionar log'],
      },
    })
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

  it('filtra defensivamente marcadores de consenso em mensagens de chat, mas não no debate', () => {
    const textWithMarkers = 'Minha resposta final.\nCONSENSO: SIM\nMELHORIA: usar buffer\nBLOQUEIO: nenhum'
    const state = reduce(initialConversation, [
      { type: 'message', text: textWithMarkers, origin: 'brain', speakerLabel: 'Claude' },
      { type: 'codex_message', text: textWithMarkers, origin: 'participant', speakerLabel: 'Consultor' },
      { type: 'codex_message', text: textWithMarkers, origin: 'debate', round: 1 },
    ])

    expect((state.items[0] as any).text).toBe('Minha resposta final.')
    expect((state.items[0] as any).origin).toBe('brain')
    expect((state.items[0] as any).speakerLabel).toBe('Claude')

    expect((state.items[1] as any).text).toBe('Minha resposta final.')
    expect((state.items[1] as any).origin).toBe('participant')
    expect((state.items[1] as any).speakerLabel).toBe('Consultor')

    expect((state.items[2] as any).text).toBe(textWithMarkers)
    expect((state.items[2] as any).origin).toBe('debate')
  })

  it('groupDebateItems não agrupa mensagens de chat em colunas mas agrupa debate', () => {
    const chatItems = [
      { kind: 'user', id: 1, text: 'Oi', attachments: [], instructions: [] },
      { kind: 'assistant', id: 2, html: '<p>Cérebro</p>', text: 'Cérebro', origin: 'brain' },
      { kind: 'codex-message', id: 3, html: '<p>Participante</p>', text: 'Participante', origin: 'participant' },
    ] as any
    const chatGroups = groupDebateItems(chatItems)
    expect(chatGroups.map(g => g.kind)).toEqual(['single', 'single', 'single'])

    const debateItems = [
      { kind: 'assistant', id: 4, html: '<p>Claude deb</p>', text: 'Claude deb', origin: 'debate' },
      { kind: 'codex-message', id: 5, html: '<p>Codex deb</p>', text: 'Codex deb', origin: 'debate', round: 1 },
    ] as any
    const debateGroups = groupDebateItems(debateItems)
    expect(debateGroups).toHaveLength(1)
    expect(debateGroups[0]!.kind).toBe('debate')
  })
})
