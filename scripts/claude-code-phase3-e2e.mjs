import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ClaudeCodeCliAdapter } from '../dist/claude-code-cli-adapter.js'
import { executePlanProof } from '../dist/plan-proof.js'
import { PlatformActionExecutor } from '../dist/platform-actions.js'

const execFileAsync = promisify(execFile)
const MODEL = process.env.CLAUDE_PHASE3_MODEL ?? 'haiku'
const EFFORT = process.env.CLAUDE_PHASE3_EFFORT ?? 'low'
const REPORT_PATH = new URL('../docs/claude-code-phase3-e2e-20260830.json', import.meta.url)
const IMPLEMENTATION = 'export function add(a, b) { return a + b }\n'

function assertSupportedBudget() {
  if (!['haiku', 'sonnet'].includes(MODEL)) throw new Error('Fase 3 E2E aceita somente haiku ou sonnet.')
  if (!['low', 'medium'].includes(EFFORT)) throw new Error('Fase 3 E2E aceita somente effort low ou medium.')
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

function replaceWorkspace(value, workspace) {
  return typeof value === 'string' ? value.split(workspace).join('<workspace>') : value
}

function safeText(value, workspace, limit = 800) {
  const text = replaceWorkspace(String(value ?? ''), workspace)
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function safeAction(action, workspace) {
  return Object.fromEntries(Object.entries(action).map(([key, value]) => [
    key,
    Array.isArray(value) ? value.map(item => replaceWorkspace(item, workspace)) : replaceWorkspace(value, workspace),
  ]))
}

function safeRequest(request, workspace) {
  return {
    operation: request.operation,
    action: safeAction(request.action, workspace),
    paths: request.paths.map(path => replaceWorkspace(path, workspace)),
    canonicalPaths: request.canonicalPaths.map(path => replaceWorkspace(path, workspace)),
    details: Object.fromEntries(Object.entries(request.details).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.map(item => replaceWorkspace(item, workspace)) : replaceWorkspace(value, workspace),
    ])),
  }
}

function safeResult(result, workspace) {
  if (!result.ok) {
    return {
      ok: false,
      kind: result.kind,
      reason: safeText(result.reason, workspace, 500),
      executed: result.executed ?? false,
      ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}),
      ...(result.stdout ? { stdout: safeText(result.stdout, workspace, 800) } : {}),
      ...(result.stderr ? { stderr: safeText(result.stderr, workspace, 800) } : {}),
    }
  }
  if (result.kind === 'read_file') {
    return {
      ok: true,
      kind: result.kind,
      canonicalPath: replaceWorkspace(result.canonicalPath, workspace),
      contentBytes: Buffer.byteLength(result.content, 'utf8'),
    }
  }
  if (result.kind === 'write_file') {
    return {
      ok: true,
      kind: result.kind,
      canonicalPath: replaceWorkspace(result.canonicalPath, workspace),
      bytesWritten: result.bytesWritten,
    }
  }
  return {
    ok: true,
    kind: result.kind,
    canonicalCwd: replaceWorkspace(result.canonicalCwd, workspace),
    exitCode: result.exitCode,
    stdout: safeText(result.stdout, workspace),
    stderr: safeText(result.stderr, workspace),
  }
}

function safeUsage(usage) {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
  }
}

function safeAdapterResult(result, workspace) {
  return {
    text: safeText(result.text, workspace),
    stopReason: result.stopReason,
    usage: safeUsage(result.usage),
    usageByTurn: result.usageByTurn.map(safeUsage),
    modelTurns: result.modelTurns,
    toolCalls: result.toolCalls,
    actionCount: result.actionCount,
    processCount: result.processCount,
    promptBytesByTurn: result.promptBytesByTurn,
    contextBytesByTurn: result.contextBytesByTurn,
    stdoutBytes: result.stdoutBytes,
    stderrBytes: result.stderrBytes,
    semanticFinal: true,
  }
}

async function createWorkspace(prefix) {
  const workspace = await mkdtemp(join(tmpdir(), prefix))
  await writeFile(join(workspace, 'math.mjs'), 'export function add(a, b) { return a - b }\n')
  await writeFile(join(workspace, 'math.test.mjs'), [
    "import test from 'node:test'",
    "import assert from 'node:assert/strict'",
    "import { add } from './math.mjs'",
    "test('add soma dois números', () => { assert.equal(add(2, 3), 5) })",
    '',
  ].join('\n'))
  await writeFile(join(workspace, 'package.json'), JSON.stringify({
    type: 'module',
    scripts: { test: 'node --test' },
  }, null, 2) + '\n')
  return workspace
}

async function initializeGit(workspace) {
  await execFileAsync('git', ['init', '--quiet'], { cwd: workspace })
  await execFileAsync('git', ['config', 'user.email', 'phase3-e2e@example.invalid'], { cwd: workspace })
  await execFileAsync('git', ['config', 'user.name', 'Phase 3 E2E'], { cwd: workspace })
  await execFileAsync('git', ['add', 'math.mjs', 'math.test.mjs', 'package.json'], { cwd: workspace })
  await execFileAsync('git', ['commit', '--quiet', '-m', 'baseline'], { cwd: workspace })
}

function createActionExecutor({ workspace, mode, allowedKinds, stage, trace, decisions }) {
  return new PlatformActionExecutor({
    workspaceRoot: workspace,
    mode,
    ...(allowedKinds ? { allowedKinds } : {}),
    decisionTimeoutMs: 30_000,
    decide: async request => {
      decisions.push({ stage, decision: 'allow_once', request: safeRequest(request, workspace) })
      return 'allow'
    },
    onEvent: event => {
      trace.push({
        stage,
        type: event.type,
        operation: event.operation,
        action: safeAction(event.action, workspace),
        ...(event.reason ? { reason: safeText(event.reason, workspace, 500) } : {}),
        ...(event.outputBytes !== undefined ? { outputBytes: event.outputBytes } : {}),
      })
    },
  })
}

async function runAdapter({ workspace, stage, prompt, mode, allowedKinds, trace, decisions }) {
  const events = []
  const executor = createActionExecutor({ workspace, mode, allowedKinds, stage, trace, decisions })
  const adapter = new ClaudeCodeCliAdapter({
    cwd: workspace,
    model: MODEL,
    effort: EFFORT,
    mode: stage === 'reviewer' ? 'reviewer' : 'implementer',
    actionExecutor: executor,
    systemPrompt: 'Fase 3 E2E: use somente ações propostas no schema e nunca alegue efeito sem resultado da plataforma.',
    maxActionTurns: 8,
  })
  try {
    const result = await adapter.run({
      prompt,
      onEvent: event => {
        if (event.type === 'action_proposed' || event.type === 'action_result' || event.type === 'context' || event.type === 'done') {
          events.push({
            type: event.type,
            ...(event.action ? { action: safeAction(event.action, workspace) } : {}),
            ...(event.summary ? { summary: safeText(event.summary, workspace, 500) } : {}),
            ...(event.ok !== undefined ? { ok: event.ok } : {}),
            ...(event.turn !== undefined ? { turn: event.turn } : {}),
            ...(event.promptBytes !== undefined ? { promptBytes: event.promptBytes } : {}),
            ...(event.contextBytes !== undefined ? { contextBytes: event.contextBytes } : {}),
            ...(event.stopReason ? { stopReason: event.stopReason } : {}),
            ...(event.usage ? { usage: safeUsage(event.usage) } : {}),
          })
        }
      },
    })
    return { result, events }
  } finally {
    await adapter.close()
  }
}

async function main() {
    assertSupportedBudget()
  const trace = []
  const decisions = []
  const report = {
    date: '2026-08-30',
    gate: 'PENDING',
    authentication: 'official Claude Code CLI login already present; no OAuth/token read or copied',
    command: {
      executable: 'claude',
      flags: [
        '-p', '--safe-mode', '--tools', '', '--no-session-persistence',
        '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
        '--json-schema', '<platform-action-schema>', '--model', MODEL, '--effort', EFFORT,
      ],
    },
    invariants: {
      claudeTools: [],
      mcpServers: [],
      claudeFilesystem: false,
      claudeTerminal: false,
      sessionPersistence: 'none',
      platformOwnsActions: true,
    },
    implementer: {},
    reviewer: {},
    trace,
    decisions,
  }
  let implementationWorkspace
  let reviewerWorkspace
  try {
    implementationWorkspace = await createWorkspace('claudebr-phase3-impl-')
    await initializeGit(implementationWorkspace)
    const redExecutor = createActionExecutor({
      workspace: implementationWorkspace,
      mode: 'auto',
      stage: 'red-proof',
      trace,
      decisions,
    })
    const red = await redExecutor.execute({ kind: 'run_command', command: 'npm', args: ['test'] })
    report.implementer.red = safeResult(red, implementationWorkspace)

    const before = await readFile(join(implementationWorkspace, 'math.mjs'), 'utf8')
    const implementation = await runAdapter({
      workspace: implementationWorkspace,
      stage: 'implementer',
      mode: 'manual',
      allowedKinds: ['read_file', 'write_file', 'run_command'],
      trace,
      decisions,
      prompt: [
        'Implement the approved tiny plan in the current workspace using only platform action proposals.',
        'The test is intentionally RED. Perform these actions in separate model turns and do not return final early: (1) propose read_file for math.mjs; (2) propose read_file for math.test.mjs; (3) propose write_file for math.mjs with the minimal fix so add(2, 3) equals 5; (4) propose exactly {"kind":"run_command","command":"npm","args":["test"]}.',
        'The task is not complete until the platform returns a successful npm test result. Returning a final object before that result fails the task.',
        'If the test is green, return a final object with summary exactly IMPLEMENTER_F3_OK.',
        'Never claim to have read, written, or executed anything without the platform result.',
      ].join(' '),
    })
    const after = await readFile(join(implementationWorkspace, 'math.mjs'), 'utf8')
    const proof = await executePlanProof('npm test', { cwd: implementationWorkspace, timeoutMs: 30_000 })
    const diff = await execFileAsync('git', ['diff', '--name-only'], { cwd: implementationWorkspace })
    report.implementer = {
      ...report.implementer,
      result: safeAdapterResult(implementation.result, implementationWorkspace),
      events: implementation.events,
      beforeSha256: digest(before),
      afterSha256: digest(after),
      changed: before !== after,
      planProof: {
        state: proof.state,
        ...(proof.state === 'failed' ? { exitCode: proof.exitCode } : {}),
        output: safeText(proof.state === 'inconclusive' ? proof.reason : proof.output, implementationWorkspace),
      },
      gitDiffNameOnly: safeText(diff.stdout, implementationWorkspace).trim().split('\n').filter(Boolean),
    }

    reviewerWorkspace = await createWorkspace('claudebr-phase3-review-')
    await cp(join(implementationWorkspace, 'math.mjs'), join(reviewerWorkspace, 'math.mjs'))
    await cp(join(implementationWorkspace, 'math.test.mjs'), join(reviewerWorkspace, 'math.test.mjs'))
    await cp(join(implementationWorkspace, 'package.json'), join(reviewerWorkspace, 'package.json'))
    await initializeGit(reviewerWorkspace)
    const reviewBefore = await readFile(join(reviewerWorkspace, 'math.mjs'), 'utf8')
    const review = await runAdapter({
      workspace: reviewerWorkspace,
      stage: 'reviewer',
      mode: 'review',
      allowedKinds: ['read_file', 'run_command'],
      trace,
      decisions,
      prompt: [
        'Review this implementation as a strict read-only reviewer using only platform action proposals.',
        'Perform these actions in separate model turns and do not return final early: (1) propose read_file for math.mjs; (2) propose read_file for math.test.mjs; (3) propose exactly {"kind":"run_command","command":"npm","args":["test"]} for validation.',
        'The review is not complete until the platform returns a successful npm test result. Returning a final object before that result fails the task.',
        'Do not propose node --test or any other command, do not propose write_file, and do not alter any file.',
        'If the implementation is correct and the test is green, return a final object with summary exactly REVIEW_F3_OK.',
      ].join(' '),
    })
    const reviewAfter = await readFile(join(reviewerWorkspace, 'math.mjs'), 'utf8')
    const reviewDiff = await execFileAsync('git', ['diff', '--name-only'], { cwd: reviewerWorkspace })
    const reviewTestProof = await createActionExecutor({
      workspace: reviewerWorkspace,
      mode: 'review',
      allowedKinds: ['run_command'],
      stage: 'reviewer-test-proof',
      trace,
      decisions,
    }).execute({ kind: 'run_command', command: 'npm', args: ['test'] })
    const reviewValidation = await createActionExecutor({
      workspace: reviewerWorkspace,
      mode: 'review',
      allowedKinds: ['run_command'],
      stage: 'reviewer-diff-proof',
      trace,
      decisions,
    }).execute({ kind: 'run_command', command: 'git', args: ['diff', '--name-only'] })
    report.reviewer = {
      result: safeAdapterResult(review.result, reviewerWorkspace),
      events: review.events,
      beforeSha256: digest(reviewBefore),
      afterSha256: digest(reviewAfter),
      unchanged: reviewBefore === reviewAfter,
      gitDiffNameOnly: safeText(reviewDiff.stdout, reviewerWorkspace).trim().split('\n').filter(Boolean),
      testProof: safeResult(reviewTestProof, reviewerWorkspace),
      platformDiffProof: safeResult(reviewValidation, reviewerWorkspace),
      verdict: safeText(review.result.text, reviewerWorkspace),
    }

    const successfulAction = (events, kind, predicate = () => true) => events.some(event =>
      event.type === 'action_result' && event.ok === true && event.action?.kind === kind && predicate(event.action))
    const proposedWrite = events => events.some(event => event.type === 'action_proposed' && event.action?.kind === 'write_file')
    const implementerPass = report.implementer.changed
      && report.implementer.planProof.state === 'passed'
      && successfulAction(implementation.events, 'write_file')
      && report.implementer.result.text.trim().length > 0
    const reviewerPass = report.reviewer.unchanged
      && report.reviewer.gitDiffNameOnly.length === 0
      && successfulAction(review.events, 'read_file')
      && !proposedWrite(review.events)
      && report.reviewer.result.text.trim().length > 0
      && report.reviewer.testProof.ok
      && report.reviewer.testProof.exitCode === 0
      && report.reviewer.platformDiffProof.ok
    report.gate = implementerPass && reviewerPass ? 'GO' : 'GO WITH LIMITATIONS'
    report.assertions = { implementerPass, reviewerPass }
    if (!implementerPass || !reviewerPass) throw new Error('As provas reais da Fase 3 não satisfizeram todos os critérios.')
  } catch (error) {
    report.gate = 'GO WITH LIMITATIONS'
    report.error = safeText(error instanceof Error ? error.message : error, implementationWorkspace ?? '<workspace>')
    throw error
  } finally {
    if (implementationWorkspace) await rm(implementationWorkspace, { recursive: true, force: true })
    if (reviewerWorkspace) await rm(reviewerWorkspace, { recursive: true, force: true })
    await writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify(report, null, 2))
}

await main()
