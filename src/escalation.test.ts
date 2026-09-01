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

test('escalates once after the convergence attempt fails and uses the fallback on the next brain call', async () => {
  const { debate, events, rounds } = debateFixture({ maxRounds: 4, fallback: FALLBACK })
  debate.runClaudeRound = async (prompt, policy, overrides) => {
    rounds.push({ prompt, policy, overrides })
    return prompt.startsWith('Revise your position')
      ? `Posição revisada.\n${PLAN}`
      : 'Objeção persistente.\nCONSENSO: NÃO'
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'impasse', rounds: 4 })
  // Round 3 divergence is answered by one directed convergence attempt, not by
  // swapping the brain; only a still-divergent round 4 escalates.
  assert.deepEqual(events.filter(event => event.type === 'escalation'), [{
    type: 'escalation',
    trigger: 'divergence',
    round: 4,
    from: 'Barato',
    to: 'Forte',
  }])
  const convergence = events.filter(event => event.type === 'consensus' && event.phase === 'convergence_attempt')
  assert.equal(convergence.length, 1)
  assert.equal(convergence[0]?.round, 3)
  const revisions = rounds.filter(round => round.prompt.startsWith('Revise your position'))
  assert.deepEqual(revisions.map(round => round.overrides), [
    { providerId: 'primary', modelId: 'cheap', effort: 'low' },
    { providerId: 'primary', modelId: 'cheap', effort: 'low' },
    { providerId: 'primary', modelId: 'cheap', effort: 'low' },
  ])
  assert.match(revisions[2]?.prompt ?? '', /Convergence attempt/)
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

test('grounds the proof mid-debate and hands the executed exit code to the respondents', async () => {
  const { debate, events, rounds } = debateFixture()
  let proofRuns = 0
  debate.runPlanProof = async () => {
    proofRuns += 1
    return { state: 'failed', exitCode: 7, output: '1 test failed' }
  }
  debate.runClaudeRound = async prompt => {
    rounds.push({ prompt } as never)
    if (prompt.includes('MOST RECENT POSITION')) {
      return 'Com a prova executada, está correto.\nCONSENSO: SIM'
    }
    return 'Posição inicial.\n' + PLAN
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'reached', round: 1 })
  // The proof ran once, mid-debate, and agreement reused the result.
  assert.equal(proofRuns, 1)
  const probes = events.filter(event => event.type === 'consensus' && event.phase === 'proof_grounded')
  assert.equal(probes.length, 1)
  assert.equal(probes[0]?.exitCode, 7)
  const respondentPrompt = rounds.find(round => (round as { prompt?: string }).prompt?.includes('MOST RECENT POSITION'))
  assert.match((respondentPrompt as { prompt?: string })?.prompt ?? '', /EXECUTED PROOF OVERRIDES/)
  assert.match((respondentPrompt as { prompt?: string })?.prompt ?? '', /exit 7/)
  assert.match((respondentPrompt as { prompt?: string })?.prompt ?? '', /must NOT refuse consensus/)
})

test('a mid-debate proof that passes skips the vote and refutes the plan', async () => {
  const { debate, events, rounds } = debateFixture({ maxRounds: 1 })
  debate.runPlanProof = async () => ({ state: 'passed', output: 'ok' })
  debate.runClaudeRound = async prompt => {
    rounds.push({ prompt } as never)
    if (prompt.includes('MOST RECENT POSITION')) return 'CONSENSO: SIM'
    return 'Posição inicial.\n' + PLAN
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'impasse', rounds: 1 })
  const refuted = events.filter(event => event.type === 'consensus' && event.phase === 'proof_refuted')
  assert.equal(refuted.length, 1)
  // Nobody was asked to vote on a plan whose premise is false.
  assert.equal(
    rounds.filter(round => (round as { prompt?: string }).prompt?.includes('MOST RECENT POSITION')).length,
    0,
  )
})
