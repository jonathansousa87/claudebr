import type { RoundUsage } from './turn-usage.js'
import type { TaskTelemetry, WorkflowSessionStore } from './workflow-sessions.js'

export type TaskRoundUsage = {
  priced: boolean
  costUsd?: number
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
}

export type TaskUsageSummary = {
  estimatedCostUsd: number | null
  unpricedRounds: number
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  rounds: number
}

function completeSum(rounds: TaskRoundUsage[], key: keyof Pick<TaskRoundUsage, 'inputTokens' | 'outputTokens' | 'cacheReadTokens'>): number | null {
  if (!rounds.length || rounds.some(round => round[key] === undefined)) return null
  return rounds.reduce((total, round) => total + (round[key] ?? 0), 0)
}

/**
 * Turns are made of heterogeneous runtime calls. A Claude result can expose
 * usage while a Codex result currently cannot, so an aggregate is only
 * numeric for a token class when every completed round reported that class.
 * Zero remains a real measurement; absence remains null.
 */
export function summarizeTaskUsage(rounds: TaskRoundUsage[]): TaskUsageSummary {
  const priced = rounds.filter(round => round.priced && round.costUsd !== undefined)
  return {
    estimatedCostUsd: priced.length
      ? priced.reduce((total, round) => total + (round.costUsd ?? 0), 0)
      : null,
    unpricedRounds: rounds.filter(round => !round.priced || round.costUsd === undefined).length,
    inputTokens: completeSum(rounds, 'inputTokens'),
    outputTokens: completeSum(rounds, 'outputTokens'),
    cacheReadTokens: completeSum(rounds, 'cacheReadTokens'),
    rounds: rounds.length,
  }
}

export function taskRoundFromClaude(round: RoundUsage | undefined): TaskRoundUsage {
  if (!round) return { priced: false }
  return {
    priced: round.priced,
    ...(round.priced && round.costUsd !== undefined ? { costUsd: round.costUsd } : {}),
    inputTokens: round.inputTokens,
    outputTokens: round.outputTokens,
    cacheReadTokens: round.cacheReadTokens,
  }
}

export function unknownTaskRound(): TaskRoundUsage {
  return { priced: false }
}

export class TaskUsageAccumulator {
  private readonly rounds: TaskRoundUsage[] = []

  record(round: TaskRoundUsage): void {
    this.rounds.push({ ...round })
  }

  recordClaude(round: RoundUsage | undefined): void {
    this.record(taskRoundFromClaude(round))
  }

  recordUnknown(): void {
    this.record(unknownTaskRound())
  }

  snapshot(): TaskUsageSummary {
    return summarizeTaskUsage(this.rounds)
  }
}

export type TaskCostEvent = TaskTelemetry & { type: 'task_cost' }

export function taskCostEvent(entry: TaskTelemetry): TaskCostEvent {
  return { type: 'task_cost', ...entry }
}

export type TaskTelemetrySink = Pick<WorkflowSessionStore, 'saveTaskTelemetry'>

/** Persists and emits one turn summary, even if a caller invokes it twice. */
export class TaskTelemetryFinalizer {
  private finalized = false

  constructor(
    private readonly sink: TaskTelemetrySink,
    private readonly emit: (event: TaskCostEvent) => void,
  ) {}

  async finalize(entry: TaskTelemetry): Promise<boolean> {
    if (this.finalized) return false
    const inserted = await this.sink.saveTaskTelemetry(entry)
    this.finalized = true
    if (inserted) this.emit(taskCostEvent(entry))
    return inserted
  }
}
