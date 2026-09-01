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
    kiro: {
      run: async () => ({ text: '', stopReason: 'end_turn' }),
    },
    antigravity: {
      run: async () => ({ text: '', stopReason: 'end_turn' }),
    },
    consult: { run: async () => ({ text: '' }) },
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
    mode: 'consensus' as const,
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
  assert.equal(request.mode, 'consensus')
})

test('TurnResult distinguishes success, failure and cancellation terminal states', () => {
  const results: TurnResult[] = [
    { outcome: 'success', conversationId: 'c', mode: 'chat' },
    { outcome: 'failure', conversationId: 'c', mode: 'consensus', message: 'falhou' },
    { outcome: 'cancelled', conversationId: 'c', mode: 'consensus', message: 'cancelado' },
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
  // O portão humano do plano aprova: sem isso o turno termina com o plano
  // guardado e nada implementado.
  ports.elicitation.request = async () => {
    calls.push('elicitation')
    return { choice: 'approve' }
  }
  ports.implementation.execute = async input => {
    calls.push('implementation')
    received = input.artifact
    return { changed: true, sessionId: 'implementation-session' }
  }

  const result = await runTurn(turnRequest({ mode: 'consensus' }), ports)

  assert.deepEqual(calls, ['claude', 'debate', 'elicitation', 'implementation'])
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

test('runTurn gates consensus behind a human plan decision before review or implementation', async () => {
  const ports = fakePorts()
  const events = emittedEvents(ports)
  const calls: string[] = []
  ports.claude.runRound = async () => {
    calls.push('claude')
    return 'Posição para o debate.'
  }
  ports.debate.run = async input => {
    calls.push('debate')
    input.onArtifact(agreedArtifact('Plano acordado.'))
    return { outcome: 'reached', round: 2 }
  }
  ports.review.run = async () => {
    calls.push('review')
    throw new Error('review não deveria rodar sem aprovação')
  }
  ports.implementation.execute = async () => {
    calls.push('implementation')
    throw new Error('implementation não deveria rodar sem aprovação')
  }

  const result = await runTurn(
    turnRequest({
      mode: 'consensus',
      reviewers: [{ providerId: 'primary', modelId: 'review', label: 'Review', providerLabel: 'Review' }],
    }),
    ports,
  )

  assert.equal(result.outcome, 'success')
  assert.deepEqual(calls, ['claude', 'debate'])
  // A recusa do portão humano guarda o plano e não gasta mais nada no turno.
  assert.deepEqual(
    events.map(event => event.type === 'consensus' ? event.phase : event.type),
    ['preparing', 'implementation_declined'],
  )
})

test('runTurn exposes a plan decision and approval opens implementation', async () => {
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
    input.onArtifact(agreedArtifact('Proposta acordada.'))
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

  const result = await runTurn(turnRequest({ mode: 'consensus' }), ports)

  assert.deepEqual(calls, ['claude', 'debate', 'elicitation', 'implementation'])
  assert.equal(decision?.kind, 'plan_decision')
  assert.equal(decision?.plan, 'Proposta acordada.')
  assert.deepEqual(result, {
    outcome: 'success',
    conversationId: 'conversation',
    mode: 'consensus',
    artifact: agreedArtifact('Proposta acordada.'),
  })
})

test('runTurn reopens the plan with bounded human direction', async () => {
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

  const result = await runTurn(turnRequest({ mode: 'consensus' }), ports)

  assert.equal(result.outcome, 'success')
  if (result.outcome === 'success') assert.deepEqual(result.artifact, agreedArtifact('Proposta corrigida.'))
  assert.equal(prompts.length, 2)
  assert.match(prompts[1] ?? '', /HUMAN PLANNING FEEDBACK/)
  assert.ok((prompts[1]?.length ?? Infinity) < 5_000)
  assert.equal(feedbacks.length, 2)
  assert.match(feedbacks[1] ?? '', /direção humana/)
  assert.ok((feedbacks[1]?.length ?? Infinity) < 2_100)
})

test('runTurn consults chat participants after the main answer', async () => {
  const ports = fakePorts()
  const calls: string[] = []
  const consulted: Array<{ label: string; text: string }> = []
  ports.claude.runRound = async () => {
    calls.push('main')
    return 'Resposta principal.'
  }
  ports.consult.run = async ({ participant, text }) => {
    calls.push(`consult:${participant.label}`)
    consulted.push({ label: participant.label, text })
    return { text: `Resposta de ${participant.label}` }
  }
  ports.debate.run = async () => {
    calls.push('debate')
    throw new Error('chat não abre debate')
  }

  const result = await runTurn(
    turnRequest({
      mode: 'chat',
      participants: [
        {
          runtime: 'claude',
          seat: 1,
          providerId: 'primary',
          modelId: 'opus',
          access: 'repo',
          label: 'Opinador',
        },
      ],
    }),
    ports,
  )

  assert.equal(result.outcome, 'success')
  assert.deepEqual(calls, ['main', 'consult:Opinador'])
  assert.equal(consulted.length, 1)
  assert.match(consulted[0]?.text ?? '', /Tarefa traduzida/)
})

test('passes earlier chat participant answers to the next consultation', async () => {
  const ports = fakePorts()
  const consultations: Array<{
    label: string
    previousAnswers: Array<{ label: string; text: string }>
  }> = []
  ports.claude.runRound = async () => 'Resposta principal.'
  ports.consult.run = async input => {
    consultations.push({
      label: input.participant.label,
      previousAnswers: input.previousAnswers ?? [],
    })
    return { text: `Resposta de ${input.participant.label}` }
  }

  const result = await runTurn(
    turnRequest({
      mode: 'chat',
      participants: [
        {
          runtime: 'claude',
          seat: 1,
          providerId: 'primary',
          modelId: 'opus',
          access: 'repo',
          label: 'Opinador A',
        },
        {
          runtime: 'claude',
          seat: 2,
          providerId: 'primary',
          modelId: 'sonnet',
          access: 'opinion',
          label: 'Opinador B',
        },
      ],
    }),
    ports,
  )

  assert.equal(result.outcome, 'success')
  assert.deepEqual(consultations, [
    { label: 'Opinador A', previousAnswers: [] },
    { label: 'Opinador B', previousAnswers: [{ label: 'Opinador A', text: 'Resposta de Opinador A' }] },
  ])
})

test('continues consulting later participants when an earlier consultation fails', async () => {
  const ports = fakePorts()
  const calls: string[] = []
  const previousByLabel = new Map<string, Array<{ label: string; text: string }>>()
  ports.claude.runRound = async () => 'Resposta principal.'
  ports.consult.run = async ({ participant, previousAnswers = [] }) => {
    calls.push(participant.label)
    previousByLabel.set(participant.label, previousAnswers)
    if (participant.label === 'Opinador B') throw new Error('falha transitória do participante')
    return { text: `Resposta de ${participant.label}` }
  }

  const result = await runTurn(
    turnRequest({
      mode: 'chat',
      participants: [
        { runtime: 'claude', seat: 1, providerId: 'primary', modelId: 'opus', access: 'repo', label: 'Opinador A' },
        { runtime: 'claude', seat: 2, providerId: 'primary', modelId: 'sonnet', access: 'repo', label: 'Opinador B' },
        { runtime: 'claude', seat: 3, providerId: 'primary', modelId: 'haiku', access: 'opinion', label: 'Opinador C' },
      ],
    }),
    ports,
  )

  assert.equal(result.outcome, 'success')
  assert.deepEqual(calls, ['Opinador A', 'Opinador B', 'Opinador C'])
  assert.deepEqual(previousByLabel.get('Opinador C'), [{ label: 'Opinador A', text: 'Resposta de Opinador A' }])
})

test('chat without participants never opens the debate or a consultation', async () => {
  const ports = fakePorts()
  const calls: string[] = []
  ports.claude.runRound = async () => {
    calls.push('main')
    return 'Resposta principal.'
  }
  ports.consult.run = async () => {
    calls.push('consult')
    throw new Error('sem participantes não há consulta')
  }
  ports.debate.run = async () => {
    calls.push('debate')
    throw new Error('chat não abre debate')
  }

  const result = await runTurn(turnRequest({ mode: 'chat' }), ports)

  assert.equal(result.outcome, 'success')
  assert.deepEqual(calls, ['main'])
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
    // O portão humano do plano aprova; a revisão do plano escolhe implementar.
    return event.kind === 'plan_decision' ? { choice: 'approve' } : { option: 0 }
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
  assert.deepEqual(calls, ['claude', 'debate', 'elicitation', 'review', 'elicitation', 'implementation'])
  assert.equal(interaction?.kind, 'review_decision')
})

test('runTurn lets Kiro open the consensus without preparing through Claude', async () => {
  const ports = fakePorts()
  let claudeCalls = 0
  let debateInput: Parameters<NonNullable<TurnPorts['debate']['run']>>[0] | undefined
  ports.claude.runRound = async () => {
    claudeCalls += 1
    throw new Error('Claude não deve preparar um cérebro Kiro')
  }
  ports.debate.run = async input => {
    debateInput = input
    input.onArtifact(agreedArtifact('Plano do Kiro.'))
    return { outcome: 'reached', round: 1 }
  }

  const result = await runTurn(
    turnRequest({
      mode: 'consensus',
      leader: 'kiro',
      codexAvailable: false,
      participants: [{ runtime: 'kiro', providerId: 'kiro', modelId: 'kiro-peer', access: 'opinion', label: 'Kiro peer' }],
    }),
    ports,
  )

  assert.equal(result.outcome, 'success')
  assert.equal(claudeCalls, 0)
  assert.equal(debateInput?.claudePosition, '')
})

test('runTurn lets Kiro answer directly in chat before consulting extra participants', async () => {
  const calls: string[] = []
  let receivedAttachments: TurnRequest['attachments'] | undefined
  const ports = Object.assign(fakePorts(), {
    kiro: {
      run: async ({
        participant,
        text,
        attachments,
      }: {
        participant: { label: string; access?: string }
        text: string
        attachments?: TurnRequest['attachments']
      }) => {
        calls.push(`kiro:${participant.label}`)
        assert.equal(participant.access, 'repo-write')
        assert.match(text, /Tarefa traduzida/)
        receivedAttachments = attachments
        return { text: 'Resposta direta do Kiro.', stopReason: 'end_turn' }
      },
    },
  })
  ports.claude.runRound = async () => {
    calls.push('claude')
    throw new Error('Claude não deve responder quando Kiro é o cérebro do Chat')
  }

  const request = turnRequest({
    mode: 'chat',
    leader: 'kiro',
      kiroBrain: {
      runtime: 'kiro',
      providerId: 'kiro',
      modelId: 'kiro-chat',
      seat: 0,
      access: 'repo-write',
        label: 'Kiro Chat',
      },
      attachments: [{ name: 'captura.png', mediaType: 'image/png', data: 'aW1hZ2U=' }],
    })

  const result = await runTurn(request, ports)

  assert.equal(result.outcome, 'success')
  assert.deepEqual(calls, ['kiro:Kiro Chat'])
  assert.deepEqual(receivedAttachments, request.attachments)
})

test('runTurn lets Antigravity answer directly in chat without granting repository access', async () => {
  const ports = fakePorts()
  const calls: string[] = []
  let received: TurnRequest['attachments'] | undefined
  ports.antigravity.run = async ({ participant, text, attachments }) => {
    calls.push(participant.label)
    assert.equal(participant.access, 'opinion')
    assert.match(text, /Tarefa traduzida/)
    received = attachments
    return { text: 'Resposta direta do Antigravity.', stopReason: 'end_turn' }
  }
  ports.claude.runRound = async () => {
    throw new Error('Claude não deve responder quando Antigravity é o cérebro do Chat')
  }

  const request = turnRequest({
    leader: 'antigravity',
    antigravityBrain: {
      runtime: 'antigravity',
      providerId: 'antigravity',
      modelId: 'gemini-3.7-flash-high',
      seat: 0,
      access: 'opinion',
      label: 'Antigravity Chat',
    },
    attachments: [{ name: 'captura.png', mediaType: 'image/png', data: 'aW1hZ2U=' }],
  })

  const result = await runTurn(request, ports)

  assert.equal(result.outcome, 'success')
  assert.deepEqual(calls, ['Antigravity Chat'])
  assert.deepEqual(received, request.attachments)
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

test('runTurn resumes Codex thread in chat mode and saves threadId to cache', async () => {
  const ports = fakePorts()
  const cachedThreads = new Map<string, string>()
  ports.cache.readCodexThread = async id => cachedThreads.get(id)
  ports.cache.writeCodexThread = async (id, thread) => {
    cachedThreads.set(id, thread)
  }
  const resumedThreads: Array<string | undefined> = []
  ports.codex.startOrResumeThread = async (threadId?: string) => {
    resumedThreads.push(threadId)
    return threadId ?? 'thread-inaugural'
  }

  // Turno 1: sem thread salva, abre thread nova
  const turn1 = await runTurn(
    turnRequest({
      mode: 'chat',
      leader: 'codex',
      codexAvailable: true,
    }),
    ports,
  )
  assert.equal(turn1.outcome, 'success')
  assert.equal(cachedThreads.get('conversation'), 'thread-inaugural')
  assert.deepEqual(resumedThreads, [undefined])

  // Turno 2: retoma thread gravada
  const turn2 = await runTurn(
    turnRequest({
      mode: 'chat',
      leader: 'codex',
      codexAvailable: true,
    }),
    ports,
  )
  assert.equal(turn2.outcome, 'success')
  assert.deepEqual(resumedThreads, [undefined, 'thread-inaugural'])
})

test('runTurn updates cache when Codex thread fallback returns a new threadId', async () => {
  const ports = fakePorts()
  const cachedThreads = new Map<string, string>([['conversation', 'thread-antiga']])
  ports.cache.readCodexThread = async id => cachedThreads.get(id)
  ports.cache.writeCodexThread = async (id, thread) => {
    cachedThreads.set(id, thread)
  }
  ports.codex.startOrResumeThread = async (threadId?: string) => {
    // Simula fallback para thread nova quando a antiga expirou
    return threadId === 'thread-antiga' ? 'thread-substituta' : 'thread-nova'
  }

  const turn = await runTurn(
    turnRequest({
      mode: 'chat',
      leader: 'codex',
      codexAvailable: true,
    }),
    ports,
  )
  assert.equal(turn.outcome, 'success')
  assert.equal(cachedThreads.get('conversation'), 'thread-substituta')
})

test('runTurn strips consensus markers from Codex brain message in chat mode', async () => {
  const ports = fakePorts()
  const emitted: TurnEvent[] = []
  ports.stream.emit = event => emitted.push(event)
  ports.codex.runTurn = async (_threadId, _prompt, onEvent) => {
    onEvent({
      type: 'message',
      itemId: 'msg-1',
      text: 'Esta é a resposta direta.\n\nCONSENSO: NÃO',
    })
    return { text: 'Esta é a resposta direta.\n\nCONSENSO: NÃO', reasoning: '', rawReasoning: '', status: 'completed' }
  }

  const turn = await runTurn(
    turnRequest({
      mode: 'chat',
      leader: 'codex',
      codexAvailable: true,
    }),
    ports,
  )
  assert.equal(turn.outcome, 'success')
  const messageEvent = emitted.find(e => e.type === 'message') as { type: 'message'; text: string } | undefined
  assert.ok(messageEvent)
  assert.equal(messageEvent.text, 'Esta é a resposta direta.')
})

test('runTurn forwards Codex text deltas as the existing incremental chat stream', async () => {
  const ports = fakePorts()
  const emitted: TurnEvent[] = []
  ports.stream.emit = event => emitted.push(event)
  ports.codex.runTurn = async (_threadId, _prompt, onEvent) => {
    onEvent({ type: 'message_delta', itemId: 'msg-1', delta: 'Resposta ' })
    onEvent({ type: 'message_delta', itemId: 'msg-1', delta: 'incremental.' })
    onEvent({ type: 'message', itemId: 'msg-1', text: 'Resposta incremental.' })
    return { text: 'Resposta incremental.', reasoning: '', rawReasoning: '', status: 'completed' }
  }

  const turn = await runTurn(
    turnRequest({
      mode: 'chat',
      leader: 'codex',
      codexAvailable: true,
    }),
    ports,
  )

  assert.equal(turn.outcome, 'success')
  assert.deepEqual(
    emitted.filter(event => event.type === 'claude_delta').map(event => event.delta),
    ['Resposta ', 'incremental.'],
  )
  assert.equal(emitted.some(event => event.type === 'message' && event.speakerRuntime === 'codex'), true)
})
