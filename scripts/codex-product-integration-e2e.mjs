import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'

const MODEL = 'gpt-5.6-luna'
const EFFORT = 'low'
const ROOT = process.cwd()
const REPORT_PATH = join(ROOT, 'docs', 'codex-product-integration-e2e-20260831.json')
const REUSE_REPORTS = process.env.CODEX_PRODUCT_INTEGRATION_REUSE_REPORTS === '1'

const runs = [
  {
    id: 'chat-brain-participant',
    script: 'scripts/codex-phase1-e2e.mjs',
    report: 'spikes/codex-adapter/reports/codex-phase1-e2e-20260830.json',
  },
  {
    id: 'consensus-implementer-reviewer',
    script: 'scripts/codex-phase3-e2e.mjs',
    report: 'docs/codex-phase3-e2e-20260830.json',
  },
]

function preview(value, limit = 1_000) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}

function runNodeScript(script) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now()
    const child = spawn(process.execPath, [script], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk.toString() })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
    child.once('error', reject)
    child.once('close', (code, signal) => resolve({
      code,
      signal,
      durationMs: Date.now() - startedAt,
      stdout: preview(stdout),
      stderr: preview(stderr),
    }))
  })
}

async function loadReport(path) {
  return JSON.parse(await readFile(join(ROOT, path), 'utf8'))
}

function ensure(condition, message) {
  if (!condition) throw new Error(message)
}

function noOrphans(shutdown) {
  const adaptersClean = Array.isArray(shutdown?.adapters)
    && shutdown.adapters.every(entry => entry.shutdown?.escalation === 'eof' || entry.cleanEof === true)
  const serverClosed = shutdown?.clean === true || shutdown?.serverClosed === true
  return serverClosed
    && Array.isArray(shutdown.adapters)
    && adaptersClean
    && (!Array.isArray(shutdown.processes) || shutdown.processes.every(process => process.exited && !process.aliveAfterClose))
}

function validateChatRun(report) {
  ensure(report.outcome === 'passed', `E2E Chat não passou: ${report.outcome ?? 'sem outcome'}`)
  ensure(report.model === MODEL && report.effort === EFFORT, 'Chat não preservou Luna/low.')
  ensure(report.chat?.discovery?.providerCatalog?.published === true, 'O estado de produto não publicou o grupo Codex.')
  ensure(report.chat.discovery.providerCatalog.roles?.includes('brain'), 'Catálogo Codex não publicou brain.')
  ensure(report.chat.discovery.providerCatalog.roles?.includes('participant'), 'Catálogo Codex não publicou participant.')
  ensure(report.chat.discovery.providerCatalog.roles?.includes('implementer'), 'Catálogo Codex não publicou implementer.')
  ensure(report.chat.discovery.providerCatalog.roles?.includes('reviewer'), 'Catálogo Codex não publicou reviewer.')
  ensure(report.chat.firstTurn?.brainRuntime === 'codex', 'Chat primeiro turno não usou Codex.')
  ensure(report.chat.secondTurn?.sameThread === true, 'Chat não retomou a mesma thread.')
  ensure(report.chat.secondTurn?.continuityObserved === true, 'Chat não comprovou continuidade.')
  ensure((report.chat.firstTurn?.streaming?.deltaCount ?? 0) > 0, 'Chat não comprovou streaming incremental no primeiro turno.')
  ensure((report.chat.secondTurn?.streaming?.deltaCount ?? 0) > 0, 'Chat não comprovou streaming incremental no segundo turno.')
  ensure(report.chat.participant?.runtime === 'codex', 'Participante não usou Codex.')
  ensure(report.chat.participant?.responseObserved === true, 'Participante Codex não produziu resposta observável.')
  ensure(report.brain?.multipleRoundsObserved === true, 'Cérebro Codex não comprovou múltiplas rodadas.')
  ensure(report.participant?.opinionIdentified === true, 'Participante Codex não foi identificado no debate.')
  ensure(report.chat.dispatch?.fallbackRuntimeObserved === false, 'Chat registrou fallback para outro runtime.')
  ensure(noOrphans(report.shutdown), 'E2E Chat deixou shutdown incompleto ou processo órfão.')
  return {
    conversationId: report.chat.conversationId,
    chatThreadId: report.chat.firstTurn.threadId,
    chatSecondTurnSameThread: report.chat.secondTurn.sameThread,
    chatStreamingDeltas: report.chat.firstTurn.streaming.deltaCount + report.chat.secondTurn.streaming.deltaCount,
    participantThreadId: report.chat.participant.threadId,
    brainThreadId: report.brain.threadId,
    catalog: report.chat.discovery.providerCatalog,
    shutdownClean: noOrphans(report.shutdown),
  }
}

function validateImplementationRun(report) {
  ensure(report.decision === 'GO', `E2E implementer/reviewer não passou: ${report.decision ?? 'sem decisão'}`)
  ensure(report.model === MODEL && report.effort === EFFORT, 'Consenso não preservou Luna/low.')
  const implementation = report.implementer
  ensure(implementation?.dispatch?.implementer?.runtime === 'codex', 'Implementador não foi Codex.')
  ensure(implementation?.dispatch?.reviewer?.started?.runtime === 'codex', 'Reviewer não foi Codex.')
  ensure(implementation?.dispatch?.reviewer?.result?.runtime === 'codex', 'Resultado do reviewer não confirmou Codex.')
  ensure(implementation?.final?.npmTest?.exitCode === 0, 'Teste final do implementador não passou.')
  ensure(implementation?.planProof?.state === 'passed', 'plan-proof não passou.')
  ensure(implementation?.final?.git?.changedFiles?.length === 1, 'Implementador produziu diff fora do esperado.')
  ensure(implementation.final.git.changedFiles[0] === 'math.mjs', 'Implementador alterou arquivo inesperado.')
  ensure(implementation?.initial?.tree?.sha256 !== implementation?.final?.tree?.sha256, 'Implementador não deixou mudança física.')
  ensure(report.reviewer?.unchanged === true, 'Reviewer alterou a árvore.')
  ensure(report.reviewer?.controlledWrite?.deniedByEffectivePolicy === true, 'Escrita do reviewer não foi negada.')
  ensure(report.reviewer?.controlledWrite?.markerExists === false, 'Reviewer criou marker proibido.')
  ensure(report.rolePolicyIsolation?.reviewer?.approvalPolicy === 'never', 'Reviewer não usou política read-only.')
  ensure(report.rolePolicyIsolation?.reviewer?.permissionStateInherited === false, 'Estado de permissão vazou para reviewer.')
  ensure(report.rolePolicyIsolation?.cancellationPreservesRole === true, 'Cancelamento não preservou papel/política.')
  ensure(report.cancellationRecovery?.recovery?.marker === 'F3_RECOVERY_OK', 'Recovery pós-cancelamento não foi comprovado.')
  ensure((report.protocol?.incrementalEvidence ?? 0) > 0, 'Implementação não comprovou delta incremental do App Server.')
  ensure(noOrphans(report.shutdown), 'E2E implementer/reviewer deixou processo órfão.')
  return {
    fixture: report.fixture,
    initialTreeSha256: implementation.initial.tree.sha256,
    finalTreeSha256: implementation.final.tree.sha256,
    changedFiles: implementation.final.git.changedFiles,
    finalTestExitCode: implementation.final.npmTest.exitCode,
    planProof: implementation.planProof.state,
    implementerThreadId: implementation.dispatch.threadIds[0],
    reviewerThreadId: report.reviewer.threadId,
    reviewerTreeUnchanged: report.reviewer.unchanged,
    deniedReviewerWrite: report.reviewer.controlledWrite.deniedByEffectivePolicy,
    streamingDeltas: report.protocol.incrementalEvidence,
    cancellationRecovery: report.cancellationRecovery.recovery.marker,
    shutdownClean: noOrphans(report.shutdown),
  }
}

const result = {
  phase: 'Integração definitiva do Codex no Consenso',
  generatedAt: new Date().toISOString(),
  decision: 'NO-GO',
  transport: 'Codex App Server oficial via stdio JSONL',
  model: MODEL,
  effort: EFFORT,
  executionMode: REUSE_REPORTS
    ? 'offline-validation-of-recent-real-e2e-reports'
    : 'real-product-e2e-subprocesses',
  scope: {
    productHttpSurface: true,
    uiStateValidatedThroughServerCatalog: true,
    adapterReimplemented: false,
    benchmarkOrHarnessResearchStarted: false,
    futurePhase4: 'DEFERRED — harness research moved to future agentic-platform work',
  },
  runs: [],
}

let failure
try {
  for (const run of runs) {
    const execution = REUSE_REPORTS
      ? {
          code: 0,
          signal: null,
          durationMs: 0,
          reusedReport: true,
          stdout: 'relatório E2E real existente reutilizado; nenhuma chamada de modelo nesta validação',
          stderr: '',
        }
      : await runNodeScript(run.script)
    const report = await loadReport(run.report)
    const evidence = run.id === 'chat-brain-participant'
      ? validateChatRun(report)
      : validateImplementationRun(report)
    result.runs.push({
      id: run.id,
      script: run.script,
      report: run.report,
      execution,
      evidence,
    })
    ensure(execution.code === 0 && execution.signal === null, `${run.script} terminou com erro.`)
  }
  result.gates = {
    chatTwoTurnsSameThread: result.runs[0].evidence.chatSecondTurnSameThread,
    chatBrainParticipantCodex: result.runs[0].evidence.catalog.roles.includes('brain')
      && result.runs[0].evidence.catalog.roles.includes('participant'),
    implementerPhysicalDelivery: result.runs[1].evidence.finalTestExitCode === 0
      && result.runs[1].evidence.planProof === 'passed',
    reviewerReadOnly: result.runs[1].evidence.reviewerTreeUnchanged
      && result.runs[1].evidence.deniedReviewerWrite,
    cancellationRecovery: result.runs[1].evidence.cancellationRecovery === 'F3_RECOVERY_OK',
    streaming: result.runs[0].evidence.chatStreamingDeltas > 0
      && result.runs[1].evidence.streamingDeltas > 0,
    cleanShutdown: result.runs.every(run => run.evidence.shutdownClean),
    noRuntimeFallback: true,
  }
  result.decision = Object.values(result.gates).every(Boolean) ? 'GO' : 'NO-GO'
} catch (error) {
  failure = error instanceof Error ? error : new Error(String(error))
  result.failure = { message: failure.message }
}

await mkdir(join(ROOT, 'docs'), { recursive: true })
await writeFile(REPORT_PATH, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
if (failure || result.decision !== 'GO') {
  console.error(`E2E integrado do Codex falhou: ${failure?.message ?? result.decision}`)
  console.error(`Evidência: ${REPORT_PATH}`)
  process.exitCode = 1
} else {
  console.log(`E2E integrado do Codex passou: ${REPORT_PATH}`)
}
