import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

import {
  ClaudeCliTransport,
  ClaudeCliTransportCancelledError,
  composeClaudeCliPrompt,
} from '../../dist/claude-cli-transport.js'

export const CLAUDE_COMMAND = 'claude'
export const MODEL = 'haiku'
export const EFFORT = 'low'
export const FIRST_PROMPT = 'Remember the exact marker RESUME_SPIKE_TASK_OK for the next turn. Reply only RESUME_FIRST_OK and do not use tools.'
export const SECOND_PROMPT = 'What exact marker did I ask you to remember? Reply only that marker and nothing else.'
export const FIRST_EXPECTED = 'RESUME_FIRST_OK'
export const SECOND_EXPECTED = 'RESUME_SPIKE_TASK_OK'
export const CANCEL_PROMPT = 'Think carefully for a while and produce a long explanation of a hypothetical text-only design. Do not use tools.'
export const REPORT_PATH = join(process.cwd(), 'spikes/claude-code-cli/reports/phase2-5-resume-20260831.json')

const MAX_CAPTURE_CHARS = 2_000_000
const MAX_STDERR_CHARS = 8_000
const sessionAliases = new Map()
let nextSessionAlias = 1

function progress(message) {
  process.stderr.write(`[phase2.5-claude-resume] ${message}\n`)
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
  if (Array.isArray(value)) return value.reduce((sum, child) => sum + countToolCalls(child), 0)
  if (!isObject(value)) return 0
  const own = value.type === 'tool_use' || value.type === 'tool_call' ? 1 : 0
  return own + Object.values(value).reduce((sum, child) => sum + countToolCalls(child), 0)
}

function numeric(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function numericMetric(value, keys) {
  if (!isObject(value)) return 'NOT EXPOSED'
  for (const key of keys) {
    const result = numeric(value[key])
    if (result !== undefined) return result
  }
  return 'NOT EXPOSED'
}

function sanitizeUsage(value) {
  if (!isObject(value)) return 'NOT EXPOSED'
  const output = {}
  for (const [key, child] of Object.entries(value)) {
    const scalar = numeric(child)
    if (scalar !== undefined) output[key] = scalar
    else if (typeof child === 'string' || typeof child === 'boolean' || child === null) output[key] = child
    else if (isObject(child)) output[key] = sanitizeUsage(child)
  }
  return output
}

function officialUsage(value) {
  return {
    inputTokens: numericMetric(value, ['input_tokens', 'inputTokens']),
    outputTokens: numericMetric(value, ['output_tokens', 'outputTokens']),
    cacheReadTokens: numericMetric(value, ['cache_read_input_tokens', 'cacheReadInputTokens', 'cachedReadTokens']),
    cacheWriteTokens: numericMetric(value, ['cache_creation_input_tokens', 'cacheWriteInputTokens', 'cachedWriteTokens']),
    raw: sanitizeUsage(value),
  }
}

function modelUsage(value) {
  if (!isObject(value)) return 'NOT EXPOSED'
  return Object.fromEntries(Object.entries(value).map(([model, data]) => [model, isObject(data)
    ? {
        inputTokens: numericMetric(data, ['inputTokens', 'input_tokens']),
        outputTokens: numericMetric(data, ['outputTokens', 'output_tokens']),
        cacheReadTokens: numericMetric(data, ['cacheReadInputTokens', 'cache_read_input_tokens']),
        cacheWriteTokens: numericMetric(data, ['cacheCreationInputTokens', 'cache_creation_input_tokens']),
        costUSD: numericMetric(data, ['costUSD', 'cost_usd']),
      }
    : 'NOT EXPOSED']))
}

function parseJsonLines(stdout) {
  const events = []
  const invalidLines = []
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const parsed = JSON.parse(line)
      if (isObject(parsed)) events.push(parsed)
      else invalidLines.push(excerpt(line, 200))
    } catch {
      invalidLines.push(excerpt(line, 200))
    }
  }
  return { events, invalidLines }
}

function streamSummary(events) {
  const eventTypes = {}
  const samples = []
  let textDeltaCount = 0
  let textDeltaChars = 0
  for (const event of events) {
    if (typeof event.type === 'string') eventTypes[event.type] = (eventTypes[event.type] ?? 0) + 1
    if (event.type !== 'stream_event' || !isObject(event.event)) continue
    const nested = event.event
    if (nested.type === 'content_block_delta' && isObject(nested.delta)) {
      if (nested.delta.type === 'text_delta' && typeof nested.delta.text === 'string') {
        textDeltaCount += 1
        textDeltaChars += nested.delta.text.length
      }
    }
    if (samples.length < 10) {
      samples.push({
        eventType: typeof nested.type === 'string' ? nested.type : 'NOT EXPOSED',
        deltaType: isObject(nested.delta) && typeof nested.delta.type === 'string' ? nested.delta.type : undefined,
        textDeltaChars: isObject(nested.delta) && typeof nested.delta.text === 'string' ? nested.delta.text.length : undefined,
      })
    }
  }
  return { eventTypes, samples, textDeltaCount, textDeltaChars }
}

function sanitizedInit(event) {
  return {
    type: event.type,
    subtype: event.subtype,
    sessionId: aliasSession(sessionIdFrom(event)),
    cwd: '<temporary-workspace>',
    tools: Array.isArray(event.tools) ? event.tools : 'NOT EXPOSED',
    mcpServers: Array.isArray(event.mcp_servers) ? event.mcp_servers : 'NOT EXPOSED',
    model: typeof event.model === 'string' ? event.model : 'NOT EXPOSED',
    permissionMode: typeof event.permissionMode === 'string' ? event.permissionMode : 'NOT EXPOSED',
    outputStyle: typeof event.output_style === 'string' ? event.output_style : 'NOT EXPOSED',
    claudeCodeVersion: typeof event.claude_code_version === 'string' ? event.claude_code_version : 'NOT EXPOSED',
    apiKeySource: typeof event.apiKeySource === 'string' ? event.apiKeySource : 'NOT EXPOSED',
    skills: Array.isArray(event.skills) ? event.skills : 'NOT EXPOSED',
    plugins: Array.isArray(event.plugins)
      ? event.plugins.map(plugin => isObject(plugin) ? {
          name: plugin.name ?? 'NOT EXPOSED',
          source: plugin.source ?? 'NOT EXPOSED',
          version: plugin.version ?? 'NOT EXPOSED',
        } : 'NOT EXPOSED')
      : 'NOT EXPOSED',
    claudeMd: 'NOT EXPOSED',
    memory: 'NOT EXPOSED',
    settings: 'NOT EXPOSED',
    systemPrompt: 'NOT EXPOSED',
  }
}

function sanitizedRateLimit(event) {
  const info = isObject(event.rate_limit_info) ? event.rate_limit_info : undefined
  const fiveHour = isObject(info?.unifiedWindows) && isObject(info.unifiedWindows.five_hour)
    ? info.unifiedWindows.five_hour
    : undefined
  return {
    status: info?.status ?? 'NOT EXPOSED',
    rateLimitType: info?.rateLimitType ?? 'NOT EXPOSED',
    overageStatus: info?.overageStatus ?? 'NOT EXPOSED',
    isUsingOverage: info?.isUsingOverage ?? 'NOT EXPOSED',
    fiveHour: fiveHour
      ? {
          utilization: numericMetric(fiveHour, ['utilization']),
          resetsAt: numericMetric(fiveHour, ['resetsAt']),
        }
      : 'NOT EXPOSED',
  }
}

function rateLimitSnapshots(events) {
  return events
    .filter(event => event.type === 'rate_limit_event')
    .map(sanitizedRateLimit)
}

function stopReasonFrom(event) {
  return typeof event?.stop_reason === 'string'
    ? event.stop_reason
    : typeof event?.stopReason === 'string'
      ? event.stopReason
      : 'NOT EXPOSED'
}

function commandEvidence(args) {
  return args.map((arg, index) => {
    if (args[index - 1] === '--resume') return aliasSession(arg)
    if (index === args.length - 1) return '<prompt>'
    return arg
  })
}

export function buildPersistentCliArgs({ prompt, model, effort, resumeSessionId }) {
  const args = ['-p']
  if (resumeSessionId) args.push('--resume', resumeSessionId)
  args.push(
    '--safe-mode',
    '--tools',
    '',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model',
    model,
    '--effort',
    effort,
    prompt,
  )
  return args
}

export function resumeCompatibilityEvidence(helpText) {
  const lines = helpText.split(/\r?\n/).map(line => line.trim()).filter(line => /--resume|--no-session-persistence/.test(line))
  const normalizedHelp = helpText.replace(/\s+/g, ' ')
  const resumeMentioned = /--resume/.test(normalizedHelp)
  const noSessionPersistenceBlocksResume = /--no-session-persistence[\s\S]{0,300}cannot be resumed/i.test(normalizedHelp)
  return {
    source: 'claude --help',
    relevantLines: lines,
    resumeMentioned,
    noSessionPersistenceBlocksResume,
    requiresRemovingNoSessionPersistence: resumeMentioned && noSessionPersistenceBlocksResume,
  }
}

function runProcess(args, cwd, { cancelAfterMs } = {}) {
  return new Promise(resolve => {
    const startedAt = performance.now()
    let child
    try {
      child = spawn(CLAUDE_COMMAND, args, {
        cwd,
        env: process.env,
        shell: false,
        windowsHide: true,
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
        durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
        closed: false,
        error: error instanceof Error ? error.message : String(error),
      })
      return
    }
    let stdout = ''
    let stderr = ''
    let stdoutBytes = 0
    let stderrBytes = 0
    let processError
    let cancelRequested = false
    let closeSeen = false
    let cancelTimer
    const append = (current, chunk, limit) => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      return current.length < limit ? current + text.slice(0, limit - current.length) : current
    }
    child.stdout.on('data', chunk => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      stdoutBytes += Buffer.byteLength(text, 'utf8')
      stdout = append(stdout, text, MAX_CAPTURE_CHARS)
    })
    child.stderr.on('data', chunk => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      stderrBytes += Buffer.byteLength(text, 'utf8')
      stderr = append(stderr, text, MAX_STDERR_CHARS)
    })
    child.once('error', error => {
      processError = error instanceof Error ? error.message : String(error)
    })
    if (cancelAfterMs !== undefined) {
      cancelTimer = setTimeout(() => {
        cancelRequested = true
        try { child.kill('SIGTERM') } catch { /* process may already be gone */ }
      }, cancelAfterMs)
    }
    child.once('close', (code, signal) => {
      closeSeen = true
      if (cancelTimer) clearTimeout(cancelTimer)
      resolve({
        stdout,
        stderr,
        stdoutBytes,
        stderrBytes,
        code,
        signal,
        durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
        closed: closeSeen,
        cancelRequested,
        ...(processError ? { error: processError } : {}),
      })
    })
  })
}

function resultEvent(events) {
  return [...events].reverse().find(event => event.type === 'result')
}

function initEvents(events) {
  return events.filter(event => event.type === 'system' && event.subtype === 'init')
}

function observedModel(events, final) {
  const init = initEvents(events)[0]
  if (typeof init?.model === 'string') return init.model
  if (isObject(final?.modelUsage)) return Object.keys(final.modelUsage)[0] ?? 'NOT EXPOSED'
  return 'NOT EXPOSED'
}

function buildObservedTurn({
  raw,
  transportResult,
  args,
  expectedText,
  historyMessages,
  contextSource,
  error,
}) {
  const parsed = parseJsonLines(raw?.stdout ?? '')
  const events = parsed.events
  const final = resultEvent(events)
  const init = initEvents(events)
  const stream = streamSummary(events)
  const responseText = transportResult?.text
    ?? (typeof final?.result === 'string' ? final.result : events.filter(event => event.type === 'assistant').map(event => extractText(event.message ?? event)).join(''))
  const stopReason = transportResult?.stopReason ?? stopReasonFrom(final)
  const sessionId = transportResult?.sessionId ?? sessionIdFrom(final) ?? sessionIdFrom(init[0])
  const usage = transportResult?.usage?.raw ?? final?.usage
  const usageReport = transportResult?.usage
    ? {
        inputTokens: transportResult.usage.inputTokens,
        outputTokens: transportResult.usage.outputTokens,
        cacheReadTokens: transportResult.usage.cacheReadTokens,
        cacheWriteTokens: transportResult.usage.cacheWriteTokens,
        raw: sanitizeUsage(transportResult.usage.raw),
      }
    : officialUsage(usage)
  const success = !error
    && raw?.code === 0
    && stopReason === 'end_turn'
    && responseText.trim() === expectedText
  return {
    sessionId,
    responseText,
    success,
    evidence: {
      command: commandEvidence(args),
      process: {
        spawnedSeparately: true,
        exitCode: raw && 'code' in raw ? raw.code : 'NOT EXPOSED',
        exitSignal: raw && 'signal' in raw ? raw.signal : 'NOT EXPOSED',
        closed: raw && 'closed' in raw ? raw.closed : 'NOT EXPOSED',
        durationMs: raw && 'durationMs' in raw ? raw.durationMs : 'NOT EXPOSED',
      },
      outcome: {
        status: success ? 'success' : 'failure',
        success,
        stopReason,
        sessionId: aliasSession(sessionId),
        model: observedModel(events, final),
        effort: EFFORT,
        response: excerpt(responseText),
        expectedText,
        ...(error ? { error: excerpt(error) } : {}),
        ...(raw?.code === 0 ? {} : { stderr: excerpt(raw?.stderr) }),
      },
      officialUsage: usageReport,
      runtime: {
        init: init.map(sanitizedInit),
        rateLimitEvents: rateLimitSnapshots(events),
        result: final
          ? {
              stopReason,
              sessionId: aliasSession(sessionIdFrom(final)),
              terminalReason: final.terminal_reason ?? 'NOT EXPOSED',
              numTurns: numericMetric(final, ['num_turns', 'numTurns']),
              totalCostUSD: numericMetric(final, ['total_cost_usd', 'totalCostUSD']),
              isError: final.is_error ?? 'NOT EXPOSED',
              permissionDenials: Array.isArray(final.permission_denials) ? final.permission_denials.length : 'NOT EXPOSED',
              modelUsage: modelUsage(final.modelUsage),
            }
          : 'NOT EXPOSED',
        toolsEmpty: init.length > 0 && init.every(event => Array.isArray(event.tools) && event.tools.length === 0),
        mcpServersEmpty: init.length > 0 && init.every(event => Array.isArray(event.mcp_servers) && event.mcp_servers.length === 0),
        claudeMd: 'NOT EXPOSED',
        memory: 'NOT EXPOSED',
        settings: 'NOT EXPOSED',
        systemPrompt: 'NOT EXPOSED',
        permissionInternals: 'NOT EXPOSED',
      },
      measurements: {
        modelTurns: transportResult?.modelTurns ?? numericMetric(final, ['num_turns', 'numTurns']),
        toolCalls: transportResult?.toolCalls ?? events.reduce((sum, event) => sum + countToolCalls(event), 0),
        prompt: textStats(args.at(-1) ?? ''),
        context: {
          source: contextSource,
          historyMessagesSent: historyMessages.length,
          manuallyRetransmitted: historyMessages.length > 0,
          manualHistoryContentBytes: historyMessages.reduce((sum, message) => sum + Buffer.byteLength(message.content, 'utf8'), 0),
          composedPromptBytes: transportResult?.promptBytes ?? Buffer.byteLength(args.at(-1) ?? '', 'utf8'),
        },
        protocol: {
          kind: 'Claude CLI stream-json over stdout/stderr; no ACP JSON-RPC wire',
          promptArgumentBytes: transportResult?.promptBytes ?? Buffer.byteLength(args.at(-1) ?? '', 'utf8'),
          receivedStdoutBytes: transportResult?.stdoutBytes ?? raw?.stdoutBytes ?? 'NOT EXPOSED',
          receivedStderrBytes: transportResult?.stderrBytes ?? raw?.stderrBytes ?? 'NOT EXPOSED',
          sentProtocolBytes: 'NOT APPLICABLE',
        },
        stream: {
          incremental: stream.textDeltaCount > 0,
          textDeltaCount: stream.textDeltaCount,
          textDeltaChars: stream.textDeltaChars,
          eventCount: events.length,
          eventTypes: stream.eventTypes,
          samples: stream.samples,
          invalidJsonLines: parsed.invalidLines.length,
        },
        actions: {
          count: 0,
          executor: 'PlatformActionExecutor não foi invocado; tools Claude desabilitadas e tarefa textual.',
        },
      },
    },
  }
}

function failedProfileTurn({ args, expectedText, historyMessages, contextSource, error }) {
  return buildObservedTurn({
    raw: { code: null, signal: null, closed: false, durationMs: 'NOT EXPOSED', stdout: '', stderr: '' },
    args,
    expectedText,
    historyMessages,
    contextSource,
    error,
  })
}

function createTransportRecorder() {
  const records = []
  const spawnProcess = (command, args, options) => {
    const startedAt = performance.now()
    const child = spawn(command, args, options)
    const record = {
      command,
      args,
      stdout: '',
      stderr: '',
      stdoutBytes: 0,
      stderrBytes: 0,
      code: 'NOT EXPOSED',
      signal: 'NOT EXPOSED',
      closed: false,
      durationMs: 'NOT EXPOSED',
    }
    records.push(record)
    child.stdout.on('data', chunk => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      record.stdoutBytes += Buffer.byteLength(text, 'utf8')
      if (record.stdout.length < MAX_CAPTURE_CHARS) record.stdout += text.slice(0, MAX_CAPTURE_CHARS - record.stdout.length)
    })
    child.stderr.on('data', chunk => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      record.stderrBytes += Buffer.byteLength(text, 'utf8')
      if (record.stderr.length < MAX_STDERR_CHARS) record.stderr += text.slice(0, MAX_STDERR_CHARS - record.stderr.length)
    })
    child.once('close', (code, signal) => {
      record.code = code
      record.signal = signal
      record.closed = true
      record.durationMs = Math.round((performance.now() - startedAt) * 100) / 100
    })
    return child
  }
  return { records, spawnProcess }
}

async function runStatelessProfile(cwd) {
  progress('A stateless start')
  const recorder = createTransportRecorder()
  const transport = new ClaudeCliTransport({
    cwd,
    model: MODEL,
    effort: EFFORT,
    spawnProcess: recorder.spawnProcess,
  })
  const turns = []
  let failure
  let firstResult
  try {
    firstResult = await transport.run({ prompt: FIRST_PROMPT })
    const firstRecord = recorder.records[0]
    turns.push(buildObservedTurn({
      raw: firstRecord,
      transportResult: firstResult,
      args: firstRecord.args,
      expectedText: FIRST_EXPECTED,
      historyMessages: [],
      contextSource: 'novo processo; nenhum histórico manual no primeiro turno',
    }))
    if (turns[0].success) {
      const history = [
        { role: 'user', content: FIRST_PROMPT },
        { role: 'assistant', content: firstResult.text },
      ]
      const secondResult = await transport.run({ prompt: SECOND_PROMPT, history })
      const secondRecord = recorder.records[1]
      turns.push(buildObservedTurn({
        raw: secondRecord,
        transportResult: secondResult,
        args: secondRecord.args,
        expectedText: SECOND_EXPECTED,
        historyMessages: history,
        contextSource: 'Consenso retransmitiu explicitamente o histórico no prompt composto',
      }))
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    await transport.close().catch(error => { failure ??= error instanceof Error ? error.message : String(error) })
  }
  const success = !failure && turns.length === 2 && turns.every(turn => turn.success)
  progress(`A stateless end: ${success ? 'success' : 'failure'}`)
  return {
    id: 'A',
    label: 'ClaudeCliTransport stateless atual',
    configuration: 'produção atual: --safe-mode; --tools ""; --no-session-persistence; novo processo por turno',
    turns: turns.map(turn => turn.evidence),
    outcome: {
      success,
      status: success ? 'success' : 'failure',
      distinctProcesses: recorder.records.length === turns.length,
      sessionIds: turns.map(turn => aliasSession(turn.sessionId)),
      sameSession: turns.length === 2 && turns[0].sessionId === turns[1].sessionId,
      ...(failure ? { error: excerpt(failure) } : {}),
    },
  }
}

async function runPersistentProfile(cwd) {
  progress('B persistent start')
  const firstArgs = buildPersistentCliArgs({ prompt: FIRST_PROMPT, model: MODEL, effort: EFFORT })
  const firstRaw = await runProcess(firstArgs, cwd)
  const first = buildObservedTurn({
    raw: firstRaw,
    args: firstArgs,
    expectedText: FIRST_EXPECTED,
    historyMessages: [],
    contextSource: 'sessão oficial criada pelo Claude CLI; nenhum histórico manual',
  })
  const turns = [first]
  let second
  let cancel
  if (first.success && first.sessionId) {
    const secondArgs = buildPersistentCliArgs({
      prompt: SECOND_PROMPT,
      model: MODEL,
      effort: EFFORT,
      resumeSessionId: first.sessionId,
    })
    const secondRaw = await runProcess(secondArgs, cwd)
    second = buildObservedTurn({
      raw: secondRaw,
      args: secondArgs,
      expectedText: SECOND_EXPECTED,
      historyMessages: [],
      contextSource: 'sessão Claude retomada por --resume; histórico não retransmitido pelo Consenso',
    })
    turns.push(second)
    const cancelArgs = buildPersistentCliArgs({
      prompt: CANCEL_PROMPT,
      model: MODEL,
      effort: EFFORT,
      resumeSessionId: first.sessionId,
    })
    const cancelRaw = await runProcess(cancelArgs, cwd, { cancelAfterMs: 150 })
    cancel = {
      command: commandEvidence(cancelArgs),
      sessionId: aliasSession(first.sessionId),
      requestedAfterMs: 150,
      process: {
        exitCode: cancelRaw.code,
        exitSignal: cancelRaw.signal,
        closed: cancelRaw.closed,
        durationMs: cancelRaw.durationMs,
        cancelRequested: cancelRaw.cancelRequested ?? false,
      },
      resultObserved: Boolean(resultEvent(parseJsonLines(cancelRaw.stdout).events)),
      cleanup: cancelRaw.closed === true && cancelRaw.signal === 'SIGTERM',
      success: cancelRaw.closed === true && cancelRaw.cancelRequested === true && cancelRaw.signal === 'SIGTERM',
    }
  }
  const sameSession = Boolean(first.sessionId && second?.sessionId && first.sessionId === second.sessionId)
  const toolsEmpty = turns.every(turn => turn.evidence.runtime.toolsEmpty)
  const mcpEmpty = turns.every(turn => turn.evidence.runtime.mcpServersEmpty)
  const success = first.success
    && Boolean(second?.success)
    && sameSession
    && toolsEmpty
    && mcpEmpty
    && Boolean(cancel?.success)
  progress(`B persistent end: ${success ? 'success' : 'failure'}; same-session=${sameSession}`)
  return {
    id: 'B',
    label: 'ClaudeCliTransport com --resume',
    configuration: 'spike-only: --safe-mode; --tools ""; sessão persistente oficial; sem --no-session-persistence',
    turns: turns.map(turn => turn.evidence),
    sessionBehavior: {
      firstSessionId: aliasSession(first.sessionId),
      secondSessionId: aliasSession(second?.sessionId),
      sameSession,
      firstAndSecondAreSeparateProcesses: true,
      resumeArgument: aliasSession(first.sessionId),
      noContinue: turns.every(turn => !turn.evidence.command.includes('--continue')),
      noNoSessionPersistence: turns.every(turn => !turn.evidence.command.includes('--no-session-persistence')),
    },
    security: {
      toolsEmpty,
      mcpServersEmpty: mcpEmpty,
      noFilesystemOrTerminalObserved: turns.every(turn => turn.evidence.measurements.actions.count === 0),
      platformActionExecutor: 'não invocado no texto-only probe; nenhuma tool Claude foi disponibilizada',
      claudeMd: 'NOT EXPOSED',
      memory: 'NOT EXPOSED',
      settings: 'NOT EXPOSED',
      systemPrompt: 'NOT EXPOSED',
      permissionInternals: 'NOT EXPOSED',
      observablePermissionMode: turns.map(turn => turn.evidence.runtime.init.map(init => init.permissionMode)),
      modelConsistent: turns.every(turn => turn.evidence.outcome.model === turns[0]?.evidence.outcome.model),
      effortArgConsistent: turns.every(turn => turn.evidence.outcome.effort === EFFORT),
      runtimeEffortField: 'NOT EXPOSED',
    },
    cancellation: cancel ?? 'NOT TESTED',
    outcome: {
      status: success ? 'success' : 'failure',
      success,
      stopReason: second?.evidence.outcome.stopReason ?? 'NOT EXPOSED',
      ...(first.evidence.outcome.error ? { firstError: first.evidence.outcome.error } : {}),
      ...(second?.evidence.outcome.error ? { secondError: second.evidence.outcome.error } : {}),
    },
  }
}

function sumMetric(turns, field) {
  const values = turns.map(turn => turn.officialUsage[field]).filter(value => typeof value === 'number')
  return values.length === turns.length ? values.reduce((sum, value) => sum + value, 0) : 'NOT EXPOSED'
}

function profileComparison(profile) {
  return {
    id: profile.id,
    label: profile.label,
    success: profile.outcome.success,
    stopReasons: profile.turns.map(turn => turn.outcome.stopReason),
    model: profile.turns[0]?.outcome.model ?? 'NOT EXPOSED',
    effort: EFFORT,
    inputTokens: sumMetric(profile.turns, 'inputTokens'),
    outputTokens: sumMetric(profile.turns, 'outputTokens'),
    cacheReadTokens: sumMetric(profile.turns, 'cacheReadTokens'),
    cacheWriteTokens: sumMetric(profile.turns, 'cacheWriteTokens'),
    durationMs: profile.turns.reduce((sum, turn) => sum + (typeof turn.process.durationMs === 'number' ? turn.process.durationMs : 0), 0),
    promptBytes: profile.turns.reduce((sum, turn) => sum + (typeof turn.measurements.prompt.bytes === 'number' ? turn.measurements.prompt.bytes : 0), 0),
    receivedStdoutBytes: profile.turns.reduce((sum, turn) => sum + (typeof turn.measurements.protocol.receivedStdoutBytes === 'number' ? turn.measurements.protocol.receivedStdoutBytes : 0), 0),
    modelTurns: profile.turns.reduce((sum, turn) => sum + (typeof turn.measurements.modelTurns === 'number' ? turn.measurements.modelTurns : 0), 0),
    toolCalls: profile.turns.reduce((sum, turn) => sum + (typeof turn.measurements.toolCalls === 'number' ? turn.measurements.toolCalls : 0), 0),
    manuallyRetransmittedMessages: profile.turns.reduce((sum, turn) => sum + turn.measurements.context.historyMessagesSent, 0),
    manuallyRetransmittedBytes: profile.turns.reduce((sum, turn) => sum + turn.measurements.context.manualHistoryContentBytes, 0),
  }
}

async function captureClaudeVersion(cwd) {
  const result = await runProcess(['--version'], cwd)
  return result.stdout.trim() || result.stderr.trim() || 'NOT EXPOSED'
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'claude-code-cli-phase2-5-resume-'))
  const workspaceBefore = await readdir(root)
  let cliVersion = 'NOT EXPOSED'
  let compatibility = 'NOT EXPOSED'
  let stateless
  let persistent
  try {
    cliVersion = await captureClaudeVersion(root)
    const help = await runProcess(['--help'], root)
    compatibility = resumeCompatibilityEvidence(`${help.stdout}\n${help.stderr}`)
    stateless = await runStatelessProfile(root)
    persistent = await runPersistentProfile(root)
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error)
    persistent ??= { id: 'B', label: 'ClaudeCliTransport com --resume', outcome: { success: false, status: 'failure', error: excerpt(failure) }, turns: [] }
  } finally {
    const workspaceAfter = await readdir(root).catch(() => [])
    const allTurns = [...(stateless?.turns ?? []), ...(persistent?.turns ?? [])]
    const bTurns = persistent?.turns ?? []
    const gateSuccess = stateless?.outcome.success
      && persistent?.outcome.success
      && compatibility?.requiresRemovingNoSessionPersistence
    const report = {
      generatedAt: new Date().toISOString(),
      phase: 'Fase 2.5 — experimento de sessão persistida do spike Claude CLI',
      gate: gateSuccess ? 'RESUME VIABLE WITH LIMITATIONS' : 'RESUME NO-GO',
      gateRationale: gateSuccess
        ? 'O --resume retomou a mesma sessão em novo processo, com streaming, end_turn, modelo/effort e tools/mcp vazios observáveis. Permanece WITH LIMITATIONS porque retomar exige abandonar --no-session-persistence e devolve parte do histórico/configuração ao armazenamento e harness internos do Claude Code; system prompt, CLAUDE.md, memória, settings e permissões internas não são expostos integralmente.'
        : 'O experimento controlado não comprovou todos os invariantes de continuidade, segurança ou cleanup; o detalhe está registrado nas evidências sanitizadas.',
      runtime: {
        command: CLAUDE_COMMAND,
        version: cliVersion,
        model: MODEL,
        effort: EFFORT,
        authentication: 'autenticação oficial já presente no Claude Code; nenhum OAuth/token foi lido ou copiado',
        workspace: '<temporary-workspace>',
      },
      methodology: {
        sameWorkspace: true,
        sameModel: true,
        sameEffort: true,
        sameLogicalTask: true,
        firstPrompt: textStats(FIRST_PROMPT),
        secondPrompt: textStats(SECOND_PROMPT),
        task: 'primeiro turno fixa marcador; segundo turno recupera marcador; nenhum arquivo/comando é solicitado',
        actions: 'zero ações; PlatformActionExecutor não foi invocado; o CLI recebeu tools vazias',
        profileA: 'ClaudeCliTransport atual: novo processo por turno, histórico explicitamente composto pelo Consenso, --no-session-persistence',
        profileB: 'runner isolado deste spike: primeiro processo persistente; segundo processo com --resume; histórico não retransmitido',
        noProductionChanges: true,
      },
      cliHelp: compatibility,
      profiles: {
        A: stateless ?? 'NOT EXPOSED',
        B: persistent ?? 'NOT EXPOSED',
      },
      comparison: {
        profiles: [stateless, persistent].filter(Boolean).map(profileComparison),
        primaryMetric: 'consumo de cota por tarefa concluída; total_cost_usd e usage somente quando expostos pelo CLI',
        quotaWindow: {
          A: stateless?.turns?.flatMap(turn => turn.runtime.rateLimitEvents) ?? 'NOT EXPOSED',
          B: bTurns.flatMap(turn => turn.runtime.rateLimitEvents),
          before: bTurns[0]?.runtime.rateLimitEvents?.[0] ?? 'NOT EXPOSED',
          after: bTurns.at(-1)?.runtime.rateLimitEvents?.at(-1) ?? 'NOT EXPOSED',
        },
        interpretation: 'Uma amostra por perfil; não converter bytes em tokens e não atribuir ao --resume custo interno que o CLI não separa.',
      },
      security: {
        noClaudeTools: allTurns.every(turn => turn.runtime.toolsEmpty),
        noMcp: allTurns.every(turn => turn.runtime.mcpServersEmpty),
        noFilesystemOrTerminal: allTurns.every(turn => turn.measurements.actions.count === 0),
        noContinue: allTurns.every(turn => !turn.command.includes('--continue')),
        AHasNoSessionPersistence: stateless?.turns?.every(turn => turn.command.includes('--no-session-persistence')) ?? 'NOT EXPOSED',
        BHasNoSessionPersistence: persistent?.turns?.every(turn => turn.command.includes('--no-session-persistence')) ?? 'NOT EXPOSED',
        observedStableModel: persistent?.security?.modelConsistent ?? 'NOT EXPOSED',
        observedStableEffort: persistent?.security?.effortArgConsistent ?? 'NOT EXPOSED',
        claudeMd: 'NOT EXPOSED',
        memory: 'NOT EXPOSED',
        settings: 'NOT EXPOSED',
        systemPrompt: 'NOT EXPOSED',
        internalPermissions: 'NOT EXPOSED',
        note: 'safe-mode, tools vazias e mcp_servers vazios foram observados nos system/init; isso não expõe nem prova a ausência do harness interno completo.',
      },
      cancellation: persistent?.cancellation ?? 'NOT EXPOSED',
      workspaceEffect: {
        before: workspaceBefore,
        after: workspaceAfter,
        unchanged: JSON.stringify(workspaceBefore) === JSON.stringify(workspaceAfter),
      },
      architecture: {
        productionUnchanged: true,
        statelessRemainsBaseline: true,
        resumeNotEnabledInProduction: true,
        platformOwnsActions: true,
        claudeOwns: ['inferência', 'stream-json', 'sessão persistente quando --resume é usado'],
        consensoOwns: ['contexto explícito no perfil A', 'tools', 'filesystem', 'terminal', 'permissions', 'PlatformActionExecutor', 'lifecycle da tarefa'],
      },
      evidence: {
        sessionIds: 'aliased; o alias compartilhado entre B primeiro/segundo comprova igualdade sem gravar o UUID',
        stream: 'eventos stream_event/content_block_delta/text_delta observados em A e B; result final sanitizado em cada turno',
        usage: 'input/output/cache read/cache write preservados somente quando o evento result os expôs; NOT EXPOSED não é estimado',
        process: 'A e B usam processos distintos por turno; B cancelamento encerra o subprocesso por SIGTERM e verifica close',
      },
      sanitization: {
        sessionIds: 'aliased',
        prompts: 'sizes and SHA-256; somente marcadores esperados aparecem em excerpts limitados',
        pluginPaths: 'removed',
        stderr: 'bounded',
        credentials: 'not persisted',
        workspace: '<temporary-workspace>',
      },
      baselineReferences: [
        './reports/phase2-5-benchmark-20260830.json',
        './reports/phase2-5-benchmark-20260830.md',
        './README.md',
      ],
    }
    await mkdir(join(REPORT_PATH, '..'), { recursive: true })
    await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    progress(`report written: ${REPORT_PATH}`)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    await rm(root, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
