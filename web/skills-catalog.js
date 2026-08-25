// Catálogo estático provisório de skills para a interface (U5).
// O endpoint definitivo será GET /api/skills (tarefa B8).
export const MOCK_SKILLS = [
  {
    id: 'skill-research-context',
    stage: 'research',
    stageLabel: 'Pesquisa',
    title: 'Context Engineering',
    description: 'Investiga arquivos relevantes, histórico e restrições antes de propor mudanças.',
    prompt: 'Execute thorough context engineering: inspect relevant files, architecture documentation, and dependencies before proposing changes.',
  },
  {
    id: 'skill-spec-planning',
    stage: 'planning',
    stageLabel: 'Planejamento',
    title: 'Spec-Driven Planning',
    description: 'Elabora especificações formais e critérios de aceitação testáveis.',
    prompt: 'Apply spec-driven development: produce a clear specification with invariants and verifiable acceptance criteria before coding.',
  },
  {
    id: 'skill-incremental-impl',
    stage: 'implementation',
    stageLabel: 'Implementação',
    title: 'Incremental Implementation',
    description: 'Implementa em fatias pequenas com validação contínua e foco no diff.',
    prompt: 'Implement changes incrementally in small verifiable slices, running tests after each slice.',
  },
  {
    id: 'skill-review-quality',
    stage: 'review',
    stageLabel: 'Revisão',
    title: 'Code Review & Quality',
    description: 'Verifica corretude, segurança, contratos e regressões no diff gerado.',
    prompt: 'Perform a comprehensive code review on the git diff, checking for correctness, edge cases, regression risks, and test gaps.',
  },
  {
    id: 'skill-investigation-debug',
    stage: 'investigation',
    stageLabel: 'Investigação',
    title: 'Root Cause Investigation',
    description: 'Analisa falhas, rastreia logs e identifica causas raiz sem suposições.',
    prompt: 'Investigate root cause systematically by collecting reproducible evidence and analyzing traces before editing code.',
  },
]
