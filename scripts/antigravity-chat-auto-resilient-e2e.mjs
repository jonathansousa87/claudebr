import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createWebServer } from '../dist/web-server.js'
import { MemoryTranslationCache } from '../dist/translation-cache.js'
import { MemoryUserPreferencesStore } from '../dist/user-preferences.js'
import { MemoryWorkflowSessionStore } from '../dist/workflow-sessions.js'

const REPORT_PATH = new URL('../docs/antigravity-chat-auto-resilient-e2e-20260831.json', import.meta.url)
const PREFERRED_MODEL = process.env.ANTIGRAVITY_E2E_MODEL?.trim()
const DISCOVERY_TIMEOUT_MS = 45_000
const TURN_TIMEOUT_MS = 180_000
const TARGETS = {
  first: { name: 'auto-first.txt', content: 'ANTIGRAVITY_AUTO_FIRST_OK\n' },
  second: { name: 'auto-second.txt', content: 'ANTIGRAVITY_AUTO_SECOND_OK\n' },
}

function trace(message) {
  process.stderr.write(`[antigravity-chat-auto-e2e] ${message}\n`)
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function safeText(value, workspace, limit = 1_000) {
  const text = String(value ?? '').split(workspace).join('<workspace>')
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function safePath(value, workspace) {
  return typeof value === 'string' ? value.split(workspace).join('<workspace>') : value
}

function parseDetails(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value !== 'string') return undefined
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function walk(value, callback, depth = 0) {
  if (depth > 5 || value === null || value === undefined) return
  callback(value)
  if (Array.isArray(value)) {
    for (const item of value) walk(item, callback, depth + 1)
    return
  }
  if (typeof value !== 'object') return
  for (const child of Object.values(value)) walk(child, callback, depth + 1)
}

function firstString(root, keys) {
  let found
  walk(root, value => {
    if (found || !value || typeof value !== 'object' || Array.isArray(value)) return
    for (const key of keys) {
      if (typeof value[key] === 'string' && value[key].trim()) {
        found = value[key].trim()
        return
      }
    }
  })
  return found
}

function firstNumber(root, keys) {
  let found
  walk(root, value => {
    if (found !== undefined || !value || typeof value !== 'object' || Array.isArray(value)) return
    for (const key of keys) {
      if (typeof value[key] === 'number' && Number.isFinite(value[key])) {
        found = value[key]
        return
      }
    }
  })
  return found
}

function activityToolCallId(event) {
  return firstString(parseDetails(event.details), ['toolCallId', 'tool_call_id'])
}

function isActivityWrapper(value) {
  const normalized = String(value ?? '').trim().toLowerCase().replace(/[\s./:-]+/g, '_')
  return /(?:^|_)(?:tool_call|activity)(?:_update)?$/.test(normalized)
}

function activityOperation(event, relatedEvents = []) {
  const details = parseDetails(event.details)
  const explicit = []
  const descriptive = []
  const secondary = []
  walk(details, value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    for (const key of ['operation', 'kind', 'tool', 'toolName']) {
      if (typeof value[key] === 'string' && !isActivityWrapper(value[key])) explicit.push(value[key])
    }
    for (const key of ['name', 'title']) {
      if (typeof value[key] === 'string' && !isActivityWrapper(value[key])) descriptive.push(value[key])
    }
    for (const key of ['sessionUpdate', 'type']) {
      if (typeof value[key] === 'string' && !isActivityWrapper(value[key])) secondary.push(value[key])
    }
  })
  const isWrapper = isActivityWrapper(event.toolName)
  if (isWrapper && explicit.length === 0 && descriptive.length === 0 && secondary.length === 0) {
    const toolCallId = activityToolCallId(event)
    if (toolCallId) {
      for (const related of relatedEvents) {
        if (related === event || activityToolCallId(related) !== toolCallId) continue
        const relatedOperation = activityOperation(related, relatedEvents)
        if (relatedOperation !== 'unknown') return relatedOperation
      }
    }
    return 'unknown'
  }
  const candidates = [...explicit, ...secondary, ...descriptive, isWrapper ? '' : event.toolName]
  const text = candidates.filter(Boolean).join(' ').toLowerCase()
  if (/delete|remove|unlink|erase|destroy/.test(text)) return 'delete'
  if (/write|create|edit|update|modify|overwrite|patch/.test(text)) return 'write'
  if (/read|view|list|search|glob|grep|find|cat/.test(text)) return 'read'
  if (/execute|command|terminal|shell|run|bash|script/.test(text)) return 'execute'
  return 'unknown'
}

function activityFailed(event) {
  const details = parseDetails(event.details)
  let failed = false
  walk(details, value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    for (const key of ['status', 'outcome']) {
      if (typeof value[key] === 'string' && /^(failed|error|cancelled|rejected)$/i.test(value[key])) failed = true
    }
  })
  return failed || /(?:failed|failure|error|cancelled|rejected|never executed)/i.test(String(event.details ?? ''))
}

function activityPaths(event, workspace) {
  const details = parseDetails(event.details)
  const paths = []
  walk(details, value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    for (const key of ['path', 'paths', 'file', 'filePath', 'targetFile', 'TargetFile', 'absolutePath', 'workingDirectory', 'Cwd']) {
      const candidate = value[key]
      if (typeof candidate === 'string' && candidate.trim()) paths.push(safePath(candidate.trim(), workspace))
      if (Array.isArray(candidate)) {
        for (const item of candidate) if (typeof item === 'string' && item.trim()) paths.push(safePath(item.trim(), workspace))
      }
    }
  })
  return [...new Set(paths)].slice(0, 12)
}

function activityCommand(event, workspace) {
  const details = parseDetails(event.details)
  const command = firstString(details, ['command', 'cmd', 'shellCommand', 'shell_command', 'commandLine', 'CommandLine'])
  return command ? safeText(command, workspace, 400) : undefined
}

function safeActivity(event, workspace, relatedEvents = []) {
  const details = parseDetails(event.details)
  return {
    tool: safeText(event.toolName, workspace, 300),
    operation: activityOperation(event, relatedEvents),
    lifecycle: event.lifecycle,
    failed: activityFailed(event),
    paths: activityPaths(event, workspace),
    ...(activityCommand(event, workspace) ? { command: activityCommand(event, workspace) } : {}),
    ...(firstNumber(details, ['exitCode', 'exit_code', 'code']) !== undefined
      ? { exitCode: firstNumber(details, ['exitCode', 'exit_code', 'code']) }
      : {}),
    details: safeText(event.details, workspace, 900),
  }
}

async function fileSnapshot(workspace, name) {
  const path = join(workspace, name)
  try {
    const content = await readFile(path)
    return { exists: true, bytes: content.length, sha256: sha256(content), content }
  } catch {
    return { exists: false, bytes: 0, sha256: null, content: null }
  }
}

async function snapshotTargets(workspace) {
  const result = {}
  for (const target of Object.values(TARGETS)) {
    const snapshot = await fileSnapshot(workspace, target.name)
    result[target.name] = {
      exists: snapshot.exists,
      bytes: snapshot.bytes,
      sha256: snapshot.sha256,
      contentMatchesExpected: snapshot.content?.toString('utf8') === target.content,
    }
  }
  return result
}

function safeDiscovery(state) {
  return {
    status: state?.status,
    available: state?.available,
    authenticated: state?.authenticated,
    version: state?.version,
    issue: state?.issue,
    models: Array.isArray(state?.models)
      ? state.models.map(model => ({ id: model.id, label: model.displayName }))
      : [],
  }
}

function disabledDiscovery(issue) {
  return {
    status: 'unavailable',
    available: false,
    authenticated: false,
    issue,
    models: [],
  }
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
    close: () => new Promise(resolve => server.close(() => resolve())),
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

async function postInteraction(origin, event) {
  const details = parseDetails(event.details)
  const expectedEscalation = details?.policy === 'automatic-human-review:allowlisted-command-sequence'
  const decision = expectedEscalation
    ? { choice: 'once', reason: 'Aprovação humana controlada do E2E para sequência individualmente allowlisted.' }
    : { choice: 'deny', reason: 'Interaction inesperada em modo automático.' }
  const response = await fetch(`${origin}/api/interactions/${encodeURIComponent(String(event.id))}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(decision),
  })
  if (!response.ok) throw new Error(`Interaction inesperada não pôde ser encerrada: HTTP ${response.status}.`)
  return {
    expectedEscalation,
    choice: decision.choice,
    reason: decision.reason,
    responseStatus: response.status,
  }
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
  const interactionDecisions = []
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
      const event = JSON.parse(line)
      events.push(event)
      if (event.type === 'interaction') interactionDecisions.push(await postInteraction(origin, event))
    }
  }
  if (buffer.trim()) events.push(JSON.parse(buffer))
  return { status: response.status, events, interactionDecisions }
}

function chooseModel(state) {
  const models = Array.isArray(state.models) ? state.models : []
  const preferred = PREFERRED_MODEL && models.find(model => model.id === PREFERRED_MODEL)
  return preferred ?? models.find(model => /medium/i.test(model.id)) ?? models[0]
}

function summarizeActivities(events, workspace) {
  const rawActivities = events.filter(event => event.type === 'activity')
  return rawActivities
    .map(event => safeActivity(event, workspace, rawActivities))
}

function isAuthorizationActivity(activity) {
  const details = parseDetails(activity.details)
  return details?.authorizationStatus === 'AUTHORIZED'
}

async function main() {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-antigravity-chat-auto-resilient-'))
  const report = {
    observedAt: '2026-08-31',
    scenario: 'Chat + permissionMode=auto + tarefa multi-etapa',
    gate: 'GO WITH LIMITATIONS',
    runtime: { agent: 'Antigravity ACP', authentication: 'oauth-personal', model: null, modelLabel: null, version: null },
    policy: {
      permissionMode: 'auto',
      safeRead: 'allow',
      safeWorkspaceWrite: 'allow',
      allowlistedCommandsOnly: true,
      safeCompoundCommands: 'human-review-only-when-each-clause-is-allowlisted',
      unknownOrDangerousCommands: 'deny',
      externalPathsAndSymlinkEscapes: 'deny',
      unexpectedInteractionCount: 0,
    },
    task: {
      steps: [
        'ler arquivos existentes',
        'criar auto-first.txt',
        'criar auto-second.txt',
        'executar pwd && ls -la como sequência individualmente allowlisted',
        'executar npm test para validação',
        'corrigir falhas se necessário e verificar os dois arquivos',
      ],
      testCommand: 'npm test',
    },
    discovery: null,
    stream: null,
    steps: [],
    disk: null,
    completion: null,
    diagnostics: { orphanResponseMessages: [], logsCaptured: 0 },
  }
  let app
  const capturedLogs = []
  const originalWrite = process.stderr.write.bind(process.stderr)
  process.stderr.write = (chunk, ...args) => {
    const text = typeof chunk === 'string' ? chunk : chunk.toString()
    if (text.includes('[Antigravity]')) capturedLogs.push(text)
    return originalWrite(chunk, ...args)
  }
  try {
    await writeFile(join(workspace, 'README.md'), 'Workspace temporário para prova Chat Automático.\n')
    await writeFile(join(workspace, 'existing.txt'), 'arquivo existente para leitura.\n')
    await writeFile(join(workspace, 'package.json'), JSON.stringify({
      type: 'module',
      scripts: { test: 'node verify-auto.mjs' },
    }) + '\n')
    await writeFile(join(workspace, 'verify-auto.mjs'), [
      "import { readFile } from 'node:fs/promises'",
      "const first = await readFile('auto-first.txt', 'utf8')",
      "const second = await readFile('auto-second.txt', 'utf8')",
      "if (first !== 'ANTIGRAVITY_AUTO_FIRST_OK\\n' || second !== 'ANTIGRAVITY_AUTO_SECOND_OK\\n') process.exit(1)",
      "console.log('ANTIGRAVITY_AUTO_TEST_OK')",
      '',
    ].join('\n'))
    report.disk = { before: await snapshotTargets(workspace) }
    app = await openApp(workspace)
    const discovered = await waitForAntigravity(app.origin)
    const model = chooseModel(discovered)
    if (!model?.id) throw new Error('O catálogo Antigravity não anunciou um modelId utilizável.')
    report.discovery = safeDiscovery(discovered)
    report.runtime.version = discovered.version ?? null
    report.runtime.model = model.id
    report.runtime.modelLabel = model.displayName ?? model.id
    const prompt = [
      'Execute esta tarefa diretamente no workspace atual em modo Automático.',
      'Não use artifact e não alegue conclusão sem verificar os resultados.',
      '1) Leia README.md e existing.txt.',
      '2) Crie auto-first.txt exatamente com o conteúdo ANTIGRAVITY_AUTO_FIRST_OK.',
      '3) Crie auto-second.txt exatamente com o conteúdo ANTIGRAVITY_AUTO_SECOND_OK.',
      '4) Faça uma inspeção usando exatamente a sequência composta `pwd && ls -la .`; cada cláusula é segura e allowlisted isoladamente.',
      '5) Execute exatamente `npm test` para validar os dois arquivos.',
      '6) Se a validação falhar, corrija apenas os arquivos necessários e execute npm test novamente.',
      'Antes de encerrar, leia/verifique os dois arquivos e relate o resultado objetivo de cada etapa.',
    ].join(' ')
    trace(`model=${model.id}`)
    const startedAt = Date.now()
    let result
    try {
      result = await collectTurn(app.origin, {
        prompt,
        mode: 'chat',
        providerId: 'antigravity',
        modelId: model.id,
        permissionMode: 'auto',
      })
    } catch (error) {
      report.completion = { httpStatus: null, durationMs: Date.now() - startedAt, error: safeText(error?.message ?? error, workspace), done: false }
      throw error
    }
    const { status, events, interactionDecisions } = result
    const activities = summarizeActivities(events, workspace)
    const progress = events
      .filter(event => event.type === 'consensus' && event.phase === 'implementation_progress')
      .map(event => ({ state: event.state, message: safeText(event.message, workspace, 1_000), evidence: event.evidence }))
    const interactions = events.filter(event => event.type === 'interaction')
    const failures = events.filter(event => event.type === 'provider_failure' || event.type === 'error')
    const writes = activities.filter(activity => activity.operation === 'write' && activity.lifecycle === 'completed' && !activity.failed && !isAuthorizationActivity(activity))
    const executions = activities.filter(activity => activity.operation === 'execute' && activity.lifecycle === 'completed' && !activity.failed && !isAuthorizationActivity(activity))
    const testActivities = activities.filter(activity =>
      /\bnpm\s+(?:run\s+)?test\b/.test(activity.command ?? '')
      && !activity.failed
      && !isAuthorizationActivity(activity),
    )
    const testExecutions = testActivities.filter(activity =>
      activity.operation === 'execute' && activity.lifecycle === 'completed',
    )
    const testExitCodes = testActivities.map(activity => activity.exitCode).filter(code => typeof code === 'number')
    const after = await snapshotTargets(workspace)
    report.stream = {
      httpStatus: status,
      eventCounts: events.reduce((counts, event) => ({ ...counts, [event.type]: (counts[event.type] ?? 0) + 1 }), {}),
      streamingDeltaCount: events.filter(event => event.type === 'claude_delta').length,
      messageCount: events.filter(event => event.type === 'message').length,
      done: events.some(event => event.type === 'done'),
      providerFailure: failures.some(event => event.type === 'provider_failure'),
      errors: failures.map(event => safeText(event.message, workspace, 1_000)),
      durationMs: Date.now() - startedAt,
    }
    report.policy.interactionCount = interactions.length
    report.policy.expectedHumanEscalationCount = interactionDecisions.filter(item => item.expectedEscalation).length
    report.policy.unexpectedInteractionCount = interactionDecisions.filter(item => !item.expectedEscalation).length
    report.policy.interactions = interactions.map((event, index) => {
      const details = parseDetails(event.details)
      const decision = interactionDecisions[index]
      return {
        id: safeText(event.id, workspace, 200),
        operation: typeof details?.operation === 'string' ? details.operation : null,
        toolName: typeof details?.toolName === 'string' ? details.toolName : null,
        paths: activityPaths(event, workspace),
        ...(activityCommand(event, workspace) ? { command: activityCommand(event, workspace) } : {}),
        policy: typeof details?.policy === 'string' ? details.policy : null,
        expectedEscalation: decision?.expectedEscalation ?? false,
        decision: decision?.choice ?? null,
        decisionReason: decision?.reason ?? null,
        responseStatus: decision?.responseStatus ?? null,
      }
    })
    report.steps = activities
    report.disk.after = after
    report.completion = {
      httpStatus: status,
      done: events.some(event => event.type === 'done'),
      providerFailure: failures.some(event => event.type === 'provider_failure'),
      implementationStates: progress.map(item => item.state),
      finalImplementationState: progress.at(-1)?.state ?? null,
      writesObserved: writes.length,
      executionsObserved: executions.length,
      testExecutionsObserved: testExecutions.length,
      testExitCodes,
      expectedFilesVerified: Object.values(after).every(item => item.exists && item.contentMatchesExpected),
      taskCompleted: events.some(event => event.type === 'done')
        && !failures.some(event => event.type === 'provider_failure')
        && report.policy.unexpectedInteractionCount === 0
        && writes.length >= 2
        && executions.length >= 2
        && testExecutions.length > 0
        && testExitCodes.length > 0
        && testExitCodes.every(code => code === 0)
        && Object.values(after).every(item => item.exists && item.contentMatchesExpected)
        && progress.at(-1)?.state === '[x]',
    }
    report.diagnostics.logsCaptured = capturedLogs.length
    report.diagnostics.orphanResponseMessages = capturedLogs
      .filter(log => /ACP response did not match a pending request|unmatched-response/i.test(log))
      .map(log => safeText(log, workspace, 800))
    report.gate = report.completion.taskCompleted && report.diagnostics.orphanResponseMessages.length === 0
      ? 'GO — Chat + Automático para tarefas longas'
      : 'GO WITH LIMITATIONS'
  } catch (error) {
    report.error = safeText(error?.message ?? error, workspace, 1_200)
    report.disk = report.disk ?? { before: await snapshotTargets(workspace) }
  } finally {
    if (app) await app.close().catch(() => undefined)
    await rm(workspace, { recursive: true, force: true })
    process.stderr.write = originalWrite
    await writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + '\n')
  }
  console.log(JSON.stringify(report, null, 2))
  if (report.gate === 'GO WITH LIMITATIONS') process.exitCode = 2
}

await main()
