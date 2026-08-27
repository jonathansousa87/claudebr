import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TaskTelemetryFinalizer,
  TaskUsageAccumulator,
  summarizeTaskUsage,
  taskRoundFromClaude,
  taskCostEvent,
} from './task-telemetry.js'
import type { TaskTelemetry } from './workflow-sessions.js'
import { roundUsageFrom, summarizeTurn } from './turn-usage.js'

function telemetry(overrides: Partial<TaskTelemetry> = {}): TaskTelemetry {
  return {
    turnId: 'turn-1',
    conversationId: 'conversation-1',
    mode: 'chat',
    estimatedCostUsd: 0.4,
    unpricedRounds: 0,
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 5,
    wallMs: 12,
    rounds: 1,
    outcome: 'chat',
    ...overrides,
  }
}

test('task usage preserves a known zero and computes the priced subtotal', () => {
  const usage = new TaskUsageAccumulator()
  usage.record({ priced: true, costUsd: 0, inputTokens: 0, outputTokens: 3, cacheReadTokens: 0 })
  usage.record({ priced: true, costUsd: 0.4, inputTokens: 7, outputTokens: 0, cacheReadTokens: 2 })

  assert.deepEqual(usage.snapshot(), {
    estimatedCostUsd: 0.4,
    unpricedRounds: 0,
    inputTokens: 7,
    outputTokens: 3,
    cacheReadTokens: 2,
    rounds: 2,
  })
})

test('an unknown Codex round remains null and unpriced instead of becoming free', () => {
  const summary = summarizeTaskUsage([{ priced: false }])

  assert.deepEqual(summary, {
    estimatedCostUsd: null,
    unpricedRounds: 1,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    rounds: 1,
  })
})

test('a partial token subtotal is null when one runtime did not expose usage', () => {
  const summary = summarizeTaskUsage([
    { priced: true, costUsd: 0.4, inputTokens: 10, outputTokens: 20, cacheReadTokens: 5 },
    { priced: false },
  ])

  assert.equal(summary.estimatedCostUsd, 0.4)
  assert.equal(summary.unpricedRounds, 1)
  assert.equal(summary.inputTokens, null)
  assert.equal(summary.outputTokens, null)
  assert.equal(summary.cacheReadTokens, null)
})

test('the task priced subtotal equals the legacy usage subtotal for Claude rounds', () => {
  const makeRound = (cost: number) => roundUsageFrom(
    'turno',
    {
      type: 'result',
      usage: { input_tokens: 1, cache_read_input_tokens: 2, output_tokens: 3 },
      total_cost_usd: cost,
    },
    1,
  )!
  const rounds = [makeRound(0.4), makeRound(0.6)]

  assert.equal(
    summarizeTaskUsage(rounds.map(taskRoundFromClaude)).estimatedCostUsd,
    summarizeTurn(rounds).estimatedCostUsd,
  )
})

test('finalization persists and emits exactly once for every terminal outcome', async () => {
  const outcomes: TaskTelemetry['outcome'][] = ['chat', 'planned', 'reached', 'impasse', 'failure', 'cancelled']
  for (const outcome of outcomes) {
    const saved: TaskTelemetry[] = []
    const emitted: Array<Record<string, unknown>> = []
    const finalizer = new TaskTelemetryFinalizer(
      {
        saveTaskTelemetry: async entry => {
          saved.push(entry)
          return true
        },
      },
      event => emitted.push(event),
    )
    const entry = telemetry({ turnId: `turn-${outcome}`, outcome })

    assert.equal(await finalizer.finalize(entry), true)
    assert.equal(await finalizer.finalize({ ...entry, wallMs: 99 }), false)
    assert.deepEqual(saved, [entry])
    assert.deepEqual(emitted, [taskCostEvent(entry)])
  }
})

test('a pre-existing turn id does not emit a duplicate task cost', async () => {
  const emitted: Array<Record<string, unknown>> = []
  const finalizer = new TaskTelemetryFinalizer(
    { saveTaskTelemetry: async () => false },
    event => emitted.push(event),
  )

  assert.equal(await finalizer.finalize(telemetry()), false)
  assert.deepEqual(emitted, [])
})
