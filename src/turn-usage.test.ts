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

describe('turn usage', () => {
  test('reads cost and every token class from an SDK result message', () => {
    const round = roundUsageFrom('preparação', result())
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
    const round = roundUsageFrom('preparação', result())
    assert.equal(round?.contextTokens, 10 + 20_000 + 11_851)
  })

  test('ignores a message that carries no usage', () => {
    assert.equal(roundUsageFrom('réplica 1', { type: 'result', subtype: 'success' }), undefined)
    assert.equal(roundUsageFrom('réplica 1', undefined), undefined)
  })

  test('treats missing token classes as zero instead of NaN', () => {
    const round = roundUsageFrom('réplica 1', {
      type: 'result',
      usage: { output_tokens: 40 },
    })
    assert.equal(round?.costUsd, 0)
    assert.equal(round?.contextTokens, 0)
    assert.equal(round?.outputTokens, 40)
  })

  test('adds the rounds of one user message into a single turn total', () => {
    const rounds = [
      roundUsageFrom('preparação', result())!,
      roundUsageFrom('réplica 1', result({ total_cost_usd: 0.09 }))!,
    ]
    const turn = summarizeTurn(rounds)
    assert.equal(turn.rounds.length, 2)
    assert.equal(Number(turn.costUsd.toFixed(4)), 0.6721)
    assert.equal(turn.contextTokens, 2 * (10 + 20_000 + 11_851))
    assert.equal(turn.outputTokens, 2 * 1_204)
  })

  test('formats money and tokens in Brazilian Portuguese', () => {
    const turn = summarizeTurn([roundUsageFrom('preparação', result())!])
    assert.equal(
      formatTurnUsage(turn),
      'Custo do turno: US$ 0,58 · 1 rodada · 31.861 tokens de contexto · 1.204 de saída',
    )
    assert.equal(
      formatRoundUsage(turn.rounds[0]!),
      'preparação: US$ 0,58 · 31.861 de contexto · 1.204 de saída',
    )
  })

  test('pluralises the round count', () => {
    const turn = summarizeTurn([
      roundUsageFrom('preparação', result())!,
      roundUsageFrom('réplica 1', result())!,
    ])
    assert.match(formatTurnUsage(turn), /2 rodadas/)
  })

  test('never hides a non-zero cost behind a rounded zero', () => {
    const turn = summarizeTurn([roundUsageFrom('réplica 1', result({ total_cost_usd: 0.0004 }))!])
    assert.match(formatTurnUsage(turn), /US\$ <0,01/)
  })
})
