import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import {
  computeResumeGate,
  parseResumeRecoveryArgs,
  runResumeRecovery,
  snapshotCapabilities,
  type BrokenSessionRecoveryReport,
  type ResumeRecoveryReport,
} from './resume-recovery.js'

const fakeAgentPath = resolve(process.cwd(), 'spikes/antigravity-acp/fake-agent.mjs')

function brokenRecovery(classification: BrokenSessionRecoveryReport['newProcess']['classification'], repeatedOperations = false): BrokenSessionRecoveryReport {
  return {
    occurrence: {
      attemptId: 'probe-1',
      sessionId: 'sess-1',
      pid: 123,
      childAlive: false,
      detectedVia: 'timeout',
      lastUpdateType: 'tool_call',
      lastToolCallId: 'tool-1',
      lastToolStatus: 'in_progress',
      filesBefore: [],
      filesAfterIncomplete: [],
      timestamp: '2026-09-02T00:00:00.000Z',
    },
    sameProcess: { scenario: 'same-process', listed: null, resumeStatus: 'skipped', classification: 'NOT_ATTEMPTED' },
    newProcess: { scenario: 'new-process', listed: true, resumeStatus: 'success', classification },
    filesAfterRecovery: [],
    repeatedOperations,
  }
}

function baseline(gate: 'PASS' | 'FAIL'): ResumeRecoveryReport['baseline'] {
  return { status: gate === 'PASS' ? 'success' : 'failure', sessionCreateMs: 1, listFoundSession: true, resumeStatus: 'success', gate }
}

test('gate: resume recuperando sessão quebrada em processo novo é GO_RESUME_FIRST', () => {
  const gate = computeResumeGate({ baseline: baseline('PASS'), brokenRecovery: brokenRecovery('RESUME_RECOVERED') })
  assert.equal(gate.gate, 'GO_RESUME_FIRST')
  assert.deepEqual(gate.blockers, [])
})

test('gate: resume saudável mas sem recovery de turno incompleto é GO_RESUME_ONLY_FOR_HEALTHY_RESTART', () => {
  const gate = computeResumeGate({ baseline: baseline('PASS'), brokenRecovery: brokenRecovery('RESUME_FAILED') })
  assert.equal(gate.gate, 'GO_RESUME_ONLY_FOR_HEALTHY_RESTART')
})

test('gate: sessão não listada em processo novo ou turno incompleto reproduzido é NO_GO', () => {
  assert.equal(computeResumeGate({ baseline: baseline('PASS'), brokenRecovery: brokenRecovery('RESUME_SESSION_NOT_FOUND') }).gate, 'NO_GO')
  assert.equal(computeResumeGate({ baseline: baseline('PASS'), brokenRecovery: brokenRecovery('RESUME_REPRODUCED_INCOMPLETE') }).gate, 'NO_GO')
})

test('gate: resume que repete operações já concluídas é NO_GO', () => {
  const gate = computeResumeGate({ baseline: baseline('PASS'), brokenRecovery: brokenRecovery('RESUME_RECOVERED', true) })
  assert.equal(gate.gate, 'NO_GO')
  assert.ok(gate.blockers[0]?.includes('repetiu operações'))
})

test('gate: baseline falho é NO_GO e ausência de reprodução é INCONCLUSIVE', () => {
  assert.equal(computeResumeGate({ baseline: baseline('FAIL'), brokenRecovery: brokenRecovery('RESUME_RECOVERED') }).gate, 'NO_GO')
  const inconclusive = computeResumeGate({ baseline: baseline('PASS'), brokenRecovery: undefined })
  assert.equal(inconclusive.gate, 'INCONCLUSIVE')
})

test('snapshot de capabilities extrai loadSession/list/resume sem inventar valores', () => {
  const caps = snapshotCapabilities({
    agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {} } },
    agentInfo: { version: 'test' },
  })
  assert.deepEqual(caps, { loadSession: true, list: true, resume: true, serverVersion: 'test' })
  const absent = snapshotCapabilities({ agentCapabilities: { loadSession: true } })
  assert.equal(absent.list, false)
  assert.equal(absent.resume, false)
})

test('parseResumeRecoveryArgs lê opções sem inventar credenciais', () => {
  const parsed = parseResumeRecoveryArgs(['--cwd', '/tmp/x', '--command', '/tmp/agy.par', '--args', '--uid=', '--max-attempts', '3', '--request-timeout-ms', '900', '--report-path', '/tmp/r.json'])
  assert.equal(parsed.cwd, '/tmp/x')
  assert.equal(parsed.command, '/tmp/agy.par')
  assert.deepEqual(parsed.args, ['--uid='])
  assert.equal(parsed.maxAttempts, 3)
  assert.equal(parsed.requestTimeoutMs, 900)
  assert.equal(parsed.reportPath, '/tmp/r.json')
})

test('harness determinístico: prompt pendurado com tool_call in_progress é recuperado via list+resume (Fase 4B)', { timeout: 60_000 }, async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'resume-recovery-'))
  try {
    const report = await runResumeRecovery({
      cwd: workspace,
      probeDirectory: workspace,
      command: 'node',
      args: [fakeAgentPath],
      authMethodId: 'oauth-personal',
      requestTimeoutMs: 2_000,
      maxAttempts: 1,
      protocolLogDir: join(workspace, 'logs'),
      env: { ...process.env, FAKE_ACP_SCENARIO: 'hang-prompt' },
    })
    assert.equal(report.capabilitiesVerified, true)
    assert.equal(report.baseline.gate, 'PASS')
    assert.equal(report.baseline.listFoundSession, true)
    assert.equal(report.baseline.resumeStatus, 'success')
    assert.equal(report.realAttempts.length, 1)
    assert.equal(report.realAttempts[0]?.status, 'incomplete')
    const occurrence = report.realAttempts[0]?.incomplete
    assert.ok(occurrence)
    assert.equal(occurrence.lastUpdateType, 'tool_call')
    assert.equal(occurrence.lastToolStatus, 'in_progress')
    assert.ok(occurrence.lastToolCallId?.startsWith('tool-hang-'))
    assert.equal(report.brokenRecovery?.sameProcess.classification, 'RESUME_RECOVERED')
    assert.equal(report.brokenRecovery?.newProcess.classification, 'RESUME_RECOVERED')
    assert.equal(report.brokenRecovery?.newProcess.listed, true)
    assert.equal(report.brokenRecovery?.repeatedOperations, false)
    assert.equal(report.gate, 'GO_RESUME_FIRST')
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

import { writeFile } from 'node:fs/promises'
import { runCaptureTest } from './resume-recovery.js'

test('spike consome captura determinística de produção: list → resume → revalidação', { timeout: 60_000 }, async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'resume-capture-'))
  try {
    const capturePath = join(workspace, 'capture.json')
    await writeFile(capturePath, JSON.stringify({
      captureId: 'capture-test-1',
      sessionId: 'fake-session-1',
      workspace,
      failureClass: 'ACP_TURN_INCOMPLETE',
      timestamp: '2026-09-02T00:00:00.000Z',
    }))
    const report = await runCaptureTest({
      capturePath,
      command: 'node',
      args: [fakeAgentPath],
      requestTimeoutMs: 2_000,
      protocolLogDir: join(workspace, 'logs'),
      env: { ...process.env },
    })
    assert.equal(report.sessionId, 'fake-session-1')
    assert.equal(report.capabilities.list, true)
    assert.equal(report.capabilities.resume, true)
    assert.equal(report.listed, true)
    assert.equal(report.resumeStatus, 'success')
    assert.equal(report.classification, 'RESUME_RECOVERED')
    assert.equal(report.revalidationPrompt?.stopReason, 'end_turn')
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('spike classifica RESUME_SESSION_NOT_FOUND quando a captura não é listada', { timeout: 60_000 }, async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'resume-capture-missing-'))
  try {
    const capturePath = join(workspace, 'capture.json')
    await writeFile(capturePath, JSON.stringify({
      captureId: 'capture-test-2',
      sessionId: 'sessao-desconhecida-9',
      workspace,
      failureClass: 'ACP_TURN_INCOMPLETE',
    }))
    const report = await runCaptureTest({
      capturePath,
      command: 'node',
      args: [fakeAgentPath],
      requestTimeoutMs: 2_000,
      protocolLogDir: join(workspace, 'logs'),
      env: { ...process.env },
    })
    assert.equal(report.classification, 'RESUME_SESSION_NOT_FOUND')
    assert.equal(report.resumeStatus, 'skipped')
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})
