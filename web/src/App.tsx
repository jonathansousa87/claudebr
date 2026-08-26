import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'

import {
  applyConversationEvent,
  applyLiveUsage,
  initialConversation,
  type LiveMetrics,
  markDelivery,
  resetConversation,
  resolveInteraction,
  expireInteractions,
  groupDebateItems,
  type ConversationState,
  type InteractionStatus,
  type StreamEvent,
} from '@/state/conversation'
import { readNdjson } from '@/lib/api'
import { notifyError, notifyInfo, notifyWarning } from '@/lib/notifications'
import { isTurnDisconnected, turnErrorMessage, TURN_INTERRUPTED_MESSAGE } from '@/lib/turn-status'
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
import { useConversationScroll } from '@/hooks/useConversationScroll'
import { usePersistentFlag } from '@/hooks/usePersistentFlag'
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
  DebateRoundRow,
} from '@/components/cards'
import { RoundSeparator } from '@/components/product/ParticipantCard'
import { Composer, type Mode, type ParticipantSeat, type TurnPayload, type TaskCostState } from '@/components/Composer'
import { TopBar } from '@/components/shell/TopBar'
import { LeftSidebar } from '@/components/shell/LeftSidebar'
import { RightPanel, type ParticipantStatusMap, type SeatSummary } from '@/components/shell/RightPanel'
import { CommandPalette } from '@/components/shell/CommandPalette'
import { InteractionCard, type ReplyOutcome } from '@/components/InteractionCard'
import { PromptLibraryPanel, EMPTY_SELECTION, type LibrarySelection } from '@/components/PromptLibrary'
import { CodeGraphPanel } from '@/components/CodeGraphPanel'
import { FirstRunWelcome } from '@/components/FirstRunWelcome'
import { Toaster } from '@/components/ui/sonner'
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { LedgerEntry } from '@/components/Sidebar'
import {
  ImpeccableModal,
  ProviderModelsModal,
  SessionsModal,
} from '@/components/modals'
import type { RecentSession } from '@/components/shell/LeftSidebar'

type ModalKind = 'sessions' | 'providerModels' | 'impeccable' | null

/**
 * `SidebarProvider` só escreve o cookie `sidebar_state` (M4); em uma SPA sem
 * SSR ninguém o lê de volta sozinho. Lemos aqui pra `defaultOpen` sobreviver
 * a um reload — é a metade que falta pra "persistência do estado recolhido".
 */
function getInitialSidebarOpen(): boolean {
  const match = document.cookie.match(/(?:^|;\s*)sidebar_state=(true|false)/)
  return match ? match[1] === 'true' : true
}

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
  const [graphOpen, setGraphOpen] = useState(false)
  // U2 — casca: colapso lembrado, métricas ao vivo, painéis novos.
  // A sidebar esquerda lembra o próprio colapso (M4, cookie sidebar_state).
  const [rightCollapsed, setRightCollapsed] = usePersistentFlag('claudebr:right-collapsed')
  const [liveMetrics, setLiveMetrics] = useState<LiveMetrics>({ costUsd: null, contextTokens: null })
  const [activityFeed, setActivityFeed] = useState<Array<{ agent: 'claude' | 'codex'; text: string }>>([])
  const [touchedFiles, setTouchedFiles] = useState<string[]>([])
  const [participantStatuses, setParticipantStatuses] = useState<ParticipantStatusMap>({})
  const [participantLiveAvailable, setParticipantLiveAvailable] = useState(false)
  const [currentRound, setCurrentRound] = useState<number | null>(null)
  const [recents, setRecents] = useState<RecentSession[] | null>(null)
  const [recentsLoading, setRecentsLoading] = useState(true)
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [seats, setSeats] = useState<ParticipantSeat[]>(() => {
    try {
      const saved = localStorage.getItem('claudebr:participants')
      if (saved) {
        const list = JSON.parse(saved)
        if (Array.isArray(list)) return list.slice(0, 4)
      }
    } catch {
      // registro corrompido: começa vazio
    }
    return []
  })
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 820px)').matches)

  const changeSeats = useCallback((next: ParticipantSeat[]) => {
    localStorage.setItem('claudebr:participants', JSON.stringify(next))
    setSeats(next)
  }, [])

  const conversationRef = useRef<HTMLDivElement | null>(null)
  const catalogRef = useRef(catalog)
  catalogRef.current = catalog
  const busyRef = useRef(busy)
  busyRef.current = busy
  const compactionInProgress = useRef(false)
  const receivedTaskCost = useRef(false)
  const optimisticRowId = useRef(-1)
  const codexModelsRef = useRef(codexModels)
  codexModelsRef.current = codexModels
  const stopRequestedRef = useRef(false)

  const { following, scrollToBottom } = useConversationScroll(conversationRef)

  const mobileLayout = useMemo(
    () => window.matchMedia('(max-width: 820px)'),
    [],
  )

  // ---------------------------------------------------------------- helpers

  const addError = useCallback((message: string) => {
    dispatch({ type: 'error', message })
    notifyError(message)
  }, [])

  const updateAgentActivity = useCallback((agent: 'claude' | 'codex', text: string) => {
    setAgentActivity(current => ({ ...current, [agent]: text }))
    setActivityFeed(current => [...current.slice(-29), { agent, text }])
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
          if (event.diff?.path) {
            setTouchedFiles(current =>
              current.includes(event.diff.path) ? current : [...current, String(event.diff.path)],
            )
          }
          break
        }
        case 'codex_activity': {
          dispatch(event)
          updateAgentActivity('codex', `Usando ${event.name}`)
          if (event.diff?.path) {
            setTouchedFiles(current =>
              current.includes(event.diff.path) ? current : [...current, String(event.diff.path)],
            )
          }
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
        case 'codex_warning':
          addError(`Codex: ${event.message}`)
          break
        case 'usage': {
          dispatch(event)
          // Custo ao vivo e contexto na barra superior (U2).
          setLiveMetrics(current => applyLiveUsage(current, event))
          break
        }

        case 'participant_status': {
          // B2 — estado ao vivo de cada assento; um painel desenhado inteiro
          // em cima disto. Sem o evento, os cartões ficam em queued.
          setParticipantLiveAvailable(true)
          setCurrentRound(typeof event.round === 'number' ? event.round : currentRound)
          setParticipantStatuses(current => ({
            ...current,
            [String(event.label)]: {
              state: event.state,
              verdict: event.verdict,
              evidence: event.evidence,
              round: event.round,
            },
            ...(typeof event.modelId === 'string' && event.modelId
              ? {
                  [event.modelId]: {
                    state: event.state,
                    verdict: event.verdict,
                    evidence: event.evidence,
                    round: event.round,
                  },
                }
              : {}),
          }))
          break
        }
        case 'consensus': {
          dispatch(event)
          if (event.phase === 'codex') {
            updateAgentActivity('codex', `Analisando · rodada ${event.round}`)
            setCurrentRound(typeof event.round === 'number' ? event.round : null)
          }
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
          else {
            dispatch(event)
            if (event.type === 'translation_warning') {
              notifyWarning(event.message || 'O texto original foi preservado e enviado ao Claude.')
            }
          }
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
          {
            const destination = event.to?.providerLabel ?? 'outro provedor'
            setStatus(`Transferindo para ${destination}…`)
            notifyInfo(`Transferindo para ${destination}…`)
          }
          break
        case 'provider_transfer':
        case 'round_limit':
        case 'provider_transfer_failed':
        case 'provider_failure': {
          dispatch(event)
          if (event.type === 'provider_failure') {
            notifyError(event.message || 'Falha do provedor.')
          } else if (event.type === 'provider_transfer_failed') {
            notifyWarning(`Transferência não concluída: ${event.message || 'o provedor não respondeu.'}`)
          } else if (event.type === 'round_limit') {
            notifyWarning(event.text || 'O limite de rodadas foi atingido.')
          } else {
            notifyInfo(event.text || 'Transferência de provedor concluída.')
          }
          break
        }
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
      stopRequestedRef.current = false
      receivedTaskCost.current = false
      setTaskCost({ kind: 'hidden' })
      setBusy(true)
      setStatus('Claude está trabalhando…')
      // O turno novo abre seus próprios medidores.
      setLiveMetrics({ costUsd: null, contextTokens: null })
      setCurrentRound(null)
      setParticipantStatuses({})
      setParticipantLiveAvailable(false)
      setTouchedFiles([])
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

      let finalStatus = 'Pronto'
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
        const message = turnErrorMessage(error)
        finalStatus = isTurnDisconnected(error) ? 'Conexão interrompida · resposta parcial preservada' : 'Turno encerrado com erro'
        addError(message)
      } finally {
        const wasStopped = stopRequestedRef.current
        compactionInProgress.current = false
        dispatch({ type: '_expire-interactions' })
        setBusy(false)
        setStatus(wasStopped ? 'Execução interrompida · resposta parcial preservada' : finalStatus)
        updateAgentActivity('claude', 'Aguardando nova tarefa')
        updateAgentActivity('codex', 'Aguardando consenso')
        stopRequestedRef.current = false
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
        if (body.translationWarning) {
          dispatch({ type: 'translation_warning', message: body.translationWarning })
          notifyWarning(body.translationWarning)
        }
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
    stopRequestedRef.current = true
    setStatus('Solicitando interrupção…')
    updateAgentActivity('claude', 'Interrupção solicitada')
    dispatch({ type: 'notice', variant: 'warning', text: TURN_INTERRUPTED_MESSAGE })
    notifyWarning(TURN_INTERRUPTED_MESSAGE)
    try {
      await fetch('/api/cancel', { method: 'POST' })
      dispatch({ type: '_expire-interactions', message: 'Execução interrompida.' })
    } catch (error) {
      addError(error instanceof Error ? error.message : String(error))
    }
  }, [addError, updateAgentActivity])

  // Ação do aviso de falha de provedor: foca a opção OmniRoute, sem trocar sozinho.
  useEffect(() => {
    const onContinue = () => {
      const implementerOption = selectorOptions(catalogRef.current, [], [])
        .flatMap(({ options }) => options)
        .find(option => option.providerId === 'implementer')
      if (implementerOption) {
        const value = `${implementerOption.providerId}${IDENTITY_SEPARATOR}${implementerOption.modelId}`
        setSelectedModelValue(value)
        document.querySelector<HTMLSelectElement>('#model-select')?.focus()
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
      if (!mobileLayout.matches) {
        setRightDrawerOpen(false)
      }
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
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [libraryOpen, modal])

  const codexStatusLabel = codexAvailable
    ? `Disponível · ${defaultCodexModel ? `${defaultCodexModel.displayName || defaultCodexModel.id} · padrão` : 'padrão'} · somente leitura`
    : codexStatus === 'checking'
      ? 'Verificando…'
      : 'Indisponível · use Chat ou configure o Codex'
  const codexTitle = codexAvailable
    ? 'A mesma thread do Codex será retomada junto com a sessão do Claude.'
    : codexStatus === 'checking'
      ? 'Procurando o Codex; o modo Somente Claude já está disponível.'
      : codexError || 'Codex não encontrado.'

  const showWelcome = !sessionLoaded && conversation.items.length === 0

  // Conversas recentes da barra lateral (ponto de estado colorido por linha).
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const response = await fetch('/api/sessions')
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || '')
        const list: RecentSession[] = (body.sessions ?? []).slice(0, 10).map((session: any) => ({
          sessionId: session.sessionId,
          conversationId: session.conversationId,
          title: session.customTitle || session.summary || session.firstPrompt || 'Sessão sem título',
          lastModified: session.lastModified,
          active: session.sessionId === body.activeSessionId,
        }))
        if (!cancelled) setRecents(list)
      } catch {
        if (!cancelled) setRecents([])
      } finally {
        if (!cancelled) setRecentsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // Painel direito colapsável, com atalho de teclado. A sidebar esquerda usa
  // o próprio ⌘B do Sidebar (M4).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== ']') return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select')) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      event.preventDefault()
      setRightCollapsed(value => !value)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  // Quem está na mesa: o cérebro primeiro, depois os assentos na ordem de fala.
  const orchestrationLabel = (rawModel: string): string => {
    const identity = parseIdentity(rawModel)
    if (!identity.modelId) return 'Padrão do settings.json'
    if (identity.providerId === 'codex') {
      return codexModels.find(model => model.id === identity.modelId)?.displayName ?? identity.modelId
    }
    return (
      catalog.groups
        ?.find(group => group.providerId === identity.providerId)
        ?.options?.find(option => option.modelId === identity.modelId)?.label ?? identity.modelId
    )
  }
  const orchestrationSeats: SeatSummary[] = [
    {
      label: orchestrationLabel(selectedModelValue),
      runtime: parseIdentity(selectedModelValue).providerId === 'codex' ? 'codex' : 'claude',
      access: 'opinion',
      hasModel: Boolean(parseIdentity(selectedModelValue).modelId),
    },
    ...seats.map(seat => {
      const identity = parseIdentity(seat.model)
      return {
        label: orchestrationLabel(seat.model),
        runtime: identity.providerId === 'codex' ? ('codex' as const) : ('claude' as const),
        access: seat.access,
        hasModel: Boolean(identity.modelId),
      }
    }),
  ]

  async function openRecent(session: { sessionId: string; conversationId?: string | null }) {
    setStatus('Carregando e traduzindo o histórico…')
    try {
      const response = await fetch('/api/sessions/resume', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          conversationId: session.conversationId ?? session.sessionId,
          sessionId: session.sessionId,
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || 'Não foi possível retomar a sessão.')
      window.dispatchEvent(new CustomEvent('consenso:resume-session', { detail: body }))
    } catch (error) {
      addError(error instanceof Error ? error.message : String(error))
    }
  }

  // Em tela estreita o painel direito é uma gaveta independente do colapso
  // persistido do desktop; assim uma preferência antiga não abre uma gaveta vazia.
  const desktopRightCollapsed = rightCollapsed && !narrow

  return (
    <TooltipProvider delayDuration={200}>
    <div className={`app-shell relative grid h-screen min-h-0 grid-cols-[auto_minmax(0,1fr)_var(--right-w,280px)] grid-rows-[var(--topbar-h)_minmax(0,1fr)] bg-canvas [--topbar-h:45px] max-[820px]:grid-cols-[minmax(0,1fr)] max-[820px]:[--topbar-h:80px]${desktopRightCollapsed ? ' right-collapsed [--right-w:0px]' : ''}`}>
      <div
        className="drawer-scrim fixed inset-0 z-[14] bg-[rgba(4,5,8,0.72)] backdrop-blur-[2px]"
        id="drawer-scrim"
        hidden={!(narrow && (graphOpen || rightDrawerOpen))}
        onClick={() => {
          if (graphOpen) setGraphOpen(false)
          else setRightDrawerOpen(false)
        }}
      />

      <SidebarProvider defaultOpen={getInitialSidebarOpen()} className="app-left row-start-2 h-full min-h-0 w-auto">
        <LeftSidebar
          workingDirectory={workingDirectory}
          recents={recents}
          recentsLoading={recentsLoading}
          ledger={ledger}
          onNewSession={async () => {
            const response = await fetch('/api/sessions/new', { method: 'POST' })
            if (response.ok) window.location.reload()
          }}
          onOpenSession={session => {
            void openRecent(session)
          }}
          onOpenModels={() => setModal('providerModels')}
          onToggleGraph={() => setGraphOpen(open => !open)}
        />
        <SidebarTrigger className="app-left-mobile-trigger mobile-only fixed left-2 top-[calc(var(--topbar-h)+8px)] z-[25] hidden max-[820px]:inline-flex" />
      </SidebarProvider>

      <TopBar
        workingDirectory={workingDirectory}
        activeSessionLabel={activeSessionLabel}
        statusText={status}
        codexAvailable={codexAvailable}
        codexStatusLabel={codexStatusLabel}
        codexTitle={codexTitle}
        activeModelLabel={activeModelLabel}
        nextTurnLabel={nextTurnLabel}
        liveCostUsd={liveMetrics.costUsd}
        contextTokens={liveMetrics.contextTokens}
        onOpenSessions={() => setModal('sessions')}
        onOpenPalette={() => setPaletteOpen(true)}
        onToggleRightDrawer={() => setRightDrawerOpen(open => !open)}
      />
      <main className="app-center row-start-2 flex min-w-0 min-h-0 flex-col overflow-hidden">
        <div className={`workspace relative grid min-w-0 min-h-0 grid-cols-[minmax(0,1fr)_0] grid-rows-[minmax(0,1fr)_auto] transition-[grid-template-columns] duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)]${graphOpen ? ' graph-open grid-cols-[minmax(0,1fr)_minmax(340px,420px)]' : ''}`} id="workspace">
          <section
            className="conversation col-start-1 row-start-1 min-w-0 min-h-0 overflow-y-auto scroll-smooth px-[max(24px,calc((100%-var(--measure))/2))] pb-5 pt-6 text-sm max-[820px]:px-3 max-[820px]:pb-2.5 max-[820px]:pt-4"
            id="conversation"
            role="log"
            aria-label="Conversa"
            aria-live="polite"
            aria-relevant="additions"
            ref={conversationRef}
          >
            {showWelcome && (
              <FirstRunWelcome />
            )}

            {groupDebateItems(conversation.items).map(group => {
              if (group.kind === 'single') {
                const item = group.item
                switch (item.kind) {
                case 'user':
                  return <UserCard key={item.id} item={item} />
                case 'assistant':
                  return <AssistantCard key={item.id} item={item} />
                case 'codex-message':
                  return <CodexMessageCard key={item.id} item={item} />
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
                    <InteractionCardWrapper
                      key={item.interactionId}
                      item={item}
                      onReply={handleInteractionReply}
                      turnCostUsd={liveMetrics.costUsd}
                    />
                  )
                case 'notice':
                  return <NoticeCard key={item.id} item={item} />
                case 'error':
                  return <ErrorCard key={item.id} message={item.message} />
                case 'translation-warning':
                  return <TranslationWarning key={item.id} message={item.message} />
                case 'session-empty':
                  return (
                    <div className="session-empty px-2 py-6 text-center text-sm text-ink-muted" key="session-empty">
                      Esta sessão ainda não possui mensagens visíveis.
                    </div>
                  )
                default:
                  return null
                }
              }
              // Fila de debate: separador de rodada + posições lado a lado.
              const key = `debate:${group.main[0]!.id}`
              return (
                <Fragment key={key}>
                  {group.round !== null && <RoundSeparator round={group.round} />}
                  <DebateRoundRow main={group.main} />
                  {group.aside.map(entry => (
                    <CodexReasoningCard key={entry.key} item={entry} />
                  ))}
                </Fragment>
              )
            })}
          </section>

          {!following && (
            <button
              className="new-content-button z-[4] col-start-1 row-start-1 mb-3 mr-6 self-end justify-self-end rounded-sm border border-action bg-action px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-panel hover:bg-action-hover"
              id="new-content-button"
              type="button"
              onClick={() => scrollToBottom(true)}
            >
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
            onModeChange={next => {
              setMode(next)
              localStorage.setItem('claudebr:mode', next)
              localStorage.setItem('claudebr:consensus', next === 'chat' ? 'off' : 'on')
            }}
            seats={seats}
            onSeatsChange={changeSeats}
            groundProof={groundProof}
            onGroundProofChange={setGroundProof}
            libraryOpen={libraryOpen}
            librarySelection={librarySelection}
            onToggleLibrary={() => setLibraryOpen(open => !open)}
            onLibrarySelectionChange={setLibrarySelection}
            onModelChange={value => setSelectedModelValue(value)}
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

      {desktopRightCollapsed && (
        <button className="app-right-reopen fixed right-0 top-[calc(50vh+(var(--topbar-h)/2))] z-[15] flex h-14 w-2.5 -translate-y-1/2 items-center justify-center rounded-l-[5px] border border-r-0 border-line-strong bg-surface p-0 text-sm text-ink-primary transition-colors hover:bg-surface-active hover:text-codex" type="button" onClick={() => setRightCollapsed(false)} aria-label="Expandir painel direito" title="Expandir ( ] )">
          ‹
        </button>
      )}
      <aside
        className={`app-right relative row-start-2 flex min-h-0 flex-col overflow-hidden border-l border-line bg-surface-subtle transition-[width] duration-150 max-[820px]:fixed max-[820px]:right-0 max-[820px]:top-[var(--topbar-h)] max-[820px]:bottom-0 max-[820px]:z-20 max-[820px]:w-[min(320px,90vw)] max-[820px]:translate-x-full max-[820px]:transition-transform${narrow && rightDrawerOpen ? ' open max-[820px]:translate-x-0' : ''}${desktopRightCollapsed ? ' border-l-0' : ''}`}
        aria-hidden={narrow && !rightDrawerOpen}
        inert={narrow && !rightDrawerOpen}
      >
        {!desktopRightCollapsed && (
          <button
            className="collapse-button collapse-button-right absolute left-0 top-1/2 z-[5] grid h-14 w-2.5 -translate-y-1/2 place-items-center rounded-r-[5px] border border-l-0 border-line-strong bg-surface p-0 text-sm leading-none text-ink-primary transition-colors hover:bg-surface-active hover:text-claude max-[820px]:hidden"
            type="button"
            aria-label="Recolher painel direito"
            title="Recolher ( ] )"
            onClick={() => setRightCollapsed(true)}
          >
            ›
          </button>
        )}
        <div className="right-content flex min-h-0 flex-1 flex-col px-3 py-3.5">
          <RightPanel
            seats={orchestrationSeats}
            statuses={participantStatuses}
            liveAvailable={participantLiveAvailable}
            round={currentRound}
            contextTokens={liveMetrics.contextTokens}
            costUsd={liveMetrics.costUsd}
            activityFeed={activityFeed.slice(-12).reverse()}
            touchedFiles={[...touchedFiles].reverse()}
            mode={mode}
          />
        </div>
      </aside>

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

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        commands={commands}
        onPick={name => {
          const textarea = document.querySelector<HTMLTextAreaElement>('#prompt')
          if (textarea) {
            textarea.value = `/${name} `
            textarea.focus()
            textarea.dispatchEvent(new Event('input', { bubbles: true }))
          }
        }}
        onOpenSkills={() => setLibraryOpen(true)}
      />

      <Toaster position="bottom-right" closeButton visibleToasts={4} />
    </div>
    </TooltipProvider>
  )
}

function InteractionCardWrapper({
  item,
  onReply,
  turnCostUsd,
}: {
  item: Extract<ConversationState['items'][number], { kind: 'interaction' }>
  onReply: (item: Extract<StreamEvent, { type: 'interaction' }>, outcome: ReplyOutcome) => Promise<void>
  turnCostUsd?: number | null
}) {
  return (
    <InteractionCard
      item={item}
      turnCostUsd={turnCostUsd}
      onReply={outcome => onReply({ ...item.event, id: item.interactionId } as unknown as Extract<StreamEvent, { type: 'interaction' }>, outcome)}
    />
  )
}
