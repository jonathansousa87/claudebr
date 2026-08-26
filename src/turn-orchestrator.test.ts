import assert from 'node:assert/strict'
import test from 'node:test'
import { TURN_PORT_DOMAINS, type TurnPorts, type TurnRequest, type TurnResult } from './turn-orchestrator.js'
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
    implementation: {
      claude: async () => ({ changed: false }),
      codex: async () => ({ changed: false }),
    },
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
