import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createWebServer } from '../dist/web-server.js'
import { MemoryTranslationCache } from '../dist/translation-cache.js'
import { MemoryUserPreferencesStore } from '../dist/user-preferences.js'
import { MemoryWorkflowSessionStore } from '../dist/workflow-sessions.js'

/**
 * E2E REAL: turno Antigravity mais longo que o antigo timeout fixo de 120s.
 *
 * Gate: com ANTIGRAVITY_PROMPT_INITIAL_WAIT_MS reduzido de propósito, o turno
 * entra em WAIT_EXPIRED_RUNTIME_ACTIVE, os updates e as mutações de arquivos
 * continuam no MESMO sessionId/request, e a PromptResponse end_turn chega
 * depois — sem ACP_TURN_INCOMPLETE, sem retry, sem fallback, sem
 * provider_failure e com [x] apenas com evidência.
 */

const REPORT_PATH = new URL('../docs/antigravity-long-turn-real-e2e-20260902.json', import.meta.url)
const INITIAL_WAIT_MS = Number(process.env.ANTIGRAVITY_PROMPT_INITIAL_WAIT_MS ?? 20_000)
const TURN_TIMEOUT_MS = Number(process.env.ANTIGRAVITY_E2E_TURN_TIMEOUT_MS ?? 480_000)
const DISCOVERY_TIMEOUT_MS = 45_000

function trace(message) {
  process.stderr.write(`[antigravity-long-turn-e2e] ${message}\n`)
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function disabledDiscovery(issue) {
  return { status: 'unavailable', available: false, authenticated: false, issue, models: [] }
}

function createCodexStub() {
  return {
    probe: async () => ({ available: false, error: 'Codex não participa deste E2E.' }),
    listModels: async () => [],
    startOrResumeThread: async () => 'unused',
    runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    startImplementationThread: async () => 'unused',
    startReviewThread: async () => 'unused',
    runImplementationTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    close: () => undefined,
  }
}

async function openApp(workspace) {
  const server = createWebServer({
    cwd: workspace,
    translate: false,
    translationCache: new MemoryTranslationCache(),
    workflowStore: new MemoryWorkflowSessionStore(),
    preferencesStore: new MemoryUserPreferencesStore(),
    resolvePermissionMode: async () => 'auto',
    fetchClaudeCatalog: async () => ({ commands: [], models: [] }),
    discoverKiro: async () => disabledDiscovery('kiro-disabled-in-e2e'),
    discoverClaudeCode: async () => disabledDiscovery('claude-disabled-in-e2e'),
    createCodex: createCodexStub,
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('O servidor E2E não abriu uma porta local.')
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: async () => {
      // Mesmo caminho do shutdown de produção: encerra adapters/filhos ACP.
      if (typeof server.closeGracefully === 'function') await server.closeGracefully()
      await new Promise(resolve => server.close(() => resolve()))
    },
  }
}

async function waitForAntigravity(origin) {
  const deadline = Date.now() + DISCOVERY_TIMEOUT_MS
  while (Date.now() < deadline) {
    const response = await fetch(`${origin}/api/antigravity`)
    const state = await response.json()
    if (state.available && state.authenticated && Array.isArray(state.models) && state.models.length) return state
    await sleep(250)
  }
  throw new Error('O Antigravity autenticado não ficou disponível no tempo limite.')
}

async function snapshotFiles(workspace) {
  const entries = await readdir(workspace)
  const snapshot = {}
  for (const entry of entries.sort()) {
    try {
      const content = await readFile(join(workspace, entry))
      snapshot[entry] = createHash('sha256').update(content).digest('hex').slice(0, 12)
    } catch { /* ignora não-arquivos */ }
  }
  return snapshot
}

async function collectTurnWithFsWatch(origin, body, workspace, fsTimeline) {
  const response = await fetch(`${origin}/api/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
  })
  if (!response.body) throw new Error(`O Chat não abriu stream NDJSON: HTTP ${response.status}.`)
  const events = []
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let lastSnapshot = await snapshotFiles(workspace)
  let watching = true
  const watcher = (async () => {
    while (watching) {
      await sleep(5_000)
      const now = await snapshotFiles(workspace)
      const changed = Object.keys(now).filter(key => lastSnapshot[key] !== now[key])
      if (changed.length) {
        fsTimeline.push({ at: new Date().toISOString(), changed })
        lastSnapshot = now
      }
    }
  })()
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        events.push(JSON.parse(line))
      }
    }
  } finally {
    watching = false
    await watcher
  }
  if (buffer.trim()) events.push(JSON.parse(buffer))
  return events
}

async function main() {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-long-turn-'))
  const report = {
    observedAt: new Date().toISOString(),
    scenario: 'Turno real > initial wait: WAIT_EXPIRED_RUNTIME_ACTIVE → PromptResponse end_turn → done',
    config: { initialWaitMs: INITIAL_WAIT_MS },
    runtime: { model: null, version: null },
    waitExpiredActivity: null,
    fsTimeline: [],
    fallbackStatuses: [],
    turnIncompleteMessages: [],
    completion: null,
    gate: 'NO-GO',
    assertions: [],
  }
  let app
  const assert = (condition, label) => {
    report.assertions.push({ label, passed: Boolean(condition) })
    return Boolean(condition)
  }
  try {
    app = await openApp(workspace)
    const discovered = await waitForAntigravity(app.origin)
    report.runtime.model = (discovered.models.find(candidate => /medium/i.test(candidate.id)) ?? discovered.models[0])?.id ?? null
    report.runtime.version = discovered.version ?? null

    const prompt = [
      'Execute todas as etapas abaixo antes de responder, sem perguntar nada:',
      '1) Crie os arquivos alpha.txt, beta.txt, gamma.txt, delta.txt, epsilon.txt, cada um com 60 linhas numeradas com conteúdo único.',
      '2) Leia cada um dos cinco arquivos, um por vez.',
      '3) Gere um diff -u entre alpha.txt e beta.txt e depois reescreva beta.txt inteiro com uma versão revisada.',
      '4) Releia todos os arquivos e reescreva gamma.txt com um resumo dos outros.',
      '5) Crie final.txt exatamente com o conteúdo LONG_TURN_E2E_OK.',
      'Só envie a resposta final depois de concluir todas as etapas.',
    ].join(' ')

    const startedAt = Date.now()
    const events = await collectTurnWithFsWatch(app.origin, {
      prompt,
      mode: 'chat',
      providerId: 'antigravity',
      modelId: report.runtime.model,
      permissionMode: 'auto',
    }, workspace, report.fsTimeline)
    const wallMs = Date.now() - startedAt
    report.completion = { wallMs, finalState: null }

    const activities = events.filter(event => event.type === 'activity')
    report.waitExpiredActivity = activities.find(event => /wait_expired/i.test(String(event.toolName ?? ''))) ?? null
    report.fallbackStatuses = events
      .filter(event => event.type === 'status' && /Tentando novamente|fallbackReason/i.test(String(event.text ?? '')))
      .map(event => String(event.text).slice(0, 200))
    report.turnIncompleteMessages = events
      .filter(event => event.type === 'consensus' && /ACP_TURN_INCOMPLETE/i.test(String(event.message ?? '')))
      .map(event => String(event.message).slice(0, 200))
    const progress = events.filter(event => event.type === 'consensus' && event.phase === 'implementation_progress')
    report.completion.finalState = progress.at(-1)?.state ?? null
    const failures = events.filter(event => event.type === 'provider_failure')
    const done = events.some(event => event.type === 'done')
    let finalFile = ''
    try { finalFile = (await readFile(join(workspace, 'final.txt'), 'utf8')).trim() } catch { /* ausente */ }

    assert(report.runtime.model, 'modelo Antigravity real disponível')
    assert(report.waitExpiredActivity, 'entrou em WAIT_EXPIRED_RUNTIME_ACTIVE (atividade wait_expired observada)')
    assert(report.fsTimeline.length >= 1, 'mutações de arquivos continuaram durante o turno longo')
    assert(wallMs > INITIAL_WAIT_MS, `turno excedeu o initial wait (wallMs=${wallMs} > ${INITIAL_WAIT_MS})`)
    assert(failures.length === 0, 'nenhum provider_failure')
    assert(report.turnIncompleteMessages.length === 0, 'nenhuma classificação ACP_TURN_INCOMPLETE')
    assert(report.fallbackStatuses.length === 0, 'nenhum retry/fallback de modelo')
    assert(progress.some(event => event.state === '[x]'), '[x] somente com evidência no fim do turno')
    assert(done, 'turno terminou com done (PromptResponse com stopReason)')
    assert(finalFile === 'LONG_TURN_E2E_OK', 'final.txt criado com o conteúdo esperado')

    report.gate = report.assertions.every(entry => entry.passed) ? 'GO' : 'NO-GO'
  } catch (error) {
    report.gate = 'NO-GO'
    report.error = String(error?.stack ?? error)
  } finally {
    if (app) await app.close()
    await rm(workspace, { recursive: true, force: true }).catch(() => undefined)
  }
  // Orphan check APÓS o shutdown da plataforma (mesmo caminho do Ctrl+C).
  let orphans = ['pending']
  for (let attempt = 0; attempt < 8 && orphans.length > 0; attempt += 1) {
    await sleep(1_000)
    const ps = spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' })
    orphans = (ps.stdout ?? '').split('\n').filter(line => line.includes('agy_acp_server') && !line.includes('ps -eo'))
  }
  report.orphanProcessLines = orphans.map(line => line.trim().slice(0, 160))
  report.assertions.push({ label: 'zero processos agy_acp_server restantes', passed: orphans.length === 0 })
  report.gate = report.assertions.every(entry => entry.passed) ? 'GO' : 'NO-GO'

  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  process.stderr.write(`[antigravity-long-turn-e2e] gate=${report.gate}\n`)
  process.exit(report.gate === 'GO' ? 0 : 2)
}

await main()
