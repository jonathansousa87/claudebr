export function createCodeGraphPanel({
  elements,
  mobileLayout,
  isBusy,
  syncDrawers,
  focusLater,
  escapeHtml,
  readNdjson,
  addError,
}) {
  let state = { loaded: false, open: false, updating: false, snapshot: undefined }
  const agentActivity = { claude: 'Aguardando nova tarefa', codex: 'Aguardando consenso' }

  function syncControl() {
    const snapshotState = state.snapshot?.state
    elements.graphButton.disabled = state.updating
    elements.graphButton.setAttribute('aria-expanded', String(state.open))
    elements.graphStatus.textContent = state.updating
      ? 'Atualizando índice…'
      : snapshotState === 'ready'
        ? 'Índice pronto'
        : snapshotState === 'stale'
          ? 'Índice desatualizado'
          : snapshotState === 'missing'
            ? 'Índice não encontrado'
              : snapshotState === 'error'
                ? 'Falha ao consultar'
                : 'Abrir análise de impacto'
    const update = elements.graphContent.querySelector('[data-graph-update]')
    if (update) update.disabled = isBusy() || state.updating
  }

  function updateAgentActivity(agent, text) {
    agentActivity[agent] = text
    const target = elements.graphContent.querySelector(`[data-agent-activity="${agent}"]`)
    if (target) target.textContent = text
  }

  function formatGraphDate(value) {
    if (!value) return 'Data não informada'
    const date = new Date(value)
    return Number.isNaN(date.getTime())
      ? value
      : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(date)
  }

  function graphRisk(score = 0) {
    if (score >= 0.75) return { label: 'Alto', tone: 'high' }
    if (score >= 0.45) return { label: 'Médio', tone: 'medium' }
    return { label: 'Baixo', tone: 'low' }
  }

  function graphFileList(files, emptyText) {
    if (!files?.length) return `<p class="graph-empty">${escapeHtml(emptyText)}</p>`
    return `<ul class="graph-file-list">${files.slice(0, 10).map(file => `<li><code title="${escapeHtml(file)}">${escapeHtml(file)}</code></li>`).join('')}</ul>`
  }

  function render(snapshot = state.snapshot) {
    if (!snapshot) return
    const graph = snapshot.graph
    const analysis = snapshot.analysis
    if (!graph) {
      const missing = snapshot.state === 'missing'
      elements.graphContent.innerHTML = `
        <div class="graph-state-message ${missing ? 'missing' : 'failure'}">
          <strong>${missing ? 'Mapa ainda não disponível' : 'Não foi possível ler o mapa'}</strong>
          <p>${escapeHtml(snapshot.error || 'O chat continua disponível. Tente consultar novamente.')}</p>
          ${missing ? '<code>code-review-graph build</code>' : ''}
          <button type="button" data-graph-retry>Consultar novamente</button>
        </div>`
      elements.graphContent.querySelector('[data-graph-retry]').addEventListener('click', () => refresh(true))
      return
    }

    const risk = graphRisk(analysis?.riskScore)
    const priorities = analysis?.reviewPriorities ?? []
    const gaps = analysis?.testGaps ?? []
    const commit = graph.builtAtCommit?.slice(0, 9) || '—'
    const statusLabel = snapshot.state === 'stale' ? 'Desatualizado' : 'Sincronizado'
    elements.graphContent.innerHTML = `
      <div class="graph-index-state ${snapshot.state}">
        <span class="graph-state-dot" aria-hidden="true"></span>
        <div><strong>${statusLabel}</strong><small>${escapeHtml(formatGraphDate(graph.lastUpdated))}</small></div>
        ${state.updating
          ? '<button type="button" data-graph-cancel>Cancelar</button>'
          : `<button type="button" data-graph-update ${isBusy() ? 'disabled' : ''}>Atualizar grafo</button>`}
      </div>
      <dl class="graph-metrics">
        <div><dt>Nós</dt><dd>${graph.nodes.toLocaleString('pt-BR')}</dd></div>
        <div><dt>Arestas</dt><dd>${graph.edges.toLocaleString('pt-BR')}</dd></div>
        <div><dt>Arquivos</dt><dd>${graph.files.toLocaleString('pt-BR')}</dd></div>
        <div><dt>Risco</dt><dd class="risk-${risk.tone}">${risk.label} · ${(analysis?.riskScore ?? 0).toFixed(2)}</dd></div>
      </dl>
      <div class="graph-build-line"><span>${escapeHtml(graph.builtOnBranch || 'branch desconhecida')}</span><code title="${escapeHtml(graph.builtAtCommit)}">${escapeHtml(commit)}</code></div>
      <section class="graph-section graph-agent-section">
        <h3>Atividade dos agentes</h3>
        <div class="graph-agent-row claude"><strong>Claude</strong><span data-agent-activity="claude">${escapeHtml(agentActivity.claude)}</span></div>
        <div class="graph-agent-row codex"><strong>Codex</strong><span data-agent-activity="codex">${escapeHtml(agentActivity.codex)}</span></div>
      </section>
      ${snapshot.analysisError ? `<div class="graph-inline-warning"><strong>Índice disponível; análise parcial.</strong><span>${escapeHtml(snapshot.analysisError)}</span></div>` : ''}
      ${analysis ? `
        <section class="graph-section">
          <div class="graph-section-heading"><h3>Alterações atuais</h3><span>${analysis.changedSymbols} símbolos</span></div>
          ${graphFileList(analysis.changedFiles, 'Nenhum arquivo alterado detectado.')}
        </section>
        <section class="graph-section">
          <div class="graph-section-heading"><h3>Raio de impacto</h3><span>${analysis.totalImpacted} nós · 2 saltos${analysis.impactTruncated ? '+' : ''}</span></div>
          ${graphFileList(analysis.impactedFiles, 'Nenhum arquivo adicional afetado.')}
        </section>
        <section class="graph-section">
          <div class="graph-section-heading"><h3>Prioridades de revisão</h3><span>${priorities.length}</span></div>
          ${priorities.length ? `<ol class="graph-priority-list">${priorities.map(item => {
            const itemRisk = graphRisk(item.riskScore)
            return `<li><div><strong>${escapeHtml(item.name)}</strong><code title="${escapeHtml(item.file)}">${escapeHtml(item.file)}:${item.line}</code></div><span class="risk-${itemRisk.tone}">${item.riskScore.toFixed(2)}</span></li>`
          }).join('')}</ol>` : '<p class="graph-empty">Nenhuma prioridade calculada.</p>'}
        </section>
        <section class="graph-section">
          <div class="graph-section-heading"><h3>Testes relacionados</h3><span>${analysis.relatedTests.length}</span></div>
          ${graphFileList(analysis.relatedTests, 'O grafo não relacionou testes às mudanças.')}
        </section>
        <section class="graph-section">
          <div class="graph-section-heading"><h3>Lacunas de teste</h3><span>${gaps.length}</span></div>
          ${gaps.length ? `<ul class="graph-gap-list">${gaps.map(gap => `<li><strong>${escapeHtml(gap.name)}</strong><code>${escapeHtml(gap.file)}:${gap.line}</code></li>`).join('')}</ul>` : '<p class="graph-empty success">Nenhuma lacuna indicada.</p>'}
        </section>
        ${analysis.contextSavings ? `<p class="graph-savings">Contexto poupado pelo grafo: <strong>${analysis.contextSavings.savedPercent}%</strong> · ${analysis.contextSavings.savedTokens.toLocaleString('pt-BR')} tokens estimados</p>` : ''}
      ` : ''}
      <pre class="graph-update-log ${state.updating ? '' : 'hidden'}" data-graph-log aria-live="off"></pre>`

    elements.graphContent.querySelector('[data-graph-update]')?.addEventListener('click', update)
    elements.graphContent.querySelector('[data-graph-cancel]')?.addEventListener('click', cancel)
  }

  async function refresh(force = false) {
    if (state.loaded && !force) return state.snapshot
    elements.graphContent.innerHTML = '<div class="graph-skeleton" aria-label="Carregando mapa do código"><span></span><span></span><span></span><span></span></div>'
    try {
      const response = await fetch('/api/code-graph')
      const snapshot = await response.json()
      if (!response.ok) throw new Error(snapshot.error || 'Não foi possível consultar o mapa do código.')
      state = { ...state, loaded: true, updating: snapshot.updating === true, snapshot }
    } catch (error) {
      state = { ...state, loaded: true, snapshot: { state: 'error', error: error.message } }
    }
    syncControl()
    render()
    return state.snapshot
  }

  async function update() {
    if (isBusy() || state.updating) return
    state.updating = true
    syncControl()
    render()
    const log = elements.graphContent.querySelector('[data-graph-log]')
    try {
      const response = await fetch('/api/code-graph/update', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'update-code-graph' }),
      })
      if (!response.ok) {
        const body = await response.json()
        throw new Error(body.error || 'Não foi possível atualizar o grafo.')
      }
      await readNdjson(response, event => {
        if (event.type === 'output' && log) {
          log.textContent += event.text
          log.scrollTop = log.scrollHeight
        } else if (event.type === 'completed') {
          state.snapshot = event.snapshot
          state.loaded = true
        } else if (event.type === 'failed' || event.type === 'cancelled') {
          throw new Error(event.message || 'Atualização do grafo interrompida.')
        }
      })
    } catch (error) {
      if (log) log.textContent += `\n${error.message}`
      state.snapshot = { ...state.snapshot, analysisError: error.message }
    } finally {
      state.updating = false
      syncControl()
      render()
    }
  }

  async function cancel() {
    const cancelButton = elements.graphContent.querySelector('[data-graph-cancel]')
    if (cancelButton) {
      cancelButton.disabled = true
      cancelButton.textContent = 'Cancelando…'
    }
    try {
      await fetch('/api/code-graph/cancel', { method: 'POST' })
    } catch (error) {
      if (cancelButton) {
        cancelButton.disabled = false
        cancelButton.textContent = 'Cancelar'
      }
      addError(error.message)
    }
  }

  function setOpen(open) {
    if (open && mobileLayout.matches) elements.sidebar.classList.remove('open')
    state.open = open
    elements.workspace.classList.toggle('graph-open', open)
    syncControl()
    syncDrawers()
    if (open) {
      void refresh()
      focusLater(elements.graphClose)
    }
  }

  function close() {
    const wasInside = elements.graphPanel.contains(document.activeElement)
    const returnTo = mobileLayout.matches ? elements.menu : elements.graphButton
    setOpen(false)
    if (wasInside || mobileLayout.matches) focusLater(returnTo)
  }

  return {
    close,
    isOpen: () => state.open,
    refresh,
    setOpen,
    syncControl,
    updateAgentActivity,
  }
}
