import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import {
  computeFinalPhaseGate,
  parseFinalPhaseArgs,
  runFinalPhase,
} from './final-phase.js'

const fakeAgentPath = resolve(process.cwd(), 'spikes/antigravity-acp/fake-agent.mjs')

test('parses final phase options without inventing credentials or capabilities', () => {
  const parsed = parseFinalPhaseArgs([
    '--server', '/tmp/agy_acp_server.par',
    '--cwd', '/tmp/final-phase-workspace',
    '--auth-method', 'oauth-personal',
    '--request-timeout-ms', '900',
    '--protocol-log-dir', '/tmp/final-phase-logs',
    '--report', '/tmp/final-phase-report.json',
    '--args', '--uid= --debug',
  ])

  assert.equal(parsed.command, '/tmp/agy_acp_server.par')
  assert.equal(parsed.cwd, '/tmp/final-phase-workspace')
  assert.equal(parsed.authMethodId, 'oauth-personal')
  assert.equal(parsed.requestTimeoutMs, 900)
  assert.equal(parsed.protocolLogDir, '/tmp/final-phase-logs')
  assert.equal(parsed.reportPath, '/tmp/final-phase-report.json')
  assert.deepEqual(parsed.args, ['--uid=', '--debug'])
})

test('runs the final-phase orchestration against the isolated fake agent', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'antigravity-final-phase-'))
  const logs = await mkdtemp(join(tmpdir(), 'antigravity-final-phase-logs-'))
  try {
    const report = await runFinalPhase({
      command: process.execPath,
      args: [fakeAgentPath],
      cwd: workspace,
      protocolLogDir: logs,
      requestTimeoutMs: 500,
      authMethodId: 'oauth-personal',
      env: { ...process.env },
    })

    assert.equal(report.restart.status, 'success')
    assert.equal(report.restart.sessionListed, true)
    assert.deepEqual(report.attachments.map(attempt => attempt.status), [
      'success', 'success', 'success', 'success',
    ])
    assert.equal(report.controlledCapabilities.observations.length, 0)
    assert.equal(report.harnessIsolation.profiles.length, 3)
    assert.equal(report.usage.status, 'observed')
    assert.equal(report.usage.officialMethod, 'none-in-acp-v1-schema')
    assert.equal(report.gate, 'NO-GO')
    assert.equal(report.logs.length, 8)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(logs, { recursive: true, force: true })
  }
})

test('counts the observed permission flow as controlled terminal evidence', () => {
  const decision = computeFinalPhaseGate(
    {
      status: 'success',
      sessionCreated: true,
      sessionListed: true,
      load: { status: 'success' },
      resume: { status: 'success' },
      loadHistory: { methods: [], updateTypes: [] },
      loadPrompt: { stopReason: 'end_turn', text: 'LOAD_OK' },
      resumePrompt: { stopReason: 'end_turn', text: 'RESUME_OK' },
      sessionId: '<session>',
    },
    [
      { id: 'embedded-text', blockTypes: ['resource', 'text'], status: 'success', stopReason: 'end_turn', updateTypes: [] },
      { id: 'embedded-binary', blockTypes: ['resource', 'text'], status: 'success', stopReason: 'end_turn', updateTypes: [] },
    ],
    {
      status: 'success',
      advertised: { fsReadTextFile: true, fsWriteTextFile: true, terminal: true },
      observations: [
        {
          method: 'fs/read_text_file',
          decision: 'deny',
          paths: ['/tmp/workspace/final-attachment.txt'],
          command: null,
          workingDirectory: null,
          assessment: { allowed: true, canonicalPaths: ['/tmp/workspace/final-attachment.txt'] },
        },
        {
          method: 'session/request_permission',
          decision: 'deny',
          paths: [],
          command: 'printf TERMINAL_OK',
          workingDirectory: '/tmp/workspace',
          assessment: { allowed: true, canonicalPaths: [] },
        },
      ],
      prompts: [],
      writeTargetCreated: false,
      terminalMarkerCreated: false,
    },
  )

  assert.equal(decision.gate, 'GO WITH LIMITATIONS')
  assert.equal(decision.blockers.some(blocker => blocker.includes('terminal foi observado')), false)
  assert.equal(decision.blockers.some(blocker => blocker.includes('terminal/create não foi observado')), true)
})
