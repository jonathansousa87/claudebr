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

/**
 * Cards are instructions in English for the model, not text for the user to
 * edit. Inserting them into the textarea used to send them through the
 * pt→en translator with the user's own text, wasting a request and eroding
 * exact negations like "Do not implement yet." Selecting a card now attaches
 * it as a removable chip instead, kept out of the textbox entirely.
 */
export function createPromptLibrary({ button, panel, prompt, status, chipList, escapeHtml }) {
  const selected = new Map()
  const actions = new Map()

  function setOpen(open) {
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    if (open) panel.querySelector('button')?.focus()
    else button.focus()
  }

  function deselect(title) {
    selected.delete(title)
    actions.get(title)?.classList.remove('selected')
  }

  function renderChips() {
    chipList.replaceChildren()
    chipList.classList.toggle('hidden', selected.size === 0)
    for (const template of selected.values()) {
      const chip = document.createElement('div')
      chip.className = 'instruction-chip'
      const label = document.createElement('span')
      label.innerHTML = `<strong>${escapeHtml(template.title)}</strong>`
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.setAttribute('aria-label', `Remover instrução ${template.title}`)
      remove.textContent = '×'
      remove.addEventListener('click', () => {
        deselect(template.title)
        renderChips()
        status.textContent = 'Instrução removida do envio.'
      })
      chip.append(label, remove)
      chipList.append(chip)
    }
  }

  function toggleTemplate(template) {
    const action = actions.get(template.title)
    if (selected.has(template.title)) {
      deselect(template.title)
      status.textContent = 'Instrução removida do envio.'
    } else {
      selected.set(template.title, template)
      action?.classList.add('selected')
      status.textContent = 'Instrução anexada ao envio.'
    }
    renderChips()
    prompt.focus()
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
    action.addEventListener('click', () => toggleTemplate(template))
    actions.set(template.title, action)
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
    /** `{ title, prompt }` pairs, in the order the user selected them. */
    selected: () => [...selected.values()],
    clear: () => {
      if (!selected.size) return
      selected.clear()
      renderChips()
    },
  }
}
