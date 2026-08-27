import { describe, expect, it } from 'vitest'

import { readNdjson } from './api'
import { applyTurnStreamEvent, initialTurnStreamState } from './turn-events'
import { applyConversationEvent, initialConversation } from '@/state/conversation'

describe('stream de turno', () => {
  it('reduz um SSE/NDJSON completo sem colidir assentos nem perder eventos novos', async () => {
    const events = [
      { type: 'participant_status', seat: 0, label: 'Mesmo modelo', state: 'done', round: 1 },
      { type: 'participant_status', seat: 1, label: 'Mesmo modelo', state: 'running', round: 1 },
      {
        type: 'context_ledger',
        entries: [{ id: 'ctx-1', kind: 'decision', text: 'Manter o contrato', createdAt: 1 }],
      },
      { type: 'usage', scope: 'round', costUsd: 0.12, contextTokens: 2048 },
      {
        type: 'escalation',
        trigger: 'divergence',
        round: 3,
        from: 'Barato',
        to: 'Forte',
      },
      {
        type: 'interaction',
        id: 'plan-1',
        kind: 'plan_decision',
        plan: 'Validar contrato',
        message: 'Escolha o próximo passo.',
      },
      {
        type: 'task_cost',
        turnId: 'turn-1',
        conversationId: 'conversation-1',
        mode: 'consensus',
        estimatedCostUsd: null,
        unpricedRounds: 1,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        wallMs: 40,
        rounds: 1,
        outcome: 'failure',
      },
      { type: 'done', outcome: 'failure' },
    ]
    const body = `${events.map(event => JSON.stringify(event)).join('\n')}\n`
    let streamState = initialTurnStreamState
    let conversationState = initialConversation
    const seen: string[] = []

    await readNdjson(new Response(body), (event: Record<string, unknown>) => {
      seen.push(String(event.type))
      streamState = applyTurnStreamEvent(streamState, event as any)
      conversationState = applyConversationEvent(conversationState, event as any)
    })

    expect(seen).toEqual(events.map(event => event.type))
    expect(streamState.participantStatuses).toEqual({
      '0': { state: 'done', verdict: undefined, evidence: undefined, round: 1 },
      '1': { state: 'running', verdict: undefined, evidence: undefined, round: 1 },
    })
    expect(streamState.ledger?.[0]).toMatchObject({ kind: 'decision', text: 'Manter o contrato' })
    expect(streamState.lastEscalation).toEqual({ trigger: 'divergence', round: 3, from: 'Barato', to: 'Forte' })
    expect(streamState.taskCostEvent).toMatchObject({ estimatedCostUsd: null, outcome: 'failure' })
    expect(conversationState.items).toContainEqual(expect.objectContaining({ kind: 'consensus-status', phase: 'escalation' }))
    expect(conversationState.items).toContainEqual(expect.objectContaining({ kind: 'interaction', interactionId: 'plan-1' }))
  })
})
