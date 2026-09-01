import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { buildBenchmarkPrompts, parseBenchmarkArgs } from './benchmark.js'

test('builds five equivalent full prompts and compact handoff prompts', () => {
  const full = buildBenchmarkPrompts(5, false)
  const compact = buildBenchmarkPrompts(5, true)

  assert.equal(full.length, 5)
  assert.equal(compact.length, 5)
  assert.match(full[0] ?? '', /Turno 1/)
  assert.match(compact[0] ?? '', /OBJECTIVE:/)
  assert.match(compact[0] ?? '', /DECISIONS:/)
  assert.match(compact[0] ?? '', /CURRENT TASK: turno 1/)
})

test('parses benchmark command options without adding configuration or credentials', () => {
  const parsed = parseBenchmarkArgs([
    '--server', '/tmp/agy_acp_server.par',
    '--cwd', '/tmp/benchmark-workspace',
    '--auth-method', 'oauth-personal',
    '--turns', '5',
    '--request-timeout-ms', '90000',
    '--report', 'benchmark.json',
    '--args', '--uid=',
  ])

  assert.equal(parsed.command, '/tmp/agy_acp_server.par')
  assert.equal(parsed.cwd, '/tmp/benchmark-workspace')
  assert.equal(parsed.authMethodId, 'oauth-personal')
  assert.equal(parsed.turns, 5)
  assert.equal(parsed.requestTimeoutMs, 90000)
  assert.equal(parsed.reportPath, resolve('benchmark.json'))
  assert.deepEqual(parsed.args, ['--uid='])
  assert.equal('env' in parsed, false)
})
