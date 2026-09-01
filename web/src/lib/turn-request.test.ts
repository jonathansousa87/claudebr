import { describe, expect, it } from 'vitest'

import { buildTurnRequest } from './turn-request'
import type { TurnPayload } from '@/components/Composer'

const payload: TurnPayload = {
  prompt: 'debata o plano',
  instructions: [],
  instructionTitles: [],
  skills: ['skill-research-context'],
  providerId: 'primary',
  modelId: 'claude-opus-4',
  permissionMode: 'default',
  mode: 'consensus',
  groundPlanProof: false,
  effort: 'high',
  implementationReviewer: '',
  implementationReviewerEffort: '',
  participants: [
    { providerId: 'primary', modelId: 'claude-sonnet-4', access: 'repo' },
  ],
  attachments: [],
  attachmentViews: [],
}

describe('turn request', () => {
  it('envia mode e participantes sem seat id, sem o booleano consensus legado', () => {
    const body = buildTurnRequest(payload)

    expect(body).toMatchObject({
      mode: 'consensus',
      skills: ['skill-research-context'],
      participants: [{ providerId: 'primary', modelId: 'claude-sonnet-4', access: 'repo' }],
    })
    expect(body).not.toHaveProperty('consensus')
    expect(body.participants).not.toContainEqual(expect.objectContaining({ seat: expect.anything() }))
  })

  it('inclui fallback somente quando o usuário o escolheu', () => {
    const body = buildTurnRequest({
      ...payload,
      fallback: { providerId: 'primary', modelId: 'claude-haiku-4', effort: 'medium' },
    })

    expect(body).toHaveProperty('fallback', {
      providerId: 'primary',
      modelId: 'claude-haiku-4',
      effort: 'medium',
    })
  })

  it('inclui o esforço do revisor da implementação somente quando um nível foi escolhido', () => {
    expect(buildTurnRequest(payload)).not.toHaveProperty('implementationReviewerEffort')
    expect(
      buildTurnRequest({ ...payload, implementationReviewer: 'gpt-5.6', implementationReviewerEffort: 'high' }),
    ).toMatchObject({
      implementationReviewer: 'gpt-5.6',
      implementationReviewerEffort: 'high',
    })
  })

  it('inclui a flag de tradução quando definida', () => {
    expect(buildTurnRequest({ ...payload, translate: true })).toMatchObject({ translate: true })
    expect(buildTurnRequest({ ...payload, translate: false })).toMatchObject({ translate: false })
    expect(buildTurnRequest(payload)).not.toHaveProperty('translate')
  })
})
