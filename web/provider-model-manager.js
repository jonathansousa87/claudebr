export function createProviderModelManager({
  elements,
  escapeHtml,
  openModal,
  closeModal,
  refreshProviderCatalog,
  setProviderCatalog,
  renderModels,
}) {
  function providerModelRow(entry) {
    const row = document.createElement('div')
    row.className = 'provider-model-row'
    row.innerHTML = `
      <label class="sr-only" for="pm-id-${entry.id}">Identificador</label>
      <input id="pm-id-${entry.id}" class="provider-model-id" value="${escapeHtml(entry.id)}" placeholder="deepseek/deepseek-v4-flash" />
      <label class="sr-only" for="pm-label-${entry.id}">Rótulo</label>
      <input id="pm-label-${entry.id}" class="provider-model-label" value="${escapeHtml(entry.label)}" placeholder="DeepSeek Flash V4" />
      <button type="button" class="provider-model-remove" aria-label="Remover ${escapeHtml(entry.id)}">Remover</button>`
    row.querySelector('.provider-model-remove').addEventListener('click', () => row.remove())
    return row
  }

  async function showProviderModelManager() {
    elements.modal.innerHTML = `
      <div class="session-modal-heading">
        <div>
          <h2 id="provider-models-title">Modelos do OmniRoute</h2>
          <p class="modal-subtitle">
            Registro local do perfil implementador. Nenhum token é pedido nem guardado aqui.
            O identificador é o da rota no gateway, com as barras que ela tiver.
          </p>
        </div>
        <button class="modal-close" type="button" aria-label="Fechar">×</button>
      </div>
      <div class="provider-model-list"></div>
      <div class="provider-model-actions">
        <button type="button" class="secondary-button" data-add>＋ Adicionar modelo</button>
        <button type="button" class="secondary-button" data-reload>Recarregar catálogo</button>
        <button type="button" class="new-session-button" data-save>Salvar registro</button>
      </div>
      <p class="provider-model-result" role="status"></p>`
    openModal('provider-models-title')
    const list = elements.modal.querySelector('.provider-model-list')
    const result = elements.modal.querySelector('.provider-model-result')
    elements.modal.querySelector('.modal-close').addEventListener('click', closeModal)

    const load = async () => {
      try {
        const catalog = await refreshProviderCatalog()
        const gateway = catalog.groups?.find(group => group.providerId === 'implementer')
        list.replaceChildren()
        for (const option of gateway?.options ?? []) {
          if (option.source !== 'local') continue
          list.append(providerModelRow({ id: option.modelId, label: option.label }))
        }
        if (!list.children.length) list.append(providerModelRow({ id: '', label: '' }))
        result.textContent = gateway?.issue === 'invalid-models-file'
          ? 'O arquivo models.json está inválido. Salvar aqui vai reescrevê-lo.'
          : ''
      } catch (error) {
        result.textContent = error.message
      }
    }
    await load()

    elements.modal.querySelector('[data-add]').addEventListener('click', () => {
      list.append(providerModelRow({ id: '', label: '' }))
    })
    elements.modal.querySelector('[data-reload]').addEventListener('click', load)
    elements.modal.querySelector('[data-save]').addEventListener('click', async event => {
      const button = event.currentTarget
      const models = [...list.querySelectorAll('.provider-model-row')]
        .map(row => ({
          id: row.querySelector('.provider-model-id').value.trim(),
          label: row.querySelector('.provider-model-label').value.trim(),
        }))
        .filter(entry => entry.id || entry.label)
      if (!confirm(`Salvar ${models.length} modelo(s) no registro do OmniRoute?`)) return
      button.disabled = true
      try {
        const response = await fetch('/api/providers/models', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ confirmation: 'save-implementer-models', models }),
        })
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || 'Não foi possível salvar.')
        setProviderCatalog(body.catalog)
        renderModels()
        result.textContent = 'Registro salvo.'
      } catch (error) {
        result.textContent = error.message
      } finally {
        button.disabled = false
      }
    })
  }

  return { showProviderModelManager }
}
