import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  formatRoundUsage,
  formatTurnUsage,
  roundUsageFrom,
  summarizeTurn,
} from './turn-usage.js'

const result = (over: Record<string, unknown> = {}) => ({
  type: 'result',
  subtype: 'success',
  total_cost_usd: 0.5821,
  usage: {
    input_tokens: 10,
    cache_creation_input_tokens: 20_000,
    cache_read_input_tokens: 11_851,
    output_tokens: 1_204,
  },
  ...over,
})

const LIMIT = 1.5

describe('turn usage', () => {
  test('reads cost and every token class from an SDK result message', () => {
    const round = roundUsageFrom('preparação', result(), LIMIT)
    assert.equal(round?.label, 'preparação')
    assert.equal(round?.costUsd, 0.5821)
    assert.equal(round?.inputTokens, 10)
    assert.equal(round?.cacheWriteTokens, 20_000)
    assert.equal(round?.cacheReadTokens, 11_851)
    assert.equal(round?.outputTokens, 1_204)
  })

  test('counts context as everything the request had to carry', () => {
    // The whole point of the measurement: cache reads are still context the
    // round paid to send, so they cannot be dropped from the number.
    const round = roundUsageFrom('preparação', result(), LIMIT)
    assert.equal(round?.contextTokens, 10 + 20_000 + 11_851)
  })

  test('ignores a message that carries no usage', () => {
    assert.equal(roundUsageFrom('réplica 1', { type: 'result', subtype: 'success' }, LIMIT), undefined)
    assert.equal(roundUsageFrom('réplica 1', undefined, LIMIT), undefined)
  })

  test('treats missing token classes as zero instead of NaN', () => {
    const round = roundUsageFrom('réplica 1', { type: 'result', usage: { output_tokens: 40 } }, LIMIT)
    assert.equal(round?.contextTokens, 0)
    assert.equal(round?.outputTokens, 40)
  })

  // A round that reported no cost is not a free round. Counting it as zero is
  // how the card learned to under-report: the number stayed plausible while the
  // rounds it could not see spent quota anyway.
  test('a cost nobody reported stays absent instead of becoming zero', () => {
    const round = roundUsageFrom('réplica 1', { type: 'result', usage: { output_tokens: 40 } }, LIMIT)
    assert.equal(round?.costUsd, undefined)
    assert.equal(round?.priced, false)
  })

  // The SDK derives `total_cost_usd` from a price table keyed by a canonical
  // model id. Behind a gateway there is no such id and no way to know what the
  // route actually charges, so the figure is not an estimate of anything.
  test('a round served by a gateway has no price the SDK could know', () => {
    const round = roundUsageFrom(
      'implementação',
      result({ modelUsage: { deepseek: { costUSD: 0.02, provider: 'gateway' } } }),
      3,
    )
    assert.equal(round?.priced, false)
  })

  test('a round served first-party keeps its estimate', () => {
    const round = roundUsageFrom(
      'preparação',
      result({ modelUsage: { 'claude-sonnet-5': { costUSD: 0.5821, provider: 'firstParty' } } }),
      LIMIT,
    )
    assert.equal(round?.priced, true)
    assert.equal(round?.costUsd, 0.5821)
  })

  // Observed live: a route behind ANTHROPIC_BASE_URL comes back labelled
  // `firstParty`, so the gateway never announced itself and deepseek was
  // billed at Opus rates — US$ 0,73 on a round that wrote one line. The role
  // of the profile the round actually ran on is the fact that does not lie.
  test('a gateway profile is unpriced even when the route claims first party', () => {
    const round = roundUsageFrom(
      'implementação',
      result({
        total_cost_usd: 0.734964,
        modelUsage: { deepseek: { costUSD: 0.734964, provider: 'firstParty' } },
      }),
      3,
      'gateway',
    )
    assert.equal(round?.priced, false)
    assert.equal(round?.costUsd, 0.734964)
  })

  test('records the cap the round ran under and which limit ended it', () => {
    const capped = roundUsageFrom('réplica 1', result({ subtype: 'error_max_budget_usd' }), 0.35)
    assert.equal(capped?.limitUsd, 0.35)
    assert.equal(capped?.stoppedBy, 'budget')

    const turns = roundUsageFrom('preparação', result({ subtype: 'error_max_turns' }), LIMIT)
    assert.equal(turns?.stoppedBy, 'turns')
    assert.equal(roundUsageFrom('preparação', result(), LIMIT)?.stoppedBy, undefined)
  })

  test('adds the rounds of one user message into a single turn total', () => {
    const rounds = [
      roundUsageFrom('preparação', result(), LIMIT)!,
      roundUsageFrom('réplica 1', result({ total_cost_usd: 0.09 }), 0.35)!,
    ]
    const turn = summarizeTurn(rounds)
    assert.equal(turn.rounds.length, 2)
    assert.equal(Number(turn.estimatedCostUsd.toFixed(4)), 0.6721)
    assert.equal(turn.contextTokens, 2 * (10 + 20_000 + 11_851))
    assert.equal(turn.outputTokens, 2 * 1_204)
  })

  // The one thing the card must never do: present a ceiling, or a round whose
  // price is unknowable, as money the turn is known to have spent.
  test('a limit is never added to the estimated cost', () => {
    const turn = summarizeTurn([
      roundUsageFrom('preparação', result({ total_cost_usd: 0.1 }), 1.5)!,
      roundUsageFrom('implementação', result({ total_cost_usd: 0.2 }), 3)!,
    ])
    assert.equal(Number(turn.estimatedCostUsd.toFixed(4)), 0.3)
    assert.equal(turn.limitUsd, 4.5)
  })

  test('an unpriced round is counted apart, never folded into the estimate', () => {
    const turn = summarizeTurn([
      roundUsageFrom('preparação', result({ total_cost_usd: 0.1 }), 1.5)!,
      roundUsageFrom(
        'implementação',
        result({ total_cost_usd: 9.99, modelUsage: { deepseek: { provider: 'gateway' } } }),
        3,
      )!,
      roundUsageFrom('réplica 1', { type: 'result', usage: { output_tokens: 40 } }, 0.35)!,
    ])
    assert.equal(Number(turn.estimatedCostUsd.toFixed(4)), 0.1)
    assert.equal(turn.unpricedRounds, 2)
  })

  test('counts how many rounds their own budget stopped', () => {
    const turn = summarizeTurn([
      roundUsageFrom('réplica 1', result({ subtype: 'error_max_budget_usd' }), 0.35)!,
      roundUsageFrom('réplica 2', result({ subtype: 'error_max_turns' }), 0.35)!,
      roundUsageFrom('réplica 3', result(), 0.35)!,
    ])
    assert.equal(turn.stoppedByBudget, 1)
    assert.equal(turn.stoppedByLimit, 2)
  })

  test('formats money and tokens in Brazilian Portuguese', () => {
    const turn = summarizeTurn([roundUsageFrom('preparação', result(), LIMIT)!])
    assert.equal(
      formatTurnUsage(turn),
      'Custo estimado: US$ 0,58 · teto US$ 1,50 · 1 rodada · ' +
        '31.861 tokens de contexto · 37% em cache · 1.204 de saída',
    )
    assert.equal(
      formatRoundUsage(turn.rounds[0]!),
      'preparação: US$ 0,58 de US$ 1,50 · 31.861 de contexto · 37% em cache · 1.204 de saída',
    )
  })

  // Measured on this project: an implementation on a caching route carried
  // 106.346 tokens of context at 99% hit, while one on a route that caches
  // nothing carried 13.608 at 0% and cost more. Context alone ranks those two
  // backwards, and behind a gateway — where no price can be shown — the hit
  // rate is the only economic signal the round has left.
  describe('the cache hit rate', () => {
    const withCache = (read: number, write: number, input = 0) =>
      roundUsageFrom(
        'implementação',
        result({
          usage: {
            input_tokens: input,
            cache_creation_input_tokens: write,
            cache_read_input_tokens: read,
            output_tokens: 100,
          },
        }),
        3,
      )!

    test('is the share of the context that did not have to be paid fresh', () => {
      assert.equal(summarizeTurn([withCache(99_000, 1_000)]).cacheReadTokens, 99_000)
      assert.match(formatRoundUsage(withCache(99_000, 1_000)), /99% em cache/)
      assert.match(formatRoundUsage(withCache(0, 13_608)), /0% em cache/)
    })

    test('reaches the round even when no price could be shown', () => {
      const round = roundUsageFrom(
        'implementação',
        result({
          total_cost_usd: 9.99,
          modelUsage: { deepseek: { provider: 'gateway' } },
        }),
        3,
      )!
      const text = formatRoundUsage(round)
      assert.match(text, /custo não estimável/)
      assert.match(text, /37% em cache/)
    })

    test('is left out when there was no context to hit', () => {
      const round = roundUsageFrom('réplica 1', { type: 'result', usage: { output_tokens: 40 } }, LIMIT)!
      assert.equal(/em cache/.test(formatRoundUsage(round)), false)
    })
  })

  test('says plainly when the estimate does not cover every round', () => {
    const turn = summarizeTurn([
      roundUsageFrom('preparação', result({ total_cost_usd: 0.1 }), 1.5)!,
      roundUsageFrom(
        'implementação',
        result({ modelUsage: { deepseek: { provider: 'gateway' } } }),
        3,
      )!,
    ])
    assert.match(formatTurnUsage(turn), /1 rodada sem custo estimável/)
  })

  test('says plainly when a round stopped at its own cap', () => {
    const turn = summarizeTurn([
      roundUsageFrom('réplica 1', result({ subtype: 'error_max_budget_usd' }), 0.35)!,
    ])
    assert.match(formatTurnUsage(turn), /1 rodada parada pelo limite/)
    assert.match(formatRoundUsage(turn.rounds[0]!), /parada pelo orçamento/)
  })

  test('a round whose price is unknowable says so instead of showing a figure', () => {
    const round = roundUsageFrom(
      'implementação',
      result({ total_cost_usd: 9.99, modelUsage: { deepseek: { provider: 'gateway' } } }),
      3,
    )!
    const text = formatRoundUsage(round)
    assert.equal(text.includes('9,99'), false)
    assert.match(text, /custo não estimável/)
  })

  test('pluralises the round count', () => {
    const turn = summarizeTurn([
      roundUsageFrom('preparação', result(), LIMIT)!,
      roundUsageFrom('réplica 1', result(), LIMIT)!,
    ])
    assert.match(formatTurnUsage(turn), /2 rodadas/)
  })

  test('never hides a non-zero cost behind a rounded zero', () => {
    const turn = summarizeTurn([roundUsageFrom('réplica 1', result({ total_cost_usd: 0.0004 }), LIMIT)!])
    assert.match(formatTurnUsage(turn), /US\$ <0,01/)
  })
})
