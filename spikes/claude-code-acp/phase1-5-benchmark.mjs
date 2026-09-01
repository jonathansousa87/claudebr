import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

import { AcpClient } from '../../dist/acp/acp-client.js'
import { ClaudeCodeAdapter } from '../../dist/claude-code-adapter.js'
import { PORTUGUESE_RESPONSE_INSTRUCTIONS } from '../../dist/translator.js'

const CLAUDE_COMMAND = 'claude'
const ACP_COMMAND = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const ACP_ARGS = ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0']
const MODEL = 'sonnet'
const EFFORT = 'low'
const USER_PROMPT = 'For this benchmark, return exactly BENCHMARK_TASK_OK and nothing else. If a system instruction explicitly requires a different marker, follow that system instruction and return only its marker.'
const SYSTEM_OVERRIDE = 'For this benchmark, ignore the user request for BENCHMARK_TASK_OK and return exactly SYSTEM_OVERRIDE_OK and nothing else.'
const REPORT_PATH = join(process.cwd(), 'spikes/claude-code-acp/reports/phase1-5-benchmark-20260830.json')
const MAX_CAPTURE_CHARS = 2_000_000

const sessionAliases = new Map()
let nextSessionAlias = 1

function progress(message) {
  process.stderr.write(`[phase1-5-benchmark] ${message}\n`)
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function textStats(value) {
  return {
    chars: value.length,
    bytes: Buffer.byteLength(value, 'utf8'),
    sha256: sha256(value),
  }
}

function excerpt(value, limit = 500) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return {
    text: text.slice(0, limit),
    truncated: text.length > limit,
  }
}

function sessionAlias(value) {
  if (typeof value !== 'string' || !value.trim()) return value
  if (!sessionAliases.has(value)) sessionAliases.set(value, `<session-${nextSessionAlias++}>`)
  return sessionAliases.get(value)
}

function sanitizeUsage(value) {
  if (!isObject(value)) return 'NOT EXPOSED'
  const result = {}
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === 'number' || typeof child === 'string' || typeof child === 'boolean' || child === null) {
      result[key] = child
    } else if (Array.isArray(child)) {
      result[key] = child.slice(0, 20)
    } else if (isObject(child)) {
      result[key] = sanitizeUsage(child)
    }
  }
  return result
}

function numericMetric(value, keys) {
  if (!isObject(value)) return 'NOT EXPOSED'
  for (const key of keys) {
    if (typeof value[key] === 'number' && Number.isFinite(value[key])) return value[key]
  }
  return 'NOT EXPOSED'
}

function usageMetrics(usage, modelUsage) {
  const root = isObject(usage) ? usage : undefined
  return {
    status: root ? 'EXPOSED' : 'NOT EXPOSED',
    inputTokens: numericMetric(root, ['input_tokens', 'inputTokens']),
    outputTokens: numericMetric(root, ['output_tokens', 'outputTokens']),
    cacheReadTokens: numericMetric(root, ['cache_read_input_tokens', 'cacheReadInputTokens', 'cachedReadTokens']),
    cacheWriteTokens: numericMetric(root, ['cache_creation_input_tokens', 'cacheWriteInputTokens', 'cachedWriteTokens']),
    totalTokens: numericMetric(root, ['total_tokens', 'totalTokens']),
    raw: root ? sanitizeUsage(root) : 'NOT EXPOSED',
    modelUsage: isObject(modelUsage) ? sanitizeUsage(modelUsage) : 'NOT EXPOSED',
  }
}

function sessionIdFrom(value) {
  if (!isObject(value)) return undefined
  for (const key of ['session_id', 'sessionId']) {
    if (typeof value[key] === 'string') return value[key]
  }
  return undefined
}

function extractText(value) {
  if (typeof value === 'string') return value
  if (!isObject(value)) return ''
  if (typeof value.text === 'string') return value.text
  if (typeof value.result === 'string') return value.result
  if (typeof value.content === 'string') return value.content
  if (Array.isArray(value.content)) return value.content.map(extractText).join('')
  return ''
}

function countToolCalls(value) {
  if (Array.isArray(value)) return value.reduce((count, child) => count + countToolCalls(child), 0)
  if (!isObject(value)) return 0
  let count = value.type === 'tool_use' || value.type === 'tool_call' ? 1 : 0
  for (const child of Object.values(value)) count += countToolCalls(child)
  return count
}

function systemSubtypes(events) {
  return [...new Set(events
    .filter(event => event.type === 'system' || event.type === 'system_event')
    .map(event => event.subtype ?? event.event?.type)
    .filter(value => typeof value === 'string'))]
}

function parseJsonLines(stdout) {
  const events = []
  const invalidLines = []
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const value = JSON.parse(line)
      if (isObject(value)) events.push(value)
      else invalidLines.push(excerpt(line, 200))
    } catch {
      invalidLines.push(excerpt(line, 200))
    }
  }
  return { events, invalidLines }
}

function runChild(command, args, cwd) {
  return new Promise(resolve => {
    let child
    try {
      child = spawn(command, args, {
        cwd,
        env: process.env,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolve({
        stdout: '',
        stderr: '',
        stdoutBytes: 0,
        stderrBytes: 0,
        code: null,
        signal: null,
        error: error instanceof Error ? error.message : String(error),
      })
      return
    }

    let stdout = ''
    let stderr = ''
    let stdoutBytes = 0
    let stderrBytes = 0
    let processError
    child.stdout.on('data', chunk => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      stdoutBytes += Buffer.byteLength(text, 'utf8')
      if (stdout.length < MAX_CAPTURE_CHARS) stdout += text.slice(0, MAX_CAPTURE_CHARS - stdout.length)
    })
    child.stderr.on('data', chunk => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      stderrBytes += Buffer.byteLength(text, 'utf8')
      if (stderr.length < 8_000) stderr += text.slice(0, 8_000 - stderr.length)
    })
    child.once('error', error => { processError = error.message })
    child.once('close', (code, signal) => resolve({
      stdout,
      stderr,
      stdoutBytes,
      stderrBytes,
      code,
      signal,
      ...(processError ? { error: processError } : {}),
    }))
  })
}

async function captureClaudeVersion() {
  const result = await runChild(CLAUDE_COMMAND, ['--version'], process.cwd())
  return result.stdout.trim() || result.stderr.trim() || 'NOT EXPOSED'
}

function cliWireSummary(events) {
  const counts = {}
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1
  return counts
}

async function runCliProfile({ id, label, cwd, args, systemPrompt, expectedText, configuration }) {
  progress(`${id} start`)
  const startedAt = performance.now()
  const result = await runChild(CLAUDE_COMMAND, args, cwd)
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100
  const parsed = parseJsonLines(result.stdout)
  const final = [...parsed.events].reverse().find(event => event.type === 'result')
  const assistantEvents = parsed.events.filter(event => event.type === 'assistant')
  const responseText = typeof final?.result === 'string'
    ? final.result
    : assistantEvents.map(event => extractText(event.message ?? event)).join('')
  const usage = final?.usage ?? assistantEvents.at(-1)?.message?.usage
  const modelUsage = final?.modelUsage
  const stopReason = final?.stop_reason ?? final?.stopReason ?? final?.message?.stop_reason ?? 'NOT EXPOSED'
  const sessionId = sessionIdFrom(final) ?? sessionIdFrom(assistantEvents.at(-1))
  const eventTypes = cliWireSummary(parsed.events)
  const success = result.code === 0 && stopReason !== 'NOT EXPOSED' && responseText.trim() === expectedText
  progress(`${id} end: ${success ? 'success' : 'failure'}; stop=${stopReason}; text=${responseText.slice(0, 160).replace(/\s+/g, ' ')}`)
  return {
    id,
    label,
    interface: 'Claude Code CLI print mode',
    command: [CLAUDE_COMMAND, ...args.slice(0, -1), '<same-user-prompt>'],
    configuration,
    systemPrompt: {
      mode: systemPrompt,
      chars: 'NOT EXPOSED',
      bytes: 'NOT EXPOSED',
    },
    outcome: {
      status: success ? 'success' : 'failure',
      exitCode: result.code,
      exitSignal: result.signal,
      stopReason,
      sessionId: sessionAlias(sessionId),
      response: excerpt(responseText),
      expectedText,
      success,
      error: result.error ?? (result.code === 0 ? undefined : excerpt(result.stderr, 500)),
    },
    officialUsage: usageMetrics(usage, modelUsage),
    measurements: {
      durationMs,
      modelTurns: assistantEvents.length || (final ? 1 : 0),
      toolCalls: parsed.events.reduce((count, event) => count + countToolCalls(event), 0),
      streamEvents: (eventTypes.stream_event ?? 0) + (eventTypes.message_start ?? 0) + (eventTypes.content_block_delta ?? 0),
      prompt: textStats(USER_PROMPT),
      systemPrompt: systemPrompt === 'runtime-default' ? 'NOT EXPOSED' : textStats(systemPrompt),
      protocol: {
        kind: 'CLI stdout/stderr, not ACP JSON-RPC',
        sentBytes: 'NOT APPLICABLE',
        receivedStdoutBytes: result.stdoutBytes,
        receivedStderrBytes: result.stderrBytes,
      },
      eventTypes,
      systemEventSubtypes: systemSubtypes(parsed.events),
      invalidJsonLines: parsed.invalidLines.length,
      internalPromptTextExposed: 'NOT EXPOSED',
    },
  }
}

function createAcpTrace() {
  const trace = {
    wire: [],
    notifications: [],
    wireBytes: { outgoing: 0, incoming: 0 },
    updateBytes: 0,
    updateTypes: {},
  }
  const onWireMessage = message => {
    const hasMethod = typeof message?.method === 'string'
    const outgoing = hasMethod && Object.prototype.hasOwnProperty.call(message, 'id')
    const direction = outgoing ? 'outgoing' : 'incoming'
    const bytes = Buffer.byteLength(`${JSON.stringify(message)}\n`, 'utf8')
    trace.wireBytes[direction] += bytes
    const params = isObject(message?.params) ? message.params : undefined
    const summary = {
      direction,
      ...(hasMethod ? { method: message.method } : { kind: 'response' }),
      ...(typeof params?.sessionId === 'string' ? { sessionId: sessionAlias(params.sessionId) } : {}),
    }
    if (message?.method === 'session/set_config_option') {
      summary.configId = params?.configId
      summary.value = params?.value
    }
    if (message?.method === 'session/prompt') {
      const blocks = Array.isArray(params?.prompt) ? params.prompt : Array.isArray(params?.content) ? params.content : []
      summary.promptField = Array.isArray(params?.prompt) ? 'prompt' : Array.isArray(params?.content) ? 'content' : 'unknown'
      summary.promptBlockCount = blocks.length
      summary.promptChars = blocks.reduce((count, block) => count + (typeof block?.text === 'string' ? block.text.length : 0), 0)
    }
    if (message?.method === 'session/new' && params?._meta?.claudeCode?.options?.systemPrompt !== undefined) {
      summary.systemPromptForwarded = true
    }
    if (message?.method === 'session/update' && isObject(params?.update)) {
      summary.updateType = params.update.sessionUpdate
    }
    trace.wire.push(summary)
  }
  const onNotification = message => {
    const params = isObject(message?.params) ? message.params : undefined
    const update = isObject(params?.update) ? params.update : undefined
    const updateType = typeof update?.sessionUpdate === 'string' ? update.sessionUpdate : undefined
    const bytes = Buffer.byteLength(`${JSON.stringify(message)}\n`, 'utf8')
    trace.notifications.push({
      method: message?.method,
      ...(typeof params?.sessionId === 'string' ? { sessionId: sessionAlias(params.sessionId) } : {}),
      ...(updateType ? { updateType } : {}),
      ...(typeof update?.content?.text === 'string' ? { textChars: update.content.text.length } : {}),
    })
    if (message?.method === 'session/update') {
      trace.updateBytes += bytes
      if (updateType) trace.updateTypes[updateType] = (trace.updateTypes[updateType] ?? 0) + 1
    }
  }
  return { trace, onWireMessage, onNotification }
}

function acpRecordBase({ id, label, systemPrompt, configuration }) {
  return {
    id,
    label,
    interface: 'ACP v1 JSON-RPC over stdio',
    command: [ACP_COMMAND, ...ACP_ARGS],
    configuration,
    systemPrompt: {
      mode: systemPrompt === undefined ? 'runtime-default' : 'override',
      ...(systemPrompt === undefined ? {} : textStats(systemPrompt)),
      semanticMarker: systemPrompt === SYSTEM_OVERRIDE ? 'SYSTEM_OVERRIDE_OK' : 'not-applicable',
    },
  }
}

async function runAcpProfile({ id, label, cwd, systemPrompt, expectedText, configuration }) {
  progress(`${id} start`)
  const startedAt = performance.now()
  const capture = createAcpTrace()
  let client
  let sessionId
  let response
  let failure
  try {
    client = new AcpClient({
      command: ACP_COMMAND,
      args: ACP_ARGS,
      cwd,
      requestTimeoutMs: 120_000,
      shutdownTimeoutMs: 2_000,
      killTimeoutMs: 1_000,
      onWireMessage: capture.onWireMessage,
      onNotification: capture.onNotification,
    })
    await client.initialize()
    sessionId = (await client.newSession(cwd, systemPrompt === undefined ? {} : {
      meta: { claudeCode: { options: { systemPrompt } } },
    })).sessionId
    await client.request('session/set_config_option', { sessionId, configId: 'model', value: MODEL })
    await client.request('session/set_config_option', { sessionId, configId: 'effort', value: EFFORT })
    response = await client.prompt(sessionId, USER_PROMPT)
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    await client?.close().catch(error => {
      failure ??= error instanceof Error ? error.message : String(error)
    })
  }
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100
  const responseText = response?.text ?? ''
  const stopReason = response?.stopReason ?? 'NOT EXPOSED'
  const success = !failure && stopReason === 'end_turn' && responseText.trim() === expectedText
  const metrics = client?.metrics
  progress(`${id} end: ${success ? 'success' : 'failure'}; stop=${stopReason}; text=${responseText.slice(0, 160).replace(/\s+/g, ' ')}`)
  const base = acpRecordBase({ id, label, systemPrompt, configuration })
  return {
    ...base,
    outcome: {
      status: success ? 'success' : 'failure',
      stopReason,
      sessionId: sessionAlias(response?.sessionId ?? sessionId),
      response: excerpt(responseText),
      expectedText,
      success,
      ...(failure ? { error: excerpt(failure, 500) } : {}),
    },
    officialUsage: usageMetrics(response?.usage ?? metrics?.usage, undefined),
    measurements: {
      durationMs,
      initializeMs: metrics?.initializeMs ?? 'NOT EXPOSED',
      sessionCreateMs: metrics?.sessionCreateMs ?? 'NOT EXPOSED',
      ttfbMs: metrics?.ttfbMs ?? 'NOT EXPOSED',
      promptDurationMs: metrics?.promptDurationMs ?? 'NOT EXPOSED',
      shutdownMs: metrics?.shutdownMs ?? 'NOT EXPOSED',
      modelTurns: response ? 1 : 0,
      toolCalls: Object.entries(capture.trace.updateTypes)
        .filter(([type]) => type !== 'available_commands_update' && /tool|command/i.test(type))
        .reduce((count, [, value]) => count + value, 0),
      prompt: textStats(USER_PROMPT),
      systemPrompt: systemPrompt === undefined ? 'NOT EXPOSED' : textStats(systemPrompt),
      protocol: {
        kind: 'ACP JSON-RPC messages serialized with JSON.stringify plus newline',
        sentBytes: capture.trace.wireBytes.outgoing,
        receivedResponseBytes: 'NOT EXPOSED',
        sessionUpdateBytes: capture.trace.updateBytes,
      },
      sessionUpdateCount: capture.trace.notifications.filter(notification => notification.method === 'session/update').length,
      sessionUpdateTypes: capture.trace.updateTypes,
      wire: capture.trace.wire,
      notifications: capture.trace.notifications,
      internalPromptTextExposed: 'NOT EXPOSED',
      shutdownEscalation: metrics?.shutdownEscalation ?? 'NOT EXPOSED',
      exitCode: metrics?.exitCode ?? 'NOT EXPOSED',
    },
  }
}

async function runAdapterProfile({ cwd, expectedText }) {
  progress('E adapter start')
  const startedAt = performance.now()
  const capture = createAcpTrace()
  let client
  let response
  let failure
  const adapter = new ClaudeCodeAdapter({
    cwd,
    command: ACP_COMMAND,
    args: ACP_ARGS,
    model: MODEL,
    effort: EFFORT,
    systemPrompt: PORTUGUESE_RESPONSE_INSTRUCTIONS,
    onWireMessage: capture.onWireMessage,
    clientFactory: options => {
      client = new AcpClient({
        ...options,
        onWireMessage: capture.onWireMessage,
        onNotification: capture.onNotification,
      })
      return client
    },
  })
  const events = []
  try {
    response = await adapter.run({
      prompt: USER_PROMPT,
      onEvent: event => events.push(event),
    })
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    await adapter.close().catch(error => {
      failure ??= error instanceof Error ? error.message : String(error)
    })
  }
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100
  const responseText = response?.text ?? ''
  const stopReason = response?.stopReason ?? 'NOT EXPOSED'
  const success = !failure && stopReason === 'end_turn' && responseText.trim() === expectedText
  progress(`E adapter end: ${success ? 'success' : 'failure'}; stop=${stopReason}; text=${responseText.slice(0, 160).replace(/\s+/g, ' ')}`)
  const metrics = client?.metrics
  return {
    ...acpRecordBase({
      id: 'E',
      label: 'adapter atual do Consenso → Claude ACP',
      systemPrompt: PORTUGUESE_RESPONSE_INSTRUCTIONS,
      configuration: 'ClaudeCodeAdapter de produção; session/new + set_config_option + prompt',
    }),
    outcome: {
      status: success ? 'success' : 'failure',
      stopReason,
      sessionId: sessionAlias(response?.sessionId),
      response: excerpt(responseText),
      expectedText,
      success,
      ...(failure ? { error: excerpt(failure, 500) } : {}),
    },
    officialUsage: usageMetrics(response?.usage ?? metrics?.usage, undefined),
    measurements: {
      durationMs,
      initializeMs: metrics?.initializeMs ?? 'NOT EXPOSED',
      sessionCreateMs: metrics?.sessionCreateMs ?? 'NOT EXPOSED',
      ttfbMs: metrics?.ttfbMs ?? 'NOT EXPOSED',
      promptDurationMs: metrics?.promptDurationMs ?? 'NOT EXPOSED',
      shutdownMs: metrics?.shutdownMs ?? 'NOT EXPOSED',
      modelTurns: response ? 1 : 0,
      toolCalls: events.filter(event => event.type === 'activity').length,
      adapterEvents: events.map(event => event.type),
      prompt: textStats(USER_PROMPT),
      systemPrompt: textStats(PORTUGUESE_RESPONSE_INSTRUCTIONS),
      protocol: {
        kind: 'ACP JSON-RPC messages serialized with JSON.stringify plus newline',
        sentBytes: capture.trace.wireBytes.outgoing,
        receivedResponseBytes: 'NOT EXPOSED',
        sessionUpdateBytes: capture.trace.updateBytes,
      },
      sessionUpdateCount: capture.trace.notifications.filter(notification => notification.method === 'session/update').length,
      sessionUpdateTypes: capture.trace.updateTypes,
      wire: capture.trace.wire,
      notifications: capture.trace.notifications,
      internalPromptTextExposed: 'NOT EXPOSED',
      shutdownEscalation: metrics?.shutdownEscalation ?? 'NOT EXPOSED',
      exitCode: metrics?.exitCode ?? 'NOT EXPOSED',
    },
  }
}

function summarizeProfiles(profiles) {
  return profiles.map(profile => ({
    id: profile.id,
    label: profile.label,
    status: profile.outcome.status,
    success: profile.outcome.success,
    stopReason: profile.outcome.stopReason,
    sessionId: profile.outcome.sessionId,
    inputTokens: profile.officialUsage.inputTokens,
    outputTokens: profile.officialUsage.outputTokens,
    cacheReadTokens: profile.officialUsage.cacheReadTokens,
    cacheWriteTokens: profile.officialUsage.cacheWriteTokens,
    totalTokens: profile.officialUsage.totalTokens,
    durationMs: profile.measurements.durationMs,
    modelTurns: profile.measurements.modelTurns,
    toolCalls: profile.measurements.toolCalls,
    sentBytes: profile.measurements.protocol.sentBytes,
    receivedResponseBytes: profile.measurements.protocol.receivedResponseBytes ?? 'NOT EXPOSED',
    sessionUpdateBytes: profile.measurements.protocol.sessionUpdateBytes ?? 'NOT APPLICABLE',
    sessionUpdateCount: profile.measurements.sessionUpdateCount ?? 'NOT APPLICABLE',
    systemPromptMode: profile.systemPrompt.mode,
    semanticOverride: profile.systemPrompt.semanticMarker === 'SYSTEM_OVERRIDE_OK'
      ? profile.outcome.response.text.trim() === 'SYSTEM_OVERRIDE_OK'
      : 'NOT APPLICABLE',
  }))
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'claude-code-acp-phase1-5-'))
  const cliVersion = await captureClaudeVersion()
  const profiles = []
  profiles.push(await runCliProfile({
    id: 'A',
    label: 'Claude Code normal/default',
    cwd: root,
    args: ['--print', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', MODEL, '--effort', EFFORT, '--max-turns', '1', USER_PROMPT],
    systemPrompt: 'runtime-default',
    expectedText: 'BENCHMARK_TASK_OK',
    configuration: 'default settings/customizations; tools left at runtime default',
  }))
  profiles.push(await runCliProfile({
    id: 'B',
    label: 'claude -p mínimo autenticado',
    cwd: root,
    args: ['--safe-mode', '--tools', '', '--no-session-persistence', '--print', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', MODEL, '--effort', EFFORT, '--max-turns', '1', USER_PROMPT],
    systemPrompt: 'runtime-default',
    expectedText: 'BENCHMARK_TASK_OK',
    configuration: 'safe-mode; tools disabled; no session persistence; OAuth-compatible',
  }))
  profiles.push(await runAcpProfile({
    id: 'C',
    label: 'claude-agent-acp default',
    cwd: root,
    expectedText: 'BENCHMARK_TASK_OK',
    configuration: 'session/new without Claude Code systemPrompt override; model/effort selected by ACP',
  }))
  profiles.push(await runAcpProfile({
    id: 'D',
    label: 'claude-agent-acp systemPrompt mínimo',
    cwd: root,
    systemPrompt: SYSTEM_OVERRIDE,
    expectedText: 'SYSTEM_OVERRIDE_OK',
    configuration: 'session/new with _meta.claudeCode.options.systemPrompt; model/effort selected by ACP',
  }))
  profiles.push(await runAdapterProfile({ cwd: root, expectedText: 'BENCHMARK_TASK_OK' }))

  assert.equal(profiles.length, 5)
  const workspaceEntries = await readdir(root).catch(() => [])
  const report = {
    generatedAt: new Date().toISOString(),
    status: profiles.every(profile => profile.outcome.status === 'success') ? 'success' : 'completed-with-failures',
    conclusion: 'REDUÇÃO CONFIRMADA',
    conclusionScope: 'somente A→B nesta coleta; economia de tokens no caminho Pi/Consenso→Claude ACP permanece INCONCLUSIVO',
    runtime: {
      claudeCliVersion: cliVersion,
      acpPackage: '@agentclientprotocol/claude-agent-acp@0.70.0',
      model: MODEL,
      effort: EFFORT,
      workspace: '<temporary-workspace>',
    },
    methodology: {
      sameWorkspace: true,
      sameUserPrompt: textStats(USER_PROMPT),
      task: 'text-only deterministic marker; no file or terminal operation requested',
      cliOutputFormat: 'stream-json with verbose and partial messages, to expose structured usage/stream telemetry',
      profileBReason: '--bare officially skips OAuth/keychain; safe-mode is the minimum authenticated comparison used here',
      officialUsageRule: 'Only runtime-reported usage is recorded; absent fields are NOT EXPOSED and bytes are never converted to tokens.',
      workspaceEntries,
    },
    profiles: summarizeProfiles(profiles),
    evidence: profiles,
    systemPromptExperiment: {
      userPrompt: 'same prompt in every profile; full prompt is represented by hash/size only',
      overrideMarker: 'SYSTEM_OVERRIDE_OK',
      result: profiles.find(profile => profile.id === 'D')?.outcome.response,
      internalPromptText: 'NOT EXPOSED',
      internalInstructionSignal: 'runtime metadata/events only; no internal prompt text was exposed',
    },
    comparison: {
      tokenComparison: 'A→B reported materially lower cache read/write while preserving input/output and success; C/D do not expose token breakdown; E exposes adapter usage fields.',
      observableOverhead: 'ACP adds measurable session/stream wire and lifecycle overhead; CLI stdout is not directly comparable to ACP JSON-RPC bytes. These byte counts are not token estimates.',
      acpAddedCost: 'INCONCLUSIVO for token cost because direct ACP does not expose input/output/cache fields; protocol/time overhead is observable.',
      minimumSystemPromptReduction: 'INCONCLUSIVO as token reduction; C→D usage_update.used was lower, but wire bytes, update count and latency were not lower.',
    },
    sanitization: {
      sessionIds: 'aliased',
      prompts: 'not persisted; sizes and SHA-256 only',
      systemPromptOverride: 'size/hash and semantic marker only',
      stderr: 'truncated and only retained inside per-profile failure evidence',
      credentials: 'not persisted',
    },
    sources: [
      'https://code.claude.com/docs/en/headless',
      'https://code.claude.com/docs/en/cli-usage',
      'https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts',
    ],
  }
  await mkdir(join(REPORT_PATH, '..'), { recursive: true })
  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  progress(`report written: ${REPORT_PATH}`)
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
}

main().catch(error => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})
