import { createInteractionController } from './interactions.js'
import { createCodeGraphPanel } from './code-graph-panel.js'
import { createImpeccableController } from './impeccable-controller.js'
import { createProviderModelManager } from './provider-model-manager.js'
import { createConversationScroll } from './conversation-scroll.js'
import { createPromptLibrary } from './prompt-library.js'

const elements = {
  conversation: document.querySelector('#conversation'),
  newContent: document.querySelector('#new-content-button'),
  welcome: document.querySelector('#welcome'),
  composer: document.querySelector('#composer'),
  prompt: document.querySelector('#prompt'),
  promptLibrary: document.querySelector('#prompt-library'),
  promptLibraryButton: document.querySelector('#prompt-library-button'),
  promptLibraryStatus: document.querySelector('#prompt-library-status'),
  send: document.querySelector('#send-button'),
  attach: document.querySelector('#attach-button'),
  fileInput: document.querySelector('#file-input'),
  attachmentList: document.querySelector('#attachment-list'),
  instructionList: document.querySelector('#instruction-list'),
  status: document.querySelector('#session-status'),
  activeModel: document.querySelector('#active-model'),
  activeMode: document.querySelector('#active-mode'),
  codexStatus: document.querySelector('#codex-status'),
  activeSession: document.querySelector('#active-session'),
  sessions: document.querySelector('#sessions-button'),
  cwd: document.querySelector('#working-directory'),
  model: document.querySelector('#model-select'),
  billingHint: document.querySelector('#billing-hint'),
  nextTurn: document.querySelector('#next-turn'),
  providerModels: document.querySelector('#provider-models-button'),
  providerModelsStatus: document.querySelector('#provider-models-status'),
  permissionMode: document.querySelector('#permission-mode-select'),
  effort: document.querySelector('#effort-select'),
  mode: document.querySelector('#mode-select'),
  groundProof: document.querySelector('#ground-proof-select'),
  groundProofLabel: document.querySelector('#ground-proof-select')?.closest('label'),
  participantsSection: document.querySelector('#participants-section'),
  participantList: document.querySelector('#participant-list'),
  addParticipantButton: document.querySelector('#add-participant-button'),
  implementationReviewer: document.querySelector('#implementation-reviewer-select'),
  contextLedgerContainer: document.querySelector('#context-ledger-container'),
  contextLedgerEmpty: document.querySelector('#context-ledger-empty'),
  contextLedgerGroups: document.querySelector('#context-ledger-groups'),
  taskCostBanner: document.querySelector('#task-cost-banner'),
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
  shell: document.querySelector('#shell'),
  sidebar: document.querySelector('#sidebar'),
  menu: document.querySelector('#menu-button'),
  scrim: document.querySelector('#drawer-scrim'),
}

const mobileLayout = window.matchMedia('(max-width: 820px)')

// A sidebar e o mapa disputam a mesma tela no mobile: um único controlador
// mantém scrim, `inert`, `aria-expanded` e foco coerentes entre os dois. O modal
// é um diálogo, não um drawer, e continua com backdrop e ciclo próprios.
function syncDrawers() {
  const narrow = mobileLayout.matches
  const sidebarOpen = elements.sidebar.classList.contains('open')
  const graphOpen = codeGraph?.isOpen() ?? false
  elements.menu.setAttribute('aria-expanded', String(sidebarOpen))
  elements.graphButton.setAttribute('aria-expanded', String(graphOpen))
  elements.graphPanel.setAttribute('aria-hidden', String(!graphOpen))
  elements.sidebar.inert = narrow && !sidebarOpen
  elements.graphPanel.inert = !graphOpen
  elements.scrim.hidden = !(narrow && (sidebarOpen || graphOpen))
}

function focusLater(element) {
  if (!element) return
  requestAnimationFrame(() => element.focus())
}

function setSidebarOpen(open, manageFocus = true) {
  if (open && mobileLayout.matches && codeGraph.isOpen()) setGraphPanelOpen(false)
  elements.sidebar.classList.toggle('open', open)
  syncDrawers()
  if (!manageFocus || !mobileLayout.matches) return
  focusLater(open ? elements.commandSearch : elements.menu)
}

let busy = false
let commands = []
let models = []
let codexModels = []
let providerCatalog = { groups: [] }
let currentConversationId = null
let activeProviderId = null
let typingNode
let compactionNode
let compactionInProgress = false
let translationWarningNode
const codexReasoningNodes = new Map()
let attachments = []
let currentSessionId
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

const conversationScroll = createConversationScroll({
  container: elements.conversation,
  newContentButton: elements.newContent,
})

function scrollToBottom(force = false) {
  conversationScroll.scrollToBottom(force)
}

const promptLibrary = createPromptLibrary({
  button: elements.promptLibraryButton,
  panel: elements.promptLibrary,
  prompt: elements.prompt,
  status: elements.promptLibraryStatus,
  chipList: elements.instructionList,
  escapeHtml,
})

function syncModeControls() {
  const mode = elements.mode?.value || 'consensus'
  const available = elements.mode?.dataset.available === 'true'
  const isChat = mode === 'chat'
  const isPlanning = mode === 'planning'
  const isConsensus = mode === 'consensus'

  if (elements.participantsSection) {
    elements.participantsSection.hidden = isChat
  }
  if (elements.groundProofLabel) {
    elements.groundProofLabel.hidden = isChat
  }
  if (elements.implementationReviewer) {
    const reviewerLabel = elements.implementationReviewer.closest('label')
    if (reviewerLabel) reviewerLabel.hidden = isChat || isPlanning
  }

  const enabled = !busy && available && !isChat
  if (elements.addParticipantButton) {
    elements.addParticipantButton.disabled = !enabled || (elements.participantList?.children.length ?? 0) >= MAX_PARTICIPANTS
  }
  for (const slot of participantSlots()) {
    slot.model.disabled = !enabled
    slot.role.disabled = !enabled
    if (slot.remove) slot.remove.disabled = !enabled
  }
  elements.implementationReviewer.disabled = !enabled || isPlanning
  elements.groundProof.disabled = busy || isChat
  syncParticipantEffortState()

  if (available) elements.codexStatus.textContent = `Disponível · ${selectedCodexModelLabel()} · somente leitura`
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
  elements.mode.disabled = value || elements.mode.dataset.available !== 'true'
  syncModeControls()
  elements.attach.disabled = value
  elements.sessions.disabled = value
  syncImpeccableControl()
  syncGraphControl()
  elements.status.textContent = value ? 'Claude está trabalhando…' : 'Pronto'
  if (value) updateAgentActivity('claude', 'Analisando a solicitação')
  else updateAgentActivity('claude', 'Aguardando nova tarefa')
}

const impeccable = createImpeccableController({
  elements,
  isBusy: () => busy,
  getCwd: () => state.cwd,
  openModal,
  closeModal,
  escapeHtml,
  readNdjson,
  addError,
})
const {
  refreshStatus: refreshImpeccableStatus,
  showInstaller: showImpeccableInstaller,
  syncControl: syncImpeccableControl,
} = impeccable

const codeGraph = createCodeGraphPanel({
  elements,
  mobileLayout,
  isBusy: () => busy,
  syncDrawers,
  focusLater,
  escapeHtml,
  readNdjson,
  addError,
})
const {
  close: closeGraphPanel,
  setOpen: setGraphPanelOpen,
  syncControl: syncGraphControl,
  updateAgentActivity,
} = codeGraph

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

function addUserMessage(text, messageAttachments = [], deliveryState, messageInstructions = []) {
  removeWelcome()
  const row = document.createElement('div')
  row.className = 'message-row user-row'
  row.classList.toggle('steering-user-row', Boolean(deliveryState))
  const card = document.createElement('div')
  card.className = 'message-card'
  if (messageInstructions.length) {
    const chips = document.createElement('div')
    chips.className = 'instruction-list instruction-list-static'
    for (const title of messageInstructions) {
      const chip = document.createElement('div')
      chip.className = 'instruction-chip static'
      chip.innerHTML = `<span><strong>${escapeHtml(title)}</strong></span>`
      chips.append(chip)
    }
    card.append(chips)
  }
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
  scrollToBottom(true)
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
  // O raciocínio chega caractere a caractere dentro da região viva da conversa;
  // sem `aria-live="off"` cada delta seria anunciado. A implementação do Codex
  // não tem rodada: o rótulo cai para "implementação".
  const roundLabel = round === undefined ? 'implementação' : `rodada ${round}`
  card.innerHTML = `
    <summary><span class="reasoning-pulse" aria-hidden="true"></span>Raciocínio disponibilizado pelo Codex · ${roundLabel}</summary>
    <section class="reasoning-section reasoning-summary"><strong>Resumo</strong><pre aria-live="off"></pre></section>
    <section class="reasoning-section reasoning-raw hidden"><strong>Detalhes brutos disponibilizados</strong><pre aria-live="off"></pre></section>`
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
    const roundLabel = event.round === undefined ? 'implementação' : `rodada ${event.round}`
    card.querySelector('summary').lastChild.textContent = `Raciocínio do Codex · ${roundLabel}`
  } else {
    pre.append(document.createTextNode(event.delta || ''))
  }
  scrollToBottom()
}

// The app-server announces each item twice: `started`, then `completed` with
// the outcome. Keying the card by the item id lets the second arrival replace
// the first in place, so one action stays one card and the "running" state is
// still visible while a long command executes.
function addCodexActivity(event) {
  const card = activityCard({ toolName: event.name, details: event.details, agent: 'Codex' })
  if (event.lifecycle) card.dataset.lifecycle = event.lifecycle
  if (!event.itemId) {
    elements.conversation.append(card)
    scrollToBottom()
    return
  }
  card.dataset.itemId = event.itemId
  const existing = elements.conversation.querySelector(`[data-item-id="${CSS.escape(event.itemId)}"]`)
  if (existing) {
    existing.replaceWith(card)
    return
  }
  elements.conversation.append(card)
  scrollToBottom()
}

function addConsensusStatus(event) {
  removeWelcome()
  const labels = {
    preparing: 'Claude preparando a posição inicial · Codex aguardando',
    started: `Debate Claude ↔ Codex iniciado · até ${event.rounds} rodadas`,
    codex: `Codex em ação · rodada ${event.round}`,
    claude: `Claude em ação · rodada ${event.round}`,
    reached: `Consenso alcançado na rodada ${event.round}`,
    ready: 'Plano acordado · escolha quem implementa',
    preparation_incomplete:
      event.message || 'Claude não produziu uma posição utilizável dentro do limite configurado.',
    implementation_declined: event.message || 'Plano acordado e guardado, sem implementação.',
    implementing: `Implementação iniciada em ${event.modelLabel || event.providerLabel || 'Codex'}`,
    implementation_unavailable: event.message || 'Plano acordado, mas nenhum modelo disponível para implementar.',
    plan_invalid:
      event.message || 'A posição aceita não continha um plano válido; o debate continua.',
    // The three the debate learned by running something instead of arguing.
    proof_grounded: event.message || `Prova do plano executada e falhou hoje · rodada ${event.round}`,
    proof_refuted: event.message || 'A prova do plano já passa hoje; o consenso não fecha.',
    proof_inconclusive: event.message || 'A prova do plano não pôde ser executada.',
    re_debate: 'Novo ciclo de debate iniciado com os pareceres como contexto',
    impasse: `Sem consenso após ${event.rounds} rodadas`,
    unavailable: `Codex indisponível · ${event.message || 'use Somente Claude'}`,
  }
  const card = document.createElement('div')
  card.className = `consensus-status ${event.phase}`
  card.textContent = labels[event.phase] || 'Estado do debate atualizado.'
  elements.conversation.append(card)
  scrollToBottom()
}

function addReviewStatus(event) {
  removeWelcome()
  if (event.phase === 'started') {
    const status = document.createElement('div')
    status.className = 'consensus-status review-start'
    status.textContent = `Revisor ${event.index + 1} revisando o plano · ${event.providerLabel} / ${event.label}`
    elements.conversation.append(status)
    scrollToBottom()
    return
  }
  const card = document.createElement('details')
  card.className = 'review-card'
  card.open = true
  const summary = document.createElement('summary')
  summary.textContent = `Parecer do revisor ${event.index + 1} · ${event.providerLabel} / ${event.label}`
  const body = document.createElement('div')
  body.className = 'review-body'
  const pre = document.createElement('pre')
  pre.textContent = event.parecer
  body.append(pre)
  card.append(summary, body)
  elements.conversation.append(card)
  scrollToBottom()
}

// O parecer sobre o que foi escrito, não sobre o que se pretendia escrever.
// Fica aberto: é a última coisa do turno e a única que olhou o resultado.
function addImplementationReview(event) {
  removeWelcome()
  if (event.phase === 'started') {
    const status = document.createElement('div')
    status.className = 'consensus-status review-start'
    status.textContent = `${event.modelLabel} revisando a implementação`
    elements.conversation.append(status)
    scrollToBottom()
    return
  }
  if (event.phase === 'failed') {
    const status = document.createElement('div')
    status.className = 'consensus-status implementation_incomplete'
    status.textContent =
      `A revisão da implementação falhou (${event.modelLabel}): ${event.message}. ` +
      'O código implementado continua no lugar.'
    elements.conversation.append(status)
    scrollToBottom()
    return
  }
  const card = document.createElement('details')
  card.className = 'review-card'
  card.open = true
  const summary = document.createElement('summary')
  summary.textContent = `Parecer sobre a implementação · Codex / ${event.modelLabel}`
  const body = document.createElement('div')
  body.className = 'review-body'
  const pre = document.createElement('pre')
  pre.textContent = event.parecer
  body.append(pre)
  card.append(summary, body)
  elements.conversation.append(card)
  scrollToBottom()
}

// The agreed plan and the non-consensus draft are structurally distinct in the
// UI too: a draft always carries the "sem consenso" marker and its round.
function addPlanArtifact(event) {
  removeWelcome()
  const card = document.createElement('details')
  card.className = 'plan-card'
  card.open = true
  const summary = document.createElement('summary')
  if (event.type === 'consensus_plan') {
    summary.textContent = `Plano acordado · rodada ${event.round}`
    card.classList.add('agreed')
  } else {
    summary.textContent = `Rascunho sem consenso · rodada ${event.roundOfOrigin}`
    card.classList.add('draft')
  }
  const pre = document.createElement('pre')
  pre.textContent = event.plan
  card.append(summary, pre)
  elements.conversation.append(card)
  scrollToBottom()
}

let usageCard

function formatUsd(value) {
  const amount = typeof value === 'number' && Number.isFinite(value) ? value : 0
  if (amount > 0 && amount < 0.005) return 'US$ <0,01'
  return `US$ ${amount.toFixed(2).replace('.', ',')}`
}

function usageTotal(rows) {
  const total = document.createElement('dl')
  total.className = 'usage-total'
  for (const [term, value] of rows) {
    const label = document.createElement('dt')
    label.textContent = term
    const detail = document.createElement('dd')
    detail.textContent = value
    total.append(label, detail)
  }
  return total
}

/** The running consumption meter for the current user message. */
function addUsage(event) {
  removeWelcome()
  if (!usageCard) {
    usageCard = document.createElement('details')
    usageCard.className = 'usage-card'
    const summary = document.createElement('summary')
    summary.textContent = 'Medindo o consumo desta mensagem…'
    const rounds = document.createElement('div')
    rounds.className = 'usage-rounds'
    usageCard.append(summary, rounds)
    elements.conversation.append(usageCard)
  }
  if (event.scope === 'round') {
    const line = document.createElement('div')
    line.className = 'usage-round'
    line.textContent = event.text
    usageCard.querySelector('.usage-rounds').append(line)
    usageCard.querySelector('summary').textContent = `Consumo parcial · ${event.label}`
  } else {
    usageCard.querySelector('summary').textContent =
      `Custo estimado ${formatUsd(event.estimatedCostUsd)} de um teto de ${formatUsd(event.limitUsd)}`
    // Four facts, four lines. Collapsed into one figure, a ceiling reads as
    // money spent and rounds nobody could price read as rounds that cost
    // nothing — which is exactly how this card used to under-report.
    usageCard.append(
      usageTotal([
        ['Custo estimado', formatUsd(event.estimatedCostUsd)],
        ['Teto configurado', formatUsd(event.limitUsd)],
        ...(event.unpricedRounds
          ? [['Rodadas sem custo estimável', String(event.unpricedRounds)]]
          : []),
        ...(event.stoppedByBudget
          ? [['Rodadas paradas pelo orçamento', String(event.stoppedByBudget)]]
          : []),
        ['Contexto', `${event.contextTokens} tokens`],
        // Behind a gateway no price can be shown, so this is the only economic
        // fact left: the same work on a route that caches nothing costs many
        // times more while showing a smaller context.
        ...(event.contextTokens > 0
          ? [[
              'Servido de cache',
              `${Math.round((100 * (event.cacheReadTokens ?? 0)) / event.contextTokens)}% em cache`,
            ]]
          : []),
        ['Saída', `${event.outputTokens} tokens`],
      ]),
    )
    usageCard.classList.add('total')
    // The next user message opens its own meter.
    usageCard = undefined
  }
  scrollToBottom()
}

const CONTEXT_LEDGER_KINDS = [
  { kind: 'invariant', label: 'Invariantes' },
  { kind: 'decision', label: 'Decisões vigentes' },
  { kind: 'frozen', label: 'Partes congeladas' },
  { kind: 'refuted', label: 'Já refutado' },
  { kind: 'next-step', label: 'Próximos passos' },
]

function updateContextLedger(event) {
  const container = elements.contextLedgerContainer
  const empty = elements.contextLedgerEmpty
  const groupsEl = elements.contextLedgerGroups
  if (!container || !empty || !groupsEl) return

  const entries = event?.entries ?? []
  if (!entries.length) {
    empty.classList.remove('hidden')
    groupsEl.classList.add('hidden')
    groupsEl.replaceChildren()
    return
  }

  empty.classList.add('hidden')
  groupsEl.classList.remove('hidden')
  groupsEl.replaceChildren()

  for (const { kind, label } of CONTEXT_LEDGER_KINDS) {
    const matching = entries.filter(entry => entry.kind === kind)
    if (!matching.length) continue

    // Ordenar: ativas primeiro, superseded (aposentadas) no fim
    matching.sort((a, b) => {
      if (Boolean(a.superseded) === Boolean(b.superseded)) return 0
      return a.superseded ? 1 : -1
    })

    const allSuperseded = matching.every(e => Boolean(e.superseded))
    const details = document.createElement('details')
    details.className = `context-ledger-group context-ledger-${kind}`
    details.open = !allSuperseded

    const summary = document.createElement('summary')
    summary.textContent = `${label} (${matching.length})`
    details.append(summary)

    const ul = document.createElement('ul')
    ul.className = 'context-ledger-items'
    for (const item of matching) {
      const li = document.createElement('li')
      li.className = `context-ledger-item ${item.superseded ? 'superseded' : 'active'}`
      li.textContent = item.text
      ul.append(li)
    }
    details.append(ul)
    groupsEl.append(details)
  }
}

function formatDurationMs(ms) {
  if (!ms || ms < 0) return '0s'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remainingSecs = seconds % 60
  return `${minutes}m ${remainingSecs}s`
}

const OUTCOME_LABELS = {
  reached: 'Consenso atingido',
  impasse: 'Sem consenso',
  chat: 'Chat concluído',
  planned: 'Plano proposto',
}

function renderTaskCost(event) {
  const banner = elements.taskCostBanner
  if (!banner) return
  banner.classList.remove('hidden', 'unavailable')
  banner.replaceChildren()

  const costMetric = document.createElement('span')
  costMetric.className = 'task-cost-metric'
  costMetric.innerHTML = `Custo: <strong>${formatUsd(event.estimatedCostUsd)}</strong>`

  const tokensCount = (event.inputTokens ?? 0) + (event.outputTokens ?? 0)
  const tokensMetric = document.createElement('span')
  tokensMetric.className = 'task-cost-metric'
  tokensMetric.innerHTML = `Tokens: <strong>${tokensCount.toLocaleString('pt-BR')}</strong>`

  const timeMetric = document.createElement('span')
  timeMetric.className = 'task-cost-metric'
  timeMetric.innerHTML = `Tempo: <strong>${formatDurationMs(event.wallMs)}</strong>`

  const roundsMetric = document.createElement('span')
  roundsMetric.className = 'task-cost-metric'
  roundsMetric.innerHTML = `Rodadas: <strong>${event.rounds ?? 1}</strong>`

  const outcomeLabel = OUTCOME_LABELS[event.outcome] || event.outcome || 'Concluído'
  const outcomeMetric = document.createElement('span')
  outcomeMetric.className = 'task-cost-metric'
  outcomeMetric.innerHTML = `Desfecho: <strong>${outcomeLabel}</strong>`

  banner.append(costMetric, tokensMetric, timeMetric, roundsMetric, outcomeMetric)

  if (event.unpricedRounds && event.unpricedRounds > 0) {
    const unpricedSpan = document.createElement('span')
    unpricedSpan.className = 'task-cost-unpriced'
    unpricedSpan.textContent = `(${event.unpricedRounds === 1 ? '1 rodada ficou' : `${event.unpricedRounds} rodadas ficaram`} sem custo estimável)`
    banner.append(unpricedSpan)
  }
}

function showTaskCostUnavailable() {
  const banner = elements.taskCostBanner
  if (!banner) return
  banner.classList.remove('hidden')
  banner.classList.add('unavailable')
  banner.textContent = 'Custo por tarefa disponível a partir da próxima versão do servidor.'
}

function activityCard(event) {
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
  return details
}

function addActivity(event) {
  elements.conversation.append(activityCard(event))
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
  code.setAttribute('aria-live', 'off')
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
  } else if (event.phase === 'recovered') {
    compactionInProgress = false
    compactionNode.className = 'compaction-card completed'
    compactionNode.querySelector('strong').textContent = 'Contexto renovado'
    compactionNode.querySelector('p').textContent =
      event.message || 'A sessão técnica foi renovada para liberar espaço.'
    compactionNode.querySelector('.compaction-meta').textContent =
      'Envie a próxima mensagem para continuar'
    elements.status.textContent = 'Contexto renovado · pronto para continuar'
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
  // Assertivo: a conversa é uma região polida e um erro enfileirado atrás de
  // uma resposta longa chegaria tarde demais.
  card.setAttribute('role', 'alert')
  const detail = document.createElement('span')
  detail.textContent = message
  card.append(detail)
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
      setSidebarOpen(false, false)
      elements.prompt.value = `/${command.name} `
      elements.prompt.focus()
    })
    elements.commandList.append(button)
  }
}

// The option value carries the composite identity: a modelId alone is ambiguous
// because two providers may advertise the same one. U+001F cannot appear in an
// id, so splitting is unambiguous.
const IDENTITY_SEPARATOR = '\u001f'

function modelValue(providerId, modelId) {
  return `${providerId}${IDENTITY_SEPARATOR}${modelId}`
}

function selectedIdentity() {
  const raw = elements.model.value
  if (!raw) return { providerId: 'primary', modelId: '' }
  const index = raw.indexOf(IDENTITY_SEPARATOR)
  if (index < 0) return { providerId: 'primary', modelId: raw }
  return { providerId: raw.slice(0, index), modelId: raw.slice(index + 1) }
}

// `<optgroup>` is natively reachable by keyboard and announced by screen
// readers, so grouping does not cost accessibility.
function renderModels() {
  const selected = elements.model.value
  elements.model.replaceChildren()
  const defaultOption = document.createElement('option')
  defaultOption.value = ''
  defaultOption.textContent = 'Padrão do settings.json'
  elements.model.append(defaultOption)
  elements.model.append(buildModelOptgroups())

  if ([...elements.model.querySelectorAll('option')].some(option => option.value === selected)) {
    elements.model.value = selected
  }
  syncSelectedModel()
}

function buildModelOptgroups() {
  const fragment = document.createDocumentFragment()
  const groups = providerCatalog.groups?.length
    ? providerCatalog.groups
    : [{
        providerId: 'primary',
        providerLabel: 'Assinatura Anthropic',
        ready: true,
        options: models
          .filter(model => model.value && model.value !== 'default')
          .map(model => ({ providerId: 'primary', modelId: model.value, label: model.displayName || model.value })),
      }]

  for (const group of groups) {
    const options = group.options ?? []
    if (!options.length && group.ready !== false) continue
    const optgroup = document.createElement('optgroup')
    optgroup.label = group.ready === false
      ? `${group.providerLabel} — indisponível (${group.issue ?? 'sem configuração'})`
      : group.providerLabel
    if (group.ready === false) optgroup.disabled = true
    for (const option of options) {
      if (group.providerId === 'primary' && option.modelId === 'default') continue
      const element = document.createElement('option')
      element.value = modelValue(option.providerId, option.modelId)
      element.textContent = option.label || option.modelId
      element.title = `${group.providerLabel} · ${option.modelId}${option.resolvedModel ? ` → ${option.resolvedModel}` : ''}`
      optgroup.append(element)
    }
    fragment.append(optgroup)
  }

  // The Codex belongs in the same list: it is a participant like any other, and
  // the model picked here is the one that opens the debate. Kept last because
  // it is a second runtime, not another Anthropic route.
  if (codexModels.length) {
    const optgroup = document.createElement('optgroup')
    optgroup.label = 'Codex'
    for (const model of codexModels) {
      const element = document.createElement('option')
      element.value = modelValue('codex', model.id)
      element.textContent = `${model.displayName || model.id}${model.isDefault ? ' · padrão' : ''}`
      element.title = `Codex · ${model.id}`
      optgroup.append(element)
    }
    fragment.append(optgroup)
  }
  return fragment
}

function addSystemNotice(text, variant = 'transfer') {
  removeWelcome()
  const notice = document.createElement('div')
  notice.className = `system-notice system-notice-${variant}`
  notice.setAttribute('role', 'note')
  notice.textContent = text
  elements.conversation.append(notice)
  scrollToBottom()
  return notice
}

function addProviderFailure(event) {
  const notice = addSystemNotice(
    `Falha em ${providerLabelOf(event.providerId)}${event.modelId ? ` / ${event.modelId}` : ''}` +
      `${event.category ? ` (${event.category})` : ''}: ${event.message}`,
    'failure',
  )
  if (!event.canContinueWithImplementer) return
  // Only opens and focuses the gateway options. Choosing and sending stays with
  // the user: the provider never changes on its own.
  const action = document.createElement('button')
  action.type = 'button'
  action.className = 'system-notice-action'
  action.textContent = 'Continuar com OmniRoute'
  action.addEventListener('click', () => {
    const option = [...elements.model.querySelectorAll('option')].find(entry =>
      entry.value.startsWith(`implementer${IDENTITY_SEPARATOR}`),
    )
    if (option) elements.model.value = option.value
    syncSelectedModel()
    elements.model.focus()
    elements.status.textContent = 'Escolha o modelo do OmniRoute e envie novamente.'
  })
  notice.append(action)
}

function providerLabelOf(providerId) {
  return (
    providerCatalog.groups?.find(group => group.providerId === providerId)?.providerLabel ??
    (providerId === 'implementer' ? 'OmniRoute' : 'Assinatura Anthropic')
  )
}

function selectedCodexModelLabel() {
  const defaultModel = codexModels.find(model => model.isDefault)
  return defaultModel?.displayName ? `${defaultModel.displayName} · padrão` : 'padrão'
}

// Single place that turns a Codex discovery snapshot into interface state, so
// "checking", "available" and "unavailable" can never disagree with each other.
function applyCodexState(codex) {
  const status = codex?.status || (codex?.available === true ? 'available' : 'unavailable')
  const available = status === 'available'
  codexModels = codex?.models ?? []
  elements.mode.dataset.available = String(available)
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
    const savedMode = localStorage.getItem('claudebr:mode') || (localStorage.getItem('claudebr:consensus') === 'off' ? 'chat' : 'consensus')
    elements.mode.value = available && savedMode !== 'chat' ? savedMode : 'chat'
  }
  elements.mode.disabled = !available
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
  // The Codex models are options in the main list and in the participant
  // slots, so both are redrawn once discovery settles: at boot they ran with
  // an empty Codex catalogue.
  renderModels()
  renderReviewerOptions()
  renderImplementationReviewerOptions()
  // Depois de ambos: um assento guardado só é restaurável quando a sua opção
  // já existe, e a lista do Codex é a última a chegar.
  restoreSeatChoices()
  syncModeControls()
}

// Quem revisa a implementação depois de pronta, e não o plano antes de existir.
// Só modelos do Codex: é o runtime que alcança a árvore de trabalho em modo
// somente leitura, então é o único que consegue rodar `git diff` e a prova que
// o próprio plano nomeou. Vazio é o "sem revisão" deliberado.
function renderImplementationReviewerOptions() {
  const select = elements.implementationReviewer
  const saved = select.value
  select.replaceChildren()
  const none = document.createElement('option')
  none.value = ''
  none.textContent = 'Nenhum'
  select.append(none)
  for (const model of codexModels) {
    const option = document.createElement('option')
    option.value = model.id
    option.textContent = `${model.displayName || model.id}${model.isDefault ? ' · padrão' : ''}`
    select.append(option)
  }
  if ([...select.querySelectorAll('option')].some(option => option.value === saved)) {
    select.value = saved
  }
}

// Reviewers (0–2, optional) come from the same combined Claude/OmniRoute
// catalog as the main selector — never from the Codex list, which belongs to
// the debate, not to review. An empty value is the deliberate "no review".
const MAX_PARTICIPANTS = 4

function participantSlots() {
  const container = elements.participantList
  if (!container) return []
  return [...container.querySelectorAll('.participant-row')].map(row => ({
    row,
    model: row.querySelector('.participant-model-select'),
    effort: row.querySelector('.participant-effort-select'),
    role: row.querySelector('.participant-role-select'),
    remove: row.querySelector('.participant-remove-button'),
  })).filter(slot => slot.model && slot.effort && slot.role)
}

function renderParticipantModels(select) {
  const saved = select.value
  select.replaceChildren()
  const none = document.createElement('option')
  none.value = ''
  none.textContent = 'Nenhum'
  select.append(none)
  select.append(buildModelOptgroups())
  if ([...select.querySelectorAll('option')].some(option => option.value === saved)) {
    select.value = saved
  }
}

function renderReviewerOptions() {
  for (const slot of participantSlots()) {
    renderParticipantModels(slot.model)
  }
  restoreSeatChoices()
  syncParticipantEfforts()
}

function createParticipantRow(initialData = {}) {
  const currentCount = elements.participantList?.children.length ?? 0
  if (currentCount >= MAX_PARTICIPANTS) return null

  const row = document.createElement('div')
  row.className = 'participant-row'

  const modelLabel = document.createElement('label')
  modelLabel.className = 'composer-field composer-reviewer'
  const modelSpan = document.createElement('span')
  modelSpan.textContent = 'Modelo'
  const modelSelect = document.createElement('select')
  modelSelect.className = 'participant-model-select'
  modelLabel.append(modelSpan, modelSelect)

  const effortLabel = document.createElement('label')
  effortLabel.className = 'composer-field composer-effort'
  const effortSpan = document.createElement('span')
  effortSpan.textContent = 'Esforço'
  const effortSelect = document.createElement('select')
  effortSelect.className = 'participant-effort-select'
  effortLabel.append(effortSpan, effortSelect)

  const roleLabel = document.createElement('label')
  roleLabel.className = 'composer-field composer-role'
  const roleSpan = document.createElement('span')
  roleSpan.textContent = 'Papel'
  const roleSelect = document.createElement('select')
  roleSelect.className = 'participant-role-select'
  const repoOption = document.createElement('option')
  repoOption.value = 'repo'
  repoOption.textContent = 'Lê o código'
  const opinionOption = document.createElement('option')
  opinionOption.value = 'opinion'
  opinionOption.textContent = 'Opina'
  roleSelect.append(repoOption, opinionOption)
  roleSelect.value = initialData.access || (currentCount === 0 ? 'repo' : 'opinion')
  roleLabel.append(roleSpan, roleSelect)

  const removeBtn = document.createElement('button')
  removeBtn.type = 'button'
  removeBtn.className = 'participant-remove-button'
  removeBtn.title = 'Remover participante'
  removeBtn.setAttribute('aria-label', 'Remover participante')
  removeBtn.innerHTML = '<span aria-hidden="true">✕</span>'

  row.append(modelLabel, effortLabel, roleLabel, removeBtn)

  renderParticipantModels(modelSelect)
  if (initialData.model && [...modelSelect.querySelectorAll('option')].some(o => o.value === initialData.model)) {
    modelSelect.value = initialData.model
  }

  const identity = reviewerIdentity(modelSelect.value)
  renderEffortOptions(effortSelect, identity.modelId, modelSelect.value ? supportedEfforts(identity) : [])
  if (initialData.effort && [...effortSelect.querySelectorAll('option')].some(o => o.value === initialData.effort)) {
    effortSelect.value = initialData.effort
  }

  modelSelect.addEventListener('change', () => {
    const ident = reviewerIdentity(modelSelect.value)
    renderEffortOptions(effortSelect, ident.modelId, modelSelect.value ? supportedEfforts(ident) : [])
    saveParticipantsState()
  })

  effortSelect.addEventListener('change', () => {
    if (modelSelect.value) {
      rememberEffort(effortSelect, reviewerIdentity(modelSelect.value).modelId)
    }
    saveParticipantsState()
  })

  roleSelect.addEventListener('change', () => {
    saveParticipantsState()
  })

  removeBtn.addEventListener('click', () => {
    row.remove()
    saveParticipantsState()
    syncModeControls()
  })

  elements.participantList.append(row)
  syncModeControls()
  return { row, model: modelSelect, effort: effortSelect, role: roleSelect, remove: removeBtn }
}

function addParticipant(initialData = {}) {
  const slot = createParticipantRow(initialData)
  saveParticipantsState()
  return slot
}

function saveParticipantsState() {
  const slots = participantSlots()
  const data = slots.map(slot => ({
    model: slot.model.value,
    effort: slot.effort.value,
    access: slot.role.value,
  }))
  localStorage.setItem('claudebr:participants', JSON.stringify(data))
}

function restoreSeatChoices() {
  const savedParticipantsJson = localStorage.getItem('claudebr:participants')
  if (savedParticipantsJson && elements.participantList && elements.participantList.children.length === 0) {
    try {
      const list = JSON.parse(savedParticipantsJson)
      if (Array.isArray(list)) {
        for (const item of list.slice(0, MAX_PARTICIPANTS)) {
          createParticipantRow(item)
        }
      }
    } catch {}
  }
  const apply = (select, key) => {
    if (select.value) return
    const saved = localStorage.getItem(key)
    if (!saved) return
    if ([...select.querySelectorAll('option')].some(option => option.value === saved)) {
      select.value = saved
    }
  }
  apply(elements.implementationReviewer, IMPLEMENTATION_REVIEWER_KEY)
}

function reviewerIdentity(raw) {
  const index = raw.indexOf(IDENTITY_SEPARATOR)
  if (index < 0) return { providerId: raw, modelId: '' }
  return { providerId: raw.slice(0, index), modelId: raw.slice(index + 1) }
}

// O rótulo é "Modelo reportado": o identificador cru é o que deixa perceber que
// um proxy encaminhou a solicitação para outro backend, e é o mesmo valor que a
// detecção de roteamento compara. Só o `title` é novo, porque o truncamento
// passou a esconder o fim do identificador.
function setActiveModel(value) {
  const label = value || '—'
  elements.activeModel.textContent = label
  elements.activeModel.title = label
}

// O prefixo de um caminho é igual em todos os projetos do usuário; o que
// identifica está no fim. O caminho completo permanece no `title`.
function shortenPath(path) {
  const value = String(path ?? '')
  const separator = value.includes('\\') ? '\\' : '/'
  const parts = value.split(/[\\/]/).filter(Boolean)
  return parts.length > 2 ? `…${separator}${parts.slice(-2).join(separator)}` : value
}

function setWorkingDirectory(cwd) {
  const value = String(cwd ?? '')
  elements.cwd.textContent = shortenPath(value)
  elements.cwd.title = value
}

// Deliberately does not touch "Execução ativa": until a turn actually runs, a
// selection is only a plan, and with two providers that difference is billing.
const EFFORT_LABELS = {
  low: 'Baixo',
  medium: 'Médio',
  high: 'Alto',
  xhigh: 'Muito alto',
  max: 'Máximo',
  ultra: 'Ultra',
}

/**
 * Effort belongs to the model, not to the turn: the levels differ per model
 * and a level one model never declared means nothing to another. Each pick is
 * remembered under its own model id so switching back restores what was chosen
 * there, instead of carrying over a level from a different model.
 */
const effortKey = modelId => `claudebr:effort:${modelId || '(padrão)'}`

const IMPLEMENTATION_REVIEWER_KEY = 'claudebr:implementation-reviewer'

function rememberSeatChoice(key, value) {
  if (value) localStorage.setItem(key, value)
  else localStorage.removeItem(key)
}

function rememberEffort(select, modelId) {
  localStorage.setItem(effortKey(modelId), select.value)
}

/**
 * Only the levels the model itself declared. A model that declares none — a
 * locally registered OmniRoute route, which has no catalog to declare anything
 * — gets an empty, disabled control saying so, rather than a list of levels its
 * route may silently ignore.
 */
function renderEffortOptions(select, modelId, supported) {
  select.replaceChildren()
  if (!supported.length) {
    const none = document.createElement('option')
    none.value = ''
    none.textContent = 'Não configurável'
    select.append(none)
    select.disabled = true
    return
  }
  select.disabled = false
  for (const level of supported) {
    const option = document.createElement('option')
    option.value = level
    option.textContent = EFFORT_LABELS[level] || level
    select.append(option)
  }
  // Medium is the deliberate default: the most reliable level, and never the
  // SDK's `high`, which is what an omission used to resolve to.
  const saved = localStorage.getItem(effortKey(modelId)) || ''
  const preferred = [saved, 'medium', supported[0]].find(level => supported.includes(level))
  select.value = preferred
}

// A Codex pick declares its levels in the Codex catalogue, not the Claude one.
function supportedEfforts(identity) {
  if (identity.providerId === 'codex') {
    return codexModels.find(entry => entry.id === identity.modelId)?.supportedEfforts ?? []
  }
  return (
    providerCatalog.groups
      ?.find(group => group.providerId === identity.providerId)
      ?.options?.find(entry => entry.modelId === identity.modelId)?.supportedEfforts ?? []
  )
}

function syncSelectedEffort() {
  const identity = selectedIdentity()
  renderEffortOptions(elements.effort, identity.modelId, supportedEfforts(identity))
}

function syncParticipantEfforts() {
  for (const slot of participantSlots()) {
    if (!slot.model.value) {
      renderEffortOptions(slot.effort, '', [])
      continue
    }
    const identity = reviewerIdentity(slot.model.value)
    renderEffortOptions(slot.effort, identity.modelId, supportedEfforts(identity))
  }
  syncParticipantEffortState()
}

/**
 * A level is only pickable when its own slot is: the effort control follows the
 * model control it belongs to, and stays disabled while a turn is running.
 */
function syncParticipantEffortState() {
  for (const slot of participantSlots()) {
    if (slot.model.disabled) slot.effort.disabled = true
  }
}



function syncSelectedModel() {
  const identity = selectedIdentity()
  const label = identity.modelId
    ? providerCatalog.groups
        ?.find(group => group.providerId === identity.providerId)
        ?.options?.find(option => option.modelId === identity.modelId)?.label || identity.modelId
    : 'Padrão do settings.json'
  const providerLabel = providerLabelOf(identity.providerId)
  elements.nextTurn.textContent = `${providerLabel} / ${label}`
  elements.nextTurn.title = elements.nextTurn.textContent
  elements.billingHint.textContent = `Cobrança: ${providerLabel}`
  elements.billingHint.classList.toggle('billing-gateway', identity.providerId === 'implementer')
  syncSelectedEffort()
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

let modalReturnFocus

// O botão de fechar é desabilitado enquanto a instalação do Impeccable roda;
// qualquer caminho de fechamento precisa respeitar essa trava, inclusive Esc.
function modalCanClose() {
  const close = elements.modal.querySelector('.modal-close')
  return !close || !close.disabled
}

function openModal(labelId) {
  if (mobileLayout.matches) setSidebarOpen(false, false)
  modalReturnFocus = document.activeElement
  elements.backdrop.classList.remove('hidden')
  elements.modal.setAttribute('aria-labelledby', labelId)
  // `inert` no restante da aplicação prende o foco no diálogo sem precisar de
  // um ciclo manual de Tab, e cobre o painel do mapa aberto atrás dele.
  elements.shell.inert = true
  focusLater(elements.modal.querySelector('.modal-close'))
}

function closeModal() {
  elements.backdrop.classList.add('hidden')
  elements.modal.replaceChildren()
  elements.modal.removeAttribute('aria-labelledby')
  elements.shell.inert = false
  focusLater(modalReturnFocus)
  modalReturnFocus = undefined
}

function resetConversation() {
  hideTyping()
  elements.conversation.replaceChildren()
  elements.welcome = null
  translationWarningNode = undefined
  usageCard = undefined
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
    else if (event.type === 'user') {
      addUserMessage(event.text, event.attachments ?? event.images, undefined, event.instructions ?? [])
    }
    else if (event.type === 'codex_message') addCodexMessage(event.html, event.round, event.model)
    else if (event.type === 'codex_reasoning') updateCodexReasoning(event, true)
    else if (event.type === 'codex_activity') addCodexActivity(event)
    else if (event.type === 'consensus') addConsensusStatus(event)
    else if (event.type === 'review') addReviewStatus(event)
    else if (event.type === 'implementation_review') addImplementationReview(event)
    else if (event.type === 'consensus_plan' || event.type === 'consensus_draft') addPlanArtifact(event)
    else if (event.type === 'provider_transfer') addSystemNotice(event.text)
    else if (event.type === 'round_limit') addSystemNotice(event.text, 'limit')
    else if (event.type === 'provider_transfer_failed') {
      addSystemNotice(`Transferência não concluída: ${event.message}`, 'failure')
    }
    else if (event.type === 'provider_failure') addProviderFailure(event)
    else if (event.type === 'usage') addUsage(event)
  }
  if (!history.length) {
    const note = document.createElement('div')
    note.className = 'session-empty'
    note.textContent = 'Esta sessão ainda não possui mensagens visíveis.'
    elements.conversation.append(note)
  }
}

async function resumeSession(sessionId, conversationId) {
  const response = await fetch('/api/sessions/resume', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ conversationId: conversationId ?? sessionId, sessionId }),
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Não foi possível retomar a sessão.')
  renderHistory(body.history)
  currentSessionId = body.session?.sessionId ?? sessionId
  currentConversationId = body.conversationId ?? null
  activeProviderId = body.activeProviderId ?? null
  if (body.activeProviderId) {
    setActiveModel(`${providerLabelOf(body.activeProviderId)} / ${body.activeModelId ?? 'padrão'}`)
  }
  elements.activeSession.textContent = sessionTitle(body.session)
  elements.activeSession.title = sessionTitle(body.session)
  elements.status.textContent = 'Conversa retomada · envie uma mensagem para continuar'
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

async function refreshProviderCatalog() {
  const response = await fetch('/api/providers/models')
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Não foi possível ler o catálogo.')
  providerCatalog = body
  renderModels()
  renderReviewerOptions()
  const gateway = providerCatalog.groups?.find(group => group.providerId === 'implementer')
  elements.providerModelsStatus.textContent = gateway?.ready
    ? `${gateway.options?.length ?? 0} modelo(s) disponíveis`
    : `Indisponível: ${gateway?.issue ?? 'sem configuração'}`
  return providerCatalog
}

const { showProviderModelManager } = createProviderModelManager({
  elements,
  escapeHtml,
  openModal,
  closeModal,
  refreshProviderCatalog,
  setProviderCatalog: catalog => { providerCatalog = catalog },
  renderModels,
})

/**
 * Deleting is not undoable, so the button asks once before doing it — inline,
 * because a modal dialog inside the session list would trap focus twice over.
 * The second click within the confirmation window is the one that deletes.
 */
function deleteSessionButton(session, title) {
  const remove = document.createElement('button')
  remove.className = 'session-delete'
  remove.type = 'button'
  remove.textContent = 'Apagar'
  remove.title = `Apagar “${title}” definitivamente`
  remove.setAttribute('aria-label', `Apagar a conversa ${title}`)
  let confirming = false
  remove.addEventListener('click', async () => {
    if (!confirming) {
      confirming = true
      remove.classList.add('confirming')
      remove.textContent = 'Confirmar?'
      setTimeout(() => {
        confirming = false
        remove.classList.remove('confirming')
        remove.textContent = 'Apagar'
      }, 4000)
      return
    }
    remove.disabled = true
    try {
      const result = await fetch('/api/sessions/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId: session.conversationId }),
      })
      const payload = await result.json()
      if (!result.ok) throw new Error(payload.error || 'Não foi possível apagar a conversa.')
      // The open conversation was just removed from the server, so the page
      // must stop pointing at it before the list is redrawn.
      if (session.conversationId === currentConversationId) currentConversationId = null
      await loadSessions()
    } catch (error) {
      remove.disabled = false
      addError(error.message)
    }
  })
  return remove
}

async function showSessions() {
  elements.modal.innerHTML = `
    <div class="session-modal-heading">
      <div>
        <h2 id="sessions-modal-title">Continuar uma sessão</h2>
        <p class="modal-subtitle">Histórico deste projeto, incluindo sessões do Claude Code.</p>
      </div>
      <button class="modal-close" type="button" aria-label="Fechar">×</button>
    </div>
    <button class="new-session-button" type="button">＋ Iniciar nova conversa</button>
    <div class="session-list" aria-live="polite"><p class="session-loading">Carregando sessões…</p></div>`
  openModal('sessions-modal-title')
  elements.modal.querySelector('.modal-close').addEventListener('click', closeModal)
  elements.modal.querySelector('.new-session-button').addEventListener('click', async () => {
    try {
      await startNewSession()
    } catch (error) {
      addError(error.message)
      closeModal()
    }
  })

  await loadSessions()
}

/** Split out so deleting can redraw the list without rebuilding the dialog. */
async function loadSessions() {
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
      const row = document.createElement('div')
      row.className = 'session-row'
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
          await resumeSession(session.sessionId, session.conversationId)
        } catch (error) {
          addError(error.message)
          closeModal()
        }
      })
      row.append(button)
      // Only a conversation this server owns can be deleted; a transcript read
      // off disk has no record to remove.
      if (session.conversationId) row.append(deleteSessionButton(session, title))
      list.append(row)
    }
  } catch (error) {
    const list = elements.modal.querySelector('.session-list')
    if (list) {
      list.innerHTML = `<p class="session-loading error-text">${escapeHtml(error.message)}</p>`
    }
  }
}

const {
  expireActiveInteractions,
  showCodexElicitation,
  showDraftChoice,
  showImplementerChoice,
  showPermission,
  showQuestions,
  showReviewDecision,
} = createInteractionController({
  elements,
  hideTyping,
  removeWelcome,
  scrollToBottom,
  showTyping,
  createDiffPreview,
  escapeHtml,
  addError,
})

function handleEvent(event) {
  if (event.type === 'metadata') {
    setActiveModel(event.model)
    if (event.permissionMode) syncPermissionMode(event.permissionMode)
    setWorkingDirectory(event.cwd)
    commands = event.commands ?? []
    models = event.models ?? models
    elements.commandCount.textContent = String(commands.length)
    renderCommands(elements.commandSearch.value)
    renderModels()
    renderReviewerOptions()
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
  else if (event.type === 'usage') addUsage(event)
  else if (event.type === 'consensus') {
    addConsensusStatus(event)
    if (event.phase === 'codex') updateAgentActivity('codex', `Analisando · rodada ${event.round}`)
    if (event.phase === 'claude') updateAgentActivity('claude', `Revendo posição · rodada ${event.round}`)
    if (event.phase === 'reached') {
      updateAgentActivity('claude', 'Consenso alcançado')
      updateAgentActivity('codex', 'Consenso alcançado')
    }
    if (event.phase === 'implementing') {
      // The Codex implements on its own runtime, not a leg: only the Claude
      // executors move the active selector.
      if (event.runtime !== 'codex' && event.providerId) {
        const target = modelValue(event.providerId, event.modelId)
        if ([...elements.model.options].some(option => option.value === target)) {
          elements.model.value = target
          syncSelectedModel()
        }
      }
      if (elements.mode) {
        elements.mode.value = 'chat'
        localStorage.setItem('claudebr:mode', 'chat')
        localStorage.setItem('claudebr:consensus', 'off')
        syncModeControls()
      }
      updateAgentActivity('claude', `Implementando com ${event.modelLabel || event.providerLabel || 'Codex'}`)
      updateAgentActivity('codex', event.runtime === 'codex' ? 'Implementando' : 'Consenso concluído')
    }
  }
  else if (event.type === 'review') addReviewStatus(event)
  else if (event.type === 'implementation_review') addImplementationReview(event)
  else if (event.type === 'consensus_plan' || event.type === 'consensus_draft') addPlanArtifact(event)
  else if (event.type === 'compaction') updateCompaction(event)
  else if (event.type === 'translation_warning') showTranslationWarning(event)
  else if (event.type === 'interaction' && event.kind === 'permission') showPermission(event)
  else if (event.type === 'interaction' && event.kind === 'question') showQuestions(event)
  else if (event.type === 'interaction' && event.kind === 'codex_elicitation') showCodexElicitation(event)
  else if (event.type === 'interaction' && event.kind === 'implementer_choice') showImplementerChoice(event)
  else if (event.type === 'interaction' && event.kind === 'review_decision') showReviewDecision(event)
  else if (event.type === 'interaction' && event.kind === 'draft_choice') showDraftChoice(event)
  else if (event.type === 'status') elements.status.textContent = event.text
  else if (event.type === 'permission_mode') syncPermissionMode(event.permissionMode)
  else if (event.type === 'error') {
    if (compactionInProgress) updateCompaction({ phase: 'failed', error: event.message })
    addError(event.message)
  }
  else if (event.type === 'provider_transfer_pending') {
    elements.status.textContent =
      `Transferindo para ${event.to?.providerLabel ?? 'outro provedor'}…`
  }
  else if (event.type === 'provider_transfer') addSystemNotice(event.text)
  else if (event.type === 'round_limit') addSystemNotice(event.text, 'limit')
  else if (event.type === 'provider_transfer_failed') {
    addSystemNotice(`Transferência não concluída: ${event.message}`, 'failure')
  }
  else if (event.type === 'provider_failure') addProviderFailure(event)
  else if (event.type === 'context_ledger') updateContextLedger(event)
  else if (event.type === 'task_cost') {
    receivedTaskCost = true
    renderTaskCost(event)
  }
  else if (event.type === 'done') {
    if (!receivedTaskCost) {
      showTaskCostUnavailable()
    }
    if (event.conversationId) currentConversationId = event.conversationId
    if (event.providerId) {
      activeProviderId = event.providerId
      setActiveModel(`${providerLabelOf(event.providerId)} / ${event.modelId ?? 'padrão'}`)
    }
    if (!event.sessionId) return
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
  const sentInstructions = promptLibrary.selected()
  attachments = []
  renderAttachments()
  elements.prompt.value = ''
  elements.prompt.style.height = 'auto'
  const row = addUserMessage(
    prompt,
    sentAttachments,
    'Enviando ao turno ativo…',
    sentInstructions.map(instruction => instruction.title),
  )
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
        instructions: sentInstructions,
        attachments: payloadAttachments,
      }),
    })
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Não foi possível enviar ao turno ativo.')
    // Cleared only once the server accepted the turn: a network failure must
    // not silently drop the cards the user picked.
    promptLibrary.clear()
    if (body.translationWarning) showTranslationWarning({ message: body.translationWarning })
    row.querySelector('.delivery-label').textContent = 'Enviada ao turno ativo'
    elements.status.textContent = 'Mensagem incorporada · Claude continua trabalhando…'
  } catch (error) {
    row.classList.add('delivery-failed')
    row.querySelector('.delivery-label').textContent = 'Falha no envio'
    addError(error.message)
  }
}

let receivedTaskCost = false

async function sendPrompt(text) {
  if (busy) {
    await steerPrompt(text)
    return
  }
  const sentAttachments = attachments
  if (!text.trim() && !sentAttachments.length) return
  const prompt = text.trim()
  const sentInstructions = promptLibrary.selected()
  const sentSkills = promptLibrary.selectedSkillIds ? promptLibrary.selectedSkillIds() : []
  const isCompaction = /^\/compact(?:\s|$)/i.test(prompt)
  attachments = []
  renderAttachments()
  elements.prompt.value = ''
  elements.prompt.style.height = 'auto'
  addUserMessage(prompt, sentAttachments, undefined, sentInstructions.map(instruction => instruction.title))
  setBusy(true)
  receivedTaskCost = false
  if (elements.taskCostBanner) elements.taskCostBanner.classList.add('hidden')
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
        instructions: sentInstructions,
        skills: sentSkills,
        providerId: selectedIdentity().providerId,
        modelId: selectedIdentity().modelId,
        permissionMode: elements.permissionMode.value,
        mode: elements.mode.value,
        consensus: elements.mode.value !== 'chat',
        // Consent for the whole turn: the plan's PROVA line runs in a shell, so
        // it never happens unless this was chosen here.
        groundPlanProof: elements.groundProof.value === 'on',
        // Empty means "no pick": each stage keeps the level its policy chose,
        // and a round without a policy falls to medium instead of the SDK's
        // `high`. A pick here overrides every stage of the turn.
        // One field per vocabulary: the Codex declares levels the Claude SDK
        // has no name for, so a single field would silently drop them.
        effort: elements.effort.value,

        implementationReviewer: elements.implementationReviewer.value,
        participants: participantSlots()
          .map(slot =>
            slot.model.value
              ? {
                  ...reviewerIdentity(slot.model.value),
                  ...(slot.effort.value ? { effort: slot.effort.value } : {}),
                  access: slot.role.value || 'opinion',
                }
              : null,
          )
          .filter(Boolean),
        attachments: payloadAttachments,
      }),
    })
    if (!response.ok) {
      const body = await response.json()
      throw new Error(body.error ?? 'Não foi possível conversar com o Claude.')
    }
    // Cleared only once the server accepted the turn: a network failure must
    // not silently drop the cards the user picked.
    promptLibrary.clear()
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
elements.mode.addEventListener('change', () => {
  localStorage.setItem('claudebr:mode', elements.mode.value)
  localStorage.setItem('claudebr:consensus', elements.mode.value === 'chat' ? 'off' : 'on')
  syncModeControls()
})

elements.effort.addEventListener('change', () => rememberEffort(elements.effort, selectedIdentity().modelId))
if (elements.addParticipantButton) {
  elements.addParticipantButton.addEventListener('click', () => {
    addParticipant()
  })
}
elements.implementationReviewer.addEventListener('change', () => {
  rememberSeatChoice(IMPLEMENTATION_REVIEWER_KEY, elements.implementationReviewer.value)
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
elements.providerModels.addEventListener('click', showProviderModelManager)
elements.graphButton.addEventListener('click', () => {
  if (codeGraph.isOpen()) closeGraphPanel()
  else setGraphPanelOpen(true)
})
elements.graphClose.addEventListener('click', closeGraphPanel)
elements.menu.addEventListener('click', () => {
  setSidebarOpen(!elements.sidebar.classList.contains('open'))
})
elements.scrim.addEventListener('click', () => {
  if (codeGraph.isOpen()) closeGraphPanel()
  else setSidebarOpen(false)
})
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  if (promptLibrary.isOpen()) {
    promptLibrary.close()
    return
  }
  if (!elements.backdrop.classList.contains('hidden')) {
    if (modalCanClose()) closeModal()
    return
  }
  if (codeGraph.isOpen()) {
    closeGraphPanel()
    return
  }
  if (elements.sidebar.classList.contains('open')) setSidebarOpen(false)
})
// Ao voltar para o desktop a sidebar deixa de ser drawer: o estado precisa ser
// normalizado, senão `inert` e scrim ficam presos ao layout anterior.
mobileLayout.addEventListener('change', () => {
  if (!mobileLayout.matches) elements.sidebar.classList.remove('open')
  syncDrawers()
})
const state = await fetch('/api/state').then(response => response.json())
providerCatalog = state.providerCatalog ?? { groups: [] }
currentConversationId = state.conversationId ?? null
activeProviderId = state.activeProviderId ?? null
setActiveModel(
  state.activeProviderId
    ? `${providerLabelOf(state.activeProviderId)} / ${state.activeModelId ?? 'padrão'}`
    : state.activeModel,
)
setWorkingDirectory(state.cwd)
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
renderReviewerOptions()
void refreshProviderCatalog().catch(error => {
  elements.providerModelsStatus.textContent = 'Não foi possível atualizar os modelos'
  elements.providerModelsStatus.title = error.message
})
syncGraphControl()
syncDrawers()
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
