import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { executePlanProof } from './plan-proof.js'

/**
 * The proof is the only thing in the debate that is not an opinion, so what it
 * reports has to be decided by the exit code and nothing else. A check that
 * passes today is the failure this whole stage exists to catch — the plan is
 * describing a problem that is not there — and it must never read as success.
 */
describe('running a plan proof', () => {
  test('a check that fails today is what the plan promised', async () => {
    const run = await executePlanProof('node -e "console.error(\'3 failing\'); process.exit(3)"', {
      cwd: process.cwd(),
    })

    assert.equal(run.state, 'failed')
    assert.equal(run.state === 'failed' && run.exitCode, 3)
    assert.match(run.state === 'failed' ? run.output : '', /3 failing/)
  })

  test('a check that already passes refutes the plan instead of confirming it', async () => {
    const run = await executePlanProof('node -e "console.log(\'349 passing\')"', {
      cwd: process.cwd(),
    })

    assert.equal(run.state, 'passed')
    assert.match(run.state === 'passed' ? run.output : '', /349 passing/)
  })

  // Not a veto: a proof that cannot run says so and steps aside, because a
  // verifier that blocks on its own failure stops the debate converging at all.
  test('a check that never finishes is inconclusive, not a failure', async () => {
    const run = await executePlanProof('node -e "setTimeout(() => {}, 60000)"', {
      cwd: process.cwd(),
      timeoutMs: 300,
    })

    assert.equal(run.state, 'inconclusive')
    assert.match(run.state === 'inconclusive' ? run.reason : '', /tempo|timeout/i)
  })

  test('an empty proof is inconclusive rather than a command', async () => {
    const run = await executePlanProof('   ', { cwd: process.cwd() })

    assert.equal(run.state, 'inconclusive')
  })

  // A proof can print a whole test log; the debate only needs enough of it to
  // argue from, and the round it lands in is already clamped.
  test('the output is capped instead of carrying a whole log into the debate', async () => {
    const run = await executePlanProof(
      'node -e "console.log(\'x\'.repeat(50000)); process.exit(1)"',
      { cwd: process.cwd(), maxOutputChars: 500 },
    )

    assert.equal(run.state, 'failed')
    assert.ok((run.state === 'failed' ? run.output.length : Infinity) <= 600)
  })
})
