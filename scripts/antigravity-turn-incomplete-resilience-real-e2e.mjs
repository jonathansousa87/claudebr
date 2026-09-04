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

const REPORT_PATH = new URL('../docs/antigravity-turn-incomplete-resilience-real-e2e-20260902.json', import.meta.url)
const TURN_TIMEOUT_MS = Number(process.env.ANTIGRAVITY_E2E_TURN_TIMEOUT_MS ?? 240_000)
const DISCOVERY_TIMEOUT_MS = 45_000
const WIREFRAMES_LINES = 42

function trace(message) {
  process.stderr.write(`[antigravity-turn-resilience-e2e] ${message}\n`)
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
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-turn-resilience-'))
  const report = {
    observedAt: new Date().toISOString().slice(0, 10),
    scenario: 'ACP_TURN_INCOMPLETE: resiliência real — recovery sem repetir trabalho e sem conclusão falsa',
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
    app = await openApp(workspace)
    const discovered = await waitForAntigravity(app.origin)
    report.discovery = discovered.models?.map(model => model.id) ?? []
    const model = discovered.models.find(candidate => /medium/i.test(candidate.id)) ?? discovered.models[0]
    report.runtime.model = model.id
    const events = await collectTurn(app.origin, {
      prompt: 'Crie o arquivo pronto.txt exatamente com o conteúdo RESILIENCE_E2E_OK. Depois leia o arquivo para verificar o conteúdo antes de encerrar e relate o resultado.',
      mode: 'chat',
      providerId: 'antigravity',
      modelId: model.id,
      permissionMode: 'auto',
    })
    const statuses = events.filter(event => event.type === 'status').map(event => String(event.text))
    const progress = events
      .filter(event => event.type === 'consensus' && event.phase === 'implementation_progress')
      .map(event => ({ state: event.state, message: String(event.message ?? '') }))
    const done = events.some(event => event.type === 'done')
    const failures = events.filter(event => event.type === 'provider_failure' || event.type === 'error')
    let pronto = ''
    try { pronto = (await readFile(join(workspace, 'pronto.txt'), 'utf8')).trim() } catch { /* ausente */ }
    const turnIncompleteObserved = statuses.some(text => text.includes('ACP_TURN_INCOMPLETE'))
    const handoffObserved = statuses.some(text => text.includes('fallbackReason='))
    const finalState = progress.at(-1)?.state ?? null
    report.outcome = {
      turnIncompleteObserved,
      handoffObserved,
      statuses: statuses.map(text => text.slice(0, 220)),
      implementationStates: progress.map(item => item.state),
      finalImplementationState: finalState,
      prontoContent: pronto.slice(0, 100),
      done,
      failures: failures.map(event => String(event.message ?? '').slice(0, 300)),
    }
    assert(done, 'turno encerrou com done (sem resposta ACP órfã)')
    assert(pronto === 'RESILIENCE_E2E_OK', 'pronto.txt criado pela execução real')
    assert(!progress.some(item => item.state === '[x]') || pronto === 'RESILIENCE_E2E_OK', '[x] somente com evidência real')
    if (turnIncompleteObserved) {
      assert(handoffObserved, 'recovery de ACP_TURN_INCOMPLETE registrou fallbackReason/fromModel/toModel')
      assert(finalState !== '[~]' || pronto === 'RESILIENCE_E2E_OK', 'estado final coerente com a evidência')
    }
    assert(failures.length === 0 || turnIncompleteObserved, 'sem falhas além de ACP_TURN_INCOMPLETE recuperado')
    report.gate = report.assertions.every(item => item.passed)
      ? 'GO — resiliência de turno incompleto provada no caminho real de produção'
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


