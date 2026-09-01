import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'

import {
  CYCLE_COUNT,
  buildResumeBenchmarkArgs,
  cyclePrompt,
  expectedResponseForCycle,
  parseArithmeticAnswer,
  executePlatformAction,
  profileComparison,
  classifyBenchmark,
} from './phase2-5-usage-benchmark.mjs'

test('monta o argv persistente com ferramentas vazias e sem no-session-persistence', () => {
  const args = buildResumeBenchmarkArgs({
    prompt: 'prompt do ciclo',
    model: 'haiku',
    effort: 'low',
    resumeSessionId: '00000000-0000-4000-8000-000000000001',
  })

  assert.deepEqual(args, [
    '-p',
    '--resume',
    '00000000-0000-4000-8000-000000000001',
    '--safe-mode',
    '--tools',
    '',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model',
    'haiku',
    '--effort',
    'low',
    'prompt do ciclo',
  ])
  assert.equal(args.includes('--no-session-persistence'), false)
  assert.equal(args.includes('--continue'), false)
  assert.equal(args[args.indexOf('--tools') + 1], '')
})

test('mantém a tarefa determinística e muda somente o resultado necessário da plataforma', () => {
  const first = cyclePrompt(1)
  const second = cyclePrompt(2, 'line-1-recorded')

  assert.match(first, new RegExp(`linha 1 de ${CYCLE_COUNT}`))
  assert.match(first, /resultado de 1 \+ 1/)
  assert.match(second, /line-1-recorded/)
  assert.match(second, /resultado de 2 \+ 2/)
  assert.equal(expectedResponseForCycle(6), '12')
 assert.equal(parseArithmeticAnswer('1 + 1 = 2.'), '2')
  assert.equal(parseArithmeticAnswer('O resultado de 1 + 1 é **2**. A próxima linha é a 2 de 6.'), '2')
 assert.equal(parseArithmeticAnswer('The result is 12'), '12')
  assert.throws(() => cyclePrompt(0), /Ciclo inválido/)
  assert.throws(() => cyclePrompt(CYCLE_COUNT + 1), /Ciclo inválido/)
})

test('executa cada ação pelo executor da plataforma e deixa uma prova determinística em disco', async () => {
  const root = await mkdtemp(join(tmpdir(), 'claude-code-cli-usage-test-'))
  const statePath = join(root, 'state.txt')
  try {
    await writeFile(statePath, '', 'utf8')
    const action = await executePlatformAction(statePath, 1, '2')
    assert.equal(action.success, true)
    assert.equal(action.result, 'line-1-recorded')
    assert.match(action.executor, /PlatformActionExecutor/)
    assert.equal(await readFile(statePath, 'utf8'), 'line-1=2\n')
    await assert.rejects(() => executePlatformAction(statePath, 2, '2'), /Ação inesperada/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

function fakeProfile(id, cost, cacheRead, cacheWrite) {
  const turns = Array.from({ length: CYCLE_COUNT }, (_, index) => ({
    outcome: {
      success: true,
      stopReason: 'end_turn',
      model: 'claude-haiku-4-5-20251001',
      sessionId: id === 'B' ? '<same-session>' : `<session-${index + 1}>`,
      totalCostUSD: cost / CYCLE_COUNT,
    },
    officialUsage: {
      inputTokens: 2,
      outputTokens: 8,
      cacheReadTokens: cacheRead / CYCLE_COUNT,
      cacheWriteTokens: cacheWrite / CYCLE_COUNT,
    },
    process: { durationMs: 10 },
    measurements: {
      prompt: { bytes: 100 },
      context: { composedPromptBytes: id === 'A' ? 200 : 100, manualHistoryContentBytes: id === 'A' ? 50 : 0 },
      protocol: { receivedStdoutBytes: 100, receivedStderrBytes: 0 },
      modelTurns: 1,
      toolCalls: 0,
      action: { success: true },
    },
    runtime: { rateLimitEvents: [], toolsEmpty: true, mcpServersEmpty: true },
  }))
  return { id, label: id, turns, outcome: { success: true } }
}

test('compara totais expostos sem converter bytes em tokens', () => {
  const stateless = fakeProfile('A', 0.06, 600, 300)
  const resumed = fakeProfile('B', 0.04, 300, 100)
  const statelessSummary = profileComparison(stateless)
  const resumedSummary = profileComparison(resumed)

  assert.ok(Math.abs(statelessSummary.costUSD - 0.06) < 1e-9)
  assert.ok(Math.abs(resumedSummary.costUSD - 0.04) < 1e-9)
  assert.ok(Math.abs(statelessSummary.cacheReadTokens - 600) < 1e-9)
  assert.ok(Math.abs(resumedSummary.cacheWriteTokens - 100) < 1e-9)
  assert.equal(statelessSummary.manuallyRetransmittedHistoryBytes, 300)
  assert.equal(resumedSummary.manuallyRetransmittedHistoryBytes, 0)
  assert.equal(classifyBenchmark({
    stateless,
    resumed,
    quota: { five_hour: { sameDisplayedUtilizationA: true, sameDisplayedUtilizationB: true } },
  }), 'RESUME IMPROVES BUT DOES NOT SOLVE')
})

test('não confunde perfil sem turns com consumo zero', () => {
  const summary = profileComparison({ id: 'B', label: 'aborted', turns: [], outcome: { success: false } })
  assert.equal(summary.costUSD, 'NOT EXPOSED')
  assert.equal(summary.inputTokens, 'NOT EXPOSED')
  assert.equal(summary.cacheReadTokens, 'NOT EXPOSED')
})
