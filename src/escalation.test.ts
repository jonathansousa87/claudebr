import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryTranslationCache } from './translation-cache.js'
import {
  runConsensusDebate,
  type ClaudeConsensusPolicy,
  type ConsensusDebate,
} from './consensus-debate.js'
import { parseFallback } from './web-protocol.js'

const PLAN = '<plano-acordado>\nPlano de teste.\nPROVA: npm run check\n</plano-acordado>'

type CapturedRound = {
  prompt: string
  policy?: ClaudeConsensusPolicy
  overrides?: { providerId?: string; modelId?: string; effort?: string }
}

function debateFixture(overrides: Partial<ConsensusDebate> = {}): {
  debate: ConsensusDebate
  events: Array<Record<string, unknown>>
  rounds: CapturedRound[]
} {
  const events: Array<Record<string, unknown>> = []
  const rounds: CapturedRound[] = []
  const debate: ConsensusDebate = {
    codex: {
      startOrResumeThread: async () => 'thread',
      runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    },
    cache: new MemoryTranslationCache(),
    sessionId: 'escalation-test',
    prompt: 'Corrija o defeito.',
    claudePosition: `Posição inicial.\n${PLAN}`,
    runClaudeRound: async (prompt, policy, captured) => {
      rounds.push({ prompt, policy, overrides: captured })
      return 'Concordo com o plano.\nCONSENSO: SIM'
    },
    emit: event => events.push(event),
    appendHistory: async () => undefined,
    requestElicitation: async () => ({ choice: 'deny' }),
    brain: {
      runtime: 'claude',
      seat: 0,
      providerId: 'primary',
      modelId: 'cheap',
      effort: 'low',
      access: 'repo',
      label: 'Barato',
    },
    respondents: [{
      runtime: 'claude',
      seat: 1,
      providerId: 'primary',
      modelId: 'respondent',
      access: 'opinion',
      label: 'Respondente',
    }],
    maxRounds: 1,
    ...overrides,
  }
  return { debate, events, rounds }
}

const FALLBACK = {
  runtime: 'claude' as const,
  seat: 0,
  providerId: 'implementer',
  modelId: 'strong',
  effort: 'high',
  access: 'repo' as const,
  label: 'Forte',
}

test('parses an optional fallback tuple without accepting malformed input', () => {
  assert.deepEqual(parseFallback({ providerId: 'implementer', modelId: 'strong', effort: 'high' }), {
    providerId: 'implementer',
    modelId: 'strong',
    effort: 'high',
  })
  assert.equal(parseFallback(undefined), undefined)
  assert.equal(parseFallback(null), undefined)
  assert.throws(() => parseFallback({ providerId: 'implementer' }), /modelo/i)
  assert.throws(() => parseFallback({ providerId: 'implementer', modelId: 'strong', effort: 3 }), /esforço/i)
})

test('escalates once after round three divergence and uses the fallback on the next brain call', async () => {
  const { debate, events, rounds } = debateFixture({ maxRounds: 4, fallback: FALLBACK })
  debate.runClaudeRound = async (prompt, policy, overrides) => {
    rounds.push({ prompt, policy, overrides })
    return prompt.startsWith('Revise your position')
      ? `Posição revisada.\n${PLAN}`
      : 'Objeção persistente.\nCONSENSO: NÃO'
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'impasse', rounds: 4 })
  assert.deepEqual(events.filter(event => event.type === 'escalation'), [{
    type: 'escalation',
    trigger: 'divergence',
    round: 3,
    from: 'Barato',
    to: 'Forte',
  }])
  const revisions = rounds.filter(round => round.prompt.startsWith('Revise your position'))
  assert.deepEqual(revisions.map(round => round.overrides), [
    { providerId: 'primary', modelId: 'cheap', effort: 'low' },
    { providerId: 'primary', modelId: 'cheap', effort: 'low' },
    { providerId: 'implementer', modelId: 'strong', effort: 'high' },
  ])
})

test('escalates after proof refutation before the next brain call', async () => {
  const { debate, events, rounds } = debateFixture({ maxRounds: 2, fallback: FALLBACK })
  debate.runPlanProof = async () => ({ state: 'passed', output: 'ok' })
  debate.runClaudeRound = async (prompt, policy, overrides) => {
    rounds.push({ prompt, policy, overrides })
    return prompt.startsWith('Revise your position')
      ? `Posição revisada.\n${PLAN}`
      : 'Concordo com o plano.\nCONSENSO: SIM'
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'impasse', rounds: 2 })
  assert.deepEqual(events.filter(event => event.type === 'escalation'), [{
    type: 'escalation',
    trigger: 'proof_refuted',
    round: 1,
    from: 'Barato',
    to: 'Forte',
  }])
  assert.deepEqual(
    rounds.filter(round => round.prompt.startsWith('Revise your position'))[0]?.overrides,
    { providerId: 'implementer', modelId: 'strong', effort: 'high' },
  )
})

test('escalates after two consecutive invalid plan rounds', async () => {
  const { debate, events, rounds } = debateFixture({
    claudePosition: 'Posição inicial sem bloco.',
    maxRounds: 3,
    fallback: FALLBACK,
  })
  debate.runClaudeRound = async (prompt, policy, overrides) => {
    rounds.push({ prompt, policy, overrides })
    return prompt.startsWith('Revise your position') ? 'Ainda sem bloco.' : 'Tudo certo.\nCONSENSO: SIM'
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'impasse', rounds: 3 })
  assert.deepEqual(events.filter(event => event.type === 'escalation'), [{
    type: 'escalation',
    trigger: 'invalid_plan',
    round: 2,
    from: 'Barato',
    to: 'Forte',
  }])
  assert.deepEqual(rounds.filter(round => round.prompt.startsWith('Revise your position')).map(round => round.overrides), [
    { providerId: 'primary', modelId: 'cheap', effort: 'low' },
    { providerId: 'implementer', modelId: 'strong', effort: 'high' },
  ])
})
