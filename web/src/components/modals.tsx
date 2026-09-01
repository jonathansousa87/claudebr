import { useEffect, useRef, useState } from 'react'
import { postJson, readNdjson } from '@/lib/api'
import type { ProviderCatalog, CodexModel } from '@/lib/models'
import { EmptyState } from '@/components/product/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'

const MODAL_BUTTON =
  'rounded-xs border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink-primary transition-colors hover:border-line-strong hover:bg-surface-elevated disabled:cursor-not-allowed disabled:opacity-50'
const MODAL_PRIMARY =
  `${MODAL_BUTTON} border-action bg-action text-white hover:border-action-hover hover:bg-action-hover`
const MODAL_INPUT =
  'min-w-0 rounded-xs border border-line bg-canvas px-2 py-1.5 text-xs text-ink-primary outline-none focus:border-action focus:ring-1 focus:ring-action'
const MODAL_FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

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
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  const closeLockedRef = useRef(closeLocked)

  onCloseRef.current = onClose
  closeLockedRef.current = closeLocked

  useEffect(() => {
    const section = sectionRef.current
    if (!section) return

    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusable = () => Array.from(section.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE))
    const initialFocus = section.querySelector<HTMLElement>('.modal-close') ?? focusable()[0]
    initialFocus?.focus()

    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !closeLockedRef.current) onCloseRef.current()
    }
    const onTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const controls = focusable()
      if (!controls.length) {
        event.preventDefault()
        return
      }
      const first = controls[0]
      const last = controls[controls.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }

    document.addEventListener('keydown', onEscape)
    section.addEventListener('keydown', onTab)
    return () => {
      document.removeEventListener('keydown', onEscape)
      section.removeEventListener('keydown', onTab)
      if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus()
    }
  }, [])

  return (
    <div
      className="modal-backdrop fixed inset-0 z-[20] grid place-items-center bg-[rgba(4,5,8,0.75)] p-5 backdrop-blur"
      id="modal-backdrop"
      ref={backdropRef}
      onClick={event => {
        if (event.target === backdropRef.current && !closeLocked) onClose()
      }}
    >
      <section className="modal max-h-[min(720px,90vh)] w-[calc(100vw-2rem)] max-w-[760px] overflow-y-auto rounded-md border border-line-strong bg-surface-subtle p-5 shadow-panel" role="dialog" aria-modal="true" aria-labelledby={labelledBy} ref={sectionRef}>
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
    <div className="session-modal-heading mb-3 flex justify-between">
      <div>
        <h2 className="m-0 mb-1 text-lg font-semibold" id={id}>{title}</h2>
        <p className="m-0 mt-1 text-[13px] text-ink-secondary">{subtitle}</p>
      </div>
      <button className="modal-close grid size-11 place-items-center rounded-xs border-0 bg-transparent p-0 text-xl text-ink-muted hover:bg-surface hover:text-ink-primary disabled:opacity-50" type="button" aria-label="Fechar" onClick={onClose} disabled={closeLocked}>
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
  origin?: string
  legacy?: boolean
}

type SessionGroups = {
  current: SessionRow[]
  orphans: SessionRow[]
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
  const [sessions, setSessions] = useState<SessionGroups | null>(null)
  const [activeSessionId, setActiveSessionId] = useState<string>('')
  const [error, setError] = useState('')
  const [resuming, setResuming] = useState<string | null>(null)
  const [importing, setImporting] = useState<string | null>(null)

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

  async function importSession(session: SessionRow) {
    if (!window.confirm(`Importar “${sessionTitle(session)}” para este projeto?`)) return
    setImporting(session.sessionId)
    try {
      const response = await fetch('/api/sessions/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          conversationId: session.conversationId ?? session.sessionId,
          sessionId: session.sessionId,
          confirmation: 'import-session-to-project',
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Não foi possível importar a sessão.')
      onStatus('Sessão importada para este projeto.')
      await load()
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setImporting(null)
    }
  }

  const hasSessions = Boolean(sessions && (sessions.current.length || sessions.orphans.length))

  return (
    <Modal labelledBy="sessions-modal-title" onClose={onClose}>
      <ModalHeading
        id="sessions-modal-title"
        title="Continuar uma sessão"
        subtitle="Histórico deste projeto, incluindo sessões do Claude Code."
        onClose={onClose}
      />
      <button className={`${MODAL_BUTTON} mb-3 w-full border-dashed border-action text-left text-action hover:border-action-hover hover:bg-action-soft`} type="button" onClick={() => startNew()}>
        ＋ Iniciar nova conversa
      </button>
      <div className="grid gap-1.5" aria-live="polite">
        {error && <p className="text-sm text-danger">{error}</p>}
        {!error && !sessions && (
          <div className="grid gap-2" role="status" aria-label="Carregando sessões">
            {[0, 1, 2].map(index => (
              <Skeleton className="h-14 rounded-xs" key={index} />
            ))}
          </div>
        )}
        {sessions && !hasSessions && (
          <EmptyState
            kind="conversation"
            title="Nenhuma sessão encontrada"
            description="Inicie uma nova conversa para que ela apareça neste histórico."
            className="min-h-[148px] border-0 bg-transparent p-2"
          />
        )}
        {sessions && sessions.current.length > 0 && (
          <section className="grid gap-1.5" aria-labelledby="sessions-current-heading">
            <h3 className="mb-0.5 mt-2 text-[10px] font-bold tracking-[0.12em] text-ink-muted" id="sessions-current-heading">Sessões deste projeto</h3>
            {sessions.current.map(session => (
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
          </section>
        )}
        {sessions && sessions.orphans.length > 0 && (
          <section className="grid gap-1.5" aria-labelledby="sessions-orphans-heading">
            <h3 className="mb-0.5 mt-3 text-[10px] font-bold tracking-[0.12em] text-ink-muted" id="sessions-orphans-heading">Sessões de outras origens</h3>
            <p className="m-0 mb-1 text-xs text-ink-muted">Podem ser retomadas sem alterar o projeto, ou importadas após confirmação.</p>
            {sessions.orphans.map(session => (
              <SessionEntry
                key={`${session.sessionId}:${session.conversationId ?? ''}`}
                session={session}
                active={session.sessionId === activeSessionId}
                resuming={resuming === session.sessionId}
                importing={importing === session.sessionId}
                onResume={() => resume(session)}
                onImport={() => importSession(session)}
                onDeleted={() => load()}
                onError={onError}
              />
            ))}
          </section>
        )}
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
  importing,
  onResume,
  onImport,
  onDeleted,
  onError,
}: {
  session: SessionRow
  active: boolean
  resuming: boolean
  importing?: boolean
  onResume: () => void
  onImport?: () => void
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
    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-stretch gap-1.5">
      <button className={`session-entry block min-h-11 min-w-0 flex-1 rounded-xs border bg-surface px-3 py-2.25 text-left text-ink-primary transition-colors hover:border-action hover:bg-surface-elevated ${active ? 'border-action bg-surface-elevated' : 'border-line'}`} disabled={resuming || importing} onClick={onResume}>
        <span className="block overflow-hidden text-xs font-semibold text-ellipsis whitespace-nowrap" title={`Título completo: ${title}`}>{title}</span>
        <span className="mt-1 flex gap-2 text-[10.5px] text-ink-muted">
          <span>{modified}</span>
          {session.gitBranch ? <span>ramo {session.gitBranch}</span> : ''}
          {session.origin ? <span className="truncate" title={`Origem: ${session.origin}`}>Origem: {session.origin}</span> : ''}
          {active ? <span className="font-semibold text-consensus">ativa</span> : ''}
        </span>
      </button>
      {onImport && (
        <button
          className={`${MODAL_BUTTON} min-h-11 shrink-0 px-2.5 text-[11px] text-action hover:border-action-hover hover:text-action-hover`}
          type="button"
          disabled={resuming || importing}
          aria-label={importing ? 'Importando para este projeto' : 'Importar para este projeto'}
          onClick={onImport}
        >
          <span className="max-[520px]:hidden">{importing ? 'Importando…' : 'Importar para este projeto'}</span>
          <span className="hidden max-[520px]:inline">{importing ? 'Importando…' : 'Importar'}</span>
        </button>
      )}
      {/* Só uma conversa que este servidor possui pode ser apagada. */}
      {session.conversationId && session.legacy !== true && (
        <button
          className={`${MODAL_BUTTON} min-h-11 min-w-11 shrink-0 px-2.5 text-[11px] ${confirming ? 'border-danger bg-danger text-white' : 'text-ink-muted hover:border-danger hover:text-danger'}`}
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
        <div className="provider-model-empty mb-3 grid gap-1 rounded-xs border border-warning/30 bg-warning-soft p-2.5 text-xs text-ink-secondary" role="status">
          <strong className="text-warning">Nenhum modelo do OmniRoute está registrado ainda.</strong>
          <span>Adicione um identificador de rota e salve o registro para habilitá-lo.</span>
        </div>
      )}
      <div className="grid gap-1.5">
        {rows.map((row, index) => (
          <div className="grid min-w-0 grid-cols-[minmax(6rem,1fr)_minmax(8rem,2fr)_auto] gap-1.5 max-[640px]:grid-cols-1" key={index}>
            <label className="sr-only" htmlFor={`pm-id-${index}`}>
              Identificador
            </label>
            <input
              id={`pm-id-${index}`}
              className={MODAL_INPUT}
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
              className={MODAL_INPUT}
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
              className={`${MODAL_BUTTON} px-2.5 text-[11px]`}
              aria-label={`Remover ${row.id || 'modelo'}`}
              onClick={() => setRows(current => current.filter((_, itemIndex) => itemIndex !== index))}
            >
              Remover
            </button>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-1.5">
        <button type="button" className={MODAL_BUTTON} onClick={() => setRows(current => [...current, { id: '', label: '' }])}>
          ＋ Adicionar modelo
        </button>
        <button type="button" className={MODAL_BUTTON} onClick={() => reload()}>
          Recarregar catálogo
        </button>
        <button type="button" className={MODAL_PRIMARY} disabled={saving} onClick={() => save()}>
          Salvar registro
        </button>
      </div>
      <p className="mt-3 min-h-4 text-xs text-ink-secondary" role="status">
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
      <div className="mb-3 break-words rounded-xs bg-canvas p-2 font-mono text-[11px] text-ink-muted">{cwd}</div>
      <ul className="mb-4 grid gap-2 pl-5 text-xs text-ink-secondary">
        <li>Instala somente no projeto aberto, nunca globalmente.</li>
        <li>
          Preserva skills e hooks não relacionados; não usa <code>--force</code>.
        </li>
        <li>
          Baixa <code>impeccable@3.5.0</code> do npm e requer acesso à internet.
        </li>
      </ul>
      {(running || log) && (
        <pre className={`impeccable-log max-h-64 overflow-auto whitespace-pre-wrap rounded-xs border border-line bg-canvas p-2 font-mono text-[11px] text-ink-secondary${running || log ? '' : ' hidden'}`} aria-live="polite" ref={logRef}>
          {log}
        </pre>
      )}
      {result && <p className={`impeccable-result mt-3 text-xs ${result.tone === 'success' ? 'text-consensus' : 'text-danger'}`} aria-live="polite">{result.text}</p>}
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          data-impeccable-install
          className={`${MODAL_PRIMARY} primary`}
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
