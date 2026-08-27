/** Stages where a selected platform skill may add trusted model instructions. */
export const PLATFORM_SKILL_STAGES = [
  { id: 'research', label: 'Pesquisa' },
  { id: 'planning', label: 'Planejamento' },
  { id: 'implementation', label: 'Implementação' },
  { id: 'review', label: 'Revisão' },
  { id: 'investigation', label: 'Investigação' },
] as const

export type PlatformSkillStage = (typeof PLATFORM_SKILL_STAGES)[number]['id']

export const MAX_PLATFORM_SKILLS = 8
export const MAX_PLATFORM_SKILL_INSTRUCTION_CHARS = 1_500

/**
 * The server-owned skill record. The instruction is deliberately not accepted
 * from, or returned to, the browser; the browser selects this record by ID.
 */
export type PlatformSkill = {
  readonly id: string
  readonly label: string
  readonly title: string
  readonly stage: PlatformSkillStage
  readonly stageLabel: string
  readonly description: string
  readonly instruction: string
}

/**
 * Stable catalog shared by the HTTP boundary and the orchestration stages.
 * Instructions are model-facing English, while labels and descriptions are
 * presentation metadata for the Portuguese interface.
 */
export const PLATFORM_SKILLS = [
  {
    id: 'skill-research-context',
    label: 'Context Engineering',
    title: 'Context Engineering',
    stage: 'research',
    stageLabel: 'Pesquisa',
    description: 'Investiga arquivos relevantes, histórico e restrições antes de propor mudanças.',
    instruction:
      'Execute thorough context engineering: inspect relevant files, architecture documentation, and dependencies before proposing changes.',
  },
  {
    id: 'skill-spec-planning',
    label: 'Spec-Driven Planning',
    title: 'Spec-Driven Planning',
    stage: 'planning',
    stageLabel: 'Planejamento',
    description: 'Elabora especificações formais e critérios de aceitação testáveis.',
    instruction:
      'Apply spec-driven development: produce a clear specification with invariants and verifiable acceptance criteria before coding.',
  },
  {
    id: 'skill-incremental-impl',
    label: 'Incremental Implementation',
    title: 'Incremental Implementation',
    stage: 'implementation',
    stageLabel: 'Implementação',
    description: 'Implementa em fatias pequenas com validação contínua e foco no diff.',
    instruction: 'Implement changes incrementally in small verifiable slices, running tests after each slice.',
  },
  {
    id: 'skill-review-quality',
    label: 'Code Review & Quality',
    title: 'Code Review & Quality',
    stage: 'review',
    stageLabel: 'Revisão',
    description: 'Verifica corretude, segurança, contratos e regressões no diff gerado.',
    instruction:
      'Perform a comprehensive code review on the git diff, checking for correctness, edge cases, regression risks, and test gaps.',
  },
  {
    id: 'skill-investigation-debug',
    label: 'Root Cause Investigation',
    title: 'Root Cause Investigation',
    stage: 'investigation',
    stageLabel: 'Investigação',
    description: 'Analisa falhas, rastreia logs e identifica causas raiz sem suposições.',
    instruction:
      'Investigate root cause systematically by collecting reproducible evidence and analyzing traces before editing code.',
  },
] as const satisfies readonly PlatformSkill[]

export type PublicPlatformSkill = Omit<PlatformSkill, 'instruction'>

/** Metadata safe for the browser prompt library. */
export function publicPlatformSkills(): PublicPlatformSkill[] {
  return PLATFORM_SKILLS.map(skill => ({
    id: skill.id,
    label: skill.label,
    title: skill.title,
    stage: skill.stage,
    stageLabel: skill.stageLabel,
    description: skill.description,
  }))
}

/** Parse only IDs; object-shaped skill payloads are never accepted. */
export function parseSkills(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('Skills inválidas.')
  if (value.length > MAX_PLATFORM_SKILLS) {
    throw new Error(`São permitidas no máximo ${MAX_PLATFORM_SKILLS} skills.`)
  }

  const ids: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') throw new Error('Cada skill precisa ser um ID string.')
    const id = item.trim()
    if (!id) throw new Error('Skill sem ID.')
    if (seen.has(id)) throw new Error('Skill duplicada.')
    seen.add(id)
    ids.push(id)
  }
  return ids
}

/** Resolve IDs against the immutable server catalog. */
export function resolvePlatformSkills(ids: readonly string[]): PlatformSkill[] {
  return parseSkills(ids).map(id => {
    const skill = PLATFORM_SKILLS.find(candidate => candidate.id === id)
    if (!skill) throw new Error(`Skill desconhecida: ${id}.`)
    return skill
  })
}

export function skillsForStage(
  skills: readonly PlatformSkill[],
  stage: PlatformSkillStage,
): PlatformSkill[] {
  return skills.filter(skill => skill.stage === stage)
}

/**
 * Builds a bounded block for exactly one orchestration stage. A skill never
 * crosses this boundary merely because it was selected for the turn.
 */
export function platformSkillBlock(
  skills: readonly PlatformSkill[],
  stage: PlatformSkillStage,
): string {
  const instructions = skillsForStage(skills, stage)
    .map(skill => skill.instruction.trim().slice(0, MAX_PLATFORM_SKILL_INSTRUCTION_CHARS))
    .filter(Boolean)
  if (!instructions.length) return ''
  return `PLATFORM SKILLS FOR ${stage.toUpperCase()}:\n${instructions.join('\n\n')}\n\n`
}
