import { Fragment, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'

import {
  applyConversationEvent,
  finalizeStreamingItems,
  initialConversation,
  type LiveMetrics,
  markDelivery,
  resetConversation,
  resolveInteraction,
  expireInteractions,
  groupDebateItems,
  type ConversationItem,
  type ConversationState,
  type InteractionStatus,
  type StreamEvent,
} from '@/state/conversation'
import { readNdjson } from '@/lib/api'
import { buildTurnRequest } from '@/lib/turn-request'
import { applyTurnStreamEvent, initialTurnStreamState } from '@/lib/turn-events'
import { parsePublicSkills } from '@/lib/platform-skills'
import { notifyError, notifyInfo, notifyWarning } from '@/lib/notifications'
import { isTurnDisconnected, turnErrorMessage, TURN_INTERRUPTED_MESSAGE } from '@/lib/turn-status'
import {
  effortKey,
  effortKeyForSelection,
  EMPTY_CATALOG,
  listModelsForRole,
  parseIdentity,
  preferredEffort,
  runtimeForProviderId,
  runtimeLabel,
  supportedEffortsFor,
  type CodexModel,
  type ProviderCatalog,
  type RuntimeName,
} from '@/lib/models'
import { useConversationScroll } from '@/hooks/useConversationScroll'
import { usePersistentFlag } from '@/hooks/usePersistentFlag'
import { CodexReasoningCard, DebateRoundRow } from '@/components/cards'
import { RoundSeparator } from '@/components/product/ParticipantCard'
import { Composer, normalizeParticipantSeats, type Mode, type ParticipantSeat, type TurnPayload, type TaskCostState } from '@/components/Composer'
import { TopBar } from '@/components/shell/TopBar'
import { LeftSidebar, type RuntimeStatuses } from '@/components/shell/LeftSidebar'
import { deriveSessionVisualState } from '@/components/shell/session-state'
import { RightPanel, type ParticipantStatusMap, type SeatSummary } from '@/components/shell/RightPanel'
import { CommandPalette } from '@/components/shell/CommandPalette'
import type { ReplyOutcome } from '@/components/InteractionCard'
import { ConversationItemRenderer } from '@/components/ConversationItemRenderer'
import { PromptLibraryPanel, EMPTY_SELECTION, type LibrarySelection } from '@/components/PromptLibrary'
import type { PlatformSkill } from '@/data/prompts'
import { CodeGraphPanel } from '@/components/CodeGraphPanel'
import { FirstRunWelcome } from '@/components/FirstRunWelcome'
import { GenerationIndicator } from '@/components/GenerationIndicator'
import { ConversationItemMotion } from '@/components/ConversationItemMotion'
import { Toaster } from '@/components/ui/sonner'
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { LedgerEntry } from '@/components/Sidebar'
import {
  ImpeccableModal,
  ProviderModelsModal,
  SessionsModal,
} from '@/components/modals'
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
  | { type: '_finalize-streaming' }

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
      case '_finalize-streaming':
        return finalizeStreamingItems(state)
      default:
        return applyConversationEvent(state, action as StreamEvent)
    }
  }, initialConversation)

  const [sessionLoaded, setSessionLoaded] = useState(false)
  const [status, setStatus] = useState('Pronto para começar')
  const [workingDirectory, setWorkingDirectory] = useState('—')
  const [permissionMode, setPermissionMode] = useState('default')
  const [commands, setCommands] = useState<Array<{ name: string; description?: string; argumentHint?: string }>>([])
  const [models, setModels] = useState<Array<{ value: string; displayName?: string }>>([])
  const [catalog, setCatalog] = useState<ProviderCatalog>(EMPTY_CATALOG)
  const [codexModels, setCodexModels] = useState<CodexModel[]>([])
  const [codexStatus, setCodexStatus] = useState<'checking' | 'available' | 'unavailable'>('checking')
  const [codexError, setCodexError] = useState<string>('')
  const [kiroStatus, setKiroStatus] = useState<'checking' | 'available' | 'unavailable'>('checking')
  const [kiroError, setKiroError] = useState('')
  const [kiroVersion, setKiroVersion] = useState('')
  const [antigravityStatus, setAntigravityStatus] = useState<'checking' | 'available' | 'unavailable'>('checking')
  const [antigravityError, setAntigravityError] = useState('')
  const [antigravityVersion, setAntigravityVersion] = useState('')
  const [antigravityAgentStatus, setAntigravityAgentStatus] = useState<'checking' | 'not-installed' | 'available' | 'update-available' | 'unsupported' | 'unavailable'>('checking')
  const [antigravityAgentVersion, setAntigravityAgentVersion] = useState('')
  const [antigravityAgentError, setAntigravityAgentError] = useState('')
  const [antigravityAgentBusy, setAntigravityAgentBusy] = useState(false)
  const [claudeStatus, setClaudeStatus] = useState<'checking' | 'available' | 'unavailable'>('checking')
  const [claudeError, setClaudeError] = useState('')
  const [claudeCodeStatus, setClaudeCodeStatus] = useState<'checking' | 'available' | 'unavailable'>('checking')
  const [claudeCodeError, setClaudeCodeError] = useState('')
  const [claudeCodeVersion, setClaudeCodeVersion] = useState('')
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [modelError, setModelError] = useState('')
  const [selectedModelValue, setSelectedModelValue] = useState('')
  const [effort, setEffort] = useState('')
  const [mode, setMode] = useState<Mode>('chat')
  const [groundProof, setGroundProof] = useState<'off' | 'on'>('off')
  const [busy, setBusy] = useState(false)
  const [richMarkdown] = usePersistentFlag('claudebr:rich-markdown', true)
  const [streamReveal] = usePersistentFlag('claudebr:stream-reveal', true)
  const [taskCost, setTaskCost] = useState<TaskCostState>({ kind: 'hidden' })
  const [activeSessionLabel, setActiveSessionLabel] = useState('Nova conversa')
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null)
  const [agentActivity, setAgentActivity] = useState({ claude: 'Aguardando nova tarefa', codex: 'Aguardando consenso', kiro: 'Aguardando opinião', antigravity: 'Aguardando opinião' })
  const [modal, setModal] = useState<ModalKind>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [librarySelection, setLibrarySelection] = useState<LibrarySelection>(EMPTY_SELECTION)
  const [skills, setSkills] = useState<PlatformSkill[]>([])
  const [skillsError, setSkillsError] = useState('')
  const [graphOpen, setGraphOpen] = useState(false)
  // U2 — casca: colapso lembrado, métricas ao vivo, painéis novos.
  // A sidebar esquerda lembra o próprio colapso (M4, cookie sidebar_state).
  const [rightCollapsed, setRightCollapsed] = usePersistentFlag('claudebr:right-collapsed')
  const [liveMetrics, setLiveMetrics] = useState<LiveMetrics>({ costUsd: null, contextTokens: null })
  const [activityFeed, setActivityFeed] = useState<Array<{ agent: RuntimeName; text: string }>>([])
  const [touchedFiles, setTouchedFiles] = useState<string[]>([])
  const [participantStatuses, setParticipantStatuses] = useState<ParticipantStatusMap>({})
  const [participantLiveAvailable, setParticipantLiveAvailable] = useState(false)
  const [currentRound, setCurrentRound] = useState<number | null>(null)
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [seats, setSeats] = useState<ParticipantSeat[]>(() => {
    try {
      const saved = localStorage.getItem('claudebr:participants')
      if (saved) {
        const list = JSON.parse(saved)
        if (Array.isArray(list)) return normalizeParticipantSeats(list)
      }
    } catch {
      // registro corrompido: começa vazio
    }
    return []
  })
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 820px)').matches)

  const changeSeats = useCallback((next: ParticipantSeat[]) => {
    const normalized = normalizeParticipantSeats(next)
    localStorage.setItem('claudebr:participants', JSON.stringify(normalized))
    setSeats(normalized)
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
  const turnStreamStateRef = useRef(initialTurnStreamState)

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

  const updateAgentActivity = useCallback((agent: RuntimeName, text: string) => {
    setAgentActivity(current => ({ ...current, [agent]: text }))
    setActivityFeed(current => [...current.slice(-29), { agent, text }])
  }, [])

  const nextOptimisticId = useCallback(() => {
    const id = optimisticRowId.current
    optimisticRowId.current -= 1
    return id
  }, [])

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
        const savedMode = localStorage.getItem('claudebr:mode') ?? 'consensus'
        // `planning` foi removido: quem o salvou antes da fusão volta ao
        // Consenso, que hoje carrega o portão humano do plano.
        const normalized: Mode = savedMode === 'planning' ? 'consensus' : savedMode === 'consensus' ? 'consensus' : 'chat'
        setMode(available ? normalized : 'chat')
      }
      return state
    },
    [],
  )

  const applyKiroState = useCallback((snapshot: any): 'checking' | 'available' | 'unavailable' => {
    const state: 'checking' | 'available' | 'unavailable' =
      snapshot?.status === 'checking' || snapshot?.status === 'available' || snapshot?.status === 'unavailable'
        ? snapshot.status
        : snapshot?.available === true
          ? 'available'
          : 'unavailable'
    setKiroStatus(state)
    setKiroVersion(typeof snapshot?.version === 'string' ? snapshot.version : '')
    // A model-list/auth issue is already named by the server and belongs to
    // the Kiro model group; it does not make an installed CLI disappear.
    setKiroError(state === 'available' && typeof snapshot?.version === 'string' ? '' : snapshot?.error ?? '')
    return state
  }, [])

  const applyAntigravityState = useCallback((snapshot: any): 'checking' | 'available' | 'unavailable' => {
    const state: 'checking' | 'available' | 'unavailable' =
      snapshot?.status === 'checking' || snapshot?.status === 'available' || snapshot?.status === 'unavailable'
        ? snapshot.status
        : snapshot?.available === true
          ? 'available'
          : 'unavailable'
    setAntigravityStatus(state)
    setAntigravityVersion(typeof snapshot?.version === 'string' ? snapshot.version : '')
    setAntigravityError(snapshot?.error ?? '')
    return state
  }, [])

  const applyAntigravityAgentState = useCallback((snapshot: any): typeof antigravityAgentStatus => {
    const state: typeof antigravityAgentStatus = snapshot?.status === 'not-installed'
      || snapshot?.status === 'available'
      || snapshot?.status === 'update-available'
      || snapshot?.status === 'unsupported'
      || snapshot?.status === 'unavailable'
        ? snapshot.status
        : 'unavailable'
    setAntigravityAgentStatus(state)
    setAntigravityAgentVersion(
      typeof snapshot?.installed?.version === 'string'
        ? snapshot.installed.version
        : '',
    )
    setAntigravityAgentError(typeof snapshot?.error === 'string' ? snapshot.error : '')
    return state
  }, [])

  const applyClaudeCodeState = useCallback((snapshot: any): 'checking' | 'available' | 'unavailable' => {
    const state: 'checking' | 'available' | 'unavailable' =
      snapshot?.status === 'checking' || snapshot?.status === 'available' || snapshot?.status === 'unavailable'
        ? snapshot.status
        : snapshot?.available === true
          ? 'available'
          : 'unavailable'
    setClaudeCodeStatus(state)
    setClaudeCodeVersion(typeof snapshot?.version === 'string' ? snapshot.version : '')
    if (state === 'available') {
      setClaudeCodeError(snapshot?.authenticated === false
        ? 'autenticação será validada no primeiro turno'
        : '')
    } else {
      setClaudeCodeError(typeof snapshot?.error === 'string' ? snapshot.error : '')
    }
    return state
  }, [])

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

  useEffect(() => {
    if (kiroStatus !== 'checking') return
    let cancelled = false
    ;(async () => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 1000))
        if (cancelled) return
        try {
          const response = await fetch('/api/kiro')
          const snapshot = await response.json()
          if (!response.ok) throw new Error('Não foi possível verificar o kiro-cli.')
          if (applyKiroState(snapshot) !== 'checking') return
        } catch {
          if (!cancelled) {
            setKiroStatus('unavailable')
            setKiroError('Não foi possível verificar o kiro-cli.')
          }
          return
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [kiroStatus, applyKiroState])

  useEffect(() => {
    if (antigravityStatus !== 'checking') return
    let cancelled = false
    ;(async () => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 1000))
        if (cancelled) return
        try {
          const response = await fetch('/api/antigravity')
          const snapshot = await response.json()
          if (!response.ok) throw new Error('Não foi possível verificar o Antigravity.')
          if (applyAntigravityState(snapshot) !== 'checking') return
        } catch {
          if (!cancelled) {
            setAntigravityStatus('unavailable')
            setAntigravityError('Não foi possível verificar o Antigravity.')
          }
          return
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [antigravityStatus, applyAntigravityState])

  useEffect(() => {
    let cancelled = false
    const wait = () => new Promise(resolve => setTimeout(resolve, 1000))

    ;(async () => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        try {
          const response = await fetch('/api/providers')
          const body = await response.json()
          if (!response.ok) throw new Error(body.error || 'Não foi possível verificar o Claude.')
          const primary = Array.isArray(body.profiles)
            ? body.profiles.find((profile: { id?: string }) => profile.id === 'primary')
            : undefined
          if (body.status !== 'settled' || !primary) {
            if (!cancelled) setClaudeStatus('checking')
            await wait()
            continue
          }
          if (!cancelled) {
            setClaudeStatus(primary.ready === true ? 'available' : 'unavailable')
            setClaudeError(typeof primary.issue === 'string' ? primary.issue : '')
          }
          return
        } catch (error) {
          if (!cancelled) {
            setClaudeStatus('checking')
            setClaudeError(error instanceof Error ? error.message : 'Não foi possível verificar o Claude.')
          }
          return
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (claudeCodeStatus !== 'checking') return
    let cancelled = false
    ;(async () => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 1000))
        if (cancelled) return
        try {
          const response = await fetch('/api/claude-code')
          const snapshot = await response.json()
          if (!response.ok) throw new Error(snapshot.error || 'Não foi possível verificar o Claude Code CLI.')
          if (applyClaudeCodeState(snapshot) !== 'checking') return
        } catch (error) {
          if (!cancelled) {
            setClaudeCodeStatus('unavailable')
            setClaudeCodeError(error instanceof Error ? error.message : 'Não foi possível verificar o Claude Code CLI.')
          }
          return
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [claudeCodeStatus, applyClaudeCodeState])

  const codexAvailable = codexStatus === 'available'

  // ------------------------------------------------------------ catálogo

  const refreshProviderCatalog = useCallback(async () => {
    const response = await fetch('/api/providers/models')
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Não foi possível ler o catálogo.')
    setCatalog(body)
    return body as ProviderCatalog
  }, [])

  const refreshAntigravityAgent = useCallback(async () => {
    const response = await fetch('/api/antigravity/agent')
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Não foi possível verificar a instalação do Antigravity.')
    applyAntigravityAgentState(body)
    return body
  }, [applyAntigravityAgentState])

  const runAntigravityAgentAction = useCallback(async (action: 'install' | 'update' | 'remove') => {
    if (antigravityAgentBusy) return
    setAntigravityAgentBusy(true)
    try {
      const response = await fetch(`/api/antigravity/agent/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          confirmation: `${action}-antigravity`,
          ...(action === 'remove' && antigravityAgentVersion ? { version: antigravityAgentVersion } : {}),
        }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || `Não foi possível ${action === 'install' ? 'instalar' : action === 'update' ? 'atualizar' : 'remover'} o Antigravity.`)
      if (body.agent) applyAntigravityAgentState(body.agent)
      if (body.antigravity) applyAntigravityState(body.antigravity)
      if (action !== 'remove') await refreshProviderCatalog()
      notifyInfo(action === 'install' ? 'Antigravity instalado.' : action === 'update' ? 'Antigravity atualizado.' : 'Antigravity removido.')
    } catch (error) {
      notifyError(error instanceof Error ? error.message : String(error))
      await refreshAntigravityAgent().catch(() => undefined)
    } finally {
      setAntigravityAgentBusy(false)
    }
  }, [antigravityAgentBusy, antigravityAgentVersion, applyAntigravityAgentState, applyAntigravityState, refreshAntigravityAgent, refreshProviderCatalog])

  useEffect(() => {
    void refreshAntigravityAgent().catch(error => {
      setAntigravityAgentStatus('unavailable')
      setAntigravityAgentError(error instanceof Error ? error.message : 'Não foi possível verificar o agente ACP.')
    })
  }, [refreshAntigravityAgent])

  useEffect(() => {
    void refreshProviderCatalog().catch(error => {
      /* O estado da barra lateral mostra a falha; sem erro duplicado na conversa. */
      console.warn(error.message)
    })
  }, [refreshProviderCatalog])

  // O discovery do Kiro termina em background. Quando ele deixa de estar em
  // `checking`, republique o catálogo para que os assentos recebam os modelos
  // reais, não apenas o estado atualizado da sidebar.
  useEffect(() => {
    if (kiroStatus === 'checking') return
    void refreshProviderCatalog().catch(error => {
      console.warn(error instanceof Error ? error.message : String(error))
    })
  }, [kiroStatus, refreshProviderCatalog])

  useEffect(() => {
    if (antigravityStatus === 'checking') return
    void refreshProviderCatalog().catch(error => {
      console.warn(error instanceof Error ? error.message : String(error))
    })
  }, [antigravityStatus, refreshProviderCatalog])

  useEffect(() => {
    if (codexStatus === 'checking') return
    // `/api/state` can arrive before the App Server discovery settles. Refresh
    // the authoritative catalog when that snapshot changes so the UI does not
    // rely only on the legacy Codex model fallback.
    void refreshProviderCatalog().catch(error => {
      console.warn(error instanceof Error ? error.message : String(error))
    })
  }, [codexStatus, refreshProviderCatalog])

  // Esforço pertence à família: ao trocar de modelo, restaura o nível de lá.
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
    const savedLevel = localStorage.getItem(effortKeyForSelection(catalog, codexModels, identity))
      ?? localStorage.getItem(effortKey(identity.modelId))
    setEffort(preferredEffort(supported, savedLevel ?? effort))
  }, [selectedModelValue, catalog, codexModels, effort])

  // ---------------------------------------------------------------- eventos

  const handleEvent = useCallback(
    (event: StreamEvent) => {
      const nextTurnStreamState = applyTurnStreamEvent(turnStreamStateRef.current, event)
      turnStreamStateRef.current = nextTurnStreamState
      switch (event.type) {
        case 'metadata': {
          if (event.permissionMode) setPermissionMode(event.permissionMode)
          setWorkingDirectory(event.cwd)
          setCommands(event.commands ?? [])
          setModels(event.models ?? [])
          break
        }
        case 'message': {
          dispatch({ ...event, live: true })
          const runtime = runtimeForProviderId(event.speakerRuntime ?? 'primary') ?? 'claude'
          updateAgentActivity(runtime, 'Resposta recebida')
          break
        }
        case 'activity': {
          dispatch(event)
          const runtime = runtimeForProviderId(event.speakerRuntime ?? 'primary') ?? 'claude'
          updateAgentActivity(runtime, `Usando ${event.toolName}`)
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
          dispatch({ ...event, live: true })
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
          setLiveMetrics(nextTurnStreamState.liveMetrics)
          break
        }

        case 'participant_status': {
          // B2 — estado ao vivo de cada assento; um painel desenhado inteiro
          // em cima disto. Sem o evento, os cartões ficam em queued.
          setParticipantLiveAvailable(nextTurnStreamState.participantLiveAvailable)
          setCurrentRound(nextTurnStreamState.currentRound)
          setParticipantStatuses(nextTurnStreamState.participantStatuses)
          break
        }
        case 'escalation': {
          dispatch(event)
          setStatus(`Fallback acionado: ${event.from} → ${event.to}`)
          notifyInfo(`Fallback acionado após ${event.trigger || 'a divergência'}.`)
          break
        }
        case 'consensus': {
          dispatch(event)
          if (event.phase === 'codex') {
            updateAgentActivity('codex', `Analisando · rodada ${event.round}`)
            setCurrentRound(typeof event.round === 'number' ? event.round : null)
          }
          if (event.phase === 'claude') updateAgentActivity('claude', `Revendo posição · rodada ${event.round}`)
          if (event.phase === 'kiro') {
            updateAgentActivity('kiro', `Revendo posição · rodada ${event.round}`)
            setCurrentRound(typeof event.round === 'number' ? event.round : null)
          }
          if (event.phase === 'antigravity') {
            updateAgentActivity('antigravity', `Revendo posição · rodada ${event.round}`)
            setCurrentRound(typeof event.round === 'number' ? event.round : null)
          }
          if (event.phase === 'reached') {
            updateAgentActivity('claude', 'Consenso alcançado')
            updateAgentActivity('codex', 'Consenso alcançado')
            updateAgentActivity('kiro', 'Consenso alcançado')
            updateAgentActivity('antigravity', 'Consenso alcançado')
          }
          if (event.phase === 'implementing') {
            // ACP implementers also run in their own runtime. The selector is
            // moved only when the catalog confirms the selected identity.
            if (event.runtime !== 'codex' && event.providerId) {
              const target = `${event.providerId}${IDENTITY_SEPARATOR}${event.modelId}`
              const exists = listModelsForRole('implementer', {
                catalog: catalogRef.current,
                models: [],
                codexModels: [],
              }).some(({ options }) =>
                options.some(option => `${option.providerId}${IDENTITY_SEPARATOR}${option.modelId}` === target),
              )
              if (exists) setSelectedModelValue(target)
            }
            setMode('chat')
            localStorage.setItem('claudebr:mode', 'chat')
            const implementingRuntime: RuntimeName = runtimeForProviderId(String(event.runtime ?? 'primary')) ?? 'claude'
            updateAgentActivity(
              implementingRuntime,
              `Implementando com ${event.modelLabel || event.providerLabel || 'Codex'}`,
            )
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
          if (event.type === 'context_ledger') setLedger(nextTurnStreamState.ledger)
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
          if (nextTurnStreamState.taskCostEvent) setTaskCost({ kind: 'shown', event: nextTurnStreamState.taskCostEvent })
          break
        }
        case 'done': {
          if (!receivedTaskCost.current) setTaskCost({ kind: 'unavailable' })
          if (event.sessionId) {
            setActiveSessionLabel(`Sessão ${String(event.sessionId).slice(0, 8)}`)
          }
          if (event.permissionMode) setPermissionMode(event.permissionMode)
          if (compactionInProgress.current) dispatch({ type: 'compaction', phase: 'completed' })
          updateAgentActivity('claude', 'Turno concluído')
          updateAgentActivity('codex', 'Aguardando conseno'.replace('conseno', 'consenso'))
          updateAgentActivity('kiro', 'Aguardando opinião')
          updateAgentActivity('antigravity', 'Aguardando opinião')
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
      const activeRuntime = runtimeForProviderId(payload.providerId)
      stopRequestedRef.current = false
      receivedTaskCost.current = false
      setTaskCost({ kind: 'hidden' })
      turnStreamStateRef.current = initialTurnStreamState
      setBusy(true)
      setStatus(`${runtimeLabel(activeRuntime)} está trabalhando…`)
      // O turno novo abre seus próprios medidores.
      setLiveMetrics({ costUsd: null, contextTokens: null })
      setCurrentRound(null)
      setParticipantStatuses({})
      setParticipantLiveAvailable(false)
      setTouchedFiles([])
      updateAgentActivity(activeRuntime, 'Analisando a solicitação')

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
          body: JSON.stringify(buildTurnRequest(payload)),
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
        dispatch({ type: '_finalize-streaming' })
        dispatch({ type: '_expire-interactions' })
        setBusy(false)
        setStatus(wasStopped ? 'Execução interrompida · resposta parcial preservada' : finalStatus)
        updateAgentActivity('claude', 'Aguardando nova tarefa')
        updateAgentActivity('codex', 'Aguardando consenso')
        updateAgentActivity('kiro', 'Aguardando opinião')
        updateAgentActivity('antigravity', 'Aguardando opinião')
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
            ...(typeof payload.translate === 'boolean' ? { translate: payload.translate } : {}),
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
    updateAgentActivity('codex', 'Interrupção solicitada')
    updateAgentActivity('kiro', 'Interrupção solicitada')
    updateAgentActivity('antigravity', 'Interrupção solicitada')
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
      const implementerOption = listModelsForRole('implementer', {
        catalog: catalogRef.current,
        models: [],
        codexModels: [],
      })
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
      for (const historyEvent of history) dispatch({ ...historyEvent, live: false })
      if (!history.length) {
        dispatch({ type: 'session-empty' })
      }
      window.requestAnimationFrame(() => scrollToBottom(true))
      setSessionLoaded(true)
      const session = detail.session
      setActiveSessionLabel(
        session ? (session.customTitle || session.summary || session.firstPrompt || 'Sessão sem título') : activeSessionLabel,
      )
      setStatus('Conversa retomada · envie uma mensagem para continuar')
    }
    window.addEventListener('consenso:resume-session', onResume)
    return () => window.removeEventListener('consenso:resume-session', onResume)
  }, [activeSessionLabel, scrollToBottom])

  // ---------------------------------------------------------------- boot

  const loadAppState = useCallback(async () => {
    setModelStatus('loading')
    setModelError('')
    try {
      const response = await fetch('/api/state')
      const state = await response.json()
      if (!response.ok) throw new Error(state.error || 'Não foi possível carregar os modelos.')
      setCatalog(state.providerCatalog ?? EMPTY_CATALOG)
      setWorkingDirectory(state.cwd)
      setCommands(state.commands ?? [])
      setModels(state.models ?? [])
      setPermissionMode(state.permissionMode || 'default')
      setModelError(typeof state.catalogError === 'string' ? state.catalogError : '')
      setModelStatus(state.catalogError ? 'error' : 'ready')
      applyCodexState(state.codex)
      applyKiroState(state.kiro)
      applyAntigravityState(state.antigravity)
      applyClaudeCodeState(state.claudeCode)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setModelStatus('error')
      setModelError(message)
      addError(message)
    }
  }, [applyCodexState, applyKiroState, applyAntigravityState, applyClaudeCodeState, addError])

  useEffect(() => {
    void loadAppState()
  }, [loadAppState])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const response = await fetch('/api/skills')
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || 'Não foi possível carregar as skills.')
        if (!Array.isArray(body.skills)) throw new Error('O catálogo de skills veio em formato inválido.')
        const next = parsePublicSkills(body.skills)
        if (!cancelled) {
          setSkills(next)
          setSkillsError('')
        }
      } catch (error) {
        if (!cancelled) {
          setSkills([])
          setSkillsError(error instanceof Error ? error.message : 'Não foi possível carregar as skills.')
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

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

  const showWelcome = !sessionLoaded && conversation.items.length === 0
  const conversationGroups = useMemo(() => groupDebateItems(conversation.items), [conversation.items])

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
  const orchestrationRuntime = (providerId: string): RuntimeName => {
    return runtimeForProviderId(providerId) ?? 'claude'
  }
  const mainIdentity = parseIdentity(selectedModelValue)
  const mainAccess: SeatSummary['access'] = mainIdentity.providerId === 'kiro'
    ? mode === 'consensus' ? 'repo-read' : 'repo-write'
    : mainIdentity.providerId === 'antigravity'
      ? 'opinion'
      : 'repo'
  const orchestrationSeats: SeatSummary[] = [
    {
      seat: 0,
      label: orchestrationLabel(selectedModelValue),
      runtime: orchestrationRuntime(mainIdentity.providerId),
      access: mainAccess,
      hasModel: Boolean(mainIdentity.modelId),
    },
    ...seats.map((seat, index) => {
      const identity = parseIdentity(seat.model)
      return {
        seat: index + 1,
        label: orchestrationLabel(seat.model),
        runtime: orchestrationRuntime(identity.providerId),
        access: (
          identity.providerId === 'kiro'
            ? mode === 'consensus' && seat.access === 'repo-read' ? 'repo-read' : 'opinion'
            : identity.providerId === 'antigravity'
              ? 'opinion'
              : seat.access === 'opinion' ? 'opinion' : 'repo'
        ) as SeatSummary['access'],
        hasModel: Boolean(identity.modelId),
      }
    }),
  ]

  // Em tela estreita o painel direito é uma gaveta independente do colapso
  // persistido do desktop; assim uma preferência antiga não abre uma gaveta vazia.
  const desktopRightCollapsed = rightCollapsed && !narrow
  const sessionVisualState = deriveSessionVisualState({ busy, statusText: status })
  const runtimeStatuses: RuntimeStatuses = {
    claude: { status: claudeStatus, ...(claudeError ? { detail: claudeError } : {}) },
    claudeCode: {
      status: claudeCodeStatus,
      ...(claudeCodeVersion ? { detail: `claude ${claudeCodeVersion}` } : {}),
      ...(claudeCodeError && !claudeCodeVersion ? { detail: claudeCodeError } : {}),
    },
    codex: { status: codexStatus, ...(codexError ? { detail: codexError } : {}) },
    kiro: {
      status: kiroStatus,
      ...(
        kiroStatus === 'available'
          ? (kiroVersion ? { detail: `kiro-cli ${kiroVersion}` } : {})
          : (kiroError ? { detail: kiroError } : {})
      ),
    },
    antigravity: {
      status: antigravityAgentStatus === 'not-installed' || antigravityAgentStatus === 'unsupported'
        ? 'unavailable'
        : antigravityStatus,
      ...(
        antigravityAgentStatus === 'not-installed'
          ? { label: 'Não instalado' }
          : antigravityAgentStatus === 'update-available'
            ? { label: 'Atualização disponível' }
            : antigravityAgentStatus === 'available'
              ? { label: 'Disponível' }
              : {}
      ),
      ...(
        antigravityAgentStatus === 'not-installed'
          ? { detail: 'Não instalado' }
          : antigravityAgentStatus === 'update-available'
            ? { detail: `Antigravity ${antigravityAgentVersion || antigravityVersion || 'instalado'} · atualização disponível` }
            : antigravityAgentStatus === 'available'
              ? (antigravityAgentVersion || antigravityVersion
                ? { detail: `Antigravity ${antigravityAgentVersion || antigravityVersion}${antigravityStatus === 'unavailable' && antigravityError ? ` · ${antigravityError}` : ''}` }
                : (antigravityError ? { detail: antigravityError } : {}))
            : antigravityStatus === 'available'
              ? (antigravityVersion ? { detail: `Antigravity ${antigravityVersion}` } : {})
              : (antigravityAgentError || antigravityError ? { detail: antigravityAgentError || antigravityError } : {})
      ),
      ...(
        antigravityAgentStatus === 'not-installed'
          ? { action: { label: antigravityAgentBusy ? 'Instalando…' : 'Instalar Antigravity', onClick: () => void runAntigravityAgentAction('install'), disabled: antigravityAgentBusy } }
          : antigravityAgentStatus === 'update-available'
            ? { action: { label: antigravityAgentBusy ? 'Atualizando…' : 'Atualizar', onClick: () => void runAntigravityAgentAction('update'), disabled: antigravityAgentBusy } }
            : {}
      ),
    },
  }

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
          ledger={ledger}
          sessionState={sessionVisualState}
          sessionStatusText={status}
          runtimeStatuses={runtimeStatuses}
          onOpenModels={() => setModal('providerModels')}
          onToggleGraph={() => setGraphOpen(open => !open)}
        />
        <SidebarTrigger className="app-left-mobile-trigger mobile-only fixed left-2 top-[calc(var(--topbar-h)+8px)] z-[25] hidden max-[820px]:inline-flex" />
      </SidebarProvider>

      <TopBar
        workingDirectory={workingDirectory}
        activeSessionLabel={activeSessionLabel}
        statusText={status}
        liveCostUsd={liveMetrics.costUsd}
        contextTokens={liveMetrics.contextTokens}
        sessionState={sessionVisualState}
        onOpenSessions={() => setModal('sessions')}
        onToggleRightDrawer={() => setRightDrawerOpen(open => !open)}
      />
      <main className="app-center row-start-2 flex min-w-0 min-h-0 flex-col overflow-hidden">
        <div className={`workspace relative grid min-w-0 min-h-0 grid-cols-[minmax(0,1fr)_0] grid-rows-[minmax(0,1fr)_auto] transition-[grid-template-columns] duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)]${graphOpen ? ' graph-open grid-cols-[minmax(0,1fr)_minmax(340px,420px)]' : ''}`} id="workspace">
          {/* O botão de retorno âncora aqui, dentro da área da conversa: no
              workspace ele caía abaixo do composer, sobre os controles. */}
          <div className="relative col-start-1 row-start-1 min-w-0 min-h-0">
            <section
              className="conversation h-full min-w-0 min-h-0 overflow-y-auto scroll-smooth px-[max(24px,calc((100%-var(--measure))/2))] pb-5 pt-6 text-sm max-[820px]:px-3 max-[820px]:pb-2.5 max-[820px]:pt-4"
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

            {conversationGroups.map(group => {
              if (group.kind === 'single') {
                const item = group.item
                return (
                  <ConversationItemRenderer
                    key={item.kind === 'interaction' ? item.interactionId : item.id}
                    item={item}
                    richMarkdown={richMarkdown}
                    streamReveal={streamReveal}
                    onInteractionReply={handleInteractionReply}
                    turnCostUsd={liveMetrics.costUsd}
                  />
                )
              }
              // Fila de debate: separador de rodada + posições lado a lado.
              const key = `debate:${group.main[0]!.id}`
              const activeDebate = group.main.some(item => item.live === true || item.streamed === true)
              return (
                <ConversationItemMotion key={key} active={activeDebate}>
                  <Fragment>
                    {group.round !== null && <RoundSeparator round={group.round} />}
                    <DebateRoundRow main={group.main} richMarkdown={richMarkdown} streamReveal={streamReveal} />
                    {group.aside
                      .filter((entry): entry is Extract<ConversationItem, { kind: 'codex-reasoning' }> => entry.kind === 'codex-reasoning')
                      .map(entry => (
                        <CodexReasoningCard key={entry.key} item={entry} />
                      ))}
                  </Fragment>
                </ConversationItemMotion>
              )
            })}
            <GenerationIndicator
              busy={busy}
              status={status}
              responseRevealing={(() => {
                const last = conversation.items[conversation.items.length - 1]
                return Boolean(last && (last.kind === 'assistant' || last.kind === 'codex-message') && last.live)
              })()}
            />
            </section>

            {!following && (
              <button
                className="new-content-button absolute bottom-3 left-1/2 z-[4] inline-flex -translate-x-1/2 items-center rounded-full border border-action bg-action px-3.5 py-1.5 text-[11.5px] font-semibold text-white shadow-panel transition hover:bg-action-hover"
                id="new-content-button"
                type="button"
                onClick={() => scrollToBottom(true)}
              >
                Novas mensagens <span aria-hidden="true">↓</span>
              </button>
            )}
          </div>

          <PromptLibraryPanel
            open={libraryOpen}
            onOpenChange={setLibraryOpen}
            selection={librarySelection}
            onSelectionChange={setLibrarySelection}
            onAttachPrompt={() => document.querySelector<HTMLTextAreaElement>('#prompt')?.focus()}
            skills={skills}
            skillsError={skillsError}
          />

          <Composer
            busy={busy}
            taskCost={taskCost}
            codexAvailable={codexAvailable}
            modelStatus={modelStatus}
            modelError={modelError}
            onRetryModels={() => { void loadAppState() }}
            catalog={catalog}
            commands={commands}
            models={models}
            codexModels={codexModels}
            selectedModelValue={selectedModelValue}
            effort={effort}
            permissionMode={permissionMode}
            mode={mode}
            onModeChange={next => {
              setMode(next)
              localStorage.setItem('claudebr:mode', next)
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
              if (identity.modelId) {
                localStorage.setItem(effortKeyForSelection(catalog, codexModels, identity), level)
              }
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
