import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'

import {
  applyConversationEvent,
  initialConversation,
  markDelivery,
  resetConversation,
  resolveInteraction,
  expireInteractions,
  type ConversationState,
  type InteractionStatus,
  type StreamEvent,
} from '@/state/conversation'
import { readNdjson } from '@/lib/api'
import {
  effortKey,
  EMPTY_CATALOG,
  parseIdentity,
  preferredEffort,
  providerLabelOf,
  selectorOptions,
  supportedEffortsFor,
  type CodexModel,
  type ProviderCatalog,
} from '@/lib/models'
import { shortenPath } from '@/lib/format'
import { useConversationScroll } from '@/hooks/useConversationScroll'
import {
  AssistantCard,
  ActivityCard,
  CodexMessageCard,
  CodexReasoningCard,
  CompactionCard,
  ConsensusStatusCard,
  ErrorCard,
  ImplementationReviewStatusCard,
  NoticeCard,
  PlanCard,
  ReviewCard,
  ReviewStatusCard,
  TranslationWarning,
  UsageCard,
  UserCard,
} from '@/components/cards'
import { Composer, PERMISSION_MODE_LABELS, type Mode, type TurnPayload, type TaskCostState } from '@/components/Composer'
import { InteractionCard, type ReplyOutcome } from '@/components/InteractionCard'
import { PromptLibraryPanel, EMPTY_SELECTION, type LibrarySelection } from '@/components/PromptLibrary'
import { CodeGraphPanel } from '@/components/CodeGraphPanel'
import { CommandsSection, ContextLedger, type LedgerEntry } from '@/components/Sidebar'
import {
  ImpeccableModal,
  ProviderModelsModal,
  SessionsModal,
} from '@/components/modals'

type ModalKind = 'sessions' | 'providerModels' | 'impeccable' | null

const IDENTITY_SEPARATOR = '\u001f'

type Action =
  | StreamEvent
  | { type: '_delivery'; id: number; label: string; failed?: boolean }
  | { type: '_reset' }
  | { type: '_expire-interactions'; message?: string }
  | { type: '_resolve-interaction'; interactionId: string; result: string; status: Exclude<InteractionStatus, 'active'> }

export function App() {
  const [conversation, dispatch] = useReducer((state: ConversationState, action: Action) => {
    switch (action.type) {
      case '_delivery':
        return markDelivery(state, action.id, action.label, action.failed)
      case '_reset':
        return resetConversation()
      case '_expire-interactions':
        return expireInteractions(state, action.message)
      case '_resolve-interaction':
        return resolveInteraction(state, action.interactionId, action.result, action.status)
      default:
        return applyConversationEvent(state, action as StreamEvent)
    }
  }, initialConversation)

  const [sessionLoaded, setSessionLoaded] = useState(false)
  const [status, setStatus] = useState('Pronto para começar')
  const [activeModelLabel, setActiveModelLabel] = useState('Inicializando…')
  const [workingDirectory, setWorkingDirectory] = useState('—')
  const [permissionMode, setPermissionMode] = useState('default')
  const [commands, setCommands] = useState<Array<{ name: string; description?: string; argumentHint?: string }>>([])
  const [models, setModels] = useState<Array<{ value: string; displayName?: string }>>([])
  const [catalog, setCatalog] = useState<ProviderCatalog>(EMPTY_CATALOG)
  const [codexModels, setCodexModels] = useState<CodexModel[]>([])
  const [codexStatus, setCodexStatus] = useState<'checking' | 'available' | 'unavailable'>('checking')
  const [codexError, setCodexError] = useState<string>('')
  const [selectedModelValue, setSelectedModelValue] = useState('')
  const [effort, setEffort] = useState('')
  const [mode, setMode] = useState<Mode>('chat')
  const [groundProof, setGroundProof] = useState<'off' | 'on'>('off')
  const [busy, setBusy] = useState(false)
  const [taskCost, setTaskCost] = useState<TaskCostState>({ kind: 'hidden' })
  const [activeSessionLabel, setActiveSessionLabel] = useState('Nova conversa')
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null)
  const [agentActivity, setAgentActivity] = useState({ claude: 'Aguardando nova tarefa', codex: 'Aguardando consenso' })
  const [modal, setModal] = useState<ModalKind>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [librarySelection, setLibrarySelection] = useState<LibrarySelection>(EMPTY_SELECTION)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [graphOpen, setGraphOpen] = useState(false)
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 820px)').matches)

  const conversationRef = useRef<HTMLDivElement | null>(null)
  const modelSelectRef = useRef<HTMLSelectElement | null>(null)
  const catalogRef = useRef(catalog)
  catalogRef.current = catalog
  const busyRef = useRef(busy)
  busyRef.current = busy
  const compactionInProgress = useRef(false)
  const receivedTaskCost = useRef(false)
  const optimisticRowId = useRef(-1)
  const codexModelsRef = useRef(codexModels)
  codexModelsRef.current = codexModels

  const { following, scrollToBottom } = useConversationScroll(conversationRef)

  const mobileLayout = useMemo(
    () => window.matchMedia('(max-width: 820px)'),
    [],
  )

  // ---------------------------------------------------------------- helpers

  const addError = useCallback((message: string) => {
    dispatch({ type: 'error', message })
  }, [])

  const updateAgentActivity = useCallback((agent: 'claude' | 'codex', text: string) => {
    setAgentActivity(current => ({ ...current, [agent]: text }))
  }, [])

  const nextOptimisticId = useCallback(() => {
    const id = optimisticRowId.current
    optimisticRowId.current -= 1
    return id
  }, [])

  /** Identidade composta do seletor principal. */
  const selectedIdentity = useCallback(() => {
    if (!selectedModelValue) return { providerId: 'primary', modelId: '' }
    return parseIdentity(selectedModelValue)
  }, [selectedModelValue])

  // ------------------------------------------------------------- codex state

  const applyCodexState = useCallback(
    (snapshot: any): 'checking' | 'available' | 'unavailable' => {
      const state: 'checking' | 'available' | 'unavailable' =
        snapshot?.status ?? (snapshot?.available === true ? 'available' : 'unavailable')
      const available = state === 'available'
      setCodexModels(snapshot?.models ?? [])
      setCodexError(snapshot?.error ?? '')
      setCodexStatus(state)
      // Enquanto verifica, o seletor fica desabilitado e a preferência salva
      // só é aplicada quando a descoberta assenta.
      if (state !== 'checking') {
        const savedMode =
          localStorage.getItem('claudebr:mode') ??
          (localStorage.getItem('claudebr:consensus') === 'off' ? 'chat' : 'consensus')
        setMode(available && savedMode !== 'chat' ? (savedMode as Mode) : 'chat')
      }
      return state
    },
    [],
  )

  useEffect(() => {
    if (codexStatus !== 'checking') return
    let cancelled = false
    ;(async () => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 1000))
        if (cancelled) return
        try {
          const snapshot = await fetch('/api/codex').then(response => response.json())
          if (applyCodexState(snapshot) !== 'checking') return
        } catch {
          return
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [codexStatus, applyCodexState])

  const codexAvailable = codexStatus === 'available'
  const defaultCodexModel = codexModels.find(model => model.isDefault)

  // ------------------------------------------------------------ catálogo

  const refreshProviderCatalog = useCallback(async () => {
    const response = await fetch('/api/providers/models')
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Não foi possível ler o catálogo.')
    setCatalog(body)
    return body as ProviderCatalog
  }, [])

  useEffect(() => {
    void refreshProviderCatalog().catch(error => {
      /* O estado da barra lateral mostra a falha; sem erro duplicado na conversa. */
      console.warn(error.message)
    })
  }, [refreshProviderCatalog])

  // Esforço pertence ao modelo: ao trocar de modelo, restaura o nível de lá.
  useEffect(() => {
    const identity = parseIdentity(selectedModelValue)
    if (!identity.modelId) {
      setEffort('')
      return
    }
    const supported = supportedEffortsFor(catalog, codexModels, identity)
    if (!supported.length) {
      setEffort('')
      return
    }
    setEffort(preferredEffort(supported, localStorage.getItem(effortKey(identity.modelId))))
  }, [selectedModelValue, catalog, codexModels])

  const nextTurnLabel = useMemo(() => {
    const identity = selectedIdentity()
    const label = identity.modelId
      ? catalog.groups
          ?.find(group => group.providerId === identity.providerId)
          ?.options?.find(option => option.modelId === identity.modelId)?.label || identity.modelId
      : 'Padrão do settings.json'
    return `${providerLabelOf(catalog, identity.providerId)} / ${label}`
  }, [catalog, selectedIdentity])

  // ---------------------------------------------------------------- eventos

  const handleEvent = useCallback(
    (event: StreamEvent) => {
      switch (event.type) {
        case 'metadata': {
          setActiveModelLabel(event.model || '—')
          if (event.permissionMode) setPermissionMode(event.permissionMode)
          setWorkingDirectory(event.cwd)
          setCommands(event.commands ?? [])
          setModels(event.models ?? [])
          break
        }
        case 'message': {
          dispatch(event)
          updateAgentActivity('claude', 'Resposta recebida')
          break
        }
        case 'activity': {
          dispatch(event)
          updateAgentActivity('claude', `Usando ${event.toolName}`)
          break
        }
        case 'codex_message': {
          dispatch(event)
          updateAgentActivity('codex', `Posição concluída · rodada ${event.round}`)
          break
        }
        case 'codex_reasoning_delta': {
          dispatch(event)
          updateAgentActivity('codex', `Raciocinando · rodada ${event.round}`)
          break
        }
        case 'codex_reasoning_complete': {
          dispatch(event)
          updateAgentActivity('codex', `Raciocínio concluído · rodada ${event.round}`)
          break
        }
        case 'codex_activity': {
          dispatch(event)
          updateAgentActivity('codex', `Usando ${event.name}`)
          break
        }
        case 'codex_warning':
          addError(`Codex: ${event.message}`)
          break
        case 'usage':
          dispatch(event)
          break
        case 'consensus': {
          dispatch(event)
          if (event.phase === 'codex') updateAgentActivity('codex', `Analisando · rodada ${event.round}`)
          if (event.phase === 'claude') updateAgentActivity('claude', `Revendo posição · rodada ${event.round}`)
          if (event.phase === 'reached') {
            updateAgentActivity('claude', 'Consenso alcançado')
            updateAgentActivity('codex', 'Consenso alcançado')
          }
          if (event.phase === 'implementing') {
            // O Codex implementa no próprio runtime, não numa perna: só os
            // executores Claude movem o seletor ativo.
            if (event.runtime !== 'codex' && event.providerId) {
              const target = `${event.providerId}${IDENTITY_SEPARATOR}${event.modelId}`
              const exists = selectorOptions(catalogRef.current, [], []).some(({ options }) =>
                options.some(option => `${option.providerId}${IDENTITY_SEPARATOR}${option.modelId}` === target),
              )
              if (exists) setSelectedModelValue(target)
            }
            setMode('chat')
            localStorage.setItem('claudebr:mode', 'chat')
            localStorage.setItem('claudebr:consensus', 'off')
            updateAgentActivity(
              'claude',
              `Implementando com ${event.modelLabel || event.providerLabel || 'Codex'}`,
            )
            updateAgentActivity('codex', event.runtime === 'codex' ? 'Implementando' : 'Consenso concluído')
          }
          break
        }
        case 'review':
        case 'implementation_review':
        case 'consensus_plan':
        case 'consensus_draft':
        case 'compaction':
        case 'translation_warning':
        case 'context_ledger': {
          if (event.type === 'compaction') {
            if (event.phase === 'started') {
              compactionInProgress.current = true
              setStatus('Compactando o contexto…')
            } else if (event.phase === 'completed') {
              compactionInProgress.current = false
            } else if (event.phase === 'recovered') {
              compactionInProgress.current = false
              setStatus('Contexto renovado · pronto para continuar')
            } else if (event.phase === 'failed') {
              compactionInProgress.current = false
            }
          }
          if (event.type === 'context_ledger') setLedger(event.entries ?? [])
          else dispatch(event)
          break
        }
        case 'interaction':
          setStatus('Aguardando sua decisão…')
          dispatch(event)
          break
        case 'status':
          setStatus(event.text)
          break
        case 'permission_mode':
          setPermissionMode(event.permissionMode)
          break
        case 'error': {
          if (compactionInProgress.current)
            dispatch({ type: 'compaction', phase: 'failed', error: event.message })
          addError(event.message)
          break
        }
        case 'provider_transfer_pending':
          setStatus(`Transferindo para ${event.to?.providerLabel ?? 'outro provedor'}…`)
          break
        case 'task_cost': {
          receivedTaskCost.current = true
          setTaskCost({ kind: 'shown', event })
          break
        }
        case 'done': {
          if (!receivedTaskCost.current) setTaskCost({ kind: 'unavailable' })
          if (event.providerId) {
            setActiveModelLabel(
              `${providerLabelOf(catalogRef.current, event.providerId)} / ${event.modelId ?? 'padrão'}`,
            )
          }
          if (event.sessionId) {
            setActiveSessionLabel(`Sessão ${String(event.sessionId).slice(0, 8)}`)
          }
          if (event.permissionMode) setPermissionMode(event.permissionMode)
          if (compactionInProgress.current) dispatch({ type: 'compaction', phase: 'completed' })
          updateAgentActivity('claude', 'Turno concluído')
          updateAgentActivity('codex', 'Aguardando conseno'.replace('conseno', 'consenso'))
          break
        }
        default:
          dispatch(event)
      }
    },
    [addError, updateAgentActivity],
  )

  // ---------------------------------------------------------------- envio

  const replyToInteraction = useCallback(async (id: string, payload: Record<string, unknown>) => {
    const response = await fetch(`/api/interactions/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!response.ok) throw new Error('A interação não está mais disponível.')
  }, [])

  const handleInteractionReply = useCallback(
    async (item: { id: string }, outcome: ReplyOutcome) => {
      try {
        await replyToInteraction(item.id, outcome.payload)
        dispatch({ type: '_resolve-interaction', interactionId: item.id, result: outcome.success, status: outcome.status })
        setStatus('Claude está trabalhando…')
      } catch (error) {
        addError(error instanceof Error ? error.message : String(error))
        dispatch({
          type: '_resolve-interaction',
          interactionId: item.id,
          result: 'Esta interação não está mais disponível.',
          status: 'expired',
        })
      }
    },
    [replyToInteraction, addError],
  )

  const sendPayload = useCallback(
    async (payload: TurnPayload) => {
      const isCompaction = /^\/compact(?:\s|$)/i.test(payload.prompt)
      receivedTaskCost.current = false
      setTaskCost({ kind: 'hidden' })
      setBusy(true)
      setStatus('Claude está trabalhando…')
      updateAgentActivity('claude', 'Analisando a solicitação')

      // Mensagem do usuário otimista, fora do intervalo de ids do redutor.
      const rowId = nextOptimisticId()
      dispatch({
        type: 'user',
        id: rowId,
        text: payload.prompt,
        attachments: payload.attachmentViews,
        instructions: payload.instructionTitles,
      })

      if (isCompaction) {
        compactionInProgress.current = true
        dispatch({ type: 'compaction', phase: 'started' })
      }

      try {
        const response = await fetch('/api/turn', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            prompt: payload.prompt,
            instructions: payload.instructions,
            skills: payload.skills,
            providerId: payload.providerId,
            modelId: payload.modelId,
            permissionMode: payload.permissionMode,
            mode: payload.mode,
            consensus: payload.consensus,
            groundPlanProof: payload.groundPlanProof,
            effort: payload.effort,
            implementationReviewer: payload.implementationReviewer,
            participants: payload.participants,
            attachments: payload.attachments,
          }),
        })
        if (!response.ok) {
          const body = await response.json()
          throw new Error(body.error ?? 'Não foi possível conversar com o Claude.')
        }
        // Só limpa depois de o servidor aceitar o turno: uma falha de rede não
        // pode descartar em silêncio os cards escolhidos.
        setLibrarySelection(EMPTY_SELECTION)
        await readNdjson(response, handleEvent)
      } catch (error) {
        if (compactionInProgress.current)
          dispatch({ type: 'compaction', phase: 'failed', error: error instanceof Error ? error.message : String(error) })
        addError(error instanceof Error ? error.message : String(error))
      } finally {
        compactionInProgress.current = false
        dispatch({ type: '_expire-interactions' })
        setBusy(false)
        setStatus('Pronto')
        updateAgentActivity('claude', 'Aguardando nova tarefa')
        updateAgentActivity('codex', 'Aguardando consenso')
      }
    },
    [handleEvent, addError, nextOptimisticId, updateAgentActivity],
  )

  const steerPrompt = useCallback(
    async (payload: TurnPayload) => {
      const rowId = nextOptimisticId()
      dispatch({
        type: 'user',
        id: rowId,
        text: payload.prompt,
        attachments: payload.attachmentViews,
        instructions: payload.instructionTitles,
        steering: true,
      })
      dispatch({ type: '_delivery', id: rowId, label: 'Enviando ao turno ativo…' })
      try {
        const response = await fetch('/api/steer', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            prompt: payload.prompt,
            instructions: payload.instructions,
            attachments: payload.attachments,
          }),
        })
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || 'Não foi possível enviar ao turno ativo.')
        setLibrarySelection(EMPTY_SELECTION)
        if (body.translationWarning) dispatch({ type: 'translation_warning', message: body.translationWarning })
        dispatch({ type: '_delivery', id: rowId, label: 'Enviada ao turno ativo' })
        setStatus('Mensagem incorporada · Claude continua trabalhando…')
      } catch (error) {
        dispatch({ type: '_delivery', id: rowId, label: '', failed: true })
        addError(error instanceof Error ? error.message : String(error))
      }
    },
    [addError, nextOptimisticId],
  )

  const handleSubmit = useCallback(
    async (payload: TurnPayload) => {
      if (busyRef.current) {
        await steerPrompt(payload)
        return
      }
      await sendPayload(payload)
    },
    [steerPrompt, sendPayload],
  )

  const handleStop = useCallback(async () => {
    try {
      await fetch('/api/cancel', { method: 'POST' })
      dispatch({ type: '_expire-interactions', message: 'Execução interrompida.' })
    } catch (error) {
      addError(error instanceof Error ? error.message : String(error))
    }
  }, [addError])

  // Ação do aviso de falha de provedor: foca a opção OmniRoute, sem trocar sozinho.
  useEffect(() => {
    const onContinue = () => {
      const implementerOption = selectorOptions(catalogRef.current, [], [])
        .flatMap(({ options }) => options)
        .find(option => option.providerId === 'implementer')
      if (implementerOption) {
        const value = `${implementerOption.providerId}${IDENTITY_SEPARATOR}${implementerOption.modelId}`
        setSelectedModelValue(value)
        modelSelectRef.current?.focus()
        setStatus('Escolha o modelo do OmniRoute e envie novamente.')
      }
    }
    window.addEventListener('consenso:continue-omniroute', onContinue)
    return () => window.removeEventListener('consenso:continue-omniroute', onContinue)
  }, [])

  // Retomada de sessão vinda do modal.
  useEffect(() => {
    const onResume = (event: Event) => {
      const detail = (event as CustomEvent).detail
      dispatch({ type: '_reset' })
      const history: StreamEvent[] = detail.history ?? []
      for (const historyEvent of history) dispatch(historyEvent)
      if (!history.length) {
        dispatch({ type: 'session-empty' })
      }
      setSessionLoaded(true)
      const session = detail.session
      setActiveSessionLabel(
        session ? (session.customTitle || session.summary || session.firstPrompt || 'Sessão sem título') : activeSessionLabel,
      )
      setStatus('Conversa retomada · envie uma mensagem para continuar')
    }
    window.addEventListener('consenso:resume-session', onResume)
    return () => window.removeEventListener('consenso:resume-session', onResume)
  }, [activeSessionLabel])

  // ---------------------------------------------------------------- boot

  useEffect(() => {
    ;(async () => {
      try {
        const state = await fetch('/api/state').then(response => response.json())
        setCatalog(state.providerCatalog ?? EMPTY_CATALOG)
        setActiveModelLabel(
          state.activeProviderId
            ? `${providerLabelOf(state.providerCatalog ?? EMPTY_CATALOG, state.activeProviderId)} / ${state.activeModelId ?? 'padrão'}`
            : (state.activeModel ?? '—'),
        )
        setWorkingDirectory(state.cwd)
        setCommands(state.commands ?? [])
        setModels(state.models ?? [])
        setPermissionMode(state.permissionMode || 'default')
        if (applyCodexState(state.codex) === 'checking') {
          // o efeito de polling assume
        }
      } catch (error) {
        addError(error instanceof Error ? error.message : String(error))
      }
    })()
  }, [applyCodexState, addError])

  // Layout estreito: sidebar e mapa disputam a mesma tela.
  useEffect(() => {
    const onChange = () => {
      setNarrow(mobileLayout.matches)
      if (!mobileLayout.matches) setSidebarOpen(false)
    }
    mobileLayout.addEventListener('change', onChange)
    return () => mobileLayout.removeEventListener('change', onChange)
  }, [mobileLayout])

  const graphOpenRef = useRef(graphOpen)
  graphOpenRef.current = graphOpen

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (libraryOpen) {
        setLibraryOpen(false)
        return
      }
      // O modal trata o próprio Escape (com trava durante instalação).
      if (modal) return
      if (graphOpenRef.current) {
        setGraphOpen(false)
        return
      }
      if (sidebarOpen) setSidebarOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [libraryOpen, modal, sidebarOpen])

  const codexStatusLabel = codexAvailable
    ? `Disponível · ${defaultCodexModel ? `${defaultCodexModel.displayName || defaultCodexModel.id} · padrão` : 'padrão'} · somente leitura`
    : codexStatus === 'checking'
      ? 'Verificando…'
      : 'Indisponível'
  const codexTitle = codexAvailable
    ? 'A mesma thread do Codex será retomada junto com a sessão do Claude.'
    : codexStatus === 'checking'
      ? 'Procurando o Codex; o modo Somente Claude já está disponível.'
      : codexError || 'Codex não encontrado.'

  const showWelcome = !sessionLoaded && conversation.items.length === 0

  return (
    <div className="shell" id="shell">
      <div className="drawer-scrim" id="drawer-scrim" hidden={!(narrow && (sidebarOpen || graphOpen))} onClick={() => (graphOpen ? setGraphOpen(false) : setSidebarOpen(false))} />

      <aside className={`sidebar${sidebarOpen ? ' open' : ''}`} id="sidebar" inert={narrow && !sidebarOpen}>
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">C</div>
          <div className="brand-info">
            <strong>Consenso</strong>
            <span>Multi-Agent Workspace</span>
          </div>
        </div>

        <section className="side-section project-tools-section">
          <div className="section-label">Ferramentas</div>
          <div className="tools-grid">
            <button
              className="project-tool-button"
              id="impeccable-button"
              type="button"
              title="Impeccable Design System"
              disabled={busy}
              onClick={() => setModal('impeccable')}
            >
              <span className="project-tool-icon" aria-hidden="true">✦</span>
              <span className="tool-text">
                <strong>Impeccable</strong>
                <small id="impeccable-status">Instalar neste projeto</small>
              </span>
            </button>
            <button
              className="project-tool-button"
              id="provider-models-button"
              type="button"
              title="Modelos do OmniRoute"
              onClick={() => setModal('providerModels')}
            >
              <span className="project-tool-icon" aria-hidden="true">⇄</span>
              <span className="tool-text">
                <strong>OmniRoute</strong>
                <small id="provider-models-status">Modelos locais</small>
              </span>
            </button>
            <button
              className="project-tool-button"
              id="code-graph-button"
              type="button"
              aria-controls="code-graph-panel"
              aria-expanded={graphOpen}
              title="Mapa do código (MCP)"
              onClick={() => setGraphOpen(open => !open)}
            >
              <span className="project-tool-icon graph-tool-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none">
                  <circle cx="6" cy="7" r="2.25"></circle>
                  <circle cx="18" cy="6" r="2.25"></circle>
                  <circle cx="16" cy="18" r="2.25"></circle>
                  <path d="M8.2 6.8 15.7 6M7.4 8.9l7.1 7.1M17.7 8.2l-1.2 7.5"></path>
                </svg>
              </span>
              <span className="tool-text">
                <strong>Mapa do código</strong>
                <small id="code-graph-status">{graphOpen ? 'Análise de impacto' : 'Abrir análise de impacto'}</small>
              </span>
            </button>
          </div>
        </section>

        <section className="side-section context-ledger-section" id="context-ledger-section">
          <div className="section-heading">
            <div className="section-label">Context Ledger</div>
          </div>
          <ContextLedger entries={ledger} />
        </section>

        <CommandsSection
          commands={commands}
          onPick={name => {
            setSidebarOpen(false)
            const textarea = document.querySelector<HTMLTextAreaElement>('#prompt')
            if (textarea) {
              textarea.value = `/${name} `
              textarea.focus()
              textarea.dispatchEvent(new Event('input', { bubbles: true }))
            }
          }}
        />

        <div className="privacy-note">
          <span className="status-dot" aria-hidden="true"></span>
          <span>Local runtime · PT → EN</span>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button
            className="icon-button mobile-only"
            id="menu-button"
            type="button"
            aria-label="Abrir menu"
            aria-controls="sidebar"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(open => !open)}
          >
            ☰
          </button>

          <div className="context-strip-primary">
            <div className="project-indicator" title={workingDirectory}>
              <span className="indicator-label">PROJETO</span>
              <strong>{shortenPath(workingDirectory)}</strong>
            </div>
            <span className="strip-sep">/</span>
            <button
              className="sessions-button"
              id="sessions-button"
              type="button"
              title="Histórico e troca de sessões"
              disabled={busy}
              onClick={() => setModal('sessions')}
            >
              <span className="indicator-label">SESSÃO</span>
              <strong>Nova conversa</strong>
            </button>
            <span className="strip-sep">·</span>
            <div className="session-state-badge">
              <span className="live-dot" aria-hidden="true"></span>
              <span id="session-status" role="status">
                {status}
              </span>
            </div>
          </div>

          <div className="session-context">
            <div className="context-meta-item mode-context">
              <span className="meta-label">Permissão</span>
              <strong data-mode={permissionMode}>{PERMISSION_MODE_LABELS[permissionMode] ?? '⏵ Manual'}</strong>
            </div>
            <span className="strip-sep">·</span>
            <div className="context-meta-item model-context">
              <span className="meta-label">Execução</span>
              <strong title={activeModelLabel}>{activeModelLabel}</strong>
            </div>
            <span className="strip-sep">·</span>
            <div className="context-meta-item next-turn-context">
              <span className="meta-label">Próximo</span>
              <strong title={nextTurnLabel}>{nextTurnLabel}</strong>
            </div>
            <span className="strip-sep">·</span>
            <div className="context-meta-item codex-context">
              <span className="meta-label">Codex</span>
              <strong className={codexAvailable ? '' : 'unavailable'} title={codexTitle}>
                {codexStatusLabel}
              </strong>
            </div>
          </div>
        </header>

        <div className={`workspace${graphOpen ? ' graph-open' : ''}`} id="workspace">
          <section
            className="conversation"
            id="conversation"
            role="log"
            aria-label="Conversa"
            aria-live="polite"
            aria-relevant="additions"
            ref={conversationRef}
          >
            {showWelcome && (
              <div className="welcome" id="welcome">
                <div className="welcome-badge">MULTI-AGENT WORKSPACE</div>
                <h2>Engenharia Colaborativa com Agentes</h2>
                <p>
                  Debata estratégias, valide com evidências de código e alcance consenso técnico entre Claude e
                  Codex em português.
                </p>
                <div className="welcome-hints">
                  <div className="hint-card">
                    <span className="hint-num">01</span>
                    <strong>Planejar &amp; Investigar</strong>
                    <span>Analisa repositório, grafo de símbolos e impacto antes de tocar arquivos.</span>
                  </div>
                  <div className="hint-card">
                    <span className="hint-num">02</span>
                    <strong>Debate de Consenso</strong>
                    <span>Claude e Codex refinam o plano em rodadas de convergência técnica.</span>
                  </div>
                  <div className="hint-card">
                    <span className="hint-num">03</span>
                    <strong>Implementar &amp; Provar</strong>
                    <span>Execução econômica com validação estrita e revisão de diffs.</span>
                  </div>
                </div>
              </div>
            )}

            {conversation.items.map(item => {
              switch (item.kind) {
                case 'user':
                  return <UserCard key={item.id} item={item} />
                case 'assistant':
                  return <AssistantCard key={item.id} item={item} />
                case 'codex-message':
                  return <CodexMessageCard key={item.id} item={item} />
                case 'codex-reasoning':
                  return <CodexReasoningCard key={item.key} item={item} />
                case 'activity':
                  return <ActivityCard key={item.id} item={item} />
                case 'consensus-status':
                  return <ConsensusStatusCard key={item.id} item={item} />
                case 'review-status':
                  return <ReviewStatusCard key={item.id} item={item} />
                case 'implementation-review-status':
                  return <ImplementationReviewStatusCard key={item.id} item={item} />
                case 'review-card':
                  return <ReviewCard key={item.id} item={item} />
                case 'plan':
                  return <PlanCard key={item.id} item={item} />
                case 'usage':
                  return <UsageCard key={item.id} item={item} />
                case 'compaction':
                  return <CompactionCard key={item.id} item={item} />
                case 'interaction':
                  return (
                    <InteractionCardWrapper key={item.interactionId} item={item} onReply={handleInteractionReply} />
                  )
                case 'notice':
                  return <NoticeCard key={item.id} item={item} />
                case 'error':
                  return <ErrorCard key={item.id} message={item.message} />
                case 'translation-warning':
                  return <TranslationWarning key={item.id} message={item.message} />
                case 'session-empty':
                  return (
                    <div className="session-empty" key="session-empty">
                      Esta sessão ainda não possui mensagens visíveis.
                    </div>
                  )
                default:
                  return null
              }
            })}
          </section>

          {!following && (
            <button className="new-content-button" id="new-content-button" type="button" onClick={() => scrollToBottom(true)}>
              Novas mensagens <span aria-hidden="true">↓</span>
            </button>
          )}

          <PromptLibraryPanel
            open={libraryOpen}
            onOpenChange={setLibraryOpen}
            selection={librarySelection}
            onSelectionChange={setLibrarySelection}
            onAttachPrompt={() => document.querySelector<HTMLTextAreaElement>('#prompt')?.focus()}
          />

          <Composer
            busy={busy}
            taskCost={taskCost}
            codexAvailable={codexAvailable}
            catalog={catalog}
            models={models}
            codexModels={codexModels}
            selectedModelValue={selectedModelValue}
            effort={effort}
            permissionMode={permissionMode}
            mode={mode}
            groundProof={groundProof}
            libraryOpen={libraryOpen}
            librarySelection={librarySelection}
            onToggleLibrary={() => setLibraryOpen(open => !open)}
            onLibrarySelectionChange={setLibrarySelection}
            onModelChange={value => {
              setSelectedModelValue(value)
              modelSelectRef.current = document.querySelector('#model-select')
            }}
            onEffortChange={level => {
              const identity = parseIdentity(selectedModelValue)
              if (identity.modelId) localStorage.setItem(effortKey(identity.modelId), level)
              setEffort(level)
            }}
            onPermissionModeChange={async requested => {
              const previous = permissionMode
              try {
                const response = await fetch('/api/permission-mode', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ permissionMode: requested }),
                })
                const body = await response.json()
                if (!response.ok) throw new Error(body.error || 'Não foi possível alterar o modo.')
                setPermissionMode(body.permissionMode)
              } catch (error) {
                setPermissionMode(previous)
                addError(error instanceof Error ? error.message : String(error))
              }
            }}
            onModeChange={next => {
              setMode(next)
              localStorage.setItem('claudebr:mode', next)
              localStorage.setItem('claudebr:consensus', next === 'chat' ? 'off' : 'on')
            }}
            onGroundProofChange={setGroundProof}
            onSubmit={handleSubmit}
            onStop={handleStop}
            onError={addError}
          />

          <CodeGraphPanel
            open={graphOpen}
            busy={() => busyRef.current}
            agentActivity={agentActivity}
            onClose={() => setGraphOpen(false)}
            onError={addError}
          />
        </div>
      </main>

      {modal === 'sessions' && (
        <SessionsModal onClose={() => setModal(null)} onError={addError} onStatus={setStatus} />
      )}
      {modal === 'providerModels' && (
        <ProviderModelsModal
          onClose={() => setModal(null)}
          catalog={catalog}
          onCatalogReplaced={setCatalog}
          onModelsChanged={() => void refreshProviderCatalog().catch(() => undefined)}
        />
      )}
      {modal === 'impeccable' && (
        <ImpeccableModal cwd={workingDirectory} onClose={() => setModal(null)} onError={addError} />
      )}
    </div>
  )
}

function InteractionCardWrapper({
  item,
  onReply,
}: {
  item: Extract<ConversationState['items'][number], { kind: 'interaction' }>
  onReply: (item: Extract<StreamEvent, { type: 'interaction' }>, outcome: ReplyOutcome) => Promise<void>
}) {
  return (
    <InteractionCard
      item={item}
      onReply={outcome => onReply({ ...item.event, id: item.interactionId } as unknown as Extract<StreamEvent, { type: 'interaction' }>, outcome)}
    />
  )
}
