/**
 * Estado da conversa: eventos do fluxo (stream NDJSON e histórico persistido)
 * reduzem a uma lista ordenada de itens renderizáveis.
 *
 * Portado de `web/app.js`. Os pontos delicados vêm junto:
 * - cards de raciocínio do Codex são chaveados por rodada e substituídos no lugar;
 * - cards de atividade são chaveados por itemId quando o app-server anuncia
 *   `started` e depois `completed` para o mesmo item;
 * - o cartão de consumo acumula linhas até o evento de totais fechar;
 * - compactação tem um card ativo por vez, criado a cada novo `started`.
 */

export type DiffPreviewData = {
  path: string
  operation?: string
  removed?: string[]
  added?: string[]
  truncated?: boolean
}

export type UsageTotalData = {
  estimatedCostUsd: number
  limitUsd: number
  unpricedRounds?: number
  stoppedByBudget?: number
  contextTokens: number
  cacheReadTokens?: number
  outputTokens: number
}

export type PermissionEvent = {
  id: string
  kind: 'permission'
  toolName: string
  diff?: DiffPreviewData
  planHtml?: string
  details?: Record<string, unknown>
  canSession?: boolean
  canPersist?: boolean
}

export type QuestionEvent = {
  id: string
  kind: 'question'
  questions: Array<{
    question: string
    options: Array<{ label: string; description: string }>
    multiSelect?: boolean
  }>
}

export type CodexElicitationEvent = {
  id: string
  kind: 'codex_elicitation'
  serverName: string
  message: string
  mode?: string
  url?: string
  requestedSchema?: {
    properties?: Record<string, Record<string, unknown>>
    required?: string[]
  }
}

export type OptionChoiceEvent = {
  id: string
  kind: 'implementer_choice' | 'review_decision' | 'draft_choice'
  options: Array<{
    label: string
    description?: string
    providerLabel?: string
    /** Níveis de esforço/thinking que o modelo declara; ausente = não configurável. */
    efforts?: string[]
  }>
  reviews?: Array<{ providerLabel: string; label: string; parecer: string }>
  roundOfOrigin?: number
  plan?: string
}

/** Portão humano do Consenso (ex-modo Planejamento): o humano decide o destino do plano acordado. */
export type PlanDecisionEvent = {
  id: string
  kind: 'plan_decision'
  plan: string
  message: string
  improvements?: string[]
}

export type InteractionEvent =
  | PermissionEvent
  | QuestionEvent
  | CodexElicitationEvent
  | OptionChoiceEvent
  | PlanDecisionEvent

export type InteractionStatus = 'active' | 'answered' | 'denied' | 'expired'

export type ConversationItem =
  | {
      kind: 'user'
      id: number
      text: string
      attachments: Array<{ name: string; previewUrl?: string; mediaType?: string; marker?: number }>
      instructions: string[]
      steering?: boolean
      delivery?: string
      deliveryFailed?: boolean
    }
  | {
      kind: 'assistant'
      id: number
      html: string
      text?: string
      live?: boolean
      /**
       * Item reconstruído de deltas (`claude_delta`): atualiza em tempo real e
       * é substituído pela mensagem final quando ela chega.
       */
      streamed?: boolean
      timestamp?: number
      model?: string
      requestedModel?: string
      origin?: 'brain' | 'participant' | 'debate'
      speakerLabel?: string
      speakerRuntime?: 'claude' | 'codex' | 'kiro' | 'antigravity'
    }
  | {
      kind: 'codex-message'
      id: number
      html: string
      text?: string
      live?: boolean
      streamed?: boolean
      timestamp?: number
      round?: number
      model?: string
      origin?: 'brain' | 'participant' | 'debate'
      speakerLabel?: string
      speakerRuntime?: 'claude' | 'codex' | 'kiro' | 'antigravity'
    }
  | {
      kind: 'codex-reasoning'
      id: number
      key: string
      round?: number
      summary: string
      raw?: string
      rawText?: string
      completed: boolean
    }
  | {
      kind: 'activity'
      id: number
      key?: string
      agent?: string
      speakerRuntime?: 'claude' | 'codex' | 'kiro' | 'antigravity'
      toolName: string
      details?: string
      diff?: DiffPreviewData
      lifecycle?: string
      open?: boolean
    }
  | { kind: 'consensus-status'; id: number; phase: string; label: string }
  | { kind: 'review-status'; id: number; index: number; providerLabel: string; label: string }
  | {
      kind: 'implementation-review-status'
      id: number
      modelLabel: string
      runtime?: 'claude' | 'codex' | 'kiro' | 'antigravity'
    }
  | {
      kind: 'review-card'
      id: number
      title: string
      parecer: string
      open: boolean
    }
  | {
      kind: 'plan'
      id: number
      agreed: boolean
      round: number
      text: string
      improvements?: string[]
    }
  | {
      kind: 'usage'
      id: number
      rounds: string[]
      partialLabel?: string
      total?: UsageTotalData
      closed: boolean
    }
  | {
      kind: 'compaction'
      id: number
      phase: 'running' | 'completed' | 'recovered' | 'failed'
      heading: string
      body: string
      meta: string
    }
  | {
      kind: 'interaction'
      id: number
      interactionId: string
      event: InteractionEvent
      status: InteractionStatus
      result?: string
    }
  | { kind: 'notice'; id: number; variant: string; text: string; omniRouteAction?: boolean }
  | { kind: 'error'; id: number; message: string }
  | { kind: 'translation-warning'; id: number; message: string }
  | { kind: 'session-empty'; id: number }

export type StreamEvent = Record<string, any> & { type: string }

export type ConversationState = {
  items: ConversationItem[]
  nextId: number
  /** Cartão de consumo aberto: linhas parciais acumulam nele até o total. */
  activeUsageId: number | null
  /** Card de compactação em andamento; um novo `started` abre outro. */
  activeCompactionId: number | null
}

export const initialConversation: ConversationState = {
  items: [],
  nextId: 1,
  activeUsageId: null,
  activeCompactionId: null,
}

const CONSENSUS_LABELS: Record<string, string> = {
  preparing: 'Claude preparando a posição inicial · Codex aguardando',
  ready: 'Plano acordado · escolha quem implementa',
  preparation_incomplete:
    'Claude não produziu uma posição utilizável dentro do limite configurado.',
  implementation_declined: 'Plano acordado e guardado, sem implementação.',
  implementation_unavailable: 'Plano acordado, mas nenhum modelo disponível para implementar.',
  plan_invalid: 'A posição aceita não continha um plano válido; o debate continua.',
  // Os três que o debate aprendeu rodando algo em vez de discutir.
  proof_grounded: 'Prova do plano executada e falhou hoje',
  proof_refuted: 'A prova do plano já passa hoje; o consenso não fecha.',
  proof_inconclusive: 'A prova do plano não pôde ser executada.',
  convergence_attempt:
    'Divergência persistente: tentativa de convergência dirigida antes do fallback do cérebro.',
  re_debate: 'Novo ciclo de debate iniciado com os pareceres como contexto',
  unavailable: 'Codex indisponível · use Somente Claude',
}

function consensusLabel(event: Record<string, any>): string {
  if (event.phase === 'started') return `Debate Claude ↔ Codex iniciado · até ${event.rounds} rodadas`
  if (event.phase === 'codex') return `Codex em ação · rodada ${event.round}`
  if (event.phase === 'claude') return `Claude em ação · rodada ${event.round}`
  if (event.phase === 'kiro') return `Kiro em ação · rodada ${event.round}`
  if (event.phase === 'antigravity') return `Antigravity em ação · rodada ${event.round}`
  if (event.phase === 'reached') return `Consenso alcançado na rodada ${event.round}`
  if (event.phase === 'implementing')
    return `Implementação iniciada em ${event.modelLabel || event.providerLabel || 'Codex'}`
  if (event.phase === 'impasse') return `Sem consenso após ${event.rounds} rodadas`
  return CONSENSUS_LABELS[event.phase] || event.message || 'Estado do debate atualizado.'
}

function append(state: ConversationState, item: ConversationItem): ConversationState {
  return { ...state, items: [...state.items, item], nextId: state.nextId + 1 }
}

/** Substitui no lugar o item com a mesma chave estável (ou acrescenta). */
function upsertByKey(
  state: ConversationState,
  key: string,
  make: (id: number) => ConversationItem,
): ConversationState {
  const index = state.items.findIndex(item => 'key' in item && item.key === key)
  if (index < 0) return append(state, make(-1))
  const items = state.items.slice()
  const existing = items[index]!
  const replacement = make('id' in existing ? existing.id : -1)
  // Um card substituído perde `open` forçado só se nunca teve conteúdo; manter
  // simples: substituição direta preserva posição.
  items[index] = { ...replacement, id: replacement.id >= 0 ? replacement.id : state.nextId }
  if (replacement.id < 0) return { ...state, items, nextId: state.nextId + 1 }
  return { ...state, items }
}

function updateById(
  state: ConversationState,
  id: number,
  patch: (item: ConversationItem) => ConversationItem,
): ConversationState {
  return {
    ...state,
    items: state.items.map(item => (item.id === id ? patch(item) : item)),
  }
}

export function stripChatConsensusLines(text: string): string {
  return text
    .split('\n')
    .filter(line => {
      const trimmed = line.trim()
      if (/^CONSENSO:\s*(SIM|NÃO|NAO)$/i.test(trimmed)) return false
      if (/^MELHORIA:/i.test(trimmed)) return false
      if (/^BLOQUEIO:/i.test(trimmed)) return false
      return true
    })
    .join('\n')
    .trim()
}

export function applyConversationEvent(
  state: ConversationState,
  event: StreamEvent,
): ConversationState {
  switch (event.type) {
    case 'message':
    case 'assistant': {
      // A mensagem final substitui a linha que estava sendo reconstruída de
      // deltas no lugar — nunca em duplicata abaixo dela.
      const origin = event.origin
      const speakerLabel = event.speakerLabel
      const speakerRuntime = event.speakerRuntime
      const isChat = origin === 'brain' || origin === 'participant'
      const rawText =
        typeof event.text === 'string'
          ? isChat
            ? stripChatConsensusLines(event.text)
            : event.text
          : undefined
      const last = state.items[state.items.length - 1]
      if (last && last.kind === 'assistant' && last.streamed) {
        return updateById(state, last.id, item =>
          item.kind === 'assistant'
            ? {
                ...item,
                html: event.html,
                text: rawText !== undefined ? rawText : item.text,
                live: false,
                streamed: false,
                timestamp: typeof event.timestamp === 'number' ? event.timestamp : item.timestamp,
                model: event.model,
                requestedModel: event.requestedModel,
                origin,
                speakerLabel,
                speakerRuntime,
              }
            : item,
        )
      }
      // O estado de boas-vindas é derivado: lista vazia e sessão não carregada.
      return append(state, {
        kind: 'assistant',
        id: state.nextId,
        html: event.html,
        ...(rawText !== undefined ? { text: rawText } : {}),
        ...(event.live === true ? { live: true } : {}),
        ...(typeof event.timestamp === 'number' ? { timestamp: event.timestamp } : {}),
        model: event.model,
        requestedModel: event.requestedModel,
        origin,
        speakerLabel,
        speakerRuntime,
      })
    }
    case 'claude_delta': {
      // Streaming real: o delta estende a linha corrente ou abre uma nova.
      const delta = typeof event.delta === 'string' ? event.delta : ''
      if (!delta) return state
      const last = state.items[state.items.length - 1]
      if (last && last.kind === 'assistant' && last.streamed) {
        return updateById(state, last.id, item =>
          item.kind === 'assistant'
            ? {
                ...item,
                text: (item.text ?? '') + delta,
                live: true,
                ...(event.origin ? { origin: event.origin } : {}),
                ...(event.speakerLabel ? { speakerLabel: event.speakerLabel } : {}),
                ...(event.speakerRuntime ? { speakerRuntime: event.speakerRuntime } : {}),
              }
            : item,
        )
      }
      return append(state, {
        kind: 'assistant',
        id: state.nextId,
        html: '',
        text: delta,
        live: true,
        streamed: true,
        ...(event.origin ? { origin: event.origin } : {}),
        ...(event.speakerLabel ? { speakerLabel: event.speakerLabel } : {}),
        ...(event.speakerRuntime ? { speakerRuntime: event.speakerRuntime } : {}),
      })
    }
    case 'user': {
      // Linha otimista do envio chega com id negativo explícito e o preserva,
      // para o rótulo de entrega poder ser atualizado depois.
      const id = typeof event.id === 'number' && event.id < 0 ? event.id : state.nextId
      return {
        ...append(state, {
          kind: 'user',
          id,
          text: event.text ?? '',
          attachments: event.attachments ?? event.images ?? [],
          instructions: event.instructions ?? [],
        }),
        // append sempre incrementa nextId; para ids negativos não gastamos id.
        nextId: id === state.nextId ? state.nextId + 1 : state.nextId,
      }
    }
    case 'codex_message': {
      const origin = event.origin
      const speakerLabel = event.speakerLabel
      const speakerRuntime = event.speakerRuntime
      const isChat = origin === 'brain' || origin === 'participant'
      const rawText =
        typeof event.text === 'string'
          ? isChat
            ? stripChatConsensusLines(event.text)
            : event.text
          : undefined
      const last = state.items[state.items.length - 1]
      if (last && last.kind === 'assistant' && last.streamed) {
        return updateById(state, last.id, item => ({
          kind: 'codex-message',
          id: item.id,
          html: event.html,
          ...(rawText !== undefined ? { text: rawText } : {}),
          live: false,
          timestamp: typeof event.timestamp === 'number' ? event.timestamp : undefined,
          round: event.round,
          model: event.model,
          origin,
          speakerLabel,
          speakerRuntime,
        }))
      }
      return append(state, {
        kind: 'codex-message',
        id: state.nextId,
        html: event.html,
        ...(rawText !== undefined ? { text: rawText } : {}),
        ...(event.live === true ? { live: true } : {}),
        ...(typeof event.timestamp === 'number' ? { timestamp: event.timestamp } : {}),
        round: event.round,
        model: event.model,
        origin,
        speakerLabel,
        speakerRuntime,
      })
    }
    case 'codex_reasoning':
    case 'codex_reasoning_complete': {
      // O app-server não tem rodada na implementação: o rótulo cai para "implementação".
      const key = `reasoning:${event.round ?? 'impl'}`
      return upsertByKey(state, key, id => ({
        kind: 'codex-reasoning',
        id,
        key,
        round: event.round,
        summary: String(event.text ?? ''),
        rawText: event.rawText,
        raw: event.raw,
        completed: true,
      }))
    }
    case 'codex_reasoning_delta': {
      const key = `reasoning:${event.round ?? 'impl'}`
      const existingIndex = state.items.findIndex(item => 'key' in item && item.key === key)
      if (existingIndex < 0) {
        return append(state, {
          kind: 'codex-reasoning',
          id: state.nextId,
          key,
          round: event.round,
          summary: String(event.delta ?? ''),
          completed: false,
        })
      }
      return updateById(state, state.items[existingIndex]!.id, item => {
        if (item.kind !== 'codex-reasoning') return item
        return { ...item, summary: item.summary + String(event.delta ?? '') }
      })
    }
    case 'activity':
    case 'codex_activity': {
      const agent = event.type === 'codex_activity' ? 'Codex' : undefined
      const base = {
        agent,
        ...(event.speakerRuntime ? { speakerRuntime: event.speakerRuntime } : {}),
        toolName: event.type === 'codex_activity' ? event.name : event.toolName,
        details: event.details,
        diff: event.diff,
      }
      const open = Boolean(event.diff)
      if (!event.itemId) {
        return append(state, {
          kind: 'activity',
          id: state.nextId,
          ...base,
          open,
        })
      }
      return upsertByKey(state, `item:${event.itemId}`, id => ({
        kind: 'activity',
        id,
        key: `item:${event.itemId}`,
        ...base,
        lifecycle: event.lifecycle,
        open,
      }))
    }
    case 'consensus': {
      return append(state, {
        kind: 'consensus-status',
        id: state.nextId,
        phase: event.phase,
        label: consensusLabel(event),
      })
    }
    case 'escalation': {
      return append(state, {
        kind: 'consensus-status',
        id: state.nextId,
        phase: 'escalation',
        label: `Fallback acionado após ${event.trigger || 'a divergência'}: ${event.from} → ${event.to}`,
      })
    }
    case 'review': {
      if (event.phase === 'started') {
        return append(state, {
          kind: 'review-status',
          id: state.nextId,
          index: event.index,
          providerLabel: event.providerLabel,
          label: event.label,
        })
      }
      return append(state, {
        kind: 'review-card',
        id: state.nextId,
        title: `Parecer do revisor ${event.index + 1} · ${event.providerLabel} / ${event.label}`,
        parecer: event.parecer,
        open: true,
      })
    }
    case 'implementation_review': {
      if (event.phase === 'started') {
        return append(state, {
          kind: 'implementation-review-status',
          id: state.nextId,
          modelLabel: event.modelLabel,
          ...(event.runtime === 'codex' || event.runtime === 'kiro' || event.runtime === 'antigravity'
            ? { runtime: event.runtime }
            : {}),
        })
      }
      if (event.phase === 'failed') {
        return append(state, {
          kind: 'consensus-status',
          id: state.nextId,
          phase: 'implementation_incomplete',
          label: `A revisão da implementação falhou (${event.modelLabel}): ${event.message}. O código implementado continua no lugar.`,
        })
      }
      const runtimeLabel = event.runtime === 'kiro'
        ? 'Kiro'
        : event.runtime === 'antigravity'
          ? 'Antigravity'
          : event.runtime === 'claude'
            ? 'Claude'
            : 'Codex'
      return append(state, {
        kind: 'review-card',
        id: state.nextId,
        title: `Parecer sobre a implementação · ${runtimeLabel} / ${event.modelLabel}`,
        parecer: event.parecer,
        open: true,
      })
    }
    case 'consensus_plan':
    case 'consensus_draft': {
      return append(state, {
        kind: 'plan',
        id: state.nextId,
        agreed: event.type === 'consensus_plan',
        round: event.type === 'consensus_plan' ? event.round : event.roundOfOrigin,
        text: event.plan,
        ...(Array.isArray(event.improvements) ? { improvements: event.improvements } : {}),
      })
    }
    case 'usage': {
      if (event.scope === 'round') {
        if (state.activeUsageId === null) {
          const usage: ConversationItem = {
            kind: 'usage',
            id: state.nextId,
            rounds: [String(event.text)],
            partialLabel: event.label,
            closed: false,
          }
          return {
            ...append(state, usage),
            activeUsageId: state.nextId,
          }
        }
        return updateById(state, state.activeUsageId, item => {
          if (item.kind !== 'usage') return item
          return {
            ...item,
            rounds: [...item.rounds, String(event.text)],
            partialLabel: event.label,
          }
        })
      }
      if (state.activeUsageId === null) {
        const usage: ConversationItem = {
          kind: 'usage',
          id: state.nextId,
          rounds: [],
          total: event as unknown as UsageTotalData,
          closed: true,
        }
        return append(state, usage)
      }
      const updated = updateById(state, state.activeUsageId, item =>
        item.kind === 'usage' ? { ...item, total: event as unknown as UsageTotalData, closed: true } : item,
      )
      return { ...updated, activeUsageId: null }
    }
    case 'compaction': {
      return applyCompaction(state, event)
    }
    case 'translation_warning': {
      return append(state, {
        kind: 'translation-warning',
        id: state.nextId,
        message: event.message || 'O texto original foi preservado e enviado ao Claude.',
      })
    }
    case 'interaction': {
      return append(state, {
        kind: 'interaction',
        id: state.nextId,
        interactionId: event.id,
        event: event as unknown as InteractionEvent,
        status: 'active',
      })
    }
    case 'provider_transfer':
    case 'round_limit':
    case 'provider_transfer_failed': {
      const text =
        event.type === 'provider_transfer_failed'
          ? `Transferência não concluída: ${event.message}`
          : event.text
      return append(state, {
        kind: 'notice',
        id: state.nextId,
        variant:
          event.type === 'round_limit' ? 'limit' : event.type === 'provider_transfer_failed' ? 'failure' : 'transfer',
        text,
      })
    }
    case 'provider_failure': {
      return append(state, {
        kind: 'notice',
        id: state.nextId,
        variant: 'failure',
        text:
          `Falha em ${event.providerLabel ?? event.providerId}${event.modelId ? ` / ${event.modelId}` : ''}` +
          `${event.category ? ` (${event.category})` : ''}: ${event.message}`,
        omniRouteAction: event.canContinueWithImplementer === true,
      })
    }
    case 'error': {
      return append(state, { kind: 'error', id: state.nextId, message: event.message })
    }
    case 'session-empty': {
      return append(state, { kind: 'session-empty', id: state.nextId })
    }
    default:
      return state
  }
}

function applyCompaction(state: ConversationState, event: StreamEvent): ConversationState {
  if (event.phase === 'started') {
    if (state.activeCompactionId !== null) return state
    const item: ConversationItem = {
      kind: 'compaction',
      id: state.nextId,
      phase: 'running',
      heading: 'Compactando contexto',
      body: 'Resumindo a conversa para liberar espaço sem perder as decisões importantes…',
      meta: 'Em andamento',
    }
    return { ...append(state, item), activeCompactionId: state.nextId }
  }
  if (state.activeCompactionId === null) return state
  let patched: ConversationItem | undefined
  const updated = updateById(state, state.activeCompactionId, item => {
    if (item.kind !== 'compaction') return item
    if (event.phase === 'completed') {
      patched = {
        ...item,
        phase: 'completed',
        heading: 'Contexto compactado',
        body: 'O resumo foi criado e a sessão está pronta para continuar.',
        meta:
          Number.isFinite(event.preTokens) && Number.isFinite(event.postTokens)
            ? `${Number(event.preTokens).toLocaleString('pt-BR')} → ${Number(event.postTokens).toLocaleString('pt-BR')} tokens`
            : 'Compactação concluída',
      }
    } else if (event.phase === 'recovered') {
      patched = {
        ...item,
        phase: 'completed',
        heading: 'Contexto renovado',
        body: event.message || 'A sessão técnica foi renovada para liberar espaço.',
        meta: 'Envie a próxima mensagem para continuar',
      }
    } else if (event.phase === 'failed') {
      patched = {
        ...item,
        phase: 'failed',
        heading: 'Não foi possível compactar',
        body: event.error || 'O Claude Code não concluiu a compactação.',
        meta: 'Falha na compactação',
      }
    }
    return patched ?? item
  })
  return { ...updated, activeCompactionId: null }
}

export function resetConversation(): ConversationState {
  return { ...initialConversation, nextId: initialConversation.nextId }
}

/** Métricas ao vivo da barra superior (U2), movidas pelos eventos `usage`. */
export type LiveMetrics = { costUsd: number | null; contextTokens: number | null }

export function applyLiveUsage(
  metrics: LiveMetrics,
  event: Record<string, any>,
): LiveMetrics {
  const next = { ...metrics }
  if (event.type !== 'usage') return next
  if (event.scope === 'round') {
    if (typeof event.costUsd === 'number' && event.costUsd > 0) {
      next.costUsd = (next.costUsd ?? 0) + Number(event.costUsd)
    }
    if (typeof event.contextTokens === 'number') next.contextTokens = Number(event.contextTokens)
  } else {
    if (typeof event.estimatedCostUsd === 'number') next.costUsd = Number(event.estimatedCostUsd)
    if (typeof event.contextTokens === 'number') next.contextTokens = Number(event.contextTokens)
  }
  return next
}

export function markDelivery(
  state: ConversationState,
  id: number,
  label: string,
  failed = false,
): ConversationState {
  return updateById(state, id, item =>
    item.kind === 'user' ? { ...item, delivery: label, deliveryFailed: failed } : item,
  )
}

export function resolveInteraction(
  state: ConversationState,
  interactionId: string,
  result: string,
  status: Exclude<InteractionStatus, 'active'>,
): ConversationState {
  return {
    ...state,
    items: state.items.map(item =>
      item.kind === 'interaction' && item.interactionId === interactionId
        ? { ...item, status, result }
        : item,
    ),
  }
}

export function expireInteractions(
  state: ConversationState,
  message = 'Interação encerrada.',
): ConversationState {
  let changed = false
  const items = state.items.map(item => {
    if (item.kind !== 'interaction' || item.status !== 'active') return item
    changed = true
    return { ...item, status: 'expired' as const, result: message }
  })
  return changed ? { ...state, items } : state
}

/**
 * Fecha linhas que ficaram em streaming (fim de turno, erro, interrupção):
 * o texto parcial já recebido permanece, sem estado "ao vivo" pendente.
 */
export function finalizeStreamingItems(state: ConversationState): ConversationState {
  let changed = false
  const items = state.items.map(item => {
    if ((item.kind === 'assistant' || item.kind === 'codex-message') && item.streamed) {
      changed = true
      return { ...item, streamed: false, live: false }
    }
    return item
  })
  return changed ? { ...state, items } : state
}

/* ─── U4: agrupamento dos debatedores de uma rodada ──────────────────────
   Os participantes da mesma rodada aparecem lado a lado, não empilhados
   como mensagens. Função pura para ser testável sem renderizar a App. */

export type DebateMainItem = Extract<ConversationItem, { kind: 'assistant' | 'codex-message' }>

export type DebateGroup =
  | { kind: 'single'; item: ConversationItem }
  | {
      kind: 'debate'
      /** Rodada conhecida a partir de `codex-message.round`; null se desconhecida. */
      round: number | null
      /** Posições dos debatedores — renderizadas lado a lado. */
      main: DebateMainItem[]
      /** Raciocínios intermediários — renderizados após a fila, recolhíveis. */
      aside: ConversationItem[]
    }

/**
 * Agrupa sequências de posições (assistant + codex-message) em filas de
 * debate. Itens auxiliares (codex-reasoning) não quebram a fila: vão para
 * `aside` e aparecem depois. Qualquer outro item encerra a fila corrente.
 */
export function groupDebateItems(items: ConversationItem[]): DebateGroup[] {
  const groups: DebateGroup[] = []
  let main: DebateMainItem[] = []
  let aside: ConversationItem[] = []
  let round: number | null = null

  function flush() {
    if (main.length === 0) return
    if (main.length === 1 && aside.length === 0) {
      groups.push({ kind: 'single', item: main[0]! })
    } else {
      groups.push({ kind: 'debate', round, main, aside })
    }
    main = []
    aside = []
    round = null
  }

  for (const item of items) {
    if (item.kind === 'assistant' || item.kind === 'codex-message') {
      if (item.origin === 'brain' || item.origin === 'participant') {
        flush()
        groups.push({ kind: 'single', item })
      } else {
        if (item.kind === 'codex-message' && typeof item.round === 'number') round = item.round
        main.push(item)
      }
    } else if (item.kind === 'codex-reasoning' && main.length > 0) {
      aside.push(item)
    } else {
      flush()
      groups.push({ kind: 'single', item })
    }
  }
  flush()
  return groups
}
