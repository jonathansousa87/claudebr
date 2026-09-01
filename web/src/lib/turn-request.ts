import type { TurnPayload } from '@/components/Composer'

/**
 * Serializa a única forma de turno que a UI envia ao servidor. O antigo
 * booleano `consensus` não faz parte deste corpo: `mode` é a fonte única.
 */
export function buildTurnRequest(payload: TurnPayload): Record<string, unknown> {
  return {
    prompt: payload.prompt,
    instructions: payload.instructions,
    skills: payload.skills,
    providerId: payload.providerId,
    modelId: payload.modelId,
    permissionMode: payload.permissionMode,
    mode: payload.mode,
    ...(typeof payload.translate === 'boolean' ? { translate: payload.translate } : {}),
    ...(payload.fallback ? { fallback: payload.fallback } : {}),
    groundPlanProof: payload.groundPlanProof,
    effort: payload.effort,
    implementationReviewer: payload.implementationReviewer,
    ...(payload.implementationReviewerEffort
      ? { implementationReviewerEffort: payload.implementationReviewerEffort }
      : {}),
    participants: payload.participants,
    attachments: payload.attachments,
  }
}
