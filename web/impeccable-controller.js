export function createImpeccableController({
  elements,
  isBusy,
  getCwd,
  openModal,
  closeModal,
  escapeHtml,
  readNdjson,
  addError,
}) {
  let state = { installed: false, claude: false, codex: false, running: false }

  function syncControl() {
    const installed = state.installed === true
    elements.impeccable.classList.toggle('installed', installed)
    elements.impeccable.disabled = isBusy() || state.running || installed
    elements.impeccableStatus.textContent = installed
      ? 'Instalado para Claude e Codex'
      : state.running
        ? 'Instalação em andamento…'
        : state.claude || state.codex
          ? 'Concluir instalação'
          : 'Instalar neste projeto'
  }

  async function refreshStatus() {
    const response = await fetch('/api/impeccable')
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Não foi possível verificar o Impeccable.')
    state = body
    syncControl()
    return body
  }

  async function showInstaller() {
    try {
      await refreshStatus()
    } catch (error) {
      addError(error.message)
      return
    }
    if (state.installed) return

    elements.modal.innerHTML = `
      <div class="session-modal-heading">
        <div>
          <h2 id="impeccable-modal-title">Instalar Impeccable</h2>
          <p class="modal-subtitle">Adiciona orientação de design ao Claude Code e ao Codex neste projeto.</p>
        </div>
        <button class="modal-close" type="button" aria-label="Fechar">×</button>
      </div>
      <div class="impeccable-project">${escapeHtml(getCwd())}</div>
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
    openModal('impeccable-modal-title')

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
      state.running = true
      syncControl()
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
            state = { ...event.status, running: false }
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
        state.running = false
        syncControl()
        close.disabled = false
        cancel.classList.add('hidden')
        install.disabled = false
        install.textContent = completed ? 'Concluir' : 'Tentar novamente'
      }
    })
  }

  return { refreshStatus, showInstaller, syncControl }
}
