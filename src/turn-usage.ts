/**
 * Consumption accounting for one user message.
 *
 * A consensus turn is not one API call: it is a preparation, up to five
 * rebuttals and possibly an implementation, each on its own technical session.
 * Ephemeral sessions are never written to `~/.claude/projects`, so the SDK
 * `result` message is the only place the cost of those rounds survives. This
 * module keeps it.
 */

export type RoundUsage = {
  label: string
  costUsd: number
  inputTokens: number
  cacheWriteTokens: number
  cacheReadTokens: number
  outputTokens: number
  /** Everything the request carried, cache hits included. */
  contextTokens: number
}

export type TurnUsage = {
  rounds: RoundUsage[]
  costUsd: number
  contextTokens: number
  outputTokens: number
}

type ResultLike = {
  total_cost_usd?: unknown
  usage?: {
    input_tokens?: unknown
    cache_creation_input_tokens?: unknown
    cache_read_input_tokens?: unknown
    output_tokens?: unknown
  }
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function roundUsageFrom(label: string, message: unknown): RoundUsage | undefined {
  const usage = (message as ResultLike | undefined)?.usage
  if (!usage || typeof usage !== 'object') return undefined
  const inputTokens = count(usage.input_tokens)
  const cacheWriteTokens = count(usage.cache_creation_input_tokens)
  const cacheReadTokens = count(usage.cache_read_input_tokens)
  return {
    label,
    costUsd: count((message as ResultLike).total_cost_usd),
    inputTokens,
    cacheWriteTokens,
    cacheReadTokens,
    outputTokens: count(usage.output_tokens),
    contextTokens: inputTokens + cacheWriteTokens + cacheReadTokens,
  }
}

export function summarizeTurn(rounds: RoundUsage[]): TurnUsage {
  return {
    rounds,
    costUsd: rounds.reduce((total, round) => total + round.costUsd, 0),
    contextTokens: rounds.reduce((total, round) => total + round.contextTokens, 0),
    outputTokens: rounds.reduce((total, round) => total + round.outputTokens, 0),
  }
}

export function formatTokens(value: number): string {
  return Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

export function formatUsd(value: number): string {
  // A cost that rounds to zero still spent quota; saying "US$ 0,00" would
  // teach the reader to ignore the number.
  if (value > 0 && value < 0.005) return 'US$ <0,01'
  return `US$ ${value.toFixed(2).replace('.', ',')}`
}

export function formatRoundUsage(round: RoundUsage): string {
  return (
    `${round.label}: ${formatUsd(round.costUsd)} · ` +
    `${formatTokens(round.contextTokens)} de contexto · ` +
    `${formatTokens(round.outputTokens)} de saída`
  )
}

export function formatTurnUsage(turn: TurnUsage): string {
  const rounds = `${turn.rounds.length} ${turn.rounds.length === 1 ? 'rodada' : 'rodadas'}`
  return (
    `Custo do turno: ${formatUsd(turn.costUsd)} · ${rounds} · ` +
    `${formatTokens(turn.contextTokens)} tokens de contexto · ` +
    `${formatTokens(turn.outputTokens)} de saída`
  )
}
