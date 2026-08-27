import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryTranslationCache } from './translation-cache.js'
import {
  CONSENSUS_REBUTTAL_POLICY,
  CONSENSUS_REVIEWER_POLICY,
  runConsensusDebate,
  type ClaudeConsensusPolicy,
  type ConsensusDebate,
} from './consensus-debate.js'

const PLAN = '<plano-acordado>\nPlano de teste.\nPROVA: npm run check\n</plano-acordado>'

type CapturedRound = {
  prompt: string
  policy?: ClaudeConsensusPolicy
  overrides?: { providerId?: string; modelId?: string; effort?: string }
}

function debateFixture(): {
  debate: ConsensusDebate
  events: Array<Record<string, unknown>>
  rounds: CapturedRound[]
} {
  const events: Array<Record<string, unknown>> = []
  const rounds: CapturedRound[] = []
  const debate: ConsensusDebate = {
    codex: {
      startOrResumeThread: async () => 'unused',
      runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    },
    cache: new MemoryTranslationCache(),
    sessionId: 'debate-test',
    prompt: 'Corrija o defeito.',
    claudePosition: `Posição inicial.\n${PLAN}`,
    runClaudeRound: async (prompt, policy, overrides, onToolUse) => {
      rounds.push({ prompt, policy, overrides })
      if (policy?.tools.includes('Read')) {
        onToolUse?.('Read')
        onToolUse?.('Glob')
      }
      return 'Concordo com o plano.\nCONSENSO: SIM'
    },
    emit: event => events.push(event),
    appendHistory: async () => undefined,
    requestElicitation: async () => ({ choice: 'deny' }),
    brain: {
      runtime: 'claude',
      seat: 0,
      providerId: 'primary',
      modelId: 'brain',
      access: 'repo',
      effort: 'medium',
      label: 'Cérebro',
    },
    respondents: [
      {
        runtime: 'claude',
        seat: 1,
        providerId: 'primary',
        modelId: 'opinion-model',
        access: 'opinion',
        effort: 'low',
        label: 'Opinião',
      },
      {
        runtime: 'claude',
        seat: 2,
        providerId: 'primary',
        modelId: 'repo-model',
        effort: 'high',
        label: 'Repo',
      },
    ],
    maxRounds: 1,
  }
  return { debate, events, rounds }
}

test('applies participant access to policy, prompt and real read evidence', async () => {
  const { debate, events, rounds } = debateFixture()

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'reached', round: 1 })
  assert.deepEqual(rounds.map(round => round.policy), [CONSENSUS_REVIEWER_POLICY, CONSENSUS_REBUTTAL_POLICY])
  assert.equal(rounds[0]?.overrides?.effort, 'low')
  assert.equal(rounds[1]?.overrides?.effort, 'high')
  assert.doesNotMatch(rounds[0]?.prompt ?? '', /read-only/i)
  assert.match(rounds[1]?.prompt ?? '', /read-only/i)

  const statuses = events.filter(event => event.type === 'participant_status')
  assert.deepEqual(
    statuses
      .filter(event => event.label === 'Opinião')
      .map(event => [event.seat, event.state, event.verdict, event.evidence, event.tokens]),
    [
      [1, 'queued', undefined, 0, null],
      [1, 'running', undefined, 0, null],
      [1, 'done', 'agreed', 0, null],
    ],
  )
  assert.deepEqual(
    statuses
      .filter(event => event.label === 'Repo')
      .map(event => [event.seat, event.state, event.verdict, event.evidence, event.tokens]),
    [
      [2, 'queued', undefined, 0, null],
      [2, 'running', undefined, 0, null],
      [2, 'done', 'agreed', 2, null],
    ],
  )
  assert.deepEqual(
    statuses.find(event => event.label === 'Cérebro' && event.state === 'done'),
    {
      type: 'participant_status',
      label: 'Cérebro',
      runtime: 'claude',
      access: 'repo',
      seat: 0,
      providerId: 'primary',
      modelId: 'brain',
      effort: 'medium',
      round: 1,
      state: 'done',
      evidence: 0,
      tokens: null,
    },
  )
})

test('reports an actual objection and keeps unknown participant tokens nullable', async () => {
  const { debate, events } = debateFixture()
  debate.maxRounds = 1
  debate.runClaudeRound = async () => 'A prova não sustenta o plano.\nCONSENSO: NÃO'

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'impasse', rounds: 1 })
  const objection = events.find(event => event.label === 'Opinião' && event.state === 'done')
  assert.equal(objection?.verdict, 'objected')
  assert.equal(objection?.evidence, 0)
  assert.equal(objection?.tokens, null)
})
