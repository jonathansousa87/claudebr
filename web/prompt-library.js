const PROMPT_TEMPLATES = [
  {
    title: 'Planejar com consenso',
    description: 'Investiga o projeto, consulta o grafo e prepara um plano antes de editar.',
    prompt: 'Before modifying any files, read the project instructions and relevant documentation. Use the code-review-graph MCP when available to inspect the affected symbols, impact radius, related tests, and current changes. Analyze risks and alternatives, then produce a concrete, ordered implementation plan with acceptance criteria. Do not implement yet.',
  },
  {
    title: 'Implementar com economia',
    description: 'Retoma o plano e o diff atual para o modelo econômico executar sem refazer trabalho.',
    prompt: 'Continue the implementation from the current repository state using only the currently selected model. Read the project instructions, relevant specs and task files, and the current git diff before acting. Do not redo completed work. Implement the approved plan incrementally, preserve existing behavior outside the task, run the relevant tests after each meaningful slice, and finish with the repository quality check.',
  },
  {
    title: 'Revisar alterações',
    description: 'Cruza o diff com o mapa do código e prioriza riscos reais e lacunas de teste.',
    prompt: 'Review the current uncommitted changes without modifying files. Use the code-review-graph MCP to inspect changed symbols, impact radius, callers, importers, and related tests, then read the high-risk code and git diff directly. Report findings in severity order with file and line references, distinguish confirmed defects from uncertainties, and identify the smallest validations still required.',
  },
  {
    title: 'Melhorar a interface',
    description: 'Aplica o Impeccable mantendo a identidade visual e validando o fluxo no navegador.',
    prompt: 'Use the installed Impeccable skill to improve the requested interface while preserving the product identity and behavior outside scope. Inspect the existing visual tokens and component patterns before editing. Prioritize usability, reading flow, keyboard access, responsive behavior, clear Portuguese copy, error states, and production-quality edge cases. Verify the result in a real browser when the required browser tooling is available.',
  },
  {
    title: 'Validar a entrega',
    description: 'Executa os checks, atualiza a análise de impacto e entrega evidências objetivas.',
    prompt: 'Validate the current implementation without expanding its scope. Run the repository quality check and the focused tests relevant to the changed behavior. Refresh and inspect the code-review graph when available, review the final diff for correctness, security, performance, accessibility, and unintended changes, and report the exact commands, results, remaining risks, and manual checks still needed. Do not create a commit.',
  },
]

export function createPromptLibrary({ button, panel, prompt, status }) {
  function setOpen(open) {
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    if (open) panel.querySelector('button')?.focus()
    else button.focus()
  }

  function insertPromptTemplate(text) {
    const start = prompt.selectionStart ?? prompt.value.length
    const end = prompt.selectionEnd ?? start
    const before = prompt.value.slice(0, start)
    const after = prompt.value.slice(end)
    const prefix = before && !before.endsWith('\n\n')
      ? '\n\n'
      : ''
    const suffix = after && !after.startsWith('\n\n') ? '\n\n' : ''
    prompt.setRangeText(`${prefix}${text}${suffix}`, start, end, 'end')
    prompt.dispatchEvent(new Event('input', { bubbles: true }))
    prompt.focus()
    status.textContent = 'Instrução adicionada. Revise o texto antes de enviar.'
  }

  const list = document.createElement('div')
  list.className = 'prompt-library-list'
  for (const template of PROMPT_TEMPLATES) {
    const action = document.createElement('button')
    action.type = 'button'
    action.className = 'prompt-template'
    const title = document.createElement('strong')
    title.textContent = template.title
    const description = document.createElement('span')
    description.textContent = template.description
    action.append(title, description)
    action.addEventListener('click', () => insertPromptTemplate(template.prompt))
    list.append(action)
  }
  panel.append(list)

  button.addEventListener('click', () => setOpen(panel.hidden))
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') setOpen(false)
  })

  return {
    close: () => setOpen(false),
    isOpen: () => !panel.hidden,
  }
}
