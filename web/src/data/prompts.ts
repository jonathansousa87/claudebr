/**
 * Catálogo estático provisório de skills para a interface (U7).
 * O endpoint definitivo será GET /api/skills (tarefa B8).
 */
export const MOCK_SKILLS = [
  {
    id: 'skill-research-context',
    stage: 'research',
    stageLabel: 'Pesquisa',
    title: 'Context Engineering',
    description:
      'Investiga arquivos relevantes, histórico e restrições antes de propor mudanças.',
    prompt:
      'Execute thorough context engineering: inspect relevant files, architecture documentation, and dependencies before proposing changes.',
  },
  {
    id: 'skill-spec-planning',
    stage: 'planning',
    stageLabel: 'Planejamento',
    title: 'Spec-Driven Planning',
    description: 'Elabora especificações formais e critérios de aceitação testáveis.',
    prompt:
      'Apply spec-driven development: produce a clear specification with invariants and verifiable acceptance criteria before coding.',
  },
  {
    id: 'skill-incremental-impl',
    stage: 'implementation',
    stageLabel: 'Implementação',
    title: 'Incremental Implementation',
    description: 'Implementa em fatias pequenas com validação contínua e foco no diff.',
    prompt:
      'Implement changes incrementally in small verifiable slices, running tests after each slice.',
  },
  {
    id: 'skill-review-quality',
    stage: 'review',
    stageLabel: 'Revisão',
    title: 'Code Review & Quality',
    description: 'Verifica corretude, segurança, contratos e regressões no diff gerado.',
    prompt:
      'Perform a comprehensive code review on the git diff, checking for correctness, edge cases, regression risks, and test gaps.',
  },
  {
    id: 'skill-investigation-debug',
    stage: 'investigation',
    stageLabel: 'Investigação',
    title: 'Root Cause Investigation',
    description: 'Analisa falhas, rastreia logs e identifica causas raiz sem suposições.',
    prompt:
      'Investigate root cause systematically by collecting reproducible evidence and analyzing traces before editing code.',
  },
] as const

/**
 * Cards são instruções em inglês para o modelo, não texto para o usuário
 * editar. Selecionar um card anexa-o como chip removível, fora da caixa de
 * mensagem — nunca passa pelo tradutor pt→en junto com o texto do usuário.
 */
export const PROMPT_TEMPLATES = [
  {
    title: 'Planejar com consenso',
    description:
      'Investiga o projeto, consulta o grafo e prepara um plano antes de editar.',
    prompt:
      'Before modifying any files, read the project instructions and relevant documentation. Use the code-review-graph MCP when available to inspect the affected symbols, impact radius, related tests, and current changes. Analyze risks and alternatives, then produce a concrete, ordered implementation plan with acceptance criteria. Do not implement yet.',
  },
  {
    title: 'Implementar com economia',
    description:
      'Retoma o plano e o diff atual para o modelo econômico executar sem refazer trabalho.',
    prompt:
      'Continue the implementation from the current repository state using only the currently selected model. Read the project instructions, relevant specs and task files, and the current git diff before acting. Do not redo completed work. Implement the approved plan incrementally, preserve existing behavior outside the task, run the relevant tests after each meaningful slice, and finish with the repository quality check.',
  },
  {
    title: 'Revisar alterações',
    description:
      'Cruza o diff com o mapa do código e prioriza riscos reais e lacunas de teste.',
    prompt:
      'Review the current uncommitted changes without modifying files. Use the code-review-graph MCP to inspect changed symbols, impact radius, callers, importers, and related tests, then read the high-risk code and git diff directly. Report findings in severity order with file and line references, distinguish confirmed defects from uncertainties, and identify the smallest validations still required.',
  },
  {
    title: 'Melhorar a interface',
    description:
      'Aplica o Impeccable mantendo a identidade visual e validando o fluxo no navegador.',
    prompt:
      'Use the installed Impeccable skill to improve the requested interface while preserving the product identity and behavior outside scope. Inspect the existing visual tokens and component patterns before editing. Prioritize usability, reading flow, keyboard access, responsive behavior, clear Portuguese copy, error states, and production-quality edge cases. Verify the result in a real browser when the required browser tooling is available.',
  },
  {
    title: 'Validar a entrega',
    description:
      'Executa os checks, atualiza a análise de impacto e entrega evidências objetivas.',
    prompt:
      'Validate the current implementation without expanding its scope. Run the repository quality check and the focused tests relevant to the changed behavior. Refresh and inspect the code-review graph when available, review the final diff for correctness, security, performance, accessibility, and unintended changes, and report the exact commands, results, remaining risks, and manual checks still needed. Do not create a commit.',
  },
] as const

export const SKILL_STAGES = [
  { id: 'research', label: 'Pesquisa' },
  { id: 'planning', label: 'Planejamento' },
  { id: 'implementation', label: 'Implementação' },
  { id: 'review', label: 'Revisão' },
  { id: 'investigation', label: 'Investigação' },
] as const

export type PromptTemplate = (typeof PROMPT_TEMPLATES)[number]
