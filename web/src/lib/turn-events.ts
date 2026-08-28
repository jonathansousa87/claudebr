import { applyLiveUsage, type LiveMetrics, type StreamEvent } from '@/state/conversation'
import type { ParticipantState } from '@/components/product/ParticipantCard'
import type { LedgerEntry } from '@/components/Sidebar'

export type ParticipantStatusSnapshot = {
  state: ParticipantState
  verdict?: 'agreed' | 'agreed_with_improvements' | 'objected'
  evidence?: number
  round?: number
}

export type TurnStreamState = {
  liveMetrics: LiveMetrics
  participantStatuses: Record<string, ParticipantStatusSnapshot>
  participantLiveAvailable: boolean
  currentRound: number | null
  ledger: LedgerEntry[] | null
  taskCostEvent: StreamEvent | null
  lastEscalation: { trigger?: string; round?: number; from?: string; to?: string } | null
}

export const initialTurnStreamState: TurnStreamState = {
  liveMetrics: { costUsd: null, contextTokens: null },
  participantStatuses: {},
  participantLiveAvailable: false,
  currentRound: null,
  ledger: null,
  taskCostEvent: null,
  lastEscalation: null,
}

function seatKey(value: unknown): string | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? String(value) : null
}

/** Reduz apenas o estado auxiliar que o painel deriva do stream do turno. */
export function applyTurnStreamEvent(state: TurnStreamState, event: StreamEvent): TurnStreamState {
  switch (event.type) {
    case 'usage':
      return { ...state, liveMetrics: applyLiveUsage(state.liveMetrics, event) }
    case 'participant_status': {
      const key = seatKey(event.seat)
      if (key === null) return state
      return {
        ...state,
        participantLiveAvailable: true,
        currentRound: typeof event.round === 'number' ? event.round : state.currentRound,
        participantStatuses: {
          ...state.participantStatuses,
          [key]: {
            state: event.state,
            verdict: event.verdict,
            evidence: event.evidence,
            round: event.round,
          },
        },
      }
    }
    case 'context_ledger':
      return {
        ...state,
        ledger: Array.isArray(event.entries) ? (event.entries as LedgerEntry[]) : [],
      }
    case 'task_cost':
      return { ...state, taskCostEvent: event }
    case 'escalation':
      return {
        ...state,
        lastEscalation: {
          trigger: event.trigger,
          round: event.round,
          from: event.from,
          to: event.to,
        },
      }
    default:
      return state
  }
}
