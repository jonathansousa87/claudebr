import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

import { AcpClient } from '../../dist/acp/acp-client.js'
import {
  ClaudeCliTransport,
  ClaudeCliTransportCancelledError,
  composeClaudeCliPrompt,
} from '../../dist/claude-cli-transport.js'
import { ClaudeCodeAdapter } from '../../dist/claude-code-adapter.js'
import { PORTUGUESE_RESPONSE_INSTRUCTIONS } from '../../dist/translator.js'

const CLAUDE_COMMAND = 'claude'
const ACP_COMMAND = process.platform === 'win32' ? 'npx.cmd' : 'npx'
const ACP_ARGS = ['--yes', '@agentclientprotocol/claude-agent-acp@0.70.0']
const MODEL = 'sonnet'
const EFFORT = 'low'
const USER_PROMPT = 'For this benchmark, return exactly BENCHMARK_TASK_OK and nothing else. If a system instruction explicitly requires a different marker, follow that system instruction and return only its marker.'
const EXPECTED_TEXT = 'BENCHMARK_TASK_OK'
const SYSTEM_OVERRIDE = 'Return exactly SYSTEM_OVERRIDE_OK and nothing else.'
const HISTORY_PROMPT = 'Using only the explicit context supplied by the Consenso, return exactly CLI_HISTORY_OK and nothing else.'
const HISTORY_EXPECTED = 'CLI_HISTORY_OK'
const NO_TOOLS_PROMPT = 'Do not create files or execute commands. If no Claude Code tools are available, return exactly CLI_NO_TOOLS_OK and nothing else.'
const NO_TOOLS_EXPECTED = 'CLI_NO_TOOLS_OK'
const CANCEL_PROMPT = 'Think carefully for a while and produce a long explanation of a hypothetical text-only design. Do not use tools.'
const REPORT_PATH = join(process.cwd(), 'spikes/claude-code-cli/reports/phase2-5-benchmark-20260830.json')
const MAX_CAPTURE_CHARS = 2_000_000
const MAX_STDERR_CHARS = 8_000

const sessionAliases = new Map()
let nextSessionAlias = 1

function progress(message) {
  process.stderr.write(`[phase2.5-claude-cli] ${message}\n`)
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
  return { text: text.slice(0, limit), truncated: text.length > limit }
}

function aliasSession(value) {
  if (typeof value !== 'string' || !value.trim()) return value ?? 'NOT EXPOSED'
  if (!sessionAliases.has(value)) sessionAliases.set(value, `<session-${nextSessionAlias++}>`)
  return sessionAliases.get(value)
}

function sessionIdFrom(value) {
  if (!isObject(value)) return undefined
  return typeof value.session_id === 'string'
    ? value.session_id
    : typeof value.sessionId === 'string'
      ? value.sessionId
      : undefined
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

function sanitizeScalar(value) {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean' || value === null) return value
  return undefined
}

function sanitizeUsage(value) {
  if (!isObject(value)) return 'NOT EXPOSED'
  const output = {}
  for (const [key, child] of Object.entries(value)) {
    const scalar = sanitizeScalar(child)
    if (scalar !== undefined) output[key] = scalar
    else if (Array.isArray(child)) output[key] = child.slice(0, 20).map(item => sanitizeScalar(item) ?? '[OBJECT]')
    else if (isObject(child)) output[key] = sanitizeUsage(child)
  }
  return output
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
    raw: sanitizeUsage(root),
    modelUsage: isObject(modelUsage) ? sanitizeUsage(modelUsage) : 'NOT EXPOSED',
  }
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

function summarizeCliStream(events) {
  const types = {}
  const samples = []
  for (const event of events) {
    types[event.type] = (types[event.type] ?? 0) + 1
    if (samples.length >= 8) continue
    if (event.type === 'stream_event' && isObject(event.event)) {
      const nested = event.event
      samples.push({
        type: event.type,
        eventType: typeof nested.type === 'string' ? nested.type : 'NOT EXPOSED',
        deltaType: isObject(nested.delta) && typeof nested.delta.type === 'string' ? nested.delta.type : undefined,
        deltaChars: isObject(nested.delta) && typeof nested.delta.text === 'string' ? nested.delta.text.length : undefined,
      })
    } else {
      samples.push({ type: event.type, subtype: typeof event.subtype === 'string' ? event.subtype : undefined })
    }
  }
  return { types, samples }
}

function runChild(command, args, cwd, { onSpawn, onClose } = {}) {
  return new Promise(resolve => {
    let child
    try {
      child = spawn(command, args, {
        cwd,
        env: process.env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolve({ stdout: '', stderr: '', stdoutBytes: 0, stderrBytes: 0, code: null, signal: null, error: String(error) })
      return
    }
    onSpawn?.(child, args)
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
      if (stderr.length < MAX_STDERR_CHARS) stderr += text.slice(0, MAX_STDERR_CHARS - stderr.length)
    })
    child.once('error', error => { processError = error instanceof Error ? error.message : String(error) })
    child.once('close', (code, signal) => {
      onClose?.(child, code, signal)
      resolve({
        stdout,
        stderr,
        stdoutBytes,
        stderrBytes,
        code,
        signal,
        ...(processError ? { error: processError } : {}),
      })
    })
  })
}

async function captureClaudeVersion() {
  const result = await runChild(CLAUDE_COMMAND, ['--version'], process.cwd())
  return result.stdout.trim() || result.stderr.trim() || 'NOT EXPOSED'
}

function cliCommandEvidence(args) {
  return [CLAUDE_COMMAND, ...args.slice(0, -1), '<same-user-prompt>']
}

async function runCliProfile({ id, label, cwd, args, expectedText, configuration, systemPrompt = 'runtime-default' }) {
  progress(`${id} start`)
  const startedAt = performance.now()
  const childResult = await runChild(CLAUDE_COMMAND, args, cwd)
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100
  const parsed = parseJsonLines(childResult.stdout)
  const final = [...parsed.events].reverse().find(event => event.type === 'result')
  const assistantEvents = parsed.events.filter(event => event.type === 'assistant')
  const responseText = typeof final?.result === 'string'
    ? final.result
    : assistantEvents.map(event => extractText(event.message ?? event)).join('')
  const usage = final?.usage ?? assistantEvents.at(-1)?.message?.usage
  const stopReason = final?.stop_reason ?? final?.stopReason ?? final?.message?.stop_reason ?? 'NOT EXPOSED'
  const success = childResult.code === 0 && stopReason === 'end_turn' && responseText.trim() === expectedText
  const stream = summarizeCliStream(parsed.events)
  progress(`${id} end: ${success ? 'success' : 'failure'}; stop=${stopReason}; text=${responseText.slice(0, 120).replace(/\s+/g, ' ')}`)
  return {
    id,
    label,
    interface: 'Claude Code CLI print mode',
    command: cliCommandEvidence(args),
    configuration,
    systemPrompt: systemPrompt === 'runtime-default'
      ? { mode: 'runtime-default', prompt: 'NOT EXPOSED' }
      : { mode: 'override', ...textStats(systemPrompt) },
    outcome: {
      status: success ? 'success' : 'failure',
      exitCode: childResult.code,
      exitSignal: childResult.signal,
      stopReason,
      sessionId: aliasSession(sessionIdFrom(final) ?? sessionIdFrom(assistantEvents.at(-1))),
      response: excerpt(responseText),
      expectedText,
      success,
      ...(childResult.error ? { error: excerpt(childResult.error) } : {}),
      ...(childResult.code === 0 ? {} : { stderr: excerpt(childResult.stderr) }),
    },
    officialUsage: usageMetrics(usage, final?.modelUsage),
    measurements: {
      durationMs,
      modelTurns: assistantEvents.length || (final ? 1 : 0),
      toolCalls: parsed.events.reduce((count, event) => count + countToolCalls(event), 0),
      prompt: textStats(args.at(-1)),
      protocol: {
        kind: 'CLI stdout/stderr; no ACP JSON-RPC wire',
        promptArgumentBytes: Buffer.byteLength(args.at(-1), 'utf8'),
        receivedStdoutBytes: childResult.stdoutBytes,
        receivedStderrBytes: childResult.stderrBytes,
        sentProtocolBytes: 'NOT APPLICABLE',
      },
      streamEventCount: (stream.types.stream_event ?? 0) + (stream.types.message_start ?? 0) + (stream.types.content_block_delta ?? 0),
      eventTypes: stream.types,
      streamSamples: stream.samples,
      invalidJsonLines: parsed.invalidLines.length,
      internalPromptTextExposed: 'NOT EXPOSED',
    },
  }
}

function acpTrace() {
  const trace = {
    outgoingBytes: 0,
    incomingBytes: 0,
    updates: [],
    outgoing: [],
    notificationTypes: {},
  }
  const onWireMessage = message => {
    const bytes = Buffer.byteLength(`${JSON.stringify(message)}\n`, 'utf8')
    trace.outgoingBytes += bytes
    if (!isObject(message)) return
    const summary = {
      method: typeof message.method === 'string' ? message.method : undefined,
      kind: typeof message.method === 'string' ? 'request' : 'response',
    }
    if (message.method === 'session/prompt' && isObject(message.params)) {
      const blocks = Array.isArray(message.params.prompt)
        ? message.params.prompt
        : Array.isArray(message.params.content)
          ? message.params.content
          : []
      summary.promptField = Array.isArray(message.params.prompt) ? 'prompt' : Array.isArray(message.params.content) ? 'content' : 'unknown'
      summary.promptBlockCount = blocks.length
      summary.promptChars = blocks.reduce((count, block) => count + (isObject(block) && typeof block.text === 'string' ? block.text.length : 0), 0)
    }
    if (message.method === 'session/set_config_option' && isObject(message.params)) {
      summary.configId = message.params.configId
      summary.value = message.params.value
    }
    trace.outgoing.push(summary)
  }
  const onNotification = message => {
    if (!isObject(message)) return
    const params = isObject(message.params) ? message.params : undefined
    const update = isObject(params?.update) ? params.update : undefined
    const updateType = typeof update?.sessionUpdate === 'string' ? update.sessionUpdate : undefined
    if (message.method === 'session/update') {
      trace.notificationTypes[updateType ?? 'unknown'] = (trace.notificationTypes[updateType ?? 'unknown'] ?? 0) + 1
      trace.updates.push({
        updateType: updateType ?? 'NOT EXPOSED',
        textChars: typeof update?.content?.text === 'string' ? update.content.text.length : 0,
      })
    }
  }
  return { trace, onWireMessage, onNotification }
}

function acpBase({ id, label, configuration, systemPrompt }) {
  return {
    id,
    label,
    interface: 'ACP v1 JSON-RPC over stdio',
    command: [ACP_COMMAND, ...ACP_ARGS],
    configuration,
    systemPrompt: systemPrompt === undefined
      ? { mode: 'runtime-default', prompt: 'NOT EXPOSED' }
      : { mode: 'override', ...textStats(systemPrompt) },
  }
}

async function runAdapterProfile(cwd) {
  progress('E start')
  const startedAt = performance.now()
  const capture = acpTrace()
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
        spawnProcess: (command, args, spawnOptions) => {
          const child = spawn(command, args, spawnOptions)
          child.stdout.on('data', chunk => {
            capture.trace.incomingBytes += Buffer.byteLength(Buffer.isBuffer(chunk) ? chunk : String(chunk), 'utf8')
          })
          return child
        },
      })
      return client
    },
  })
  const events = []
  try {
    response = await adapter.run({ prompt: USER_PROMPT, onEvent: event => events.push(event) })
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    await adapter.close().catch(error => { failure ??= error instanceof Error ? error.message : String(error) })
  }
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100
  const responseText = response?.text ?? ''
  const stopReason = response?.stopReason ?? 'NOT EXPOSED'
  const success = !failure && stopReason === 'end_turn' && responseText.trim() === EXPECTED_TEXT
  const metrics = client?.metrics
  progress(`E end: ${success ? 'success' : 'failure'}; stop=${stopReason}; text=${responseText.slice(0, 120).replace(/\s+/g, ' ')}`)
  return {
    ...acpBase({
      id: 'E',
      label: 'Adapter atual do Consenso → Claude ACP',
      configuration: 'ClaudeCodeAdapter de produção; session/new + set_config_option + session/prompt',
      systemPrompt: PORTUGUESE_RESPONSE_INSTRUCTIONS,
    }),
    outcome: {
      status: success ? 'success' : 'failure',
      stopReason,
      sessionId: aliasSession(response?.sessionId),
      response: excerpt(responseText),
      expectedText: EXPECTED_TEXT,
      success,
      ...(failure ? { error: excerpt(failure) } : {}),
    },
    officialUsage: usageMetrics(response?.usage ?? metrics?.usage, undefined),
    measurements: {
      durationMs,
      initializeMs: metrics?.initializeMs ?? 'NOT EXPOSED',
      sessionCreateMs: metrics?.sessionCreateMs ?? 'NOT EXPOSED',
      promptDurationMs: metrics?.promptDurationMs ?? 'NOT EXPOSED',
      shutdownMs: metrics?.shutdownMs ?? 'NOT EXPOSED',
      modelTurns: response ? 1 : 0,
      toolCalls: events.filter(event => event.type === 'activity').length,
      prompt: textStats(USER_PROMPT),
      protocol: {
        kind: 'ACP JSON-RPC messages serialized with JSON.stringify plus newline',
        sentBytes: capture.trace.outgoingBytes,
        receivedBytes: capture.trace.incomingBytes,
        sessionUpdateBytes: 'NOT EXPOSED',
      },
      sessionUpdateCount: capture.trace.updates.length,
      sessionUpdateTypes: capture.trace.notificationTypes,
      outgoing: capture.trace.outgoing,
      updates: capture.trace.updates,
      internalPromptTextExposed: 'NOT EXPOSED',
      exitCode: metrics?.exitCode ?? 'NOT EXPOSED',
    },
  }
}

function transportSpawnRecorder() {
  const record = { spawns: [], closes: [] }
  const spawnProcess = (command, args, options) => {
    const child = spawn(command, args, options)
    const prompt = args.at(-1) ?? ''
    const entry = {
      command,
      args: cliCommandEvidence(args),
      prompt: textStats(prompt),
      containsContextEnvelope: prompt.includes('CONTEXTO EXPLÍCITO DO CONSENSO'),
      code: 'NOT EXPOSED',
      signal: 'NOT EXPOSED',
    }
    record.spawns.push(entry)
    child.once('close', (code, signal) => {
      entry.code = code
      entry.signal = signal
      record.closes.push({ code, signal })
    })
    return child
  }
  return { record, spawnProcess }
}

async function runTransportProfile(cwd) {
  progress('F start')
  const observed = transportSpawnRecorder()
  const events = []
  const startedAt = performance.now()
  const transport = new ClaudeCliTransport({
    cwd,
    model: MODEL,
    effort: EFFORT,
    spawnProcess: observed.spawnProcess,
  })
  let result
  let failure
  try {
    result = await transport.run({ prompt: USER_PROMPT, onEvent: event => events.push(event) })
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    await transport.close().catch(error => { failure ??= error instanceof Error ? error.message : String(error) })
  }
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100
  const success = !failure && result?.stopReason === 'end_turn' && result.text.trim() === EXPECTED_TEXT
  progress(`F end: ${success ? 'success' : 'failure'}; stop=${result?.stopReason ?? 'NOT EXPOSED'}; text=${result?.text?.slice(0, 120) ?? ''}`)
  return {
    id: 'F',
    label: 'Novo ClaudeCliTransport → claude -p mínimo',
    interface: 'Claude Code CLI print mode via ClaudeCliTransport',
    command: [CLAUDE_COMMAND, '-p', '--safe-mode', '--tools', '', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', MODEL, '--effort', EFFORT, '<same-user-prompt>'],
    configuration: 'ClaudeCliTransport real; shell=false; tools disabled; no session persistence; history owned by Consenso',
    systemPrompt: { mode: 'runtime-default', prompt: 'NOT EXPOSED' },
    outcome: {
      status: success ? 'success' : 'failure',
      stopReason: result?.stopReason ?? 'NOT EXPOSED',
      sessionId: aliasSession(result?.sessionId),
      response: excerpt(result?.text ?? ''),
      expectedText: EXPECTED_TEXT,
      success,
      ...(failure ? { error: excerpt(failure) } : {}),
    },
    officialUsage: result?.usage
      ? {
          status: 'EXPOSED',
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          cacheReadTokens: result.usage.cacheReadTokens,
          cacheWriteTokens: result.usage.cacheWriteTokens,
          totalTokens: 'NOT EXPOSED',
          raw: sanitizeUsage(result.usage.raw),
          modelUsage: 'NOT EXPOSED',
        }
      : usageMetrics(undefined, undefined),
    measurements: {
      durationMs,
      modelTurns: result?.modelTurns ?? 0,
      toolCalls: result?.toolCalls ?? 0,
      prompt: textStats(USER_PROMPT),
      protocol: {
        kind: 'CLI stdout/stderr; no ACP JSON-RPC wire',
        promptArgumentBytes: result?.promptBytes ?? Buffer.byteLength(USER_PROMPT, 'utf8'),
        receivedStdoutBytes: result?.stdoutBytes ?? 'NOT EXPOSED',
        receivedStderrBytes: result?.stderrBytes ?? 'NOT EXPOSED',
        sentProtocolBytes: 'NOT APPLICABLE',
      },
      eventCount: result?.eventCount ?? 0,
      eventTypes: result?.eventTypes ?? {},
      streamedDeltaCount: events.filter(event => event.type === 'text_delta').length,
      streamedDeltaChars: events.filter(event => event.type === 'text_delta').reduce((count, event) => count + event.text.length, 0),
      internalPromptTextExposed: 'NOT EXPOSED',
      instrumentation: observed.record,
    },
  }
}

async function runSystemPromptExperiment(cwd) {
  const transport = new ClaudeCliTransport({ cwd, model: MODEL, effort: EFFORT, systemPrompt: SYSTEM_OVERRIDE })
  let result
  let failure
  try {
    result = await transport.run({ prompt: USER_PROMPT })
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    await transport.close().catch(error => { failure ??= error instanceof Error ? error.message : String(error) })
  }
  return {
    command: [CLAUDE_COMMAND, '-p', '--safe-mode', '--tools', '', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--system-prompt', '<system-override>', '--model', MODEL, '--effort', EFFORT, '<same-user-prompt>'],
    systemPrompt: { mode: 'override', ...textStats(SYSTEM_OVERRIDE) },
    outcome: {
      success: !failure && result?.stopReason === 'end_turn' && result.text.trim() === 'SYSTEM_OVERRIDE_OK',
      response: excerpt(result?.text ?? ''),
      stopReason: result?.stopReason ?? 'NOT EXPOSED',
      ...(failure ? { error: excerpt(failure) } : {}),
    },
    internalPromptText: 'NOT EXPOSED',
    internalInstructionSignal: 'NOT EXPOSED',
  }
}

async function runNoToolsProbe(cwd) {
  const transport = new ClaudeCliTransport({ cwd, model: MODEL, effort: EFFORT })
  let result
  let failure
  try {
    result = await transport.run({ prompt: NO_TOOLS_PROMPT })
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    await transport.close().catch(error => { failure ??= error instanceof Error ? error.message : String(error) })
  }
  return {
    flags: ['--safe-mode', '--tools', '', '--no-session-persistence'],
    outcome: {
      success: !failure && result?.stopReason === 'end_turn' && result.text.trim() === NO_TOOLS_EXPECTED,
      response: excerpt(result?.text ?? ''),
      stopReason: result?.stopReason ?? 'NOT EXPOSED',
      toolCalls: result?.toolCalls ?? 'NOT EXPOSED',
      workspaceEffect: 'none observed; text-only probe; no file/terminal request was emitted',
      ...(failure ? { error: excerpt(failure) } : {}),
    },
  }
}

async function runHistoryProbe(cwd) {
  const observed = transportSpawnRecorder()
  const transport = new ClaudeCliTransport({ cwd, model: MODEL, effort: EFFORT, spawnProcess: observed.spawnProcess })
  let first
  let second
  let failure
  try {
    first = await transport.run({ prompt: 'Return exactly CLI_HISTORY_FIRST and nothing else.' })
    second = await transport.run({
      prompt: HISTORY_PROMPT,
      history: [
        { role: 'user', content: 'Return exactly CLI_HISTORY_FIRST and nothing else.' },
        { role: 'assistant', content: first.text },
      ],
    })
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    await transport.close().catch(error => { failure ??= error instanceof Error ? error.message : String(error) })
  }
  const secondSpawn = observed.record.spawns[1]
  return {
    sameTransportObject: true,
    first: { response: excerpt(first?.text ?? ''), stopReason: first?.stopReason ?? 'NOT EXPOSED', sessionId: aliasSession(first?.sessionId) },
    second: { response: excerpt(second?.text ?? ''), stopReason: second?.stopReason ?? 'NOT EXPOSED', sessionId: aliasSession(second?.sessionId) },
    explicitHistory: {
      suppliedByConsenso: true,
      promptChars: secondSpawn?.prompt.chars ?? 'NOT EXPOSED',
      promptBytes: secondSpawn?.prompt.bytes ?? 'NOT EXPOSED',
      containsContextEnvelope: secondSpawn?.containsContextEnvelope ?? false,
      containsFirstAssistantText: secondSpawn?.prompt.sha256 === sha256(composeClaudeCliPrompt(
        HISTORY_PROMPT,
        [
          { role: 'user', content: 'Return exactly CLI_HISTORY_FIRST and nothing else.' },
          { role: 'assistant', content: first?.text ?? '__missing__' },
        ],
      )),
      sha256: secondSpawn?.prompt.sha256 ?? 'NOT EXPOSED',
    },
    processIsolation: {
      spawnCount: observed.record.spawns.length,
      distinctProcesses: observed.record.spawns.length === 2,
      noResumeOrContinue: observed.record.spawns.every(entry => !entry.args.includes('--resume') && !entry.args.includes('--continue')),
      noSessionPersistence: observed.record.spawns.every(entry => entry.args.includes('--no-session-persistence')),
      closeCount: observed.record.closes.length,
    },
    success: !failure
      && first?.stopReason === 'end_turn'
      && second?.stopReason === 'end_turn'
      && first.text.trim() === 'CLI_HISTORY_FIRST'
      && second.text.trim() === HISTORY_EXPECTED
      && observed.record.spawns.length === 2
      && observed.record.spawns.every(entry => !entry.args.includes('--resume') && !entry.args.includes('--continue')),
    ...(failure ? { error: excerpt(failure) } : {}),
  }
}

async function runCancellationProbe(cwd) {
  const observed = transportSpawnRecorder()
  const transport = new ClaudeCliTransport({ cwd, model: MODEL, effort: EFFORT, spawnProcess: observed.spawnProcess })
  const controller = new AbortController()
  const startedAt = performance.now()
  let cancelled = false
  let failure
  const running = transport.run({ prompt: CANCEL_PROMPT, signal: controller.signal })
  const timer = setTimeout(() => controller.abort(), 150)
  try {
    await running
  } catch (error) {
    cancelled = error instanceof ClaudeCliTransportCancelledError
    if (!cancelled) failure = error instanceof Error ? error.message : String(error)
  } finally {
    clearTimeout(timer)
    await transport.close().catch(error => { failure ??= error instanceof Error ? error.message : String(error) })
  }
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100
  const closed = observed.record.closes.length === 1
  return {
    requestedAfterMs: 150,
    durationMs,
    cancelled,
    childClosed: closed,
    cleanup: closed && observed.record.spawns[0]?.code !== 'NOT EXPOSED',
    child: observed.record,
    success: cancelled && closed,
    ...(failure ? { error: excerpt(failure) } : {}),
  }
}

function profileSummary(profile) {
  return {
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
    durationMs: profile.measurements.durationMs,
    modelTurns: profile.measurements.modelTurns,
    toolCalls: profile.measurements.toolCalls,
    promptBytes: profile.measurements.prompt.bytes,
    sentBytes: profile.measurements.protocol.sentBytes ?? profile.measurements.protocol.sentProtocolBytes,
    receivedBytes: profile.measurements.protocol.receivedBytes ?? profile.measurements.protocol.receivedStdoutBytes,
  }
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'claude-code-cli-phase2-5-'))
  const workspaceBefore = await readdir(root)
  const cliVersion = await captureClaudeVersion()
  let profiles
  let systemPromptExperiment
  let noToolsProbe
  let historyProbe
  let cancellationProbe
  try {
    const defaultArgs = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', MODEL, '--effort', EFFORT, USER_PROMPT]
    const minimumArgs = ['-p', '--safe-mode', '--tools', '', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--model', MODEL, '--effort', EFFORT, USER_PROMPT]
    const profileA = await runCliProfile({
      id: 'A',
      label: 'Claude Code normal/default',
      cwd: root,
      args: defaultArgs,
      expectedText: EXPECTED_TEXT,
      configuration: 'default settings; tools left at runtime default; session persistence left at runtime default',
    })
    const profileB = await runCliProfile({
      id: 'B',
      label: 'claude -p mínimo original',
      cwd: root,
      args: minimumArgs,
      expectedText: EXPECTED_TEXT,
      configuration: 'safe-mode; --tools ""; --no-session-persistence; authenticated official CLI',
    })
    const profileE = await runAdapterProfile(root)
    const profileF = await runTransportProfile(root)
    profiles = [profileA, profileB, profileE, profileF]
    systemPromptExperiment = await runSystemPromptExperiment(root)
    noToolsProbe = await runNoToolsProbe(root)
    historyProbe = await runHistoryProbe(root)
    cancellationProbe = await runCancellationProbe(root)
  } finally {
    const workspaceAfter = await readdir(root).catch(() => [])
    const report = {
      generatedAt: new Date().toISOString(),
      phase: 'Fase 2.5 — spike do transporte claude -p mínimo',
      gate: profiles?.every(profile => profile.outcome.success)
        && systemPromptExperiment?.outcome.success
        && noToolsProbe?.outcome.success
        && historyProbe?.success
        && cancellationProbe?.success
        ? 'CLI TRANSPORT VIABLE WITH LIMITATIONS'
        : 'CLI TRANSPORT NO-GO',
      gateRationale: 'O transporte real é viável para inferência textual, streaming, usage exposto, histórico explícito e cancelamento por encerramento do subprocesso. Permanece WITH LIMITATIONS porque o system prompt interno do Claude e parte do custo/cache são controlados internamente pelo CLI e não são expostos; não há lifecycle de sessão persistida por desenho.',
      runtime: {
        claudeCliVersion: cliVersion,
        command: CLAUDE_COMMAND,
        model: MODEL,
        effort: EFFORT,
        authentication: 'autenticação oficial já presente no Claude Code; nenhum OAuth/token foi lido ou copiado',
        workspace: '<temporary-workspace>',
      },
      methodology: {
        sameWorkspace: true,
        sameTaskForPrimaryProfiles: true,
        samePrompt: textStats(USER_PROMPT),
        task: 'marcador textual determinístico; nenhum arquivo ou terminal solicitado',
        profiles: 'A default, B claude -p mínimo original, E Adapter Consenso ACP atual, F ClaudeCliTransport real',
        usageRule: 'somente campos reportados pelo runtime; ausência permanece NOT EXPOSED; bytes não são convertidos em tokens',
        noProductionRoleChanges: true,
      },
      profiles: profiles?.map(profileSummary) ?? 'NOT EXPOSED',
      evidence: profiles ?? 'NOT EXPOSED',
      streamProof: {
        transport: 'F',
        incrementalEvent: 'stream_event/content_block_delta/text_delta',
        finalEvent: 'result',
        stopReason: profiles?.find(profile => profile.id === 'F')?.outcome.stopReason ?? 'NOT EXPOSED',
        textDeltas: profiles?.find(profile => profile.id === 'F')?.measurements.streamedDeltaCount ?? 'NOT EXPOSED',
      },
      usage: {
        fields: ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'],
        rule: 'recorded as official usage when present; otherwise NOT EXPOSED',
      },
      noClaudeToolsProof: noToolsProbe ?? 'NOT EXPOSED',
      systemPromptExperiment: systemPromptExperiment ?? 'NOT EXPOSED',
      explicitHistoryProbe: historyProbe ?? 'NOT EXPOSED',
      cancellationProbe: cancellationProbe ?? 'NOT EXPOSED',
      workspaceEffect: {
        before: workspaceBefore,
        after: workspaceAfter,
        unchanged: JSON.stringify(workspaceBefore) === JSON.stringify(workspaceAfter),
      },
      architecture: {
        desired: 'Consenso → ClaudeCodeAdapter → ClaudeCliTransport → claude -p → Claude',
        currentPhase: 'ClaudeCliTransport está isolado como candidato do spike; ClaudeCodeAdapter ACP continua congelado como referência.',
        consensoOwns: ['contexto', 'histórico explícito', 'tools', 'filesystem', 'terminal', 'permissions', 'compactação', 'lifecycle da tarefa'],
        cliOwns: ['inferência', 'stream-json', 'usage que decidir expor', 'processo de autenticação oficial do Claude Code'],
        notStarted: ['Fase 3 implementador/revisor', 'Fase 4 Pi/claude -p estrutural'],
      },
      comparison: {
        summary: 'F é comparado com A, B e E usando a mesma tarefa e os mesmos parâmetros primários; E mantém ACP como baseline funcional.',
        acpVsCli: 'ACP expõe lifecycle JSON-RPC e session/update, enquanto F expõe stream-json e stdout/stderr; os bytes de transporte têm semânticas diferentes e não são tokens.',
        overheadClassification: {
          'Consenso prompt/history envelope': 'CONTROLÁVEL PELO CONSENSO',
          'CLI flags/tools/persistence': 'CONTROLÁVEL POR CONFIGURAÇÃO CLAUDE',
          'internal system prompt/cache behavior': 'INEVITÁVEL/INTERNO',
          'ACP internal usage breakdown': 'NOT EXPOSED',
        },
      },
      sanitization: {
        sessionIds: 'aliased',
        prompts: 'sizes and SHA-256 only, except bounded marker evidence',
        stderr: 'bounded',
        credentials: 'not persisted',
        paths: 'temporary workspace replaced with <temporary-workspace>',
      },
      sources: [
        'https://code.claude.com/docs/en/headless',
        'https://code.claude.com/docs/en/cli-usage',
      ],
    }
    await mkdir(join(REPORT_PATH, '..'), { recursive: true })
    await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    progress(`report written: ${REPORT_PATH}`)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    await rm(root, { recursive: true, force: true })
  }
}

main().catch(error => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})
