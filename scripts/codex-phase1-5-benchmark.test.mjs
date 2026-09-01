import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NOT_EXPOSED,
  PROMPT,
  buildOfflineMetricSample,
  normalizeAppServerUsage,
  normalizeUsageBreakdown,
  parseJsonLines,
  sdkEventMetrics,
  shellQuote,
} from './codex-phase1-5-benchmark.mjs'

test('keeps the benchmark prompt stable and measurable', () => {
  assert.match(PROMPT, /Run npm test before editing/)
  assert.match(PROMPT, /Do not modify test files/)
  assert.ok(Buffer.byteLength(PROMPT) > 500)
})

test('parses structured JSONL without treating invalid lines as metrics', () => {
  const parsed = parseJsonLines('{"type":"turn.started"}\nnot-json\n{"type":"turn.completed"}\n')

  assert.deepEqual(parsed.events.map(event => event.type), ['turn.started', 'turn.completed'])
  assert.equal(parsed.parseErrors.length, 1)
})

test('normalizes only officially present usage fields', () => {
  assert.deepEqual(normalizeUsageBreakdown({ inputTokens: 4, outputTokens: 2 }), {
    inputTokens: 4,
    cachedInputTokens: NOT_EXPOSED,
    outputTokens: 2,
    reasoningOutputTokens: NOT_EXPOSED,
    totalTokens: NOT_EXPOSED,
  })
  assert.equal(normalizeUsageBreakdown(undefined), NOT_EXPOSED)
  assert.deepEqual(normalizeUsageBreakdown({
    input_tokens: 8,
    cached_input_tokens: 5,
    output_tokens: 2,
    reasoning_output_tokens: 1,
    total_tokens: 10,
  }), {
    inputTokens: 8,
    cachedInputTokens: 5,
    outputTokens: 2,
    reasoningOutputTokens: 1,
    totalTokens: 10,
  })
  assert.deepEqual(normalizeAppServerUsage({ last: { inputTokens: 1 }, total: {} }), {
    last: {
      inputTokens: 1,
      cachedInputTokens: NOT_EXPOSED,
      outputTokens: NOT_EXPOSED,
      reasoningOutputTokens: NOT_EXPOSED,
      totalTokens: NOT_EXPOSED,
    },
    total: {
      inputTokens: NOT_EXPOSED,
      cachedInputTokens: NOT_EXPOSED,
      outputTokens: NOT_EXPOSED,
      reasoningOutputTokens: NOT_EXPOSED,
      totalTokens: NOT_EXPOSED,
    },
    modelContextWindow: NOT_EXPOSED,
  })
})

test('does not infer usage from absent protocol data', async () => {
  const sample = await buildOfflineMetricSample()
  assert.equal(sample.unknown.inputTokens, 1)
  assert.equal(sample.unknown.outputTokens, NOT_EXPOSED)
})

test('applies the same explicit metric rules to SDK JSONL events', () => {
  const metrics = sdkEventMetrics([
    { type: 'thread.started', thread_id: 'thread-1' },
    { type: 'turn.started' },
    { type: 'item.started', item: { type: 'command_execution', id: 'item-1' } },
    { type: 'item.completed', item: { type: 'command_execution', id: 'item-1', aggregated_output: 'ok' } },
    {
      type: 'turn.completed',
      usage: {
        input_tokens: 9,
        cached_input_tokens: 4,
        output_tokens: 3,
        reasoning_output_tokens: 1,
      },
    },
  ])

  assert.equal(metrics.threadId, 'thread-1')
  assert.equal(metrics.modelTurns, 1)
  assert.equal(metrics.toolCalls, 1)
  assert.equal(metrics.usage.totalTokens, NOT_EXPOSED)
  assert.equal(metrics.streaming.incrementalEventStream, false)
})

test('quotes command arguments for the normal CLI PTY harness', () => {
  assert.equal(shellQuote("a'b"), "'a'\\''b'")
})
