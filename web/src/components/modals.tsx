import { useEffect, useRef, useState } from 'react'
import { postJson, readNdjson } from '@/lib/api'
import type { ProviderCatalog, CodexModel } from '@/lib/models'

/** Casca do modal — foco preso, fechamento por Esc e clique fora. */
export function Modal({
  labelledBy,
  onClose,
  closeLocked,
  children,
}: {
  labelledBy: string
  onClose: () => void
  closeLocked?: boolean
  children: React.ReactNode
}) {
  const backdropRef = useRef<HTMLDivElement | null>(null)
  const sectionRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !closeLocked) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    sectionRef.current?.querySelector<HTMLElement>('.modal-close')?.focus()
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose, closeLocked])

  return (
    <div
      className="modal-backdrop"
      id="modal-backdrop"
      ref={backdropRef}
      onClick={event => {
        if (event.target === backdropRef.current && !closeLocked) onClose()
      }}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby={labelledBy} ref={sectionRef}>
        {children}
      </section>
    </div>
  )
}

export function ModalHeading({
  id,
  title,
  subtitle,
  onClose,
  closeLocked,
}: {
  id: string
  title: string
  subtitle: string
  onClose: () => void
  closeLocked?: boolean
}) {
  return (
    <div className="session-modal-heading">
      <div>
        <h2 id={id}>{title}</h2>
        <p className="modal-subtitle">{subtitle}</p>
      </div>
      <button className="modal-close" type="button" aria-label="Fechar" onClick={onClose} disabled={closeLocked}>
        ×
      </button>
    </div>
  )
}

type SessionRow = {
  sessionId: string
  conversationId?: string | null
  lastModified: number | string
  gitBranch?: string
  customTitle?: string
  summary?: string
  firstPrompt?: string
}

function sessionTitle(session: SessionRow): string {
  return session.customTitle || session.summary || session.firstPrompt || 'Sessão sem título'
}

export function SessionsModal({
  onClose,
  onError,
  onStatus,
}: {
  onClose: () => void
  onError: (message: string) => void
  onStatus: (text: string) => void
}) {
  const [sessions, setSessions] = useState<SessionRow[] | null>(null)
  const [activeSessionId, setActiveSessionId] = useState<string>('')
  const [error, setError] = useState('')
  const [resuming, setResuming] = useState<string | null>(null)

  async function load() {
    try {
      const response = await fetch('/api/sessions')
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Não foi possível listar as sessões.')
      setSessions(body.sessions)
      setActiveSessionId(body.activeSessionId ?? '')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function startNew() {
    try {
      const response = await fetch('/api/sessions/new', { method: 'POST' })
      if (!response.ok) {
        const body = await response.json()
        throw new Error(body.error || 'Não foi possível iniciar outra sessão.')
      }
      window.location.reload()
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : String(caught))
      onClose()
    }
  }

  async function resume(session: SessionRow) {
    setResuming(session.sessionId)
    onStatus('Carregando e traduzindo o histórico…')
    try {
      const response = await fetch('/api/sessions/resume', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId: session.conversationId ?? session.sessionId, sessionId: session.sessionId }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Não foi possível retomar a sessão.')
      window.dispatchEvent(new CustomEvent('consenso:resume-session', { detail: body }))
      onClose()
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : String(caught))
      onClose()
    }
  }

  return (
    <Modal labelledBy="sessions-modal-title" onClose={onClose}>
      <ModalHeading
        id="sessions-modal-title"
        title="Continuar uma sessão"
        subtitle="Histórico deste projeto, incluindo sessões do Claude Code."
        onClose={onClose}
      />
      <button className="new-session-button" type="button" onClick={() => startNew()}>
        ＋ Iniciar nova conversa
      </button>
      <div className="session-list" aria-live="polite">
        {error && <p className="session-loading error-text">{error}</p>}
        {!error && !sessions && <p className="session-loading">Carregando sessões…</p>}
        {sessions && sessions.length === 0 && (
          <p className="session-loading">Nenhuma sessão encontrada neste projeto.</p>
        )}
        {sessions?.map(session => (
          <SessionEntry
            key={`${session.sessionId}:${session.conversationId ?? ''}`}
            session={session}
            active={session.sessionId === activeSessionId}
            resuming={resuming === session.sessionId}
            onResume={() => resume(session)}
            onDeleted={() => load()}
            onError={onError}
          />
        ))}
      </div>
    </Modal>
  )
}

/**
 * Apagar não é desfazível: o botão pergunta uma vez, inline. O segundo clique
 * dentro da janela de confirmação é o que apaga.
 */
function SessionEntry({
  session,
  active,
  resuming,
  onResume,
  onDeleted,
  onError,
}: {
  session: SessionRow
  active: boolean
  resuming: boolean
  onResume: () => void
  onDeleted: () => void
  onError: (message: string) => void
}) {
  const title = sessionTitle(session)
  const modified = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(session.lastModified),
  )
  const [confirming, setConfirming] = useState(false)
  const [disabled, setDisabled] = useState(false)

  async function remove() {
    setDisabled(true)
    try {
      const result = await fetch('/api/sessions/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId: session.conversationId }),
      })
      const payload = await result.json()
      if (!result.ok) throw new Error(payload.error || 'Não foi possível apagar a conversa.')
      onDeleted()
    } catch (caught) {
      setDisabled(false)
      onError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  return (
    <div className="session-row">
      <button className={`session-entry${active ? ' active' : ''}`} disabled={resuming} onClick={onResume}>
        <span className="session-entry-title">{title}</span>
        <span className="session-entry-meta">
          <span>{modified}</span>
          {session.gitBranch ? <span>ramo {session.gitBranch}</span> : ''}
          {active ? <span className="current-session">ativa</span> : ''}
        </span>
      </button>
      {/* Só uma conversa que este servidor possui pode ser apagada. */}
      {session.conversationId && (
        <button
          className={`session-delete${confirming ? ' confirming' : ''}`}
          type="button"
          disabled={disabled}
          title={`Apagar “${title}” definitivamente`}
          aria-label={`Apagar a conversa ${title}`}
          onClick={() => {
            if (!confirming) {
              setConfirming(true)
              setTimeout(() => setConfirming(false), 4000)
              return
            }
            void remove()
          }}
        >
          {confirming ? 'Confirmar?' : 'Apagar'}
        </button>
      )}
    </div>
  )
}

/** Gerenciador de modelos do OmniRoute — portado de `provider-model-manager.js`. */
export function ProviderModelsModal({
  onClose,
  catalog,
  onCatalogReplaced,
  onModelsChanged,
}: {
  onClose: () => void
  catalog: ProviderCatalog
  onCatalogReplaced: (catalog: ProviderCatalog) => void
  onModelsChanged: () => void
}) {
  const gateway = catalog.groups?.find(group => group.providerId === 'implementer')
  const localOptions = (gateway?.options ?? []).filter(option => option.source === 'local')
  const [rows, setRows] = useState(
    localOptions.length
      ? localOptions.map(option => ({ id: option.modelId, label: option.label }))
      : [{ id: '', label: '' }],
  )
  const [result, setResult] = useState(
    gateway?.issue === 'invalid-models-file'
      ? 'O arquivo models.json está inválido. Salvar aqui vai reescrevê-lo.'
      : '',
  )
  const [saving, setSaving] = useState(false)

  async function reload() {
    try {
      const response = await fetch('/api/providers/models')
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Não foi possível ler o catálogo.')
      onCatalogReplaced(body)
      onModelsChanged()
    } catch (caught) {
      setResult(caught instanceof Error ? caught.message : String(caught))
    }
  }

  async function save() {
    const models = rows
      .map(row => ({ id: row.id.trim(), label: row.label.trim() }))
      .filter(entry => entry.id || entry.label)
    if (!confirm(`Salvar ${models.length} modelo(s) no registro do OmniRoute?`)) return
    setSaving(true)
    try {
      const response = await fetch('/api/providers/models', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'save-implementer-models', models }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Não foi possível salvar.')
      onCatalogReplaced(body.catalog)
      onModelsChanged()
      setResult('Registro salvo.')
    } catch (caught) {
      setResult(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setSaving(false)
    }
  }

  // Nenhum token é pedido nem guardado aqui: identificador e rótulo apenas.
  return (
    <Modal labelledBy="provider-models-title" onClose={onClose}>
      <ModalHeading
        id="provider-models-title"
        title="Modelos do OmniRoute"
        subtitle={
          'Registro local do perfil implementador. Nenhum token é pedido nem guardado aqui. ' +
          'O identificador é o da rota no gateway, com as barras que ela tiver.'
        }
        onClose={onClose}
      />
      {!localOptions.length && (
        <div className="provider-model-empty" role="status">
          <strong>Nenhum modelo do OmniRoute está registrado ainda.</strong>
          <span>Adicione um identificador de rota e salve o registro para habilitá-lo.</span>
        </div>
      )}
      <div className="provider-model-list">
        {rows.map((row, index) => (
          <div className="provider-model-row" key={index}>
            <label className="sr-only" htmlFor={`pm-id-${index}`}>
              Identificador
            </label>
            <input
              id={`pm-id-${index}`}
              className="provider-model-id"
              value={row.id}
              placeholder="deepseek/deepseek-v4-flash"
              onChange={event =>
                setRows(current =>
                  current.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, id: event.target.value } : item,
                  ),
                )
              }
            />
            <label className="sr-only" htmlFor={`pm-label-${index}`}>
              Rótulo
            </label>
            <input
              id={`pm-label-${index}`}
              className="provider-model-label"
              value={row.label}
              placeholder="DeepSeek Flash V4"
              onChange={event =>
                setRows(current =>
                  current.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, label: event.target.value } : item,
                  ),
                )
              }
            />
            <button
              type="button"
              className="provider-model-remove"
              aria-label={`Remover ${row.id || 'modelo'}`}
              onClick={() => setRows(current => current.filter((_, itemIndex) => itemIndex !== index))}
            >
              Remover
            </button>
          </div>
        ))}
      </div>
      <div className="provider-model-actions">
        <button type="button" className="secondary-button" onClick={() => setRows(current => [...current, { id: '', label: '' }])}>
          ＋ Adicionar modelo
        </button>
        <button type="button" className="secondary-button" onClick={() => reload()}>
          Recarregar catálogo
        </button>
        <button type="button" className="new-session-button" disabled={saving} onClick={() => save()}>
          Salvar registro
        </button>
      </div>
      <p className="provider-model-result" role="status">
        {result}
      </p>
    </Modal>
  )
}

/** Instalador do Impeccable — portado de `impeccable-controller.js`. */
export function ImpeccableModal({
  cwd,
  onClose,
  onError,
}: {
  cwd: string
  onClose: () => void
  onError: (message: string) => void
}) {
  const [log, setLog] = useState('')
  const [running, setRunning] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [result, setResult] = useState<{ tone: 'success' | 'failure'; text: string } | null>(null)
  const logRef = useRef<HTMLPreElement | null>(null)

  async function install() {
    if (completed) {
      onClose()
      return
    }
    setRunning(true)
    setLog('Preparando instalação…\n')
    try {
      const response = await postJson('/api/impeccable/install', { confirmation: 'install-impeccable' })
      if (!response.ok) {
        const body = await response.json()
        throw new Error(body.error || 'Não foi possível iniciar a instalação.')
      }
      let buffer = ''
      await readNdjson(response, (event: any) => {
        if (event.type === 'output') {
          buffer = `${buffer}${event.text}`.slice(-50_000)
          setLog(buffer)
          requestAnimationFrame(() => {
            if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
          })
        } else if (event.type === 'completed') {
          setCompleted(true)
          setResult({
            tone: 'success',
            text: 'Instalado. Reinicie Claude e Codex; no Codex, abra /hooks e aprove o hook deste projeto.',
          })
        } else if (event.type === 'failed' || event.type === 'cancelled') {
          setResult({
            tone: 'failure',
            text:
              event.message ||
              (event.type === 'cancelled' ? 'Instalação cancelada.' : 'A instalação falhou.'),
          })
        }
      })
    } catch (caught) {
      setResult({ tone: 'failure', text: caught instanceof Error ? caught.message : String(caught) })
    } finally {
      setRunning(false)
    }
  }

  return (
    // O fechamento é travado enquanto a instalação roda.
    <Modal labelledBy="impeccable-modal-title" onClose={onClose} closeLocked={running}>
      <ModalHeading
        id="impeccable-modal-title"
        title="Instalar Impeccable"
        subtitle="Adiciona orientação de design ao Claude Code e ao Codex neste projeto."
        onClose={onClose}
        closeLocked={running}
      />
      <div className="impeccable-project">{cwd}</div>
      <ul className="impeccable-summary">
        <li>Instala somente no projeto aberto, nunca globalmente.</li>
        <li>
          Preserva skills e hooks não relacionados; não usa <code>--force</code>.
        </li>
        <li>
          Baixa <code>impeccable@3.5.0</code> do npm e requer acesso à internet.
        </li>
      </ul>
      {(running || log) && (
        <pre className={`impeccable-log${running || log ? '' : ' hidden'}`} aria-live="polite" ref={logRef}>
          {log}
        </pre>
      )}
      {result && <p className={`impeccable-result ${result.tone}`} aria-live="polite">{result.text}</p>}
      <div className="impeccable-actions">
        <button
          type="button"
          data-impeccable-install
          className="primary"
          disabled={running}
          onClick={() => install()}
        >
          {completed ? 'Concluir' : running ? 'Instalando…' : 'Instalar para Claude + Codex'}
        </button>
      </div>
    </Modal>
  )
}

// Re-exportado para os testes afirmarem contra a lista real de modelos.
export type { CodexModel }
