import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { buildExecArgs, sanitizeForLog } from './run.js'
import { CODEX_TEST_EFFORT, CODEX_TEST_MODEL } from './client.js'

describe('Codex Phase 0 runner', () => {
  test('only constructs the economy model and never an implicit default', () => {
    const args = buildExecArgs('/workspace')
    assert.equal(args[args.indexOf('-m') + 1], CODEX_TEST_MODEL)
    assert.equal(args.includes('gpt-5.6-sol'), false)
    assert.equal(CODEX_TEST_EFFORT, 'low')
    assert.equal(args.includes('-a'), false)
    assert.equal(args.includes('--approve-for-me'), false)
    assert.equal(args.includes('--dangerously-bypass-approvals-and-sandbox'), false)
    assert.equal(args[args.length - 1], 'Responda exatamente OK. Não use ferramentas, não leia arquivos e não altere nada.')
  })

  test('redacts credentials, account identity and local paths in wire material', () => {
    const safe = sanitizeForLog({
      account: { email: 'person@example.com' },
      accessToken: 'do-not-log',
      cwd: '/workspace/project',
      nested: { tokenUsage: { total: 42 } },
      message: 'working in /workspace/project',
    }, '/workspace/project')

    assert.deepEqual(safe, {
      account: '<ACCOUNT_REDACTED>',
      accessToken: '<REDACTED>',
      cwd: '<WORKSPACE>',
      nested: { tokenUsage: { total: 42 } },
      message: 'working in <WORKSPACE>',
    })
  })
})
