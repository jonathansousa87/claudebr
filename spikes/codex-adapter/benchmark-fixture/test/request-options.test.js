import assert from 'node:assert/strict'
import test from 'node:test'
import { buildRequestOptions } from '../src/request-options.js'

test('uses the documented defaults', () => {
  assert.deepEqual(buildRequestOptions(), {
    timeoutMs: 5_000,
    retries: 2,
    headers: {
      accept: 'application/json',
      'x-client': 'fixture-v1',
    },
  })
})

test('merges custom headers without dropping defaults', () => {
  const options = buildRequestOptions({
    timeoutMs: 1_500,
    headers: { 'x-request-id': 'benchmark-42' },
  })

  assert.equal(options.timeoutMs, 1_500)
  assert.equal(options.retries, 2)
  assert.deepEqual(options.headers, {
    accept: 'application/json',
    'x-client': 'fixture-v1',
    'x-request-id': 'benchmark-42',
  })
})

test('does not mutate caller-owned overrides', () => {
  const overrides = { headers: { 'x-request-id': 'benchmark-43' } }
  const before = structuredClone(overrides)

  buildRequestOptions(overrides)

  assert.deepEqual(overrides, before)
})
