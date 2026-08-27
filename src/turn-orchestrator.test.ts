import assert from 'node:assert/strict'
import test from 'node:test'
import {
  runTurn,
  TURN_PORT_DOMAINS,
  type TurnEvent,
  type TurnPorts,
  type TurnRequest,
  type TurnResult,
} from './turn-orchestrator.js'
import type { ImplementationArtifact } from './web-protocol.js'
import { newConversationRecord } from './workflow-sessions.js'

function emptyPrompt() {
  return (async function* () {})()
}

function fakePorts(): TurnPorts {
  return {
    stream: { emit: () => undefined },
    persistence: {
      appendEvents: async () => [],
      appendHistory: async () => undefined,
      writeContext: async () => undefined,
      saveLeg: async () => undefined,
      saveConversation: async () => undefined,
      commitTransfer: async () => undefined,
    },
    elicitation: { request: async () => ({ choice: 'deny' }) },
    claude: { runRound: async () => '' },
    codex: {
      startOrResumeThread: async () => 'thread',
      runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
      startImplementationThread: async () => 'implementation-thread',
      startReviewThread: async () => 'review-thread',
      runImplementationTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    },
    debate: { run: async () => ({ outcome: 'reached', round: 1 }) },
    proof: { run: async () => ({ state: 'inconclusive', reason: 'not configured' }) },
    implementation: { execute: async () => ({ changed: false }) },
    review: { run: async () => [] },
    transfer: {
      buildHandoff: () => '',
      notice: () => '',
      commit: async () => undefined,
    },
    usage: {
      record: () => undefined,
      report: async () => undefined,
    },
    attachments: { prompt: emptyPrompt },
    cache: {
      readCodexThread: async () => undefined,
      writeCodexThread: async () => undefined,
      clearCodexThread: async () => undefined,
    },
    abort: { signal: new AbortController().signal },
  }
}

function turnRequest(overrides: Partial<TurnRequest> = {}): TurnRequest {
  return {
    rawPrompt: 'Tarefa bruta',
    prompt: 'Tarefa traduzida',
    mode: 'chat',
    permissionMode: 'default',
    instructions: [],
    attachments: [],
    selection: {
      providerId: 'primary',
      modelId: 'opus',
      label: 'Opus',
      providerLabel: 'Anthropic',
    },
    leader: 'claude',
    codexAvailable: true,
    codexStatus: 'available',
    slashCommand: false,
    handoffPrefix: '',
    participants: [],
    reviewers: [],
    groundPlanProof: false,
    session: {
      conversation: {
        record: newConversationRecord('conversation', 1),
        legs: [],
        events: [],
      },
      currentUserSeq: 1,
      transferSyncedThroughSeq: 0,
      legCursor: 0,
    },
    ...overrides,
  }
}

function agreedArtifact(plan = 'Plano fake.'): ImplementationArtifact {
  return { kind: 'agreed-plan', plan }
}

function emittedEvents(ports: TurnPorts): TurnEvent[] {
  const events: TurnEvent[] = []
  ports.stream = { emit: event => events.push(event) }
  return events
}

test('TurnPorts names one owner for every external turn effect', () => {
  const ports = fakePorts()

  assert.deepEqual(Object.keys(ports).sort(), [...TURN_PORT_DOMAINS].sort())
  assert.equal(typeof ports.persistence.appendHistory, 'function')
  assert.equal(typeof ports.claude.runRound, 'function')
  assert.equal(typeof ports.codex.runTurn, 'function')
})

test('TurnRequest is normalized and does not carry the legacy consensus flag', () => {
  const request = {
    rawPrompt: 'Pergunta',
    prompt: 'Question',
    mode: 'planning' as const,
    permissionMode: 'default' as const,
    instructions: [],
    attachments: [],
    selection: {
      providerId: 'primary' as const,
      modelId: 'opus',
      label: 'Opus',
      providerLabel: 'Anthropic',
    },
    leader: 'claude' as const,
    codexAvailable: false,
    codexStatus: 'unavailable' as const,
    slashCommand: false,
    handoffPrefix: '',
    participants: [],
    reviewers: [],
    groundPlanProof: false,
    session: {
      conversation: {
        record: newConversationRecord('conversation', 1),
        legs: [],
        events: [],
      },
      currentUserSeq: 1,
      transferSyncedThroughSeq: 0,
      legCursor: 0,
    },
  } satisfies TurnRequest

  assert.equal('consensus' in request, false)
  assert.equal(request.mode, 'planning')
})

test('TurnResult distinguishes success, failure and cancellation terminal states', () => {
  const results: TurnResult[] = [
    { outcome: 'success', conversationId: 'c', mode: 'chat' },
    { outcome: 'failure', conversationId: 'c', mode: 'consensus', message: 'falhou' },
    { outcome: 'cancelled', conversationId: 'c', mode: 'planning', message: 'cancelado' },
  ]

  assert.deepEqual(results.map(result => result.outcome), ['success', 'failure', 'cancelled'])
})

test('runTurn keeps chat on the Claude path without opening debate or implementation', async () => {
  const ports = fakePorts()
  const calls: string[] = []
  ports.claude.runRound = async () => {
    calls.push('claude')
    return 'Resposta final.'
  }
  ports.debate.run = async () => {
    calls.push('debate')
    return { outcome: 'reached', round: 1 }
  }
  ports.implementation.execute = async () => {
    calls.push('implementation')
    return { changed: true }
  }

  const result = await runTurn(turnRequest({ codexAvailable: false }), ports)

  assert.deepEqual(result, {
    outcome: 'success',
    conversationId: 'conversation',
    mode: 'chat',
  })
  assert.deepEqual(calls, ['claude'])
})

test('runTurn sends a consensus artifact to the implementation port only after debate', async () => {
  const ports = fakePorts()
  const calls: string[] = []
  let received: ImplementationArtifact | undefined
  ports.claude.runRound = async () => {
    calls.push('claude')
    return 'Posição inicial.'
  }
  ports.debate.run = async input => {
    calls.push('debate')
    input.onArtifact(agreedArtifact())
    return { outcome: 'reached', round: 1 }
  }
  ports.implementation.execute = async input => {
    calls.push('implementation')
    received = input.artifact
    return { changed: true, sessionId: 'implementation-session' }
  }

  const result = await runTurn(turnRequest({ mode: 'consensus' }), ports)

  assert.deepEqual(calls, ['claude', 'debate', 'implementation'])
  assert.deepEqual(received, agreedArtifact())
  assert.equal(result.outcome, 'success')
  if (result.outcome === 'success') assert.equal(result.sessionId, 'implementation-session')
})

test('runTurn carries preparation reads into the debate as round-zero evidence', async () => {
  const ports = fakePorts()
  ports.claude.runRound = async (_prompt, _policy, _overrides, onToolUse) => {
    onToolUse?.('Read', '{"path":"src/prepared.ts"}', 'read-1')
    return 'Posição inicial.'
  }
  ports.debate.run = async input => {
    assert.deepEqual(input.initialEvidence, [
      { name: 'Read', detail: '{"path":"src/prepared.ts"}', itemId: 'read-1' },
    ])
    input.onArtifact(agreedArtifact())
    return { outcome: 'reached', round: 1 }
  }

  const result = await runTurn(turnRequest({ mode: 'consensus' }), ports)

  assert.equal(result.outcome, 'success')
})

test('runTurn makes planning terminal before review or implementation', async () => {
  const ports = fakePorts()
  const events = emittedEvents(ports)
  const calls: string[] = []
  ports.claude.runRound = async () => {
    calls.push('claude')
    return 'Posição para planejar.'
  }
  ports.debate.run = async input => {
    calls.push('debate')
    input.onArtifact(agreedArtifact('Plano de planejamento.'))
    return { outcome: 'reached', round: 2 }
  }
  ports.review.run = async () => {
    calls.push('review')
    throw new Error('review não deveria rodar')
  }
  ports.implementation.execute = async () => {
    calls.push('implementation')
    throw new Error('implementation não deveria rodar')
  }

  const result = await runTurn(
    turnRequest({ mode: 'planning', reviewers: [{ providerId: 'primary', modelId: 'review', label: 'Review', providerLabel: 'Review' }] }),
    ports,
  )

  assert.equal(result.outcome, 'success')
  assert.deepEqual(calls, ['claude', 'debate'])
  assert.deepEqual(events.map(event => event.type === 'consensus' ? event.phase : event.type), ['preparing', 'planning_ready'])
})

test('runTurn exposes a planning decision and approval never implements', async () => {
  const ports = fakePorts()
  const events = emittedEvents(ports)
  const calls: string[] = []
  let decision: TurnEvent | undefined
  ports.claude.runRound = async () => {
    calls.push('claude')
    return 'Estrutura inicial.'
  }
  ports.debate.run = async input => {
    calls.push('debate')
    assert.equal(input.planning, true)
    input.onArtifact(agreedArtifact('Proposta planejada.'))
    return { outcome: 'reached', round: 1 }
  }
  ports.elicitation.request = async event => {
    calls.push('elicitation')
    decision = event
    return { choice: 'approve' }
  }
  ports.implementation.execute = async () => {
    calls.push('implementation')
    return { changed: true }
  }

  const result = await runTurn(
    turnRequest({ mode: 'planning', codexAvailable: false, codexStatus: 'unavailable' }),
    ports,
  )

  assert.deepEqual(calls, ['claude', 'debate', 'elicitation'])
  assert.equal(decision?.kind, 'plan_decision')
  assert.equal(decision?.plan, 'Proposta planejada.')
  assert.deepEqual(result, {
    outcome: 'success',
    conversationId: 'conversation',
    mode: 'planning',
    artifact: agreedArtifact('Proposta planejada.'),
  })
})

test('runTurn reopens planning with bounded human direction', async () => {
  const ports = fakePorts()
  const prompts: string[] = []
  const feedbacks: Array<string | undefined> = []
  let cycle = 0
  ports.attachments.prompt = text => {
    prompts.push(text)
    return emptyPrompt()
  }
  ports.claude.runRound = async () => 'Estrutura inicial.'
  ports.debate.run = async input => {
    feedbacks.push(input.planningFeedback)
    input.onArtifact(agreedArtifact(cycle++ === 0 ? 'Primeira proposta.' : 'Proposta corrigida.'))
    return { outcome: 'reached', round: 1 }
  }
  let decision = 0
  ports.elicitation.request = async () => {
    decision += 1
    return decision === 1
      ? { choice: 'revise', text: 'direção humana '.repeat(1_000) }
      : { choice: 'approve' }
  }

  const result = await runTurn(turnRequest({ mode: 'planning' }), ports)

  assert.equal(result.outcome, 'success')
  if (result.outcome === 'success') assert.deepEqual(result.artifact, agreedArtifact('Proposta corrigida.'))
  assert.equal(prompts.length, 2)
  assert.match(prompts[1] ?? '', /HUMAN PLANNING FEEDBACK/)
  assert.ok((prompts[1]?.length ?? Infinity) < 5_000)
  assert.equal(feedbacks.length, 2)
  assert.match(feedbacks[1] ?? '', /direção humana/)
  assert.ok((feedbacks[1]?.length ?? Infinity) < 2_100)
})

test('runTurn gives the proof callback to the debate through the proof port', async () => {
  const ports = fakePorts()
  const proofs: string[] = []
  ports.claude.runRound = async () => 'Posição com prova.'
  ports.proof.run = async proof => {
    proofs.push(proof)
    return { state: 'failed', exitCode: 1, output: 'falhou hoje' }
  }
  ports.debate.run = async input => {
    assert.ok(input.runProof)
    await input.runProof?.('npm run check')
    input.onArtifact(agreedArtifact())
    return { outcome: 'reached', round: 1 }
  }

  const result = await runTurn(turnRequest({ mode: 'consensus', groundPlanProof: true }), ports)

  assert.equal(result.outcome, 'success')
  assert.deepEqual(proofs, ['npm run check'])
})

test('runTurn gates implementation behind elicitation and reviewer results', async () => {
  const ports = fakePorts()
  const calls: string[] = []
  let interaction: TurnEvent | undefined
  ports.claude.runRound = async () => {
    calls.push('claude')
    return 'Posição inicial.'
  }
  ports.debate.run = async input => {
    calls.push('debate')
    input.onArtifact(agreedArtifact())
    return { outcome: 'reached', round: 1 }
  }
  ports.review.run = async () => {
    calls.push('review')
    return [{ providerId: 'primary', modelId: 'review', label: 'Review', providerLabel: 'Reviewer', parecer: 'Plano sólido.' }]
  }
  ports.elicitation.request = async event => {
    calls.push('elicitation')
    interaction = event
    return { option: 0 }
  }
  ports.implementation.execute = async () => {
    calls.push('implementation')
    return { changed: true }
  }

  const result = await runTurn(
    turnRequest({
      mode: 'consensus',
      reviewers: [{ providerId: 'primary', modelId: 'review', label: 'Review', providerLabel: 'Reviewer' }],
    }),
    ports,
  )

  assert.equal(result.outcome, 'success')
  assert.deepEqual(calls, ['claude', 'debate', 'review', 'elicitation', 'implementation'])
  assert.equal(interaction?.kind, 'review_decision')
})

test('runTurn keeps brain context writes on the persistence port', async () => {
  const ports = fakePorts()
  const writes: Array<Array<{ kind: string; text: string }>> = []
  ports.persistence.writeContext = async entries => { writes.push(entries) }
  ports.claude.runRound = async () => 'Posição inicial.'
  ports.debate.run = async input => {
    await input.onContextEntries?.([{ kind: 'decision', text: 'Decisão validada.' }])
    input.onArtifact(agreedArtifact())
    return { outcome: 'reached', round: 1 }
  }

  await runTurn(turnRequest({ mode: 'consensus' }), ports)

  assert.deepEqual(writes, [[{ kind: 'decision', text: 'Decisão validada.' }]])
})

test('runTurn returns a provider failure without claiming success or implementation', async () => {
  const ports = fakePorts()
  let implementations = 0
  ports.claude.runRound = async () => 'Posição inicial.'
  ports.debate.run = async () => {
    throw new Error('Codex caiu no meio da rodada')
  }
  ports.implementation.execute = async () => {
    implementations += 1
    return { changed: true }
  }

  const result = await runTurn(turnRequest({ mode: 'consensus' }), ports)

  assert.deepEqual(result, {
    outcome: 'failure',
    conversationId: 'conversation',
    mode: 'consensus',
    message: 'Codex caiu no meio da rodada',
  })
  assert.equal(implementations, 0)
})

test('runTurn returns cancellation before a provider starts and during an active round', async () => {
  const before = fakePorts()
  const controller = new AbortController()
  controller.abort()
  before.abort = { signal: controller.signal }
  let started = false
  before.claude.runRound = async () => {
    started = true
    return 'não deveria iniciar'
  }

  const early = await runTurn(turnRequest(), before)

  assert.equal(early.outcome, 'cancelled')
  assert.equal(started, false)

  const during = fakePorts()
  const duringController = new AbortController()
  during.abort = { signal: duringController.signal }
  during.claude.runRound = async () => {
    duringController.abort()
    throw new Error('AbortError: cancelado')
  }

  const late = await runTurn(turnRequest(), during)

  assert.equal(late.outcome, 'cancelled')
})
