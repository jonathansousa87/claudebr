import type { PlatformSkill } from '@/data/prompts'

/** Keeps the prompt library limited to the public metadata contract. */
export function parsePublicSkills(value: unknown): PlatformSkill[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(entry => {
    if (!entry || typeof entry !== 'object') return []
    const skill = entry as Record<string, unknown>
    if (
      typeof skill.id !== 'string' ||
      typeof skill.label !== 'string' ||
      typeof skill.title !== 'string' ||
      typeof skill.stage !== 'string' ||
      typeof skill.stageLabel !== 'string' ||
      typeof skill.description !== 'string'
    ) {
      return []
    }
    return [{
      id: skill.id,
      label: skill.label,
      title: skill.title,
      stage: skill.stage,
      stageLabel: skill.stageLabel,
      description: skill.description,
    }]
  })
}
