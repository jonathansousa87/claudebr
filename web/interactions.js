export function createInteractionController({
  elements,
  hideTyping,
  removeWelcome,
  scrollToBottom,
  showTyping,
  createDiffPreview,
  escapeHtml,
  addError,
}) {
  const activeInteractionIds = new Set()
  // Várias interações podem coexistir, então nenhum campo dinâmico pode
  // carregar um id fixo: o documento acabaria com ids repetidos.
  let fieldSequence = 0

  async function replyToInteraction(id, payload) {
    const response = await fetch(`/api/interactions/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!response.ok) throw new Error('A interação não está mais disponível.')
  }

  function createInteractionCard(event, kind) {
    hideTyping()
    removeWelcome()
    activeInteractionIds.add(event.id)
    elements.status.textContent = 'Aguardando sua decisão…'
    const card = document.createElement('section')
    card.className = `interaction-card ${kind}-interaction`
    card.dataset.interactionId = event.id
    elements.conversation.append(card)
    scrollToBottom()
    return card
  }

  function finishInteraction(card, event, message, state = 'answered') {
    activeInteractionIds.delete(event.id)
    card.classList.add('interaction-resolved', state)
    card.querySelectorAll('button, input, select, textarea').forEach(control => {
      control.disabled = true
    })
    const result = document.createElement('div')
    result.className = 'interaction-result'
    result.textContent = message
    card.append(result)
    if (activeInteractionIds.size) {
      elements.status.textContent = 'Aguardando outras decisões…'
    } else {
      elements.status.textContent = 'Claude está trabalhando…'
      showTyping()
    }
    scrollToBottom()
  }

  function expireActiveInteractions(message = 'Interação encerrada.') {
    for (const id of activeInteractionIds) {
      const card = elements.conversation.querySelector(`[data-interaction-id="${CSS.escape(id)}"]`)
      if (!card) continue
      card.classList.add('interaction-resolved', 'expired')
      card.querySelectorAll('button, input, select, textarea').forEach(control => {
        control.disabled = true
      })
      const result = document.createElement('div')
      result.className = 'interaction-result'
      result.textContent = message
      card.append(result)
    }
    activeInteractionIds.clear()
  }

  function enableArrowNavigation(container, selector, initialControl) {
    const controls = [...container.querySelectorAll(selector)]
    if (!controls.length) return
    controls.forEach((control, index) => {
      control.addEventListener('keydown', event => {
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
          if (event.key === 'Enter' && control.matches('input[type="radio"], input[type="checkbox"]')) {
            event.preventDefault()
            control.click()
          }
          return
        }
        event.preventDefault()
        const backwards = event.key === 'ArrowUp' || event.key === 'ArrowLeft'
        const nextIndex = (index + (backwards ? -1 : 1) + controls.length) % controls.length
        controls[nextIndex].focus()
      })
    })
    ;(initialControl || controls[0]).focus()
  }

  function showPermission(event) {
    const card = createInteractionCard(event, 'permission')
    const denyId = `deny-reason-${(fieldSequence += 1)}`
    card.innerHTML = `
      <h2>Permissão necessária</h2>
      <p class="interaction-subtitle">Revise a ação antes de permitir que o Claude continue.</p>
      <span class="permission-tool">${escapeHtml(event.toolName)}</span>
      <div class="permission-content"></div>
      <label class="field-label" for="${denyId}">Motivo da recusa (opcional)</label>
      <input class="deny-reason" id="${denyId}" type="text" />
      <div class="interaction-actions">
        <button class="danger" type="button" data-choice="deny">Negar</button>
        <button class="primary" type="button" data-choice="once">Permitir uma vez</button>
        ${event.canSession ? '<button type="button" data-choice="session">Permitir nesta sessão</button>' : ''}
        ${event.canPersist ? '<button class="persist" type="button" data-choice="always">Sempre neste projeto</button>' : ''}
      </div>`
    const permissionContent = card.querySelector('.permission-content')
    if (event.diff) {
      permissionContent.append(createDiffPreview(event.diff))
    } else {
      if (event.planHtml) {
        const plan = document.createElement('div')
        plan.className = 'message-card permission-plan'
        plan.innerHTML = event.planHtml
        permissionContent.append(plan)
      }
      if (!event.planHtml || Object.keys(event.details || {}).length) {
        const details = document.createElement('pre')
        details.className = 'permission-details'
        details.textContent = JSON.stringify(event.details, null, 2)
        permissionContent.append(details)
      }
    }
    card.querySelectorAll('[data-choice]').forEach(button => {
      button.addEventListener('click', async () => {
        card.querySelectorAll('button').forEach(control => { control.disabled = true })
        try {
          const choice = button.dataset.choice
          await replyToInteraction(event.id, {
            choice,
            reason: card.querySelector('.deny-reason').value,
          })
          const labels = {
            deny: 'Permissão negada.',
            once: 'Permitido uma vez.',
            session: 'Permitido nesta sessão.',
            always: 'Permitido sempre neste projeto.',
          }
          finishInteraction(
            card,
            event,
            labels[choice] || 'Decisão enviada.',
            choice === 'deny' ? 'denied' : 'answered',
          )
        } catch (error) {
          addError(error.message)
          finishInteraction(card, event, 'Esta permissão não está mais disponível.', 'expired')
        }
      })
    })
    enableArrowNavigation(card, '[data-choice]', card.querySelector('[data-choice="once"]'))
  }

  function showQuestions(event) {
    const card = createInteractionCard(event, 'question')
    const form = document.createElement('form')
    form.innerHTML = `
      <div class="interaction-heading">
        <div>
          <h2>Claude precisa de uma decisão</h2>
          <p class="interaction-subtitle">Escolha uma opção ou escreva sua própria resposta.</p>
        </div>
        <button class="interaction-close" type="button" data-question-cancel aria-label="Não responder">×</button>
      </div>`
    event.questions.forEach((question, questionIndex) => {
      const block = document.createElement('section')
      block.className = 'question-block'
      const type = question.multiSelect ? 'checkbox' : 'radio'
      block.innerHTML = `<h3>${escapeHtml(question.question)}</h3>`
      question.options.forEach((option, optionIndex) => {
        const label = document.createElement('label')
        label.className = 'option'
        label.innerHTML = `
          <input type="${type}" name="question-${questionIndex}" value="${optionIndex}" />
          <span><strong>${escapeHtml(option.label)}</strong><span>${escapeHtml(option.description)}</span></span>`
        block.append(label)
      })
      const freeId = `free-answer-${(fieldSequence += 1)}`
      const freeLabel = document.createElement('label')
      freeLabel.className = 'field-label'
      freeLabel.htmlFor = freeId
      freeLabel.textContent = 'Outra resposta'
      const free = document.createElement('input')
      free.className = 'free-answer'
      free.id = freeId
      free.type = 'text'
      free.name = `free-${questionIndex}`
      block.append(freeLabel, free)
      form.append(block)
    })
    const actions = document.createElement('div')
    actions.className = 'interaction-actions'
    actions.innerHTML = `
      <button class="danger" type="button" data-question-cancel>Não responder</button>
      <button class="primary" type="submit">Continuar</button>`
    form.append(actions)
    form.querySelectorAll('[data-question-cancel]').forEach(button => {
      button.addEventListener('click', async () => {
        form.querySelectorAll('button').forEach(control => { control.disabled = true })
        try {
          await replyToInteraction(event.id, { choice: 'deny' })
          finishInteraction(card, event, 'Você escolheu não responder.', 'denied')
        } catch (error) {
          addError(error.message)
          finishInteraction(card, event, 'Estas perguntas não estão mais disponíveis.', 'expired')
        }
      })
    })
    form.addEventListener('submit', async submitEvent => {
      submitEvent.preventDefault()
      const answers = event.questions.map((_, index) => ({
        selected: [...form.querySelectorAll(`[name="question-${index}"]:checked`)].map(input => Number(input.value)),
        text: form.querySelector(`[name="free-${index}"]`).value,
      }))
      form.querySelectorAll('button').forEach(control => { control.disabled = true })
      try {
        await replyToInteraction(event.id, { answers })
        finishInteraction(card, event, 'Respostas enviadas.')
      } catch (error) {
        addError(error.message)
        finishInteraction(card, event, 'Estas perguntas não estão mais disponíveis.', 'expired')
      }
    })
    card.append(form)
    enableArrowNavigation(form, '.option input')
    scrollToBottom()
  }

  function showImplementerChoice(event) {
    const card = createInteractionCard(event, 'implementer-choice')
    const form = document.createElement('form')
    form.innerHTML = `
      <div class="interaction-heading">
        <div>
          <h2>Consenso alcançado · quem implementa?</h2>
          <p class="interaction-subtitle">O plano já está no histórico. Escolha o modelo que vai executá-lo.</p>
        </div>
        <button class="interaction-close" type="button" data-implementer-cancel aria-label="Não implementar agora">×</button>
      </div>`
    const block = document.createElement('section')
    block.className = 'question-block'
    event.options.forEach((option, index) => {
      const label = document.createElement('label')
      label.className = 'option'
      label.innerHTML = `
        <input type="radio" name="implementer" value="${index}"${index === 0 ? ' checked' : ''} />
        <span><strong>${escapeHtml(option.label)}</strong><span>${escapeHtml(option.providerLabel)}</span></span>`
      block.append(label)
    })
    form.append(block)
    const actions = document.createElement('div')
    actions.className = 'interaction-actions'
    actions.innerHTML = `
      <button class="danger" type="button" data-implementer-cancel>Só o plano, não implementar</button>
      <button class="primary" type="submit">Implementar</button>`
    form.append(actions)
    form.querySelectorAll('[data-implementer-cancel]').forEach(button => {
      button.addEventListener('click', async () => {
        form.querySelectorAll('button').forEach(control => { control.disabled = true })
        try {
          await replyToInteraction(event.id, { choice: 'deny' })
          finishInteraction(card, event, 'Plano guardado sem implementação.', 'denied')
        } catch (error) {
          addError(error.message)
          finishInteraction(card, event, 'Esta escolha não está mais disponível.', 'expired')
        }
      })
    })
    form.addEventListener('submit', async submitEvent => {
      submitEvent.preventDefault()
      const picked = form.querySelector('[name="implementer"]:checked')
      form.querySelectorAll('button').forEach(control => { control.disabled = true })
      try {
        await replyToInteraction(event.id, { option: Number(picked.value) })
        finishInteraction(card, event, `Implementação com ${event.options[Number(picked.value)].label}.`)
      } catch (error) {
        addError(error.message)
        finishInteraction(card, event, 'Esta escolha não está mais disponível.', 'expired')
      }
    })
    card.append(form)
    enableArrowNavigation(form, '.option input')
    scrollToBottom()
  }

  function showReviewDecision(event) {
    const card = createInteractionCard(event, 'review-decision')
    const form = document.createElement('form')
    form.innerHTML = `
      <div class="interaction-heading">
        <div>
          <h2>Consenso alcançado · revisores concluíram</h2>
          <p class="interaction-subtitle">Os pareceres estão no histórico. Como deseja seguir?</p>
        </div>
        <button class="interaction-close" type="button" data-review-cancel aria-label="Manter só o plano">×</button>
      </div>`
    const reviews = document.createElement('div')
    reviews.className = 'review-summary'
    ;(event.reviews ?? []).forEach((review, index) => {
      const block = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = `Revisor ${index + 1} · ${review.providerLabel} / ${review.label}`
      const pre = document.createElement('pre')
      pre.textContent = review.parecer
      block.append(summary, pre)
      reviews.append(block)
    })
    form.append(reviews)
    const block = document.createElement('section')
    block.className = 'question-block'
    event.options.forEach((option, index) => {
      const label = document.createElement('label')
      label.className = 'option'
      label.innerHTML = `
        <input type="radio" name="review" value="${index}"${index === 0 ? ' checked' : ''} />
        <span><strong>${escapeHtml(option.label)}</strong><span>${escapeHtml(option.description)}</span></span>`
      block.append(label)
    })
    form.append(block)
    const actions = document.createElement('div')
    actions.className = 'interaction-actions'
    actions.innerHTML = `
      <button class="danger" type="button" data-review-cancel>Manter só o plano</button>
      <button class="primary" type="submit">Prosseguir</button>`
    form.append(actions)
    form.querySelectorAll('[data-review-cancel]').forEach(button => {
      button.addEventListener('click', async () => {
        form.querySelectorAll('button').forEach(control => { control.disabled = true })
        try {
          await replyToInteraction(event.id, { option: 2 })
          finishInteraction(card, event, 'Plano guardado sem implementação.', 'denied')
        } catch (error) {
          addError(error.message)
          finishInteraction(card, event, 'Esta escolha não está mais disponível.', 'expired')
        }
      })
    })
    form.addEventListener('submit', async submitEvent => {
      submitEvent.preventDefault()
      const picked = form.querySelector('[name="review"]:checked')
      form.querySelectorAll('button').forEach(control => { control.disabled = true })
      try {
        await replyToInteraction(event.id, { option: Number(picked.value) })
        const label = event.options[Number(picked.value)].label
        finishInteraction(card, event, `Decisão enviada: ${label}.`)
      } catch (error) {
        addError(error.message)
        finishInteraction(card, event, 'Esta escolha não está mais disponível.', 'expired')
      }
    })
    card.append(form)
    enableArrowNavigation(form, '.option input')
    scrollToBottom()
  }

  function showDraftChoice(event) {
    const card = createInteractionCard(event, 'draft-choice')
    const form = document.createElement('form')
    form.innerHTML = `
      <div class="interaction-heading">
        <div>
          <h2>Sem consenso · rascunho preservado</h2>
          <p class="interaction-subtitle">Não houve acordo; o último plano válido ficou guardado como rascunho da rodada ${event.roundOfOrigin} e pode estar desatualizado.</p>
        </div>
        <button class="interaction-close" type="button" data-draft-cancel aria-label="Encerrar">×</button>
      </div>`
    const plan = document.createElement('div')
    plan.className = 'message-card permission-plan draft-plan'
    const heading = document.createElement('h3')
    heading.textContent = 'Rascunho sem consenso'
    const pre = document.createElement('pre')
    pre.textContent = event.plan
    plan.append(heading, pre)
    form.append(plan)
    const block = document.createElement('section')
    block.className = 'question-block'
    event.options.forEach((option, index) => {
      const label = document.createElement('label')
      label.className = 'option'
      label.innerHTML = `
        <input type="radio" name="draft" value="${index}"${index === 0 ? ' checked' : ''} />
        <span><strong>${escapeHtml(option.label)}</strong><span>${escapeHtml(option.description)}</span></span>`
      block.append(label)
    })
    form.append(block)
    const actions = document.createElement('div')
    actions.className = 'interaction-actions'
    actions.innerHTML = `
      <button class="danger" type="button" data-draft-cancel>Encerrar</button>
      <button class="primary" type="submit">Prosseguir</button>`
    form.append(actions)
    form.querySelectorAll('[data-draft-cancel]').forEach(button => {
      button.addEventListener('click', async () => {
        form.querySelectorAll('button').forEach(control => { control.disabled = true })
        try {
          await replyToInteraction(event.id, { option: 2 })
          finishInteraction(card, event, 'Rascunho guardado sem implementação.', 'denied')
        } catch (error) {
          addError(error.message)
          finishInteraction(card, event, 'Esta escolha não está mais disponível.', 'expired')
        }
      })
    })
    form.addEventListener('submit', async submitEvent => {
      submitEvent.preventDefault()
      const picked = form.querySelector('[name="draft"]:checked')
      form.querySelectorAll('button').forEach(control => { control.disabled = true })
      try {
        await replyToInteraction(event.id, { option: Number(picked.value) })
        const label = event.options[Number(picked.value)].label
        finishInteraction(card, event, `Decisão enviada: ${label}.`)
      } catch (error) {
        addError(error.message)
        finishInteraction(card, event, 'Esta escolha não está mais disponível.', 'expired')
      }
    })
    card.append(form)
    enableArrowNavigation(form, '.option input')
    scrollToBottom()
  }

  function showCodexElicitation(event) {
    const card = createInteractionCard(event, 'codex-elicitation')
    const form = document.createElement('form')
    const heading = document.createElement('div')
    heading.className = 'interaction-heading'
    heading.innerHTML = `
      <div>
        <h2>O Codex precisa de uma resposta</h2>
        <p class="interaction-subtitle"></p>
      </div>
      <button class="interaction-close" type="button" data-elicitation-cancel aria-label="Não responder">×</button>`
    heading.querySelector('.interaction-subtitle').textContent = `${event.serverName}: ${event.message}`
    form.append(heading)

    if (event.mode === 'url' && event.url) {
      const link = document.createElement('a')
      link.className = 'elicitation-url'
      link.href = event.url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.textContent = 'Abrir página solicitada pelo servidor MCP'
      form.append(link)
    }

    const schema = event.requestedSchema && typeof event.requestedSchema === 'object'
      ? event.requestedSchema
      : {}
    const properties = schema.properties && typeof schema.properties === 'object'
      ? schema.properties
      : {}
    const required = new Set(Array.isArray(schema.required) ? schema.required : [])

    for (const [name, rawDefinition] of Object.entries(properties)) {
      const definition = rawDefinition && typeof rawDefinition === 'object' ? rawDefinition : {}
      const block = document.createElement('label')
      block.className = 'elicitation-field'
      const title = document.createElement('strong')
      title.textContent = definition.title || name
      block.append(title)
      if (definition.description) {
        const description = document.createElement('span')
        description.textContent = definition.description
        block.append(description)
      }

      let input
      if (Array.isArray(definition.enum)) {
        input = document.createElement('select')
        for (const value of definition.enum) {
          const option = document.createElement('option')
          option.value = String(value)
          option.textContent = String(value)
          input.append(option)
        }
      } else if (definition.type === 'boolean') {
        input = document.createElement('select')
        input.innerHTML = '<option value="true">Sim</option><option value="false">Não</option>'
      } else {
        input = document.createElement('input')
        input.type = definition.type === 'integer' || definition.type === 'number' ? 'number' : 'text'
        if (definition.default !== undefined) input.value = String(definition.default)
      }
      input.dataset.elicitationKey = name
      input.dataset.elicitationType = definition.type || 'string'
      input.required = required.has(name)
      block.append(input)
      form.append(block)
    }

    const actions = document.createElement('div')
    actions.className = 'interaction-actions'
    actions.innerHTML = `
      <button class="danger" type="button" data-elicitation-cancel>Não responder</button>
      <button class="primary" type="submit">Continuar</button>`
    form.append(actions)

    form.querySelectorAll('[data-elicitation-cancel]').forEach(button => {
      button.addEventListener('click', async () => {
        form.querySelectorAll('button').forEach(control => { control.disabled = true })
        try {
          await replyToInteraction(event.id, { choice: 'deny' })
          finishInteraction(card, event, 'Pergunta do Codex recusada.', 'denied')
        } catch (error) {
          addError(error.message)
          finishInteraction(card, event, 'Esta pergunta não está mais disponível.', 'expired')
        }
      })
    })
    form.addEventListener('submit', async submitEvent => {
      submitEvent.preventDefault()
      form.querySelectorAll('button').forEach(control => { control.disabled = true })
      const content = {}
      for (const input of form.querySelectorAll('[data-elicitation-key]')) {
        let value = input.value
        if (input.dataset.elicitationType === 'boolean') value = value === 'true'
        else if (input.dataset.elicitationType === 'integer') value = Number.parseInt(value, 10)
        else if (input.dataset.elicitationType === 'number') value = Number(value)
        content[input.dataset.elicitationKey] = value
      }
      try {
        await replyToInteraction(event.id, {
          choice: 'once',
          content: event.mode === 'url' ? null : content,
        })
        finishInteraction(card, event, 'Resposta enviada ao Codex.')
      } catch (error) {
        addError(error.message)
        finishInteraction(card, event, 'Esta pergunta não está mais disponível.', 'expired')
      }
    })
    card.append(form)
    enableArrowNavigation(form, '[data-elicitation-key]')
    scrollToBottom()
  }

  return {
    expireActiveInteractions,
    hasActiveInteractions: () => activeInteractionIds.size > 0,
    showCodexElicitation,
    showDraftChoice,
    showImplementerChoice,
    showPermission,
    showQuestions,
    showReviewDecision,
  }
}
