const elements = {
  conversation: document.querySelector('#conversation'),
  welcome: document.querySelector('#welcome'),
  composer: document.querySelector('#composer'),
  prompt: document.querySelector('#prompt'),
  send: document.querySelector('#send-button'),
  attach: document.querySelector('#attach-button'),
  fileInput: document.querySelector('#file-input'),
  attachmentList: document.querySelector('#attachment-list'),
  status: document.querySelector('#session-status'),
  activeModel: document.querySelector('#active-model'),
  activeMode: document.querySelector('#active-mode'),
  codexStatus: document.querySelector('#codex-status'),
  activeSession: document.querySelector('#active-session'),
  sessions: document.querySelector('#sessions-button'),
  cwd: document.querySelector('#working-directory'),
  model: document.querySelector('#model-select'),
  permissionMode: document.querySelector('#permission-mode-select'),
  consensus: document.querySelector('#consensus-select'),
  codexModel: document.querySelector('#codex-model-select'),
  commandList: document.querySelector('#command-list'),
  commandSearch: document.querySelector('#command-search'),
  commandCount: document.querySelector('#command-count'),
  impeccable: document.querySelector('#impeccable-button'),
  impeccableStatus: document.querySelector('#impeccable-status'),
  graphButton: document.querySelector('#code-graph-button'),
  graphStatus: document.querySelector('#code-graph-status'),
  graphPanel: document.querySelector('#code-graph-panel'),
  graphContent: document.querySelector('#code-graph-content'),
  graphClose: document.querySelector('#code-graph-close'),
  workspace: document.querySelector('#workspace'),
  backdrop: document.querySelector('#modal-backdrop'),
  modal: document.querySelector('#modal'),
  sidebar: document.querySelector('#sidebar'),
  menu: document.querySelector('#menu-button'),
}

let busy = false
let commands = []
let models = []
let codexModels = []
let typingNode
let compactionNode
let compactionInProgress = false
let translationWarningNode
const codexReasoningNodes = new Map()
let attachments = []
let currentSessionId
let impeccableState = { installed: false, claude: false, codex: false, running: false }
let graphState = { loaded: false, open: false, updating: false, snapshot: undefined }
let agentActivity = { claude: 'Aguardando nova tarefa', codex: 'Aguardando consenso' }
const activeInteractionIds = new Set()
const supportedImageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const imageTypeByExtension = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}
const maxImageBytes = 5 * 1024 * 1024
const maxPdfBytes = 20 * 1024 * 1024
const maxTextBytes = 2 * 1024 * 1024
const maxAttachments = 10
const textExtensions = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonl', 'yaml', 'yml', 'xml', 'csv', 'tsv',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'kt', 'kts', 'go', 'rs',
  'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'rb', 'swift', 'scala', 'sh', 'bash', 'zsh',
  'ps1', 'bat', 'cmd', 'sql', 'html', 'htm', 'css', 'scss', 'less', 'vue', 'svelte',
  'toml', 'ini', 'cfg', 'conf', 'properties', 'gradle', 'graphql', 'gql', 'proto',
  'log', 'diff', 'patch', 'env', 'gitignore', 'dockerignore', 'editorconfig',
])

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function scrollToBottom() {
  elements.conversation.scrollTop = elements.conversation.scrollHeight
}

function setBusy(value) {
  busy = value
  elements.send.disabled = false
  elements.send.classList.toggle('stop-button', value)
  elements.send.setAttribute('aria-label', value ? 'Parar' : 'Enviar')
  elements.send.innerHTML = value
    ? '<span>Parar</span><span aria-hidden="true">■</span>'
    : '<span>Enviar</span><span aria-hidden="true">↑</span>'
  elements.model.disabled = value
  elements.consensus.disabled = value || elements.consensus.dataset.available !== 'true'
  elements.codexModel.disabled = value || elements.consensus.value !== 'on' || elements.consensus.dataset.available !== 'true'
  elements.attach.disabled = value
  elements.sessions.disabled = value
  syncImpeccableControl()
  syncGraphControl()
  elements.status.textContent = value ? 'Claude está trabalhando…' : 'Pronto'
  if (value) updateAgentActivity('claude', 'Analisando a solicitação')
  else updateAgentActivity('claude', 'Aguardando nova tarefa')
}

function syncImpeccableControl() {
  const installed = impeccableState.installed === true
  elements.impeccable.classList.toggle('installed', installed)
  elements.impeccable.disabled = busy || impeccableState.running || installed
  elements.impeccableStatus.textContent = installed
    ? 'Instalado para Claude e Codex'
    : impeccableState.running
      ? 'Instalação em andamento…'
      : impeccableState.claude || impeccableState.codex
        ? 'Concluir instalação'
        : 'Instalar neste projeto'
}

async function refreshImpeccableStatus() {
  const response = await fetch('/api/impeccable')
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Não foi possível verificar o Impeccable.')
  impeccableState = body
  syncImpeccableControl()
  return body
}

function syncGraphControl() {
  const state = graphState.snapshot?.state
  elements.graphButton.disabled = graphState.updating
  elements.graphButton.setAttribute('aria-expanded', String(graphState.open))
  elements.graphStatus.textContent = graphState.updating
    ? 'Atualizando índice…'
    : state === 'ready'
      ? 'Índice pronto'
      : state === 'stale'
        ? 'Índice desatualizado'
        : state === 'missing'
          ? 'Índice não encontrado'
            : state === 'error'
              ? 'Falha ao consultar'
              : 'Abrir análise de impacto'
  const update = elements.graphContent.querySelector('[data-graph-update]')
  if (update) update.disabled = busy || graphState.updating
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

function renderGraphPanel(snapshot = graphState.snapshot) {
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
    elements.graphContent.querySelector('[data-graph-retry]').addEventListener('click', () => refreshCodeGraph(true))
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
      ${graphState.updating
        ? '<button type="button" data-graph-cancel>Cancelar</button>'
        : `<button type="button" data-graph-update ${busy ? 'disabled' : ''}>Atualizar grafo</button>`}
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
    <pre class="graph-update-log ${graphState.updating ? '' : 'hidden'}" data-graph-log aria-live="polite"></pre>`

  elements.graphContent.querySelector('[data-graph-update]')?.addEventListener('click', updateCodeGraphFromPanel)
  elements.graphContent.querySelector('[data-graph-cancel]')?.addEventListener('click', cancelCodeGraphUpdate)
}

async function refreshCodeGraph(force = false) {
  if (graphState.loaded && !force) return graphState.snapshot
  elements.graphContent.innerHTML = '<div class="graph-skeleton" aria-label="Carregando mapa do código"><span></span><span></span><span></span><span></span></div>'
  try {
    const response = await fetch('/api/code-graph')
    const snapshot = await response.json()
    if (!response.ok) throw new Error(snapshot.error || 'Não foi possível consultar o mapa do código.')
    graphState = { ...graphState, loaded: true, updating: snapshot.updating === true, snapshot }
  } catch (error) {
    graphState = {
      ...graphState,
      loaded: true,
      snapshot: { state: 'error', error: error.message },
    }
  }
  syncGraphControl()
  renderGraphPanel()
  return graphState.snapshot
}

async function updateCodeGraphFromPanel() {
  if (busy || graphState.updating) return
  graphState.updating = true
  syncGraphControl()
  renderGraphPanel()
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
        graphState.snapshot = event.snapshot
        graphState.loaded = true
      } else if (event.type === 'failed' || event.type === 'cancelled') {
        throw new Error(event.message || 'Atualização do grafo interrompida.')
      }
    })
  } catch (error) {
    if (log) log.textContent += `\n${error.message}`
    graphState.snapshot = { ...graphState.snapshot, analysisError: error.message }
  } finally {
    graphState.updating = false
    syncGraphControl()
    renderGraphPanel()
  }
}

async function cancelCodeGraphUpdate() {
  const cancel = elements.graphContent.querySelector('[data-graph-cancel]')
  if (cancel) {
    cancel.disabled = true
    cancel.textContent = 'Cancelando…'
  }
  try {
    await fetch('/api/code-graph/cancel', { method: 'POST' })
  } catch (error) {
    if (cancel) {
      cancel.disabled = false
      cancel.textContent = 'Cancelar'
    }
    addError(error.message)
  }
}

function setGraphPanelOpen(open) {
  graphState.open = open
  elements.workspace.classList.toggle('graph-open', open)
  elements.graphPanel.setAttribute('aria-hidden', String(!open))
  syncGraphControl()
  if (open) void refreshCodeGraph()
}

async function readNdjson(response, onEvent) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line))
    if (done) break
  }
  if (buffer.trim()) onEvent(JSON.parse(buffer))
}

function removeWelcome() {
  elements.welcome?.remove()
  elements.welcome = null
}

function addUserMessage(text, messageAttachments = [], deliveryState) {
  removeWelcome()
  const row = document.createElement('div')
  row.className = 'message-row user-row'
  row.classList.toggle('steering-user-row', Boolean(deliveryState))
  const card = document.createElement('div')
  card.className = 'message-card'
  if (messageAttachments.length) {
    const gallery = document.createElement('div')
    gallery.className = 'message-images'
    for (const attachment of messageAttachments) {
      const name = attachment.file?.name || attachment.name || 'Arquivo anexado'
      if (attachment.previewUrl && attachment.mediaType?.startsWith('image/')) {
        const preview = document.createElement('img')
        preview.src = attachment.previewUrl
        preview.alt = name
        preview.title = name
        gallery.append(preview)
      } else {
        const documentCard = document.createElement('div')
        documentCard.className = 'message-document'
        documentCard.innerHTML = `<span aria-hidden="true">${attachment.mediaType === 'application/pdf' ? 'PDF' : '&lt;/&gt;'}</span><strong>${escapeHtml(name)}</strong>`
        gallery.append(documentCard)
      }
    }
    card.append(gallery)
  }
  if (text) {
    const content = document.createElement('div')
    content.textContent = text
    card.append(content)
  }
  if (deliveryState) {
    const label = document.createElement('small')
    label.className = 'delivery-label'
    label.textContent = deliveryState
    card.append(label)
  }
  row.append(card)
  elements.conversation.append(row)
  scrollToBottom()
  return row
}

function formatFileSize(bytes) {
  return bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function renderAttachments() {
  elements.attachmentList.replaceChildren()
  elements.attachmentList.classList.toggle('hidden', !attachments.length)
  for (const attachment of attachments) {
    const item = document.createElement('div')
    item.className = 'attachment-item'
    const visual = attachment.previewUrl
      ? document.createElement('img')
      : document.createElement('span')
    if (attachment.previewUrl) {
      visual.src = attachment.previewUrl
      visual.alt = attachment.file.name || 'Prévia da imagem'
    } else {
      visual.className = 'attachment-file-icon'
      visual.textContent = attachment.mediaType === 'application/pdf' ? 'PDF' : '</>'
    }
    const details = document.createElement('span')
    details.innerHTML = `<strong>${escapeHtml(attachment.file.name || 'Imagem colada')}</strong><small>${escapeHtml(formatFileSize(attachment.file.size))}</small>`
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.setAttribute('aria-label', `Remover ${attachment.file.name || 'imagem'}`)
    remove.textContent = '×'
    remove.addEventListener('click', () => {
      attachments = attachments.filter(candidate => candidate.id !== attachment.id)
      if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
      renderAttachments()
    })
    item.append(visual, details, remove)
    elements.attachmentList.append(item)
  }
}

function addFiles(files) {
  for (const file of files) {
    if (attachments.length >= maxAttachments) {
      addError(`Você pode anexar no máximo ${maxAttachments} arquivos por mensagem.`)
      break
    }
    const extension = file.name.split('.').pop()?.toLowerCase()
    const imageType = supportedImageTypes.has(file.type)
      ? file.type
      : imageTypeByExtension[extension]
    const mediaType =
      imageType ||
      (file.type === 'application/pdf' || extension === 'pdf'
        ? 'application/pdf'
        : file.type.startsWith('text/') || textExtensions.has(extension)
          ? 'text/plain'
          : undefined)
    if (!mediaType) {
      addError(`${file.name || 'O arquivo'} não é uma imagem, PDF ou arquivo de texto/código suportado.`)
      continue
    }
    const maxBytes =
      mediaType === 'application/pdf'
        ? maxPdfBytes
        : mediaType === 'text/plain'
          ? maxTextBytes
          : maxImageBytes
    if (!file.size || file.size > maxBytes) {
      addError(`${file.name || 'O arquivo'} deve ter no máximo ${maxBytes / 1024 / 1024} MB.`)
      continue
    }
    attachments.push({
      id: crypto.randomUUID(),
      file,
      mediaType,
      previewUrl: imageType ? URL.createObjectURL(file) : undefined,
    })
  }
  renderAttachments()
}

function fileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      const result = String(reader.result)
      const separator = result.indexOf(',')
      if (separator < 0) reject(new Error(`Não foi possível ler ${file.name}.`))
      else resolve(result.slice(separator + 1))
    })
    reader.addEventListener('error', () => reject(new Error(`Não foi possível ler ${file.name}.`)))
    reader.readAsDataURL(file)
  })
}

function showTyping() {
  hideTyping()
  typingNode = document.querySelector('#typing-template').content.cloneNode(true).firstElementChild
  elements.conversation.append(typingNode)
  scrollToBottom()
}

function hideTyping() {
  typingNode?.remove()
  typingNode = undefined
}

function addAssistantMessage(html, model, requestedModel) {
  hideTyping()
  const row = document.createElement('div')
  row.className = 'message-row assistant-row'
  row.innerHTML = '<div class="avatar">C</div>'
  const card = document.createElement('div')
  card.className = 'message-card'
  card.innerHTML = html
  if (model) {
    const badge = document.createElement('div')
    badge.className = 'response-model'
    const differs = requestedModel && requestedModel !== model
    badge.classList.toggle('model-routing', Boolean(differs))
    badge.textContent = differs
      ? `Solicitado: ${requestedModel} · API reportou: ${model}`
      : `API reportou: ${model}`
    badge.title =
      'Nome devolvido pela API. Proxies e roteadores podem encaminhar a solicitação para outro backend.'
    card.append(badge)
  }
  row.append(card)
  elements.conversation.append(row)
  scrollToBottom()
}

function addCodexMessage(html, round, model) {
  hideTyping()
  removeWelcome()
  const row = document.createElement('div')
  row.className = 'message-row assistant-row codex-row'
  row.innerHTML = '<div class="avatar codex-avatar">X</div>'
  const card = document.createElement('div')
  card.className = 'message-card codex-message-card'
  card.innerHTML = html
  const badge = document.createElement('div')
  badge.className = 'response-model codex-badge'
  badge.textContent = `Codex${model ? ` · ${model}` : ''} · rodada ${round}`
  card.append(badge)
  row.append(card)
  elements.conversation.append(row)
  scrollToBottom()
}

function codexReasoningCard(round) {
  let card = codexReasoningNodes.get(round)
  if (card?.isConnected) return card
  removeWelcome()
  card = document.createElement('details')
  card.className = 'codex-reasoning'
  card.open = true
  card.innerHTML = `
    <summary><span class="reasoning-pulse"></span>Raciocínio disponibilizado pelo Codex · rodada ${round}</summary>
    <section class="reasoning-section reasoning-summary"><strong>Resumo</strong><pre></pre></section>
    <section class="reasoning-section reasoning-raw hidden"><strong>Detalhes brutos disponibilizados</strong><pre></pre></section>`
  codexReasoningNodes.set(round, card)
  elements.conversation.append(card)
  return card
}

function updateCodexReasoning(event, complete = false) {
  const card = codexReasoningCard(event.round)
  const section = card.querySelector(event.raw ? '.reasoning-raw' : '.reasoning-summary')
  section.classList.remove('hidden')
  const pre = section.querySelector('pre')
  if (complete) {
    card.querySelector('.reasoning-summary pre').textContent = event.text || ''
    const rawSection = card.querySelector('.reasoning-raw')
    rawSection.querySelector('pre').textContent = event.rawText || ''
    rawSection.classList.toggle('hidden', !event.rawText)
    card.classList.add('completed')
    card.querySelector('summary').lastChild.textContent = `Raciocínio do Codex · rodada ${event.round}`
  } else {
    pre.append(document.createTextNode(event.delta || ''))
  }
  scrollToBottom()
}

function addCodexActivity(event) {
  addActivity({
    toolName: event.name,
    details: event.details,
    agent: 'Codex',
  })
}

function addConsensusStatus(event) {
  removeWelcome()
  const labels = {
    preparing: 'Claude preparando a posição inicial · Codex aguardando',
    started: `Debate Claude ↔ Codex iniciado · até ${event.rounds} rodadas`,
    codex: `Codex analisando a posição do Claude · rodada ${event.round}`,
    claude: `Claude revendo a posição após o Codex · rodada ${event.round}`,
    reached: `Consenso alcançado na rodada ${event.round}`,
    finalizing: 'Consenso alcançado · Claude concluindo pelo harness normal',
    impasse: `Sem consenso após ${event.rounds} rodadas`,
    unavailable: `Codex indisponível · ${event.message || 'use Somente Claude'}`,
  }
  const card = document.createElement('div')
  card.className = `consensus-status ${event.phase}`
  card.textContent = labels[event.phase] || 'Estado do debate atualizado.'
  elements.conversation.append(card)
  scrollToBottom()
}

function addActivity(event) {
  const details = document.createElement('details')
  details.className = 'activity-card'
  const summary = document.createElement('summary')
  if (event.diff) {
    details.open = true
    details.classList.add('diff-activity')
    summary.textContent = `${event.toolName} · ${event.diff.path}`
    details.append(summary, createDiffPreview(event.diff))
  } else {
    summary.textContent = `${event.agent || 'Claude'} usou ${event.toolName}`
    const pre = document.createElement('pre')
    pre.textContent = event.details
    details.append(summary, pre)
  }
  elements.conversation.append(details)
  scrollToBottom()
}

function createDiffPreview(diff) {
  const section = document.createElement('section')
  section.className = 'diff-preview'
  const heading = document.createElement('div')
  heading.className = 'diff-heading'
  const operation = {
    edit: 'Alteração proposta',
    write: 'Conteúdo do arquivo',
    notebook: 'Alteração no notebook',
  }[diff.operation]
  heading.innerHTML = `<span>${escapeHtml(operation || 'Alteração')}</span><code title="${escapeHtml(diff.path)}">${escapeHtml(diff.path)}</code>`
  section.append(heading)

  const code = document.createElement('div')
  code.className = 'diff-code'
  const appendLines = (lines, kind, symbol) => {
    lines.forEach((line, index) => {
      const row = document.createElement('div')
      row.className = `diff-line ${kind}`
      const number = document.createElement('span')
      number.className = 'diff-number'
      number.textContent = String(index + 1)
      const marker = document.createElement('span')
      marker.className = 'diff-marker'
      marker.textContent = symbol
      const content = document.createElement('code')
      content.textContent = line || ' '
      row.append(number, marker, content)
      code.append(row)
    })
  }
  appendLines(diff.removed || [], 'removed', '−')
  appendLines(diff.added || [], 'added', '+')
  section.append(code)
  if (diff.truncated) {
    const note = document.createElement('p')
    note.className = 'diff-truncated'
    note.textContent = 'Prévia limitada às primeiras 300 linhas.'
    section.append(note)
  }
  return section
}

function updateCompaction(event) {
  if (event.phase === 'started' && (!compactionNode || !compactionInProgress)) {
    compactionNode = document.createElement('section')
    compactionNode.className = 'compaction-card running'
    compactionNode.innerHTML = `
      <div class="compaction-heading"><span class="compaction-icon">◇</span><strong>Compactando contexto</strong></div>
      <p>Resumindo a conversa para liberar espaço sem perder as decisões importantes…</p>
      <div class="compaction-progress"><span></span></div>
      <small class="compaction-meta">Em andamento</small>`
    elements.conversation.append(compactionNode)
  }
  if (!compactionNode) return

  if (event.phase === 'started') {
    compactionInProgress = true
    elements.status.textContent = 'Compactando o contexto…'
  } else if (event.phase === 'completed') {
    compactionInProgress = false
    compactionNode.className = 'compaction-card completed'
    compactionNode.querySelector('strong').textContent = 'Contexto compactado'
    compactionNode.querySelector('p').textContent = 'O resumo foi criado e a sessão está pronta para continuar.'
    const tokenSummary =
      Number.isFinite(event.preTokens) && Number.isFinite(event.postTokens)
        ? `${event.preTokens.toLocaleString('pt-BR')} → ${event.postTokens.toLocaleString('pt-BR')} tokens`
        : 'Compactação concluída'
    compactionNode.querySelector('.compaction-meta').textContent = tokenSummary
  } else if (event.phase === 'failed') {
    compactionInProgress = false
    compactionNode.className = 'compaction-card failed'
    compactionNode.querySelector('strong').textContent = 'Não foi possível compactar'
    compactionNode.querySelector('p').textContent = event.error || 'O Claude Code não concluiu a compactação.'
    compactionNode.querySelector('.compaction-meta').textContent = 'Falha na compactação'
  }
  scrollToBottom()
}

function addError(message) {
  hideTyping()
  const card = document.createElement('div')
  card.className = 'error-card'
  card.textContent = message
  elements.conversation.append(card)
  scrollToBottom()
}

function showTranslationWarning(event) {
  if (!translationWarningNode?.isConnected) {
    translationWarningNode = document.createElement('section')
    translationWarningNode.className = 'translation-warning'
    elements.conversation.append(translationWarningNode)
  }
  translationWarningNode.innerHTML = `<strong>A tradução do prompt falhou</strong>
    <span>O Google não concluiu a tradução para inglês. ${escapeHtml(event.message || 'O texto original foi preservado e enviado ao Claude.')}</span>`
  scrollToBottom()
}

function renderCommands(filter = '') {
  const normalized = filter.trim().toLowerCase().replace(/^\//, '')
  const visible = commands.filter(command =>
    `${command.name} ${command.description}`.toLowerCase().includes(normalized),
  )
  elements.commandList.replaceChildren()
  if (!visible.length) {
    const note = document.createElement('p')
    note.className = 'empty-note'
    note.textContent = commands.length ? 'Nenhum comando encontrado.' : 'Envie a primeira mensagem para carregar os comandos.'
    elements.commandList.append(note)
    return
  }
  for (const command of visible) {
    const button = document.createElement('button')
    button.className = 'command-button'
    button.textContent = `/${command.name}`
    button.title = command.description || command.argumentHint || command.name
    button.addEventListener('click', () => {
      elements.prompt.value = `/${command.name} `
      elements.prompt.focus()
      elements.sidebar.classList.remove('open')
    })
    elements.commandList.append(button)
  }
}

function renderModels() {
  const selected = elements.model.value
  elements.model.replaceChildren()
  const defaultOption = document.createElement('option')
  defaultOption.value = ''
  defaultOption.textContent = 'Padrão do settings.json'
  elements.model.append(defaultOption)
  for (const model of models) {
    if (!model.value || model.value === 'default') continue
    const option = document.createElement('option')
    option.value = model.value
    option.textContent = model.displayName || model.value
    option.title = model.description || model.resolvedModel || model.value
    elements.model.append(option)
  }
  if ([...elements.model.options].some(option => option.value === selected)) {
    elements.model.value = selected
  }
  syncSelectedModel()
}

function selectedCodexModelLabel() {
  if (!elements.codexModel.value) {
    const defaultModel = codexModels.find(model => model.isDefault)
    return defaultModel?.displayName ? `${defaultModel.displayName} · padrão` : 'padrão'
  }
  const selected = codexModels.find(model => model.id === elements.codexModel.value)
  return selected?.displayName || elements.codexModel.value
}

function syncCodexControls() {
  const available = elements.consensus.dataset.available === 'true'
  elements.codexModel.disabled = busy || !available || elements.consensus.value !== 'on'
  if (available) elements.codexStatus.textContent = `Disponível · ${selectedCodexModelLabel()} · somente leitura`
}

// Single place that turns a Codex discovery snapshot into interface state, so
// "checking", "available" and "unavailable" can never disagree with each other.
function applyCodexState(codex) {
  const status = codex?.status || (codex?.available === true ? 'available' : 'unavailable')
  const available = status === 'available'
  codexModels = codex?.models ?? []
  elements.consensus.dataset.available = String(available)
  elements.codexStatus.classList.toggle('unavailable', !available)
  elements.codexStatus.textContent = available
    ? 'Disponível · padrão · somente leitura'
    : status === 'checking'
      ? 'Verificando…'
      : 'Indisponível'
  elements.codexStatus.title = available
    ? 'A mesma thread do Codex será retomada junto com a sessão do Claude.'
    : status === 'checking'
      ? 'Procurando o Codex; o modo Somente Claude já está disponível.'
      : codex?.error || 'Codex não encontrado.'
  // While checking, the selector stays disabled, so the saved preference is
  // only applied once discovery settles and cannot overwrite a user choice.
  if (status !== 'checking') {
    const savedConsensus = localStorage.getItem('claudebr:consensus')
    elements.consensus.value = available && savedConsensus !== 'off' ? 'on' : 'off'
  }
  elements.consensus.disabled = !available
  renderCodexModels()
  return status
}

async function pollCodexState() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 1000))
    let snapshot
    try {
      snapshot = await fetch('/api/codex').then(response => response.json())
    } catch {
      return
    }
    if (applyCodexState(snapshot) !== 'checking') return
  }
}

function renderCodexModels() {
  const saved = localStorage.getItem('claudebr:codex-model') || ''
  elements.codexModel.replaceChildren()
  const defaultOption = document.createElement('option')
  defaultOption.value = ''
  defaultOption.textContent = 'Padrão do Codex'
  elements.codexModel.append(defaultOption)
  for (const model of codexModels) {
    const option = document.createElement('option')
    option.value = model.id
    option.textContent = model.displayName || model.id
    if (model.isDefault) option.textContent += ' · padrão'
    elements.codexModel.append(option)
  }
  if ([...elements.codexModel.options].some(option => option.value === saved)) {
    elements.codexModel.value = saved
  }
  syncCodexControls()
}

function syncSelectedModel() {
  const selected = elements.model.value || 'default'
  const model = models.find(candidate => candidate.value === selected)
  if (model) {
    elements.activeModel.textContent = model.resolvedModel || model.displayName || model.value
  }
}

const permissionModeLabels = {
  default: '⏵ Manual',
  acceptEdits: '⏵⏵ Aceitar edições',
  plan: '⏸ Planejamento',
  auto: '⏵⏵ Automático',
}

function syncPermissionMode(mode = elements.permissionMode.value) {
  if (!permissionModeLabels[mode]) return
  elements.permissionMode.value = mode
  elements.activeMode.textContent = permissionModeLabels[mode]
  elements.activeMode.dataset.mode = mode
}

function closeModal() {
  elements.backdrop.classList.add('hidden')
  elements.modal.replaceChildren()
}

async function showImpeccableInstaller() {
  try {
    await refreshImpeccableStatus()
  } catch (error) {
    addError(error.message)
    return
  }
  if (impeccableState.installed) return

  elements.modal.innerHTML = `
    <div class="session-modal-heading">
      <div>
        <h2>Instalar Impeccable</h2>
        <p class="modal-subtitle">Adiciona orientação de design ao Claude Code e ao Codex neste projeto.</p>
      </div>
      <button class="modal-close" type="button" aria-label="Fechar">×</button>
    </div>
    <div class="impeccable-project">${escapeHtml(state.cwd)}</div>
    <ul class="impeccable-summary">
      <li>Instala somente no projeto aberto, nunca globalmente.</li>
      <li>Preserva skills e hooks não relacionados; não usa <code>--force</code>.</li>
      <li>Baixa <code>impeccable@3.5.0</code> do npm e requer acesso à internet.</li>
    </ul>
    <pre class="impeccable-log hidden" aria-live="polite"></pre>
    <p class="impeccable-result hidden" aria-live="polite"></p>
    <div class="impeccable-actions">
      <button type="button" data-impeccable-cancel class="danger hidden">Cancelar instalação</button>
      <button type="button" data-impeccable-install class="primary">Instalar para Claude + Codex</button>
    </div>`
  elements.backdrop.classList.remove('hidden')

  const close = elements.modal.querySelector('.modal-close')
  const install = elements.modal.querySelector('[data-impeccable-install]')
  const cancel = elements.modal.querySelector('[data-impeccable-cancel]')
  const log = elements.modal.querySelector('.impeccable-log')
  const result = elements.modal.querySelector('.impeccable-result')
  let completed = false
  close.addEventListener('click', closeModal)
  cancel.addEventListener('click', async () => {
    cancel.disabled = true
    await fetch('/api/impeccable/cancel', { method: 'POST' })
  })
  install.addEventListener('click', async () => {
    if (completed) {
      closeModal()
      return
    }
    impeccableState.running = true
    syncImpeccableControl()
    close.disabled = true
    install.disabled = true
    cancel.disabled = false
    cancel.classList.remove('hidden')
    log.classList.remove('hidden')
    result.className = 'impeccable-result hidden'
    log.textContent = 'Preparando instalação…\n'
    try {
      const response = await fetch('/api/impeccable/install', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'install-impeccable' }),
      })
      if (!response.ok) {
        const body = await response.json()
        throw new Error(body.error || 'Não foi possível iniciar a instalação.')
      }
      await readNdjson(response, event => {
        if (event.type === 'output') {
          log.textContent = `${log.textContent}${event.text}`.slice(-50_000)
          log.scrollTop = log.scrollHeight
        } else if (event.type === 'completed') {
          impeccableState = { ...event.status, running: false }
          completed = true
          result.className = 'impeccable-result success'
          result.textContent = 'Instalado. Reinicie Claude e Codex; no Codex, abra /hooks e aprove o hook deste projeto.'
        } else if (event.type === 'failed' || event.type === 'cancelled') {
          result.className = 'impeccable-result failure'
          result.textContent = event.message || (event.type === 'cancelled' ? 'Instalação cancelada.' : 'A instalação falhou.')
        }
      })
    } catch (error) {
      result.className = 'impeccable-result failure'
      result.textContent = error.message
    } finally {
      impeccableState.running = false
      syncImpeccableControl()
      close.disabled = false
      cancel.classList.add('hidden')
      install.disabled = false
      install.textContent = completed ? 'Concluir' : 'Tentar novamente'
    }
  })
}

function resetConversation() {
  hideTyping()
  elements.conversation.replaceChildren()
  elements.welcome = null
  translationWarningNode = undefined
  codexReasoningNodes.clear()
}

function sessionTitle(session) {
  return session.customTitle || session.summary || session.firstPrompt || 'Sessão sem título'
}

function renderHistory(history) {
  resetConversation()
  for (const event of history) {
    if (event.type === 'assistant') addAssistantMessage(event.html, event.model)
    else if (event.type === 'activity') addActivity(event)
    else if (event.type === 'user') addUserMessage(event.text, event.attachments ?? event.images)
    else if (event.type === 'codex_message') addCodexMessage(event.html, event.round, event.model)
    else if (event.type === 'codex_reasoning') updateCodexReasoning(event, true)
    else if (event.type === 'codex_activity') addCodexActivity(event)
    else if (event.type === 'consensus') addConsensusStatus(event)
  }
  if (!history.length) {
    const note = document.createElement('div')
    note.className = 'session-empty'
    note.textContent = 'Esta sessão ainda não possui mensagens visíveis.'
    elements.conversation.append(note)
  }
}

async function resumeSession(sessionId) {
  const response = await fetch('/api/sessions/resume', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Não foi possível retomar a sessão.')
  renderHistory(body.history)
  currentSessionId = sessionId
  elements.activeSession.textContent = sessionTitle(body.session)
  elements.activeSession.title = sessionTitle(body.session)
  elements.status.textContent = 'Sessão retomada · envie uma mensagem para continuar'
  closeModal()
}

async function startNewSession() {
  const response = await fetch('/api/sessions/new', { method: 'POST' })
  if (!response.ok) {
    const body = await response.json()
    throw new Error(body.error || 'Não foi possível iniciar outra sessão.')
  }
  window.location.reload()
}

async function showSessions() {
  elements.modal.innerHTML = `
    <div class="session-modal-heading">
      <div>
        <h2>Continuar uma sessão</h2>
        <p class="modal-subtitle">Histórico deste projeto, incluindo sessões do Claude Code.</p>
      </div>
      <button class="modal-close" type="button" aria-label="Fechar">×</button>
    </div>
    <button class="new-session-button" type="button">＋ Iniciar nova conversa</button>
    <div class="session-list"><p class="session-loading">Carregando sessões…</p></div>`
  elements.backdrop.classList.remove('hidden')
  elements.modal.querySelector('.modal-close').addEventListener('click', closeModal)
  elements.modal.querySelector('.new-session-button').addEventListener('click', async () => {
    try {
      await startNewSession()
    } catch (error) {
      addError(error.message)
      closeModal()
    }
  })

  try {
    const response = await fetch('/api/sessions')
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Não foi possível listar as sessões.')
    const list = elements.modal.querySelector('.session-list')
    if (!list) return
    list.replaceChildren()
    if (!body.sessions.length) {
      list.innerHTML = '<p class="session-loading">Nenhuma sessão encontrada neste projeto.</p>'
      return
    }
    for (const session of body.sessions) {
      const button = document.createElement('button')
      button.className = 'session-entry'
      if (session.sessionId === body.activeSessionId) button.classList.add('active')
      const title = sessionTitle(session)
      const modified = new Intl.DateTimeFormat('pt-BR', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(new Date(session.lastModified))
      button.innerHTML = `
        <span class="session-entry-title">${escapeHtml(title)}</span>
        <span class="session-entry-meta">
          <span>${escapeHtml(modified)}</span>
          ${session.gitBranch ? `<span>ramo ${escapeHtml(session.gitBranch)}</span>` : ''}
          ${session.sessionId === body.activeSessionId ? '<span class="current-session">ativa</span>' : ''}
        </span>`
      button.addEventListener('click', async () => {
        button.disabled = true
        elements.status.textContent = 'Carregando e traduzindo o histórico…'
        try {
          await resumeSession(session.sessionId)
        } catch (error) {
          addError(error.message)
          closeModal()
        }
      })
      list.append(button)
    }
  } catch (error) {
    const list = elements.modal.querySelector('.session-list')
    if (list) {
      list.innerHTML = `<p class="session-loading error-text">${escapeHtml(error.message)}</p>`
    }
  }
}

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
  card.innerHTML = `
    <h2>Permissão necessária</h2>
    <p class="interaction-subtitle">Revise a ação antes de permitir que o Claude continue.</p>
    <span class="permission-tool">${escapeHtml(event.toolName)}</span>
    <div class="permission-content"></div>
    <input class="deny-reason" id="deny-reason" placeholder="Motivo da recusa (opcional)" />
    <div class="interaction-actions">
      <button class="danger" data-choice="deny">Negar</button>
      <button data-choice="once">Permitir uma vez</button>
      ${event.canSession ? '<button data-choice="session">Permitir nesta sessão</button>' : ''}
      ${event.canPersist ? '<button class="primary" data-choice="always">Sempre neste projeto</button>' : ''}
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
      card.querySelectorAll('button').forEach(control => {
        control.disabled = true
      })
      try {
        const choice = button.dataset.choice
        await replyToInteraction(event.id, {
          choice,
          reason: card.querySelector('#deny-reason').value,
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
    const free = document.createElement('input')
    free.className = 'free-answer'
    free.name = `free-${questionIndex}`
    free.placeholder = 'Outra resposta…'
    block.append(free)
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
      form.querySelectorAll('button').forEach(control => {
        control.disabled = true
      })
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
    form.querySelectorAll('button').forEach(control => {
      control.disabled = true
    })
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

function handleEvent(event) {
  if (event.type === 'metadata') {
    elements.activeModel.textContent = event.model
    if (event.permissionMode) syncPermissionMode(event.permissionMode)
    elements.cwd.textContent = event.cwd
    elements.cwd.title = event.cwd
    commands = event.commands ?? []
    models = event.models ?? models
    elements.commandCount.textContent = String(commands.length)
    renderCommands(elements.commandSearch.value)
    renderModels()
  } else if (event.type === 'message') {
    addAssistantMessage(event.html, event.model, event.requestedModel)
    updateAgentActivity('claude', 'Resposta recebida')
  }
  else if (event.type === 'activity') {
    addActivity(event)
    updateAgentActivity('claude', `Usando ${event.toolName}`)
  }
  else if (event.type === 'codex_message') {
    addCodexMessage(event.html, event.round, event.model)
    updateAgentActivity('codex', `Posição concluída · rodada ${event.round}`)
  }
  else if (event.type === 'codex_reasoning_delta') {
    updateCodexReasoning(event)
    updateAgentActivity('codex', `Raciocinando · rodada ${event.round}`)
  }
  else if (event.type === 'codex_reasoning_complete') {
    updateCodexReasoning(event, true)
    updateAgentActivity('codex', `Raciocínio concluído · rodada ${event.round}`)
  }
  else if (event.type === 'codex_activity') {
    addCodexActivity(event)
    updateAgentActivity('codex', `Usando ${event.name}`)
  }
  else if (event.type === 'codex_warning') addError(`Codex: ${event.message}`)
  else if (event.type === 'consensus') {
    addConsensusStatus(event)
    if (event.phase === 'codex') updateAgentActivity('codex', `Analisando · rodada ${event.round}`)
    if (event.phase === 'claude') updateAgentActivity('claude', `Revendo posição · rodada ${event.round}`)
    if (event.phase === 'reached') {
      updateAgentActivity('claude', 'Consenso alcançado')
      updateAgentActivity('codex', 'Consenso alcançado')
    }
  }
  else if (event.type === 'compaction') updateCompaction(event)
  else if (event.type === 'translation_warning') showTranslationWarning(event)
  else if (event.type === 'interaction' && event.kind === 'permission') showPermission(event)
  else if (event.type === 'interaction' && event.kind === 'question') showQuestions(event)
  else if (event.type === 'interaction' && event.kind === 'codex_elicitation') showCodexElicitation(event)
  else if (event.type === 'status') elements.status.textContent = event.text
  else if (event.type === 'permission_mode') syncPermissionMode(event.permissionMode)
  else if (event.type === 'error') {
    if (compactionInProgress) updateCompaction({ phase: 'failed', error: event.message })
    addError(event.message)
  }
  else if (event.type === 'done' && event.sessionId) {
    currentSessionId = event.sessionId
    elements.activeSession.textContent = `Sessão ${event.sessionId.slice(0, 8)}`
    elements.activeSession.title = event.sessionId
    if (event.permissionMode) syncPermissionMode(event.permissionMode)
    if (compactionInProgress) updateCompaction({ phase: 'completed' })
    updateAgentActivity('claude', 'Turno concluído')
    updateAgentActivity('codex', 'Aguardando consenso')
  }
}

async function steerPrompt(text) {
  if (!text.trim() && !attachments.length) return
  const prompt = text.trim()
  const sentAttachments = attachments
  attachments = []
  renderAttachments()
  elements.prompt.value = ''
  elements.prompt.style.height = 'auto'
  const row = addUserMessage(prompt, sentAttachments, 'Enviando ao turno ativo…')
  try {
    const payloadAttachments = await Promise.all(
      sentAttachments.map(async attachment => ({
        name: attachment.file.name,
        mediaType: attachment.mediaType,
        data: await fileAsBase64(attachment.file),
      })),
    )
    const response = await fetch('/api/steer', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt,
        attachments: payloadAttachments,
      }),
    })
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Não foi possível enviar ao turno ativo.')
    if (body.translationWarning) showTranslationWarning({ message: body.translationWarning })
    row.querySelector('.delivery-label').textContent = 'Enviada ao turno ativo'
    elements.status.textContent = 'Mensagem incorporada · Claude continua trabalhando…'
  } catch (error) {
    row.classList.add('delivery-failed')
    row.querySelector('.delivery-label').textContent = 'Falha no envio'
    addError(error.message)
  }
}

async function sendPrompt(text) {
  if (busy) {
    await steerPrompt(text)
    return
  }
  const sentAttachments = attachments
  if (!text.trim() && !sentAttachments.length) return
  const prompt = text.trim()
  const isCompaction = /^\/compact(?:\s|$)/i.test(prompt)
  attachments = []
  renderAttachments()
  elements.prompt.value = ''
  elements.prompt.style.height = 'auto'
  addUserMessage(prompt, sentAttachments)
  setBusy(true)
  if (isCompaction) updateCompaction({ phase: 'started' })
  else showTyping()

  try {
    const payloadAttachments = await Promise.all(
      sentAttachments.map(async attachment => ({
        name: attachment.file.name,
        mediaType: attachment.mediaType,
        data: await fileAsBase64(attachment.file),
      })),
    )
    const response = await fetch('/api/turn', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt,
        model: elements.model.value,
        permissionMode: elements.permissionMode.value,
        consensus: elements.consensus.value === 'on',
        codexModel: elements.codexModel.value,
        attachments: payloadAttachments,
      }),
    })
    if (!response.ok) {
      const body = await response.json()
      throw new Error(body.error ?? 'Não foi possível conversar com o Claude.')
    }
    await readNdjson(response, handleEvent)
  } catch (error) {
    if (compactionInProgress) updateCompaction({ phase: 'failed', error: error.message })
    addError(error.message)
  } finally {
    hideTyping()
    expireActiveInteractions()
    setBusy(false)
  }
}

elements.composer.addEventListener('submit', event => {
  event.preventDefault()
  sendPrompt(elements.prompt.value)
})
elements.prompt.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    elements.composer.requestSubmit()
  }
})
elements.prompt.addEventListener('input', () => {
  elements.prompt.style.height = 'auto'
  elements.prompt.style.height = `${Math.min(elements.prompt.scrollHeight, 180)}px`
})
elements.send.addEventListener('click', async event => {
  if (!busy) return
  event.preventDefault()
  elements.send.disabled = true
  try {
    await fetch('/api/cancel', { method: 'POST' })
    expireActiveInteractions('Execução interrompida.')
  } catch (error) {
    elements.send.disabled = false
    addError(error.message)
  }
})
elements.attach.addEventListener('click', () => elements.fileInput.click())
elements.fileInput.addEventListener('change', () => {
  addFiles(elements.fileInput.files)
  elements.fileInput.value = ''
})
elements.prompt.addEventListener('paste', event => {
  const images = [...(event.clipboardData?.files ?? [])].filter(file =>
    file.type.startsWith('image/'),
  )
  if (!images.length) return
  event.preventDefault()
  addFiles(images)
})
elements.composer.addEventListener('dragover', event => {
  if (![...(event.dataTransfer?.items ?? [])].some(item => item.kind === 'file')) return
  event.preventDefault()
  elements.composer.classList.add('dragging')
})
elements.composer.addEventListener('dragleave', event => {
  if (!elements.composer.contains(event.relatedTarget)) {
    elements.composer.classList.remove('dragging')
  }
})
elements.composer.addEventListener('drop', event => {
  event.preventDefault()
  elements.composer.classList.remove('dragging')
  addFiles([...(event.dataTransfer?.files ?? [])])
})
elements.commandSearch.addEventListener('input', () => renderCommands(elements.commandSearch.value))
elements.model.addEventListener('change', syncSelectedModel)
elements.consensus.addEventListener('change', () => {
  localStorage.setItem('claudebr:consensus', elements.consensus.value)
  syncCodexControls()
})
elements.codexModel.addEventListener('change', () => {
  localStorage.setItem('claudebr:codex-model', elements.codexModel.value)
  syncCodexControls()
})
elements.permissionMode.addEventListener('change', async () => {
  const previousMode = elements.activeMode.dataset.mode || 'default'
  const requestedMode = elements.permissionMode.value
  elements.permissionMode.disabled = true
  try {
    const response = await fetch('/api/permission-mode', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ permissionMode: requestedMode }),
    })
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Não foi possível alterar o modo.')
    syncPermissionMode(body.permissionMode)
  } catch (error) {
    syncPermissionMode(previousMode)
    addError(error.message)
  } finally {
    elements.permissionMode.disabled = false
  }
})
elements.sessions.addEventListener('click', showSessions)
elements.impeccable.addEventListener('click', showImpeccableInstaller)
elements.graphButton.addEventListener('click', () => setGraphPanelOpen(!graphState.open))
elements.graphClose.addEventListener('click', () => setGraphPanelOpen(false))
elements.menu.addEventListener('click', () => elements.sidebar.classList.toggle('open'))
document.querySelectorAll('[data-prompt]').forEach(button => {
  button.addEventListener('click', () => sendPrompt(button.dataset.prompt))
})

const state = await fetch('/api/state').then(response => response.json())
elements.activeModel.textContent = state.activeModel
elements.cwd.textContent = state.cwd
elements.cwd.title = state.cwd
commands = state.commands ?? []
models = state.models ?? []
syncPermissionMode(state.permissionMode || 'default')
if (applyCodexState(state.codex) === 'checking') void pollCodexState()
if (state.sessionId) {
  currentSessionId = state.sessionId
  elements.activeSession.textContent = `Sessão ${state.sessionId.slice(0, 8)}`
  elements.activeSession.title = state.sessionId
}
elements.commandCount.textContent = String(commands.length)
renderCommands()
renderModels()
syncGraphControl()
if (state.catalogError) {
  elements.status.textContent = 'Não foi possível carregar os modelos'
  addError(`Catálogo do Claude Code: ${state.catalogError}`)
}
try {
  await refreshImpeccableStatus()
} catch (error) {
  elements.impeccableStatus.textContent = 'Não foi possível verificar'
  elements.impeccable.title = error.message
}
