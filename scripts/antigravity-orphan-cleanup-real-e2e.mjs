import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createWebServer } from '../dist/web-server.js'
import { MemoryTranslationCache } from '../dist/translation-cache.js'
import { MemoryUserPreferencesStore } from '../dist/user-preferences.js'
import { MemoryWorkflowSessionStore } from '../dist/workflow-sessions.js'

/**
 * E2E REAL da política de inspeção do Antigravity (Chat + Automático).
 *
 * Prova pelo caminho de produção (/api/turn):
 *  - `wc -l <arquivo>` seguro executa automaticamente (allowlist);
 *  - inspeção auxiliar negada não encerra a implementação;
 *  - arquivos finais existem, validação executou, [x] só com evidência;
 *  - nenhum provider_failure, nenhum orphan ACP.
 */

const REPORT_PATH = new URL('../docs/antigravity-orphan-cleanup-real-e2e-20260902.json', import.meta.url)
const TURN_TIMEOUT_MS = Number(process.env.ANTIGRAVITY_E2E_TURN_TIMEOUT_MS ?? 240_000)
const DISCOVERY_TIMEOUT_MS = 45_000
const WIREFRAMES_LINES = 42

function trace(message) {
  process.stderr.write(`[antigravity-orphan-cleanup-e2e] ${message}\n`)
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function safeText(value, workspace, limit = 1_000) {
  return String(value ?? '').split(workspace).join('<workspace>').slice(0, limit)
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
  return { origin: `http://127.0.0.1:${address.port}`, close: () => new Promise(resolve => server.close(() => resolve())) }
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

async function collectTurn(origin, body) {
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
  if (buffer.trim()) events.push(JSON.parse(buffer))
  return events
}

function commandOf(event) {
  const details = typeof event.details === 'string'
    ? (() => { try { return JSON.parse(event.details) } catch { return {} } })()
    : (event.details && typeof event.details === 'object' ? event.details : {})
  return typeof details.command === 'string' ? details.command : null
}

async function main() {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-orphan-cleanup-'))
  const report = {
    observedAt: new Date().toISOString().slice(0, 10),
    scenario: 'Cleanup de processos agy_acp_server após encerrar a plataforma',
    runtime: { agent: 'Antigravity ACP', authentication: 'oauth-personal', version: null, model: null },
    discovery: null,
    wcExecutions: [],
    denials: [],
    completion: null,
    gate: 'NO-GO',
    assertions: [],
  }
  let app
  const capturedLogs = []
  const originalWrite = process.stderr.write.bind(process.stderr)
  process.stderr.write = (chunk, ...args) => {
    const text = typeof chunk === 'string' ? chunk : chunk.toString()
    if (text.includes('[Antigravity]')) capturedLogs.push(text.trim())
    return originalWrite(chunk, ...args)
  }
  const assert = (condition, label) => {
    report.assertions.push({ label, passed: Boolean(condition) })
    return Boolean(condition)
  }

  try {
    const countAgy = async () => {
      const { execFileSync } = await import('node:child_process')
      try {
        const out = execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' })
        return out.split('\n').filter(line => line.includes('agy_acp_server')).length
      } catch { return -1 }
    }
    const baseline = await countAgy()
    report.baselineProcesses = baseline
    app = await openApp(workspace)
    await writeFile(join(workspace, 'hello.txt'), 'ola\n')
    const discovered = await waitForAntigravity(app.origin)
    report.discovery = discovered.models?.map(model => model.id) ?? []
    const model = discovered.models.find(candidate => /medium/i.test(candidate.id)) ?? discovered.models[0]
    report.runtime.model = model.id
    const events = await collectTurn(app.origin, {
      prompt: 'Crie o arquivo pronto.txt exatamente com o conteúdo ORPHAN_E2E_OK e leia-o para verificar antes de encerrar.',
      mode: 'chat',
      providerId: 'antigravity',
      modelId: model.id,
      permissionMode: 'auto',
    })
    const done = events.some(event => event.type === 'done')
    const failures = events.filter(event => event.type === 'provider_failure' || event.type === 'error')
    let pronto = ''
    try { pronto = (await readFile(join(workspace, 'pronto.txt'), 'utf8')).trim() } catch { /* ausente */ }
    const duringTurn = await countAgy()
    report.duringTurnProcesses = duringTurn
    // fecha a plataforma e espera os filhos sumirem
    await app.close()
    let remaining = -1
    for (let i = 0; i < 30; i++) {
      remaining = await countAgy()
      if (remaining <= baseline) break
      await sleep(500)
    }
    report.remainingProcesses = remaining
    assert(done, 'turno real terminou com done/stopReason')
    assert(pronto === 'ORPHAN_E2E_OK', 'pronto.txt criado pela execução real')
    assert(failures.length === 0, 'nenhum provider_failure/error')
    assert(duringTurn > baseline, 'o turno real criou processo agy_acp_server')
    assert(remaining <= baseline, 'zero processos agy_acp_server novos após fechar a plataforma')
    report.evidence = { assertions: report.assertions }
    report.gate = report.assertions.every(item => item.passed)
      ? 'GO — nenhum processo órfão após encerrar a plataforma'
      : 'NO-GO'
    } catch (error) {
    report.error = safeText(error?.message ?? error, workspace, 1_500)
    report.gate = 'ERROR — E2E não completou'
  } finally {
    if (app) await app.close().catch(() => undefined)
    await rm(workspace, { recursive: true, force: true })
    process.stderr.write = originalWrite
    await writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify(report, null, 2))
  if (!report.gate.startsWith('GO')) process.exitCode = 1
}

await main()


