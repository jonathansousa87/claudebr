import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryTranslationCache } from './translation-cache.js'
import {
  CONSENSUS_REBUTTAL_POLICY,
  CONSENSUS_REVIEWER_POLICY,
  EVIDENCE_CHARS,
  runConsensusDebate,
  type ClaudeConsensusPolicy,
  type ConsensusDebate,
} from './consensus-debate.js'

const PLAN = '<plano-acordado>\nPlano de teste.\nPROVA: npm run check\n</plano-acordado>'

type CapturedRound = {
  prompt: string
  policy?: ClaudeConsensusPolicy
  overrides?: { providerId?: string; modelId?: string; effort?: string }
  participant?: string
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

test('shares bounded evidence and gives repository tools to only one respondent per round', async () => {
  const rounds: CapturedRound[] = []
  const events: Array<Record<string, unknown>> = []
  const debate: ConsensusDebate = {
    codex: {
      startOrResumeThread: async () => 'unused',
      runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    },
    cache: new MemoryTranslationCache(),
    sessionId: 'evidence-test',
    prompt: 'Corrija o defeito.',
    claudePosition: `Posição inicial.\n${PLAN}`,
    runClaudeRound: async (prompt, policy, overrides, onToolUse) => {
      const participant = rounds.length === 0 ? 'Repo A' : 'Repo B'
      rounds.push({ prompt, policy, overrides, participant })
      if (participant === 'Repo A' && policy?.tools.includes('Read')) {
        onToolUse?.('Read', '{"path":"src/real.ts","note":"API_TOKEN=super-secret-value"}')
        onToolUse?.('Glob', '{"path":"src"}')
        for (let index = 0; index < 40; index += 1) {
          onToolUse?.(
            'Read',
            `{"path":"src/evidence-${index}.ts","note":"${'x'.repeat(600)}"}`,
            `read-${index}`,
          )
        }
      }
      if (participant === 'Repo B' && policy?.tools.includes('Read')) {
        onToolUse?.('Read', '{"path":"src/redundant.ts"}')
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
      label: 'Cérebro',
    },
    respondents: [
      { runtime: 'claude', seat: 1, providerId: 'primary', modelId: 'a', access: 'repo', label: 'Repo A' },
      { runtime: 'claude', seat: 2, providerId: 'primary', modelId: 'b', access: 'repo', label: 'Repo B' },
    ],
    maxRounds: 1,
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'reached', round: 1 })
  const respondents = rounds.filter(round => round.participant !== 'Cérebro')
  assert.deepEqual(respondents.map(round => round.policy), [CONSENSUS_REBUTTAL_POLICY, CONSENSUS_REVIEWER_POLICY])
  const secondPrompt = respondents[1]?.prompt ?? ''
  assert.match(secondPrompt, /EVIDÊNCIA JÁ LEVANTADA/)
  assert.match(secondPrompt, /src\/real\.ts/)
  assert.doesNotMatch(secondPrompt, /super-secret-value/)
  const evidenceStart = secondPrompt.indexOf('EVIDÊNCIA JÁ LEVANTADA:')
  const evidenceEnd = secondPrompt.indexOf('MOST RECENT POSITION FROM')
  assert.ok(evidenceStart >= 0 && evidenceEnd > evidenceStart)
  assert.ok(evidenceEnd - evidenceStart <= EVIDENCE_CHARS)
  const secondStatus = events.find(event => event.label === 'Repo B' && event.state === 'done')
  assert.equal(secondStatus?.evidence, 0)
})

test('treats preparation as round zero and grants the next investigation after insufficient evidence', async () => {
  const rounds: CapturedRound[] = []
  const respondentCalls = new Map<string, number>()
  const debate: ConsensusDebate = {
    codex: {
      startOrResumeThread: async () => 'unused',
      runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    },
    cache: new MemoryTranslationCache(),
    sessionId: 'evidence-escalation-test',
    prompt: 'Corrija o defeito.',
    claudePosition: `Posição inicial.\n${PLAN}`,
    initialEvidence: [{ name: 'Read', detail: '{"path":"src/prepared.ts"}' }],
    runClaudeRound: async (prompt, policy, overrides, onToolUse) => {
      if (prompt.startsWith('Revise your position')) {
        rounds.push({ prompt, policy, overrides, participant: 'Cérebro' })
        return `Posição revisada.\n${PLAN}`
      }
      const respondentIndex = rounds.filter(round => round.participant !== 'Cérebro').length
      const participant = respondentIndex % 2 === 0 ? 'Repo A' : 'Repo B'
      const count = (respondentCalls.get(participant) ?? 0) + 1
      respondentCalls.set(participant, count)
      rounds.push({ prompt, policy, overrides, participant })
      if (policy?.tools.includes('Read')) {
        onToolUse?.('Read', `{"path":"src/${participant.replaceAll(' ', '-').toLowerCase()}-${count}.ts"}`)
      }
      if (participant === 'Repo B' && count === 1) {
        return 'A evidência é insuficiente.\nEVIDÊNCIA_INSUFICIENTE: preciso confirmar o contrato.\nCONSENSO: NÃO'
      }
      return 'Concordo com o plano.\nCONSENSO: SIM'
    },
    emit: () => undefined,
    appendHistory: async () => undefined,
    requestElicitation: async () => ({ choice: 'deny' }),
    brain: {
      runtime: 'claude',
      seat: 0,
      providerId: 'primary',
      modelId: 'brain',
      access: 'repo',
      label: 'Cérebro',
    },
    respondents: [
      { runtime: 'claude', seat: 1, providerId: 'primary', modelId: 'a', access: 'repo', label: 'Repo A' },
      { runtime: 'claude', seat: 2, providerId: 'primary', modelId: 'b', access: 'repo', label: 'Repo B' },
    ],
    maxRounds: 2,
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'reached', round: 2 })
  const aRounds = rounds.filter(round => round.participant === 'Repo A')
  const bRounds = rounds.filter(round => round.participant === 'Repo B')
  assert.deepEqual(aRounds.map(round => round.policy), [CONSENSUS_REBUTTAL_POLICY, CONSENSUS_REVIEWER_POLICY])
  assert.deepEqual(bRounds.map(round => round.policy), [CONSENSUS_REVIEWER_POLICY, CONSENSUS_REBUTTAL_POLICY])
  assert.match(bRounds[0]?.prompt ?? '', /EVIDÊNCIA JÁ LEVANTADA/)
  assert.match(bRounds[0]?.prompt ?? '', /rodada 0.*src\/prepared\.ts/s)
  assert.match(bRounds[0]?.prompt ?? '', /src\/prepared\.ts/)
  assert.match(bRounds[1]?.prompt ?? '', /EVIDÊNCIA JÁ LEVANTADA/)
})

test('writes a validated decision to the context ledger when consensus closes', async () => {
  const { debate } = debateFixture()
  const writes: Array<Array<{ kind: string; text: string }>> = []
  debate.onContextEntries = async entries => { writes.push(entries) }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'reached', round: 1 })
  assert.deepEqual(writes, [[{ kind: 'decision', text: 'Plano de teste.\nPROVA: npm run check' }]])
})

test('records the validated plan as refuted when its proof already passes', async () => {
  const { debate } = debateFixture()
  const writes: Array<Array<{ kind: string; text: string }>> = []
  debate.onContextEntries = async entries => { writes.push(entries) }
  debate.runPlanProof = async () => ({ state: 'passed', output: 'ok' })

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'impasse', rounds: 1 })
  assert.equal(writes.length, 1)
  assert.equal(writes[0]?.[0]?.kind, 'refuted')
  assert.match(writes[0]?.[0]?.text ?? '', /npm run check/)
  assert.match(writes[0]?.[0]?.text ?? '', /refutad/i)
})

test('marks a completed Codex round as unpriced for task telemetry', async () => {
  const { debate } = debateFixture()
  const usage: Array<{ priced: boolean }> = []
  debate.respondents = [{
    runtime: 'codex',
    seat: 1,
    providerId: 'codex',
    modelId: 'codex-test',
    access: 'opinion',
    label: 'Codex',
  }]
  debate.codex.runTurn = async () => ({
    text: 'Concordo com o plano.\nCONSENSO: SIM',
    reasoning: '',
    rawReasoning: '',
    status: 'completed',
  })
  debate.onRoundUsage = entry => usage.push(entry)

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'reached', round: 1 })
  assert.deepEqual(usage, [{ priced: false }])
})

test('unanimity with improvements closes in round 1 and carries improvements to artifact and ready event', async () => {
  const { debate, events } = debateFixture()
  const artifacts: Array<Record<string, unknown>> = []
  debate.onArtifact = artifact => artifacts.push(artifact as unknown as Record<string, unknown>)
  let respondentCall = 0
  debate.runClaudeRound = async (prompt, _policy) => {
    if (prompt.includes('MOST RECENT POSITION')) {
      respondentCall += 1
      if (respondentCall === 1) {
        return 'Ótimo plano.\nMELHORIA: Usar Map em vez de objeto\nCONSENSO: SIM'
      }
      return 'Concordo plenamente.\nMELHORIA: Adicionar teste de carga\nCONSENSO: SIM'
    }
    return 'Posição inicial.\n' + PLAN
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, {
    outcome: 'reached',
    round: 1,
    improvements: [
      '[Opinião]: Usar Map em vez de objeto',
      '[Repo]: Adicionar teste de carga',
    ],
  })
  assert.deepEqual(artifacts, [
    {
      kind: 'agreed-plan',
      plan: 'Plano de teste.\nPROVA: npm run check',
      improvements: [
        '[Opinião]: Usar Map em vez de objeto',
        '[Repo]: Adicionar teste de carga',
      ],
    },
  ])

  const readyEvent = events.find(event => event.type === 'consensus' && event.phase === 'ready')
  assert.ok(readyEvent)
  assert.deepEqual(readyEvent.improvements, [
    '[Opinião]: Usar Map em vez de objeto',
    '[Repo]: Adicionar teste de carga',
  ])

  const statuses = events.filter(event => event.type === 'participant_status' && event.state === 'done')
  const opinionStatus = statuses.find(s => s.label === 'Opinião')
  assert.equal(opinionStatus?.verdict, 'agreed_with_improvements')
})

test('veto with BLOQUEIO reopens the debate while unanimity is preserved', async () => {
  const { debate } = debateFixture()
  debate.maxRounds = 2
  let roundCount = 0
  debate.runClaudeRound = async prompt => {
    if (prompt.startsWith('Revise your position')) {
      return `Posição revisada.\n${PLAN}`
    }
    roundCount += 1
    if (roundCount === 1) {
      return 'BLOQUEIO: Risco real\nFalta tratar rollback em caso de falha.\nCONSENSO: NÃO'
    }
    return 'Agora sim está seguro.\nCONSENSO: SIM'
  }

  const result = await runConsensusDebate(debate)

  assert.deepEqual(result, { outcome: 'reached', round: 2 })
})

test('round 3 escalation ignores SIM with improvements and triggers only on veto', async () => {
  const { debate } = debateFixture()
  debate.maxRounds = 4
  const escalations: Array<{ trigger: string; round: number }> = []
  debate.onEscalation = (_p, event) => escalations.push(event)

  // Simulation: respondents in round 1 & 2 reject, in round 3 one agrees with improvements, one agrees
  let callIndex = 0
  debate.runClaudeRound = async prompt => {
    if (prompt.startsWith('Revise your position')) {
      return `Posição revisada.\n${PLAN}`
    }
    callIndex += 1
    // Round 1 (2 calls), Round 2 (2 calls), Round 3 (2 calls)
    if (callIndex <= 4) {
      return 'BLOQUEIO: Não executável\nAinda falta definir contrato.\nCONSENSO: NÃO'
    }
    // Round 3: Both agree (one with improvement)
    return 'MELHORIA: Pequeno ajuste\nCONSENSO: SIM'
  }

  const result = await runConsensusDebate(debate)

  assert.equal(result.outcome, 'reached')
  assert.equal(result.round, 3)
  // No divergence escalation because in round 3 there was no agreed === false
  const divergenceEscalations = escalations.filter(e => e.trigger === 'divergence')
  assert.equal(divergenceEscalations.length, 0)
})
