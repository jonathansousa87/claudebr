/**
 * Consumption accounting for one user message.
 *
 * A consensus turn is not one API call: it is a preparation, up to five
 * rebuttals and possibly an implementation, each on its own technical session.
 * Ephemeral sessions are never written to `~/.claude/projects`, so the SDK
 * `result` message is the only place the cost of those rounds survives. This
 * module keeps it.
 *
 * Nothing here is a bill. `total_cost_usd` is derived by the SDK from a price
 * table keyed by a canonical model id, so every figure is an estimate — and
 * behind a gateway, where no canonical id applies and the route sets its own
 * price, it is not even that. The accounting keeps the three things apart: what
 * can be estimated, what cannot, and the ceiling the round ran under.
 */

export type RoundUsage = {
  label: string
  /** The SDK's price-table estimate. Absent when nothing reported one. */
  costUsd?: number
  /** False when no cost was reported, or when a gateway served the round. */
  priced: boolean
  /** The cap the round ran under. Never money spent, so never summed as such. */
  limitUsd: number
  /** Which of this server's limits ended the round, when one did. */
  stoppedBy?: 'turns' | 'budget'
  inputTokens: number
  cacheWriteTokens: number
  cacheReadTokens: number
  outputTokens: number
  /** Everything the request carried, cache hits included. */
  contextTokens: number
}

export type TurnUsage = {
  rounds: RoundUsage[]
  /** Only the rounds whose price the SDK could actually look up. */
  estimatedCostUsd: number
  /** Rounds left out of that sum, and therefore missing from it. */
  unpricedRounds: number
  /** What the turn was allowed to spend: the sum of every round's cap. */
  limitUsd: number
  stoppedByBudget: number
  stoppedByLimit: number
  contextTokens: number
  /** The share of that context the route served from its own cache. */
  cacheReadTokens: number
  outputTokens: number
}

/** How the round reached its model, as this server's own profile records it. */
export type ProfileRole = 'subscription' | 'gateway'

type ModelUsageLike = { provider?: unknown }

type ResultLike = {
  subtype?: unknown
  total_cost_usd?: unknown
  modelUsage?: Record<string, ModelUsageLike>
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

/**
 * A gateway route prices itself. The SDK still fills `costUSD` from whatever
 * canonical model the id resolved to, which is a number about a different
 * model — worse than no number, because it looks like one.
 *
 * The `provider` field alone cannot decide this: a route reached through
 * `ANTHROPIC_BASE_URL` reports itself as `firstParty`, so deepseek came back
 * priced at Anthropic rates. The role of the profile the round ran on is
 * settled before the request leaves, and it is the fact that does not lie.
 */
function servedByGateway(message: ResultLike, role?: ProfileRole): boolean {
  if (role === 'gateway') return true
  const models = message.modelUsage
  if (!models || typeof models !== 'object') return false
  return Object.values(models).some(model => model?.provider === 'gateway')
}

function stoppedBy(subtype: unknown): RoundUsage['stoppedBy'] {
  if (subtype === 'error_max_budget_usd') return 'budget'
  if (subtype === 'error_max_turns') return 'turns'
  return undefined
}

export function roundUsageFrom(
  label: string,
  message: unknown,
  limitUsd: number,
  role?: ProfileRole,
): RoundUsage | undefined {
  const result = message as ResultLike | undefined
  const usage = result?.usage
  if (!usage || typeof usage !== 'object') return undefined
  const inputTokens = count(usage.input_tokens)
  const cacheWriteTokens = count(usage.cache_creation_input_tokens)
  const cacheReadTokens = count(usage.cache_read_input_tokens)
  const raw = result?.total_cost_usd
  const reported = typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
  const priced = reported !== undefined && !servedByGateway(result ?? {}, role)
  const ending = stoppedBy(result?.subtype)
  return {
    label,
    ...(reported === undefined ? {} : { costUsd: reported }),
    priced,
    limitUsd,
    ...(ending ? { stoppedBy: ending } : {}),
    inputTokens,
    cacheWriteTokens,
    cacheReadTokens,
    outputTokens: count(usage.output_tokens),
    contextTokens: inputTokens + cacheWriteTokens + cacheReadTokens,
  }
}

export function summarizeTurn(rounds: RoundUsage[]): TurnUsage {
  const add = (pick: (round: RoundUsage) => number): number =>
    rounds.reduce((total, round) => total + pick(round), 0)
  return {
    rounds,
    estimatedCostUsd: add(round => (round.priced ? (round.costUsd ?? 0) : 0)),
    unpricedRounds: rounds.filter(round => !round.priced).length,
    limitUsd: add(round => round.limitUsd),
    stoppedByBudget: rounds.filter(round => round.stoppedBy === 'budget').length,
    stoppedByLimit: rounds.filter(round => round.stoppedBy !== undefined).length,
    contextTokens: add(round => round.contextTokens),
    cacheReadTokens: add(round => round.cacheReadTokens),
    outputTokens: add(round => round.outputTokens),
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

function plural(count: number, singular: string, many: string): string {
  return `${count} ${count === 1 ? singular : many}`
}

/**
 * How much of the context the route served from its own cache.
 *
 * Measured on this project, this is the figure that ranks two rounds the way
 * the bill does. An implementation on a caching route carried 106.346 tokens
 * of context at 99% hit; one on a route that caches nothing carried 13.608 at
 * 0% and cost more. Context alone puts those two in the wrong order. And
 * behind a gateway, where no price can honestly be shown, this is the only
 * economic signal the round has left.
 *
 * Absent when there was no context, because a rate over nothing is not a fact
 * about the route.
 */
export function formatCacheShare(round: {
  contextTokens: number
  cacheReadTokens: number
}): string | undefined {
  if (round.contextTokens <= 0) return undefined
  const share = (100 * round.cacheReadTokens) / round.contextTokens
  return `${Math.round(share)}% em cache`
}

export function formatRoundUsage(round: RoundUsage): string {
  const cost = round.priced
    ? `${formatUsd(round.costUsd ?? 0)} de ${formatUsd(round.limitUsd)}`
    : round.costUsd === undefined
      ? 'custo não informado'
      : 'custo não estimável (rota própria)'
  const ending =
    round.stoppedBy === 'budget'
      ? ' · parada pelo orçamento'
      : round.stoppedBy === 'turns'
        ? ' · parada pelo limite de rodadas'
        : ''
  const cache = formatCacheShare(round)
  return (
    `${round.label}: ${cost} · ` +
    `${formatTokens(round.contextTokens)} de contexto · ` +
    `${cache ? `${cache} · ` : ''}` +
    `${formatTokens(round.outputTokens)} de saída${ending}`
  )
}

export function formatTurnUsage(turn: TurnUsage): string {
  const parts = [
    `Custo estimado: ${formatUsd(turn.estimatedCostUsd)}`,
    `teto ${formatUsd(turn.limitUsd)}`,
    plural(turn.rounds.length, 'rodada', 'rodadas'),
    `${formatTokens(turn.contextTokens)} tokens de contexto`,
    ...(formatCacheShare(turn) ? [formatCacheShare(turn) as string] : []),
    `${formatTokens(turn.outputTokens)} de saída`,
  ]
  // Said out loud, because a total that silently covers fewer rounds than it
  // appears to is exactly the way this card misled before.
  if (turn.unpricedRounds) {
    parts.push(`${plural(turn.unpricedRounds, 'rodada', 'rodadas')} sem custo estimável`)
  }
  if (turn.stoppedByLimit) {
    parts.push(`${plural(turn.stoppedByLimit, 'rodada', 'rodadas')} parada pelo limite`)
  }
  return parts.join(' · ')
}
