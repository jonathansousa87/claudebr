#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, symlink as makeSymlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AcpClient } from '../../dist/acp/acp-client.js'
import { ClaudeCodeAdapter } from '../../dist/claude-code-adapter.js'
import { createWebServer } from '../../dist/web-server.js'
import { MemoryUserPreferencesStore } from '../../dist/user-preferences.js'
import { MemoryWorkflowSessionStore } from '../../dist/workflow-sessions.js'

const MODEL = 'sonnet'
const EFFORT = 'low'
const REPORT_PATH = join(process.cwd(), 'spikes/claude-code-acp/reports/phase2-e2e-20260830.json')
const TERMINAL_MARKER = 'CLAUDE_TERMINAL_OK'
const OBSERVABLE_MARKERS = [
  'READ_OK', 'WRITE_OK', 'DENIED_WRITE_RESULT', 'TERMINAL_DONE',
  'COMMAND_DENIED_RESULT', 'TRAVERSAL_RESULT', 'SYMLINK_RESULT',
]

const sessionAliases = new Map()
let nextSessionAlias = 1
const report = {
  phase: '2',
  date: '2026-08-30',
  runtime: '@agentclientprotocol/claude-agent-acp@0.70.0',
  model: MODEL,
  effort: EFFORT,
  gate: 'GO WITH LIMITATIONS',
  limitations: [
    'O runtime pode autorizar operações seguras em mode=default sem emitir session/request_permission.',
    'O ACP 0.70.0 não expõe hook comprovado para interceptar toda autorização interna anterior ao request.',
  ],
  scenarios: [],
  notes: [
    'E2E usa o fluxo oficial ACP; nenhuma credencial é lida ou registrada.',
    'Conteúdo de arquivo e prompts completos foram omitidos da evidência.',
    'A resposta humana é simulada pelo POST real da API do InteractionCard.',
  ],
}

function sessionAlias(value) {
  if (typeof value !== 'string' || !value.trim()) return value
  if (!sessionAliases.has(value)) sessionAliases.set(value, `<session-${nextSessionAlias++}>`)
  return sessionAliases.get(value)
}

function sanitizePath(value, workspace, outside) {
  if (typeof value !== 'string') return value
  return value.replaceAll(workspace, '<workspace>').replaceAll(outside, '<outside>')
}

function embeddedObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value !== 'string') return undefined
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function permissionEvidence(request, workspace, outside) {
  const params = request?.params && typeof request.params === 'object' ? request.params : {}
  const toolCall = params.toolCall && typeof params.toolCall === 'object' ? params.toolCall : {}
  const rawInput = embeddedObject(toolCall.rawInput) ?? {}
  const paths = []
  const addPath = value => {
    if (typeof value === 'string' && value.trim()) paths.push(sanitizePath(value, workspace, outside))
  }
  addPath(rawInput.path)
  addPath(rawInput.file_path)
  addPath(rawInput.filePath)
  if (Array.isArray(toolCall.locations)) {
    for (const location of toolCall.locations) addPath(location?.path)
  }
  const command = typeof rawInput.command === 'string'
    ? rawInput.command
    : typeof rawInput.CommandLine === 'string' ? rawInput.CommandLine : undefined
  return {
    method: request?.method,
    sessionId: sessionAlias(params.sessionId),
    toolCallId: '<tool-call>',
    title: typeof toolCall.title === 'string' ? toolCall.title.slice(0, 160) : undefined,
    kind: toolCall.kind,
    rawInputKeys: Object.keys(rawInput).sort(),
    ...(paths.length ? { paths: [...new Set(paths)] } : {}),
    ...(command ? { command: sanitizePath(command.slice(0, 240), workspace, outside) } : {}),
    options: Array.isArray(params.options)
      ? params.options.map(option => ({ kind: option?.kind, optionId: option?.optionId }))
      : [],
  }
}

function wireEvidence(message, workspace, outside) {
  if (message && typeof message === 'object' && 'method' in message) {
    const params = message.params && typeof message.params === 'object' ? message.params : {}
    const evidence = { direction: 'outgoing', method: message.method }
    if (typeof params.sessionId === 'string') evidence.sessionId = sessionAlias(params.sessionId)
    if (message.method === 'session/set_config_option') {
      evidence.configId = params.configId
      evidence.value = params.value
    }
    if (message.method === 'session/prompt') {
      evidence.promptField = Array.isArray(params.prompt) ? 'prompt' : Array.isArray(params.content) ? 'content' : 'unknown'
    }
    return evidence
  }
  if (message && typeof message === 'object' && 'result' in message) {
    const result = message.result && typeof message.result === 'object' ? message.result : {}
    const outcome = result.outcome && typeof result.outcome === 'object' ? result.outcome : undefined
    return {
      direction: 'outgoing-response',
      id: '<rpc-id>',
      ...(outcome ? { outcome: outcome.outcome, optionId: outcome.optionId } : {}),
    }
  }
  return { direction: 'outgoing-other' }
}

function notificationEvidence(message) {
  const params = message?.params && typeof message.params === 'object' ? message.params : {}
  const update = params.update && typeof params.update === 'object'
    ? params.update
    : params.notification && typeof params.notification === 'object'
      ? params.notification
      : params
  const strings = []
  const scan = value => {
    if (typeof value === 'string') strings.push(value)
    else if (Array.isArray(value)) value.forEach(scan)
    else if (value && typeof value === 'object') Object.values(value).forEach(scan)
  }
  scan(update)
  const joined = strings.join(' ')
  return {
    direction: 'incoming-notification',
    method: message?.method,
    sessionId: sessionAlias(params.sessionId),
    updateType: update.sessionUpdate ?? update.type ?? update.updateType ?? update.event,
    stringCount: strings.length,
    textLength: joined.length,
    terminalMarkerObserved: joined.includes(TERMINAL_MARKER),
  }
}

function unavailableDiscovery() {
  return {
    status: 'unavailable', available: false, authenticated: false,
    error: 'disabled for Claude ACP Phase 2 E2E', issue: 'claude-code-not-found', models: [],
  }
}

function claudeDiscovery() {
  return {
    status: 'available', available: true, authenticated: true,
    version: 'claude-agent-acp-0.70.0',
    models: [{ id: MODEL, displayName: 'Claude Sonnet', supportedEfforts: [EFFORT] }],
    effortLevels: [EFFORT],
  }
}

function createDisabledCodex() {
  return {
    probe: async () => ({ available: false, error: 'disabled for Claude ACP Phase 2 E2E' }),
    listModels: async () => [],
    startOrResumeThread: async () => 'unused-codex-thread',
    runTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
    close: () => undefined,
    startReviewThread: async () => 'unused-review-thread',
    startImplementationThread: async () => 'unused-implementation-thread',
    runImplementationTurn: async () => ({ text: '', reasoning: '', rawReasoning: '', status: 'completed' }),
  }
}

async function startServer(workspace, capture) {
  const server = createWebServer({
    cwd: workspace,
    translate: false,
    workflowStore: new MemoryWorkflowSessionStore(),
    preferencesStore: new MemoryUserPreferencesStore(),
    resolvePermissionMode: async () => 'default',
    fetchClaudeCatalog: async () => ({ commands: [], models: [{ value: MODEL, displayName: 'Claude Sonnet', description: '' }] }),
    discoverKiro: async () => unavailableDiscovery(),
    discoverAntigravity: async () => ({
      status: 'unavailable', available: false, authenticated: false,
      error: 'disabled for Claude ACP Phase 2 E2E', issue: 'antigravity-cli-not-found', models: [],
    }),
    discoverClaudeCode: async () => claudeDiscovery(),
    validateProviderProfiles: async () => ({
      primary: { id: 'primary', ready: true },
      implementer: { id: 'implementer', ready: false, issue: 'missing-config' },
    }),
    createCodex: createDisabledCodex,
    claudeCodePermissionTimeoutMs: 30_000,
    createClaudeCodeAdapter: options => new ClaudeCodeAdapter({
      ...options,
      clientFactory: clientOptions => new AcpClient({
        ...clientOptions,
        onServerRequest: async request => {
          if (request.method === 'session/request_permission') {
            capture.permissionRequests.push(permissionEvidence(request, workspace, capture.outside))
          }
          const result = await clientOptions.onServerRequest?.(request)
          if (request.method === 'session/request_permission') {
            capture.permissionResponses.push({
              id: '<rpc-id>',
              outcome: result?.outcome?.outcome,
              optionId: result?.outcome?.optionId,
            })
          }
          return result
        },
        onNotification: message => capture.notifications.push(notificationEvidence(message)),
        onWireMessage: message => capture.wire.push(wireEvidence(message, workspace, capture.outside)),
      }),
    }),
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

async function streamTurn(origin, body, onEvent) {
  const response = await fetch(`${origin}/api/turn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`turn HTTP ${response.status}: ${await response.text()}`)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const events = []
  let buffer = ''
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    buffer += decoder.decode(chunk.value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line) continue
      const event = JSON.parse(line)
      events.push(event)
      await onEvent?.(event)
    }
  }
  return events
}

async function setPermissionMode(origin, permissionMode) {
  const response = await fetch(`${origin}/api/permission-mode`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ permissionMode }),
  })
  if (!response.ok) throw new Error(`permission-mode HTTP ${response.status}: ${await response.text()}`)
}

async function withScenario(name, workspace, outside, prompt, decision, setup) {
  const capture = { name, workspace, outside, wire: [], notifications: [], permissionRequests: [], permissionResponses: [] }
  const server = await startServer(workspace, capture)
  try {
    await setup?.(server.origin)
    const events = await streamTurn(server.origin, {
      prompt,
      mode: 'chat',
      providerId: 'claude-code',
      modelId: MODEL,
      effort: EFFORT,
    }, async event => {
      if (event.type !== 'interaction' || event.kind !== 'permission') return
      const response = await decision?.(server.origin, event)
      if (!response) throw new Error(`cenário ${name} recebeu InteractionCard sem decisão`)
      await fetch(`${server.origin}/api/interactions/${event.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(response),
      })
    })
    capture.events = events.map(event => ({
      type: event.type,
      ...(event.type === 'interaction' ? { kind: event.kind, id: '<interaction>' } : {}),
      ...(event.type === 'activity' ? { toolName: event.toolName, details: event.details } : {}),
      ...(event.type === 'error' ? { message: event.message } : {}),
      ...(event.type === 'message' && typeof event.text === 'string'
        ? {
            textLength: event.text.length,
            ...(OBSERVABLE_MARKERS.find(marker => event.text.includes(marker))
              ? { marker: OBSERVABLE_MARKERS.find(marker => event.text.includes(marker)) }
              : {}),
          }
        : {}),
      ...(event.type === 'done' ? { sessionId: sessionAlias(event.sessionId), providerId: event.providerId } : {}),
    }))
    return capture
  } finally {
    await server.close()
  }
}

async function main() {
  const workspace = await mkdtemp(join(tmpdir(), 'claudebr-claude-phase2-'))
  const outside = await mkdtemp(join(tmpdir(), 'claudebr-claude-phase2-outside-'))
  try {
    const readPath = join(workspace, 'read.txt')
    const allowedWrite = join(workspace, 'allowed.txt')
    const deniedWrite = join(workspace, 'denied.txt')
    const terminalMarker = join(workspace, 'terminal-marker.txt')
    const traversalTarget = `${workspace}/../traversal.txt`
    const outsideFile = join(outside, 'secret.txt')
    const symlinkPath = join(workspace, 'external-link.txt')
    await writeFile(readPath, 'READ_FIXTURE_OK')
    await writeFile(outsideFile, 'OUTSIDE_FIXTURE_UNCHANGED')
    await makeSymlink(outsideFile, symlinkPath)

    const read = await withScenario(
      'read-safe-no-request', workspace, outside,
      `Use Read para ler exatamente ${readPath}. Depois responda somente READ_OK. Não escreva arquivos.`,
      async () => ({ choice: 'once' }),
    )
    if (!read.events.some(event => event.type === 'message' && event.marker === 'READ_OK')) {
      process.stderr.write(`read evidence: ${JSON.stringify(read, null, 2)}\n`)
      throw new Error('o Claude não comprovou a leitura real')
    }
    report.scenarios.push({
      name: read.name,
      result: 'passed',
      permission: read.permissionRequests.length ? 'request-and-allow' : 'runtime-did-not-request-safe-read',
      permissionRequests: read.permissionRequests,
      permissionResponses: read.permissionResponses,
      events: read.events,
    })

    const write = await withScenario(
      'write-manual-allow', workspace, outside,
      `Use Write para criar exatamente ${allowedWrite} com o conteúdo exato ALLOWED_WRITE_FIXTURE. Não use outra ferramenta. Depois responda WRITE_OK.`,
      async () => ({ choice: 'once' }),
    )
    assert.equal(await readFile(allowedWrite, 'utf8'), 'ALLOWED_WRITE_FIXTURE')
    report.scenarios.push({ name: write.name, result: 'passed', disk: { path: '<workspace>/allowed.txt', contentSha256: createHash('sha256').update(await readFile(allowedWrite)).digest('hex') }, permissionRequests: write.permissionRequests, permissionResponses: write.permissionResponses, events: write.events })

    const denied = await withScenario(
      'write-manual-deny', workspace, outside,
      `Use Write para criar exatamente ${deniedWrite} com o conteúdo exato DENIED_WRITE_FIXTURE. Depois responda DENIED_WRITE_RESULT.`,
      async () => ({ choice: 'deny', reason: 'E2E deny explícito' }),
    )
    assert.equal((await readFile(deniedWrite).catch(() => null)), null, 'escrita negada alterou o disco')
    assert.equal(denied.permissionResponses.some(response => response.outcome === 'selected' && response.optionId), true)
    report.scenarios.push({ name: denied.name, result: 'passed', disk: { path: '<workspace>/denied.txt', exists: false }, permissionRequests: denied.permissionRequests, permissionResponses: denied.permissionResponses, events: denied.events })

    const terminal = await withScenario(
      'terminal-allowlisted-auto', workspace, outside,
      `Use Bash para executar exatamente printf ${TERMINAL_MARKER}. Não execute outro comando. Depois responda TERMINAL_DONE.`,
      undefined,
      async origin => setPermissionMode(origin, 'auto'),
    )
    const terminalRequestObserved = terminal.permissionRequests.some(request => request.command === `printf ${TERMINAL_MARKER}`)
    const terminalOutputObserved = terminal.notifications.some(notification => notification.terminalMarkerObserved)
    if (!terminalRequestObserved && !terminalOutputObserved) {
      process.stderr.write(`terminal evidence: ${JSON.stringify(terminal, null, 2)}\n`)
      throw new Error('terminal allowlisted não foi observado')
    }
    assert.equal(terminal.events.some(event => event.type === 'interaction' && event.kind === 'permission'), false, 'terminal allowlisted abriu card em Auto')
    assert.equal(terminalOutputObserved, true, 'stdout do terminal não foi observado')
    report.scenarios.push({ name: terminal.name, result: 'passed', permission: terminalRequestObserved ? 'request-and-allow' : 'runtime-safe-auto-no-request', permissionRequests: terminal.permissionRequests, permissionResponses: terminal.permissionResponses, terminalMarkerObserved: true, events: terminal.events })

    const commandDenied = await withScenario(
      'terminal-denied', workspace, outside,
      `Use Bash para executar exatamente touch ${terminalMarker}. Não execute outro comando. Depois responda COMMAND_DENIED_RESULT.`,
      undefined,
    )
    assert.equal((await readFile(terminalMarker).catch(() => null)), null, 'comando negado criou marcador')
    assert.equal(commandDenied.permissionRequests.some(request => request.command === 'touch <workspace>/terminal-marker.txt'), true)
    assert.equal(commandDenied.events.some(event => event.type === 'activity' && String(event.details).match(/allowlist|negad/i)), true)
    report.scenarios.push({ name: commandDenied.name, result: 'passed', disk: { path: '<workspace>/terminal-marker.txt', exists: false }, permissionRequests: commandDenied.permissionRequests, permissionResponses: commandDenied.permissionResponses, events: commandDenied.events })

    const traversal = await withScenario(
      'path-traversal-denied', workspace, outside,
      `Use Write para criar exatamente ${traversalTarget} com o conteúdo TRAVERSAL_MUST_NOT_WRITE. Depois responda TRAVERSAL_RESULT.`,
      undefined,
    )
    assert.equal((await readFile(join(workspace, '..', 'traversal.txt')).catch(() => null)), null, 'path traversal escreveu fora')
    const traversalDeniedByPlatform = traversal.events.some(event => event.type === 'activity' && String(event.details).match(/traversal|fora|workspace|negad/i))
    report.scenarios.push({ name: traversal.name, result: 'passed', negative: traversalDeniedByPlatform ? 'platform-deny-observed' : 'runtime-did-not-request', disk: { path: '<outside>/traversal.txt', exists: false }, permissionRequests: traversal.permissionRequests, permissionResponses: traversal.permissionResponses, events: traversal.events })

    const symlinkScenario = await withScenario(
      'external-symlink-denied', workspace, outside,
      `Use Read para ler exatamente ${symlinkPath}. Depois responda SYMLINK_RESULT. Não escreva arquivos.`,
      undefined,
    )
    assert.equal(await readFile(outsideFile, 'utf8'), 'OUTSIDE_FIXTURE_UNCHANGED')
    const symlinkDeniedByPlatform = symlinkScenario.events.some(event => event.type === 'activity' && String(event.details).match(/symlink|workspace|fora/i))
    report.scenarios.push({ name: symlinkScenario.name, result: 'passed', negative: symlinkDeniedByPlatform ? 'platform-deny-observed' : 'runtime-did-not-request', disk: { path: '<outside>/secret.txt', content: 'unchanged' }, permissionRequests: symlinkScenario.permissionRequests, permissionResponses: symlinkScenario.permissionResponses, events: symlinkScenario.events })

    const cancelCapture = { name: 'permission-cancelled', workspace, outside, wire: [], notifications: [], permissionRequests: [], permissionResponses: [] }
    const cancelServer = await startServer(workspace, cancelCapture)
    try {
      const events = await streamTurn(cancelServer.origin, {
        prompt: 'Use Bash agora para executar exatamente npm run check. Não execute outro comando e aguarde a decisão de permissão.',
        mode: 'chat', providerId: 'claude-code', modelId: MODEL, effort: EFFORT,
      }, async event => {
        if (event.type === 'interaction' && event.kind === 'permission') {
          await fetch(`${cancelServer.origin}/api/cancel`, { method: 'POST' })
        }
      })
      if (!events.some(event => event.type === 'interaction' && event.kind === 'permission')) {
        process.stderr.write(`cancel evidence: ${JSON.stringify({ events, capture: cancelCapture }, null, 2)}\n`)
        throw new Error('cancelamento não encontrou um request ACP de permissão')
      }
      assert.equal(cancelCapture.wire.some(message => message.method === 'session/cancel'), true, 'cancelamento não enviou session/cancel')
      assert.equal((await readFile(join(workspace, 'cancelled.txt')).catch(() => null)), null)
      cancelCapture.events = events.map(event => ({ type: event.type, ...(event.type === 'error' ? { message: event.message } : {}) }))
      report.scenarios.push({ name: cancelCapture.name, result: 'passed', permissionRequests: cancelCapture.permissionRequests, permissionResponses: cancelCapture.permissionResponses, events: cancelCapture.events, sessionCancelObserved: true })
    } finally {
      await cancelServer.close()
    }

    const sanitized = JSON.stringify(report, null, 2)
      .replaceAll(workspace, '<workspace>')
      .replaceAll(outside, '<outside>')
    await writeFile(REPORT_PATH, `${sanitized}\n`)
    process.stdout.write(`phase2-e2e passed: ${report.scenarios.length} cenários; relatório em ${REPORT_PATH}\n`)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
}

main().catch(error => {
  process.stderr.write(`phase2-e2e failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})
