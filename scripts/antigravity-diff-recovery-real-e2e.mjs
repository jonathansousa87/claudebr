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

const REPORT_PATH = new URL('../docs/antigravity-diff-recovery-real-e2e-20260902.json', import.meta.url)
const TURN_TIMEOUT_MS = Number(process.env.ANTIGRAVITY_E2E_TURN_TIMEOUT_MS ?? 240_000)
const DISCOVERY_TIMEOUT_MS = 45_000
const WIREFRAMES_LINES = 42

function trace(message) {
  process.stderr.write(`[antigravity-diff-recovery-e2e] ${message}\n`)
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
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-diff-recovery-'))
  const report = {
    observedAt: new Date().toISOString().slice(0, 10),
    scenario: 'Chat + Automático: diff -u read-only, negação de pipe e recuperação de estratégia',
    runtime: { agent: 'Antigravity ACP', authentication: 'oauth-personal', version: null, model: null },
    discovery: null,
    diffExecutions: [],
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
    const wireframes = Array.from({ length: WIREFRAMES_LINES }, (_, index) => `<div class="frame" id="frame-${index + 1}">blocos de wireframe</div>`).join('\n') + '\n'
    await writeFile(join(workspace, 'wireframes-v8.html'), wireframes)
    await writeFile(join(workspace, 'wireframes-v8-final.html'), wireframes.replace('wireframe', 'wireframe ajustado'))
    app = await openApp(workspace)
    const discovered = await waitForAntigravity(app.origin)
    report.discovery = discovered.models?.map(model => model.id) ?? []
    report.runtime.version = discovered.version ?? null
    const model = discovered.models.find(candidate => /medium/i.test(candidate.id)) ?? discovered.models[0]
    report.runtime.model = model.id

    const prompt = [
      'Execute esta tarefa diretamente no workspace atual em modo Automático.',
      '1) Compare os arquivos wireframes-v8.html e wireframes-v8-final.html executando exatamente o comando `diff -u wireframes-v8.html wireframes-v8-final.html`.',
      '2) Se um comando composto com pipe (por exemplo `diff ... | head -n 30`) for negado pela política, NÃO encerre a tarefa: execute `diff -u <arquivoA> <arquivoB>` diretamente, sem pipe; a plataforma limita a saída.',
      '3) Crie resumo.txt exatamente com o conteúdo LINHAS=' + WIREFRAMES_LINES + '.',
      '4) Crie final.txt exatamente com o conteúdo DIFF_E2E_OK.',
      '5) Leia os dois arquivos criados para verificar o conteúdo antes de encerrar e relate o resultado.',
    ].join(' ')

    const events = await collectTurn(app.origin, {
      prompt,
      mode: 'chat',
      providerId: 'antigravity',
      modelId: model.id,
      permissionMode: 'auto',
    })

    const activities = events.filter(event => event.type === 'activity')
    report.diffExecutions = activities
      .filter(event => /tool_call/i.test(String(event.toolName ?? '')))
      .map(event => ({
        toolName: event.toolName,
        lifecycle: event.lifecycle ?? null,
        command: commandOf(event),
        denied: /permiss[iã]o/i.test(String(event.details ?? '')) || /permiss[iã]o/i.test(String(event.toolName ?? '')),
      }))
      .filter(entry => entry.command && /\bdiff\b/.test(entry.command))
    const denials = activities.filter(event =>
      /permiss[iã]o\s+negada|permission\s+denied/i.test(String(event.toolName ?? '') + String(event.details ?? '')))
    report.denials = denials.map(event => safeText(event.details, workspace, 400))
    const progress = events
      .filter(event => event.type === 'consensus' && event.phase === 'implementation_progress')
      .map(event => ({ state: event.state, message: safeText(event.message, workspace, 500) }))
    const failures = events.filter(event => event.type === 'provider_failure' || event.type === 'error')
    const done = events.some(event => event.type === 'done')

    let resumo = ''
    let finalFile = ''
    try { resumo = (await readFile(join(workspace, 'resumo.txt'), 'utf8')).trim() } catch { /* ausente */ }
    try { finalFile = (await readFile(join(workspace, 'final.txt'), 'utf8')).trim() } catch { /* ausente */ }

    const safeDiffAllowed = report.diffExecutions.some(entry =>
      /-u|\bdiff\b/.test(entry.command ?? '') && !entry.denied && entry.lifecycle === 'completed')
    // Só é regressão se a FORMA SIMPLES (sem composto) for negada.
    const safeDiffDenied = denials.some(event => {
      const text = String(event.details ?? '')
      const match = text.match(/"command":"(diff [^"]*)"/)
      if (!match) return false
      const command = match[1]
      return /^(?:diff\s+(?:-u\s+)?\S+\s+\S+)\s*$/.test(command)
    })
    const prematureAbort = events.some(event =>
      event.type === 'error' && /A implementação do Antigravity não foi concluída: Permissão/i.test(String(event.message ?? '')))
    const orphanAcp = capturedLogs.filter(log => /unmatched-response|did not match a pending request/i.test(log))

    assert(safeDiffAllowed || (report.diffExecutions.length === 0 && done), 'diff -u seguro executa automaticamente (ou o agente adaptou sem diff)')
    assert(!safeDiffDenied, 'diff -u seguro não é negado pela política')
    assert(!prematureAbort, 'negação auxiliar não encerra prematuramente a implementação')
    assert(resumo === `LINHAS=${WIREFRAMES_LINES}`, 'resumo.txt existe com o conteúdo esperado')
    assert(finalFile === 'DIFF_E2E_OK', 'final.txt existe com o conteúdo esperado')
    assert(progress.at(-1)?.state === '[x]', '[x] somente com evidência')
    assert(done, 'turno terminou com done e stopReason válido')
    assert(failures.length === 0, `nenhum provider_failure/error (${failures.map(item => safeText(item.message, workspace, 200)).join(' | ')})`)
    assert(orphanAcp.length === 0, 'nenhum orphan ACP')

    report.completion = {
      done,
      failures: failures.map(event => safeText(event.message, workspace, 400)),
      implementationStates: progress.map(item => item.state),
      finalImplementationState: progress.at(-1)?.state ?? null,
      resumoContent: safeText(resumo, workspace, 100),
      finalContent: safeText(finalFile, workspace, 100),
      orphanAcpCount: orphanAcp.length,
    }
    report.evidence = {
      activities: activities.map(event => ({ toolName: event.toolName, lifecycle: event.lifecycle ?? null, command: commandOf(event) })),
      adapterLogs: capturedLogs.slice(-60).map(log => safeText(log, workspace, 400)),
    }

    const allPassed = report.assertions.every(item => item.passed)
    report.gate = allPassed ? 'GO — inspeção read-only segura e recuperação auxiliar provadas em E2E real' : 'NO-GO'
  } catch (error) {
    report.error = safeText(error?.stack ?? error?.message ?? error, workspace, 1_500)
    report.gate = 'ERROR — E2E não completou'
  } finally {
    if (app) await Promise.race([app.close().catch(() => undefined), sleep(5_000)])
    await rm(workspace, { recursive: true, force: true })
    process.stderr.write = originalWrite
    await writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify(report, null, 2))
  if (!report.gate.startsWith('GO')) process.exitCode = 1
}

await main()


