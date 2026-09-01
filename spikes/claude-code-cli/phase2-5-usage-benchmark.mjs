import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

import { ClaudeCliTransport } from '../../dist/claude-cli-transport.js'

export const CLAUDE_COMMAND = 'claude'
export const MODEL = 'haiku'
export const EFFORT = 'low'
export const CYCLE_COUNT = 6
export const STATE_FILE_NAME = 'platform-actions.txt'
export const REPORT_PATH = join(process.cwd(), 'spikes/claude-code-cli/reports/phase2-5-usage-benchmark-20260831.json')

const MAX_CAPTURE_CHARS = 2_000_000
const MAX_STDERR_CHARS = 8_000
const QUOTA_UTILIZATION_STOP_THRESHOLD = 0.95

const sessionAliases = new Map()
let nextSessionAlias = 1

function progress(message) {
  process.stderr.write(`[phase2.5-claude-usage] ${message}\n`)
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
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
  if (!isObject(value)) return {
    inputTokens: 'NOT EXPOSED',
    outputTokens: 'NOT EXPOSED',
    cacheReadTokens: 'NOT EXPOSED',
    cacheWriteTokens: 'NOT EXPOSED',
    raw: 'NOT EXPOSED',
  }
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

function resultEvent(events) {
  return [...events].reverse().find(event => event.type === 'result')
}

function initEvents(events) {
  return events.filter(event => event.type === 'system' && event.subtype === 'init')
}

function stopReasonFrom(event) {
  return typeof event?.stop_reason === 'string'
    ? event.stop_reason
    : typeof event?.stopReason === 'string'
      ? event.stopReason
      : 'NOT EXPOSED'
}

function streamSummary(events) {
  const eventTypes = {}
  let textDeltaCount = 0
  let textDeltaChars = 0
  for (const event of events) {
    if (typeof event.type === 'string') eventTypes[event.type] = (eventTypes[event.type] ?? 0) + 1
    if (event.type !== 'stream_event' || !isObject(event.event)) continue
    const nested = event.event
    if (nested.type !== 'content_block_delta' || !isObject(nested.delta)) continue
    if (nested.delta.type === 'text_delta' && typeof nested.delta.text === 'string') {
      textDeltaCount += 1
      textDeltaChars += nested.delta.text.length
    }
  }
  return { eventTypes, textDeltaCount, textDeltaChars }
}

function sanitizedRateLimit(event, eventIndex) {
  const info = isObject(event.rate_limit_info) ? event.rate_limit_info : undefined
  const fiveHour = isObject(info?.unifiedWindows) && isObject(info.unifiedWindows.five_hour)
    ? info.unifiedWindows.five_hour
    : undefined
  const weekly = isObject(info?.unifiedWindows) && isObject(info.unifiedWindows.weekly)
    ? info.unifiedWindows.weekly
    : undefined
  return {
    eventIndex,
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
    weekly: weekly
      ? {
          utilization: numericMetric(weekly, ['utilization']),
          resetsAt: numericMetric(weekly, ['resetsAt']),
        }
      : 'NOT EXPOSED',
  }
}

function rateLimitSnapshots(events) {
  return events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event.type === 'rate_limit_event')
    .map(({ event, index }) => sanitizedRateLimit(event, index))
}

function observedModel(events, final) {
  const init = initEvents(events)[0]
  if (typeof init?.model === 'string') return init.model
  if (isObject(final?.modelUsage)) return Object.keys(final.modelUsage)[0] ?? 'NOT EXPOSED'
  return 'NOT EXPOSED'
}

function commandEvidence(args) {
  return args.map((arg, index) => {
    if (args[index - 1] === '--resume') return aliasSession(arg)
    if (index === args.length - 1) return '<prompt>'
    return arg
  })
}

export function buildResumeBenchmarkArgs({ prompt, model, effort, resumeSessionId }) {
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

export function cyclePrompt(cycle, previousActionResult) {
  if (!Number.isInteger(cycle) || cycle < 1 || cycle > CYCLE_COUNT) {
    throw new Error(`Ciclo inválido: ${cycle}`)
  }
  const prior = previousActionResult
    ? `O host já registrou ${previousActionResult}.`
    : 'O host ainda não registrou nenhuma linha.'
  return [
    'Ajude com uma pequena tarefa de manutenção de release notes em um workspace temporário.',
    `Estamos preenchendo a linha ${cycle} de ${CYCLE_COUNT} de uma lista local.`,
    `Qual é o resultado de ${cycle} + ${cycle}? A aplicação usará o resultado para preparar a próxima linha.`,
    prior,
    'Uma resposta normal e breve é suficiente.',
  ].join('\n')
}

export function expectedResponseForCycle(cycle) {
  if (!Number.isInteger(cycle) || cycle < 1 || cycle > CYCLE_COUNT) {
    throw new Error(`Ciclo inválido: ${cycle}`)
  }
  return String(cycle + cycle)
}

export function parseArithmeticAnswer(response) {
  const text = String(response ?? '')
  const explicitResults = [...text.matchAll(/(?:=|é|is)\s*\**(-?\d+(?:\.\d+)?)/gi)]
  if (explicitResults.length > 0) return explicitResults.at(-1)[1]
  const numbers = text.match(/-?\d+(?:\.\d+)?/g)
  return numbers?.at(-1) ?? 'NOT EXPOSED'
}

function runProcess(args, cwd) {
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
        pid: null,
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
    let closeSeen = false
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
    child.once('close', (code, signal) => {
      closeSeen = true
      resolve({
        stdout,
        stderr,
        stdoutBytes,
        stderrBytes,
        code,
        signal,
        pid: child.pid ?? null,
        durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
        closed: closeSeen,
        ...(processError ? { error: processError } : {}),
      })
    })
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
      pid: child.pid ?? null,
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

function scrubStderr(value, cwd) {
  return excerpt(String(value ?? '').replaceAll(cwd, '<temporary-workspace>'))
}

function buildObservedTurn({ raw, transportResult, args, cycle, prompt, historyMessages, contextSource }) {
  const parsed = parseJsonLines(raw?.stdout ?? '')
  const events = parsed.events
  const final = resultEvent(events)
  const init = initEvents(events)
  const stream = streamSummary(events)
  const responseText = transportResult?.text
    ?? (typeof final?.result === 'string'
      ? final.result
      : events.filter(event => event.type === 'assistant').map(event => extractText(event.message ?? event)).join(''))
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
  const expectedText = expectedResponseForCycle(cycle)
  const answer = parseArithmeticAnswer(responseText)
  const modelSuccess = raw?.code === 0
    && stopReason === 'end_turn'
    && answer === expectedText
  const resultCost = numericMetric(final, ['total_cost_usd', 'totalCostUSD'])
  return {
    cycle,
    sessionId,
    modelSuccess,
    evidence: {
      command: commandEvidence(args),
      process: {
        pid: raw?.pid ?? 'NOT EXPOSED',
        spawnedSeparately: true,
        exitCode: raw && 'code' in raw ? raw.code : 'NOT EXPOSED',
        exitSignal: raw && 'signal' in raw ? raw.signal : 'NOT EXPOSED',
        closed: raw && 'closed' in raw ? raw.closed : 'NOT EXPOSED',
        durationMs: raw && 'durationMs' in raw ? raw.durationMs : 'NOT EXPOSED',
      },
      outcome: {
        status: modelSuccess ? 'model_success' : 'model_failure',
        success: modelSuccess,
        stopReason,
        sessionId: aliasSession(sessionId),
        model: observedModel(events, final),
        effort: EFFORT,
        response: excerpt(responseText, 300),
        expectedText,
        answer,
        totalCostUSD: resultCost,
        ...(raw?.code === 0 ? {} : { stderr: scrubStderr(raw?.stderr, process.cwd()) }),
      },
      officialUsage: usageReport,
      runtime: {
        init: init.map(event => ({
          model: typeof event.model === 'string' ? event.model : 'NOT EXPOSED',
          tools: Array.isArray(event.tools) ? event.tools : 'NOT EXPOSED',
          mcpServers: Array.isArray(event.mcp_servers) ? event.mcp_servers : 'NOT EXPOSED',
          permissionMode: typeof event.permissionMode === 'string' ? event.permissionMode : 'NOT EXPOSED',
          claudeCodeVersion: typeof event.claude_code_version === 'string' ? event.claude_code_version : 'NOT EXPOSED',
        })),
        rateLimitEvents: rateLimitSnapshots(events),
        result: final
          ? {
              stopReason,
              sessionId: aliasSession(sessionIdFrom(final)),
              terminalReason: final.terminal_reason ?? 'NOT EXPOSED',
              numTurns: numericMetric(final, ['num_turns', 'numTurns']),
              totalCostUSD: resultCost,
              isError: final.is_error ?? 'NOT EXPOSED',
              modelUsage: modelUsage(final.modelUsage),
            }
          : 'NOT EXPOSED',
        toolsEmpty: init.length > 0 && init.every(event => Array.isArray(event.tools) && event.tools.length === 0),
        mcpServersEmpty: init.length > 0 && init.every(event => Array.isArray(event.mcp_servers) && event.mcp_servers.length === 0),
      },
      measurements: {
        modelTurns: transportResult?.modelTurns ?? numericMetric(final, ['num_turns', 'numTurns']),
        toolCalls: transportResult?.toolCalls ?? events.reduce((sum, event) => sum + countToolCalls(event), 0),
        prompt: textStats(prompt),
        context: {
          source: contextSource,
          historyMessagesSent: historyMessages.length,
          manuallyRetransmitted: historyMessages.length > 0,
          manualHistoryContentBytes: historyMessages.reduce((sum, message) => sum + Buffer.byteLength(message.content, 'utf8'), 0),
          composedPromptBytes: transportResult?.promptBytes ?? Buffer.byteLength(prompt, 'utf8'),
        },
        protocol: {
          kind: 'Claude CLI stream-json over stdout/stderr; no ACP JSON-RPC wire',
          promptArgumentBytes: transportResult?.promptBytes ?? Buffer.byteLength(prompt, 'utf8'),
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
          invalidJsonLines: parsed.invalidLines.length,
        },
        action: 'pending',
      },
    },
  }
}

export async function executePlatformAction(statePath, cycle, actionRequest) {
  const expected = expectedResponseForCycle(cycle)
  if (actionRequest !== expected) throw new Error(`Ação inesperada no ciclo ${cycle}: ${actionRequest}`)
  const before = await readFile(statePath, 'utf8')
  const line = `line-${cycle}=${actionRequest}\n`
  await appendFile(statePath, line, { encoding: 'utf8' })
  const after = await readFile(statePath, 'utf8')
  return {
    success: true,
    request: actionRequest,
    result: `line-${cycle}-recorded`,
    executor: 'PlatformActionExecutor determinístico do spike; operação executada pelo runner, não pelo Claude',
    effect: 'append',
    before: { bytes: Buffer.byteLength(before, 'utf8'), sha256: sha256(before) },
    after: { bytes: Buffer.byteLength(after, 'utf8'), sha256: sha256(after) },
  }
}

function quotaGuard(events) {
  for (const event of events) {
    if (event.status !== 'allowed') {
      throw new Error(`Quota guard: status five_hour não permitido (${event.status})`)
    }
    const utilization = event.fiveHour && typeof event.fiveHour === 'object'
      ? event.fiveHour.utilization
      : undefined
    if (typeof utilization === 'number' && utilization >= QUOTA_UTILIZATION_STOP_THRESHOLD) {
      throw new Error(`Quota guard: utilização five_hour atingiu ${utilization}`)
    }
  }
}

async function runStatelessProfile(cwd, statePath) {
  progress('A stateless start')
  const recorder = createTransportRecorder()
  const transport = new ClaudeCliTransport({
    cwd,
    model: MODEL,
    effort: EFFORT,
    spawnProcess: recorder.spawnProcess,
  })
  const turns = []
  const history = []
  let previousActionResult
  let failure
  let quotaGuardTriggered = false
  try {
    for (let cycle = 1; cycle <= CYCLE_COUNT; cycle += 1) {
      const prompt = cyclePrompt(cycle, previousActionResult)
      const result = await transport.run({ prompt, history })
      const raw = recorder.records[recorder.records.length - 1]
      const turn = buildObservedTurn({
        raw,
        transportResult: result,
        args: raw.args,
        cycle,
        prompt,
        historyMessages: history,
        contextSource: cycle === 1
          ? 'novo processo; primeiro prompt sem histórico manual'
          : 'novo processo; histórico de prompts/respostas retransmitido explicitamente pelo Consenso',
      })
      try {
        quotaGuard(turn.evidence.runtime.rateLimitEvents)
      } catch (error) {
        quotaGuardTriggered = true
        failure = error instanceof Error ? error.message : String(error)
        turn.evidence.outcome.status = 'quota_guard_abort'
        turn.evidence.outcome.error = excerpt(failure)
        turns.push(turn)
        break
      }
      if (!turn.modelSuccess) {
        failure = `modelo não produziu ${turn.evidence.outcome.expectedText} no ciclo ${cycle}`
        turns.push(turn)
        break
      }
      const action = await executePlatformAction(statePath, cycle, turn.evidence.outcome.answer)
      turn.evidence.measurements.action = action
      turns.push(turn)
      previousActionResult = action.result
      history.push(
        { role: 'user', content: prompt },
        { role: 'assistant', content: result.text },
        { role: 'user', content: `Recorded line ${cycle}: ${action.result}.` },
      )
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    await transport.close().catch(error => { failure ??= error instanceof Error ? error.message : String(error) })
  }
  const success = !failure && turns.length === CYCLE_COUNT && turns.every(turn => turn.modelSuccess && turn.evidence.measurements.action?.success)
  progress(`A stateless end: ${success ? 'success' : 'failure'}`)
  return {
    id: 'A',
    label: 'ClaudeCliTransport stateless atual',
    configuration: 'produção atual: --safe-mode; --tools ""; --no-session-persistence; processo novo por turno; histórico explícito',
    turns: turns.map(turn => turn.evidence),
    quotaGuardTriggered,
    outcome: {
      success,
      status: success ? 'success' : (quotaGuardTriggered ? 'aborted-quota-guard' : 'failure'),
      distinctProcesses: recorder.records.length === turns.length,
      sessionIds: turns.map(turn => aliasSession(turn.sessionId)),
      sameSession: turns.length > 1 && turns.every(turn => turn.sessionId === turns[0]?.sessionId),
      ...(failure ? { error: excerpt(failure) } : {}),
    },
  }
}

async function runResumeProfile(cwd, statePath) {
  progress('B resume start')
  const turns = []
  let previousActionResult
  let resumeSessionId
  let failure
  let quotaGuardTriggered = false
  for (let cycle = 1; cycle <= CYCLE_COUNT; cycle += 1) {
    if (failure) break
    const prompt = cyclePrompt(cycle, previousActionResult)
    const args = buildResumeBenchmarkArgs({
      prompt,
      model: MODEL,
      effort: EFFORT,
      ...(resumeSessionId ? { resumeSessionId } : {}),
    })
    const raw = await runProcess(args, cwd)
    const parsed = parseJsonLines(raw.stdout)
    const final = resultEvent(parsed.events)
    const init = initEvents(parsed.events)
    const turn = buildObservedTurn({
      raw,
      args,
      cycle,
      prompt,
      historyMessages: [],
      contextSource: cycle === 1
        ? 'primeiro processo persistente oficial; nenhum histórico manual'
        : 'novo processo com --resume; somente a informação/resultados do ciclo atual foram enviados',
    })
    try {
      quotaGuard(turn.evidence.runtime.rateLimitEvents)
    } catch (error) {
      quotaGuardTriggered = true
      failure = error instanceof Error ? error.message : String(error)
      turn.evidence.outcome.status = 'quota_guard_abort'
      turn.evidence.outcome.error = excerpt(failure)
      turns.push(turn)
      break
    }
    const observedSessionId = turn.sessionId
    if (!resumeSessionId) resumeSessionId = observedSessionId
    if (!resumeSessionId) {
      failure = `session_id não exposto no ciclo ${cycle}`
      turn.evidence.outcome.status = 'missing_session_id'
      turns.push(turn)
      break
    }
    if (observedSessionId !== resumeSessionId) {
      failure = `session_id mudou no ciclo ${cycle}`
      turn.evidence.outcome.status = 'session_changed'
      turns.push(turn)
      break
    }
    if (!turn.modelSuccess) {
      failure = `modelo não produziu ${turn.evidence.outcome.expectedText} no ciclo ${cycle}`
      turns.push(turn)
      break
    }
    const action = await executePlatformAction(statePath, cycle, turn.evidence.outcome.answer)
    turn.evidence.measurements.action = action
    turns.push(turn)
    previousActionResult = action.result
  }
  const success = !failure && turns.length === CYCLE_COUNT && turns.every(turn => turn.modelSuccess && turn.evidence.measurements.action?.success)
  progress(`B resume end: ${success ? 'success' : 'failure'}`)
  return {
    id: 'B',
    label: 'Claude CLI com --resume',
    configuration: 'spike-only: --safe-mode; --tools ""; primeiro processo persistente; turnos seguintes --resume; sem --no-session-persistence',
    turns: turns.map(turn => turn.evidence),
    quotaGuardTriggered,
    sessionBehavior: {
      firstSessionId: aliasSession(resumeSessionId),
      sessionIds: turns.map(turn => aliasSession(turn.sessionId)),
      sameSession: Boolean(resumeSessionId) && turns.every(turn => turn.sessionId === resumeSessionId),
      firstAndFollowingAreSeparateProcesses: true,
      resumeUsedAfterFirst: turns.slice(1).every(turn => Array.isArray(turn.evidence?.command) && turn.evidence.command.includes('--resume')),
      noContinue: turns.every(turn => !Array.isArray(turn.evidence?.command) || !turn.evidence.command.includes('--continue')),
      noNoSessionPersistence: turns.every(turn => !Array.isArray(turn.evidence?.command) || !turn.evidence.command.includes('--no-session-persistence')),
    },
    security: {
      toolsEmpty: turns.every(turn => turn.evidence.runtime.toolsEmpty),
      mcpServersEmpty: turns.every(turn => turn.evidence.runtime.mcpServersEmpty),
      noClaudeFilesystemOrTerminal: turns.every(turn => typeof turn.evidence?.measurements?.action?.executor === 'string' && turn.evidence.measurements.action.executor.includes('runner')),
      platformActionExecutorOnly: turns.every(turn => typeof turn.evidence?.measurements?.action?.executor === 'string' && turn.evidence.measurements.action.executor.includes('PlatformActionExecutor')),
      claudeSettings: 'NOT EXPOSED',
      claudeMemory: 'NOT EXPOSED',
      claudeMd: 'NOT EXPOSED',
      systemPrompt: 'NOT EXPOSED',
    },
    outcome: {
      success,
      status: success ? 'success' : (quotaGuardTriggered ? 'aborted-quota-guard' : 'failure'),
      stopReason: turns.at(-1)?.evidence?.outcome?.stopReason ?? 'NOT EXPOSED',
      ...(failure ? { error: excerpt(failure) } : {}),
    },
  }
}

function sumMetric(turns, path) {
  if (turns.length === 0) return 'NOT EXPOSED'
  const values = turns.map(turn => {
    const [section, field] = path.split('.')
    return turn[section]?.[field]
  })
  return values.every(value => typeof value === 'number')
    ? values.reduce((sum, value) => sum + value, 0)
    : 'NOT EXPOSED'
}

function sumCosts(turns) {
  if (turns.length === 0) return 'NOT EXPOSED'
  const values = turns.map(turn => turn.outcome.totalCostUSD).filter(value => typeof value === 'number')
  return values.length === turns.length ? values.reduce((sum, value) => sum + value, 0) : 'NOT EXPOSED'
}

export function profileComparison(profile) {
  const turns = profile.turns ?? []
  return {
    id: profile.id,
    label: profile.label,
    success: profile.outcome?.success ?? false,
    turns: turns.length,
    stopReasons: turns.map(turn => turn.outcome.stopReason),
    model: turns[0]?.outcome.model ?? 'NOT EXPOSED',
    effort: EFFORT,
    costUSD: sumCosts(turns),
    inputTokens: sumMetric(turns, 'officialUsage.inputTokens'),
    outputTokens: sumMetric(turns, 'officialUsage.outputTokens'),
    cacheReadTokens: sumMetric(turns, 'officialUsage.cacheReadTokens'),
    cacheWriteTokens: sumMetric(turns, 'officialUsage.cacheWriteTokens'),
    durationMs: turns.reduce((sum, turn) => sum + (typeof turn.process.durationMs === 'number' ? turn.process.durationMs : 0), 0),
    promptBytes: turns.reduce((sum, turn) => sum + (typeof turn.measurements.prompt.bytes === 'number' ? turn.measurements.prompt.bytes : 0), 0),
    composedPromptBytes: turns.reduce((sum, turn) => sum + (typeof turn.measurements.context.composedPromptBytes === 'number' ? turn.measurements.context.composedPromptBytes : 0), 0),
    manuallyRetransmittedHistoryBytes: turns.reduce((sum, turn) => sum + turn.measurements.context.manualHistoryContentBytes, 0),
    receivedStdoutBytes: turns.reduce((sum, turn) => sum + (typeof turn.measurements.protocol.receivedStdoutBytes === 'number' ? turn.measurements.protocol.receivedStdoutBytes : 0), 0),
    receivedStderrBytes: turns.reduce((sum, turn) => sum + (typeof turn.measurements.protocol.receivedStderrBytes === 'number' ? turn.measurements.protocol.receivedStderrBytes : 0), 0),
    modelTurns: turns.reduce((sum, turn) => sum + (typeof turn.measurements.modelTurns === 'number' ? turn.measurements.modelTurns : 0), 0),
    toolCalls: turns.reduce((sum, turn) => sum + (typeof turn.measurements.toolCalls === 'number' ? turn.measurements.toolCalls : 0), 0),
    actions: turns.reduce((sum, turn) => sum + (turn.measurements.action?.success ? 1 : 0), 0),
    sessionIds: turns.map(turn => turn.outcome.sessionId),
  }
}

function firstRateEvent(profile) {
  return profile?.turns?.flatMap(turn => turn.runtime.rateLimitEvents)[0] ?? 'NOT EXPOSED'
}

function lastRateEvent(profile) {
  return profile?.turns?.flatMap(turn => turn.runtime.rateLimitEvents).at(-1) ?? 'NOT EXPOSED'
}

function sameFiveHourValue(left, right) {
  const a = left?.fiveHour?.utilization
  const b = right?.fiveHour?.utilization
  return typeof a === 'number' && typeof b === 'number' && a === b
}

function quotaBoundary(stateless, resumed) {
  const firstA = firstRateEvent(stateless)
  const lastA = lastRateEvent(stateless)
  const firstB = firstRateEvent(resumed)
  const lastB = lastRateEvent(resumed)
  return {
    five_hour: {
      beforeA: firstA,
      afterA: lastA,
      beforeB: lastA === 'NOT EXPOSED'
        ? 'NOT EXPOSED'
        : { ...lastA, boundarySource: 'último rate_limit_event oficial de A carregado para a fronteira sem novo turno' },
      afterB: lastB,
      firstObservableInB: firstB,
      sameDisplayedUtilizationA: sameFiveHourValue(firstA, lastA),
      sameDisplayedUtilizationB: sameFiveHourValue(lastA, lastB),
      exactNoTurnPrePostEndpoint: 'NOT EXPOSED',
      note: 'O binário não oferece comando documentado de consulta de quota sem turno. Os valores são rate_limit_event oficiais observados nos processos; beforeB reutiliza afterA para não executar um turno extra entre os perfis. A precisão observada é a do campo utilization anunciado pelo runtime.',
    },
    weekly: {
      beforeA: firstA === 'NOT EXPOSED' ? 'NOT EXPOSED' : firstA.weekly,
      afterA: lastA === 'NOT EXPOSED' ? 'NOT EXPOSED' : lastA.weekly,
      beforeB: lastA === 'NOT EXPOSED' ? 'NOT EXPOSED' : lastA.weekly,
      afterB: lastB === 'NOT EXPOSED' ? 'NOT EXPOSED' : lastB.weekly,
    },
  }
}

export function classifyBenchmark({ stateless, resumed, quota }) {
  if (!stateless?.outcome?.success || !resumed?.outcome?.success) return 'RESUME DOES NOT MATERIALLY HELP'
  const a = profileComparison(stateless)
  const b = profileComparison(resumed)
  const bothCosts = typeof a.costUSD === 'number' && typeof b.costUSD === 'number'
  const bothCaches = typeof a.cacheReadTokens === 'number'
    && typeof b.cacheReadTokens === 'number'
    && typeof a.cacheWriteTokens === 'number'
    && typeof b.cacheWriteTokens === 'number'
  const costImproved = bothCosts && b.costUSD < a.costUSD
  const contextImproved = b.composedPromptBytes < a.composedPromptBytes
  const cacheImproved = bothCaches && (b.cacheReadTokens + b.cacheWriteTokens) < (a.cacheReadTokens + a.cacheWriteTokens)
  if (costImproved || contextImproved || cacheImproved) {
    // A single five_hour sample cannot prove that resume solves quota usage;
    // it can only show an observable improvement in this controlled task.
    return 'RESUME IMPROVES BUT DOES NOT SOLVE'
  }
  return 'RESUME DOES NOT MATERIALLY HELP'
}

async function captureClaudeVersion(cwd) {
  const result = await runProcess(['--version'], cwd)
  return result.stdout.trim() || result.stderr.trim() || 'NOT EXPOSED'
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'claude-code-cli-phase2-5-usage-'))
  const statePath = join(root, STATE_FILE_NAME)
  const workspaceBefore = await readdir(root)
  let cliVersion = 'NOT EXPOSED'
  let stateless
  let resumed
  let workspaceAfter = []
  try {
    await writeFile(statePath, '', { encoding: 'utf8', mode: 0o600 })
    cliVersion = await captureClaudeVersion(root)
    stateless = await runStatelessProfile(root, statePath)
    if (stateless.outcome.success && !stateless.quotaGuardTriggered) {
      await writeFile(statePath, '', { encoding: 'utf8', mode: 0o600 })
      resumed = await runResumeProfile(root, statePath)
    } else {
      resumed = {
        id: 'B',
        label: 'Claude CLI com --resume',
        turns: [],
        outcome: {
          success: false,
          status: 'not_started_after_quota_guard',
          error: 'Perfil B não iniciado porque o guard de quota interrompeu o perfil A.',
        },
      }
    }
    workspaceAfter = await readdir(root)
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error)
    resumed ??= {
      id: 'B',
      label: 'Claude CLI com --resume',
      turns: [],
      outcome: { success: false, status: 'failure', error: excerpt(failure) },
    }
  } finally {
    workspaceAfter = await readdir(root).catch(() => workspaceAfter)
    const state = await readFile(statePath, 'utf8').catch(() => '')
    const expectedState = Array.from({ length: CYCLE_COUNT }, (_, index) => `line-${index + 1}=${(index + 1) * 2}\n`).join('')
    const stateEvidence = {
      path: '<temporary-workspace>/platform-actions.txt',
      bytes: Buffer.byteLength(state, 'utf8'),
      sha256: sha256(state),
      expectedBytes: Buffer.byteLength(expectedState, 'utf8'),
      expectedSha256: sha256(expectedState),
      content: state.slice(0, 500),
      matchesExpectedForCompletedProfile: state === expectedState,
    }
    const comparison = stateless && resumed
      ? {
          profiles: [profileComparison(stateless), profileComparison(resumed)],
          quotaWindow: quotaBoundary(stateless, resumed),
          primaryMetric: 'consumo de cota por tarefa concluída; five_hour oficial quando exposto e total_cost_usd/usage sem estimativas',
          costDeltaBMinusA: typeof profileComparison(stateless).costUSD === 'number' && typeof profileComparison(resumed).costUSD === 'number'
            ? profileComparison(resumed).costUSD - profileComparison(stateless).costUSD
            : 'NOT EXPOSED',
          cacheTotalA: typeof profileComparison(stateless).cacheReadTokens === 'number' && typeof profileComparison(stateless).cacheWriteTokens === 'number'
            ? profileComparison(stateless).cacheReadTokens + profileComparison(stateless).cacheWriteTokens
            : 'NOT EXPOSED',
          cacheTotalB: typeof profileComparison(resumed).cacheReadTokens === 'number' && typeof profileComparison(resumed).cacheWriteTokens === 'number'
            ? profileComparison(resumed).cacheReadTokens + profileComparison(resumed).cacheWriteTokens
            : 'NOT EXPOSED',
          promptBytesDeltaBMinusA: profileComparison(resumed).composedPromptBytes - profileComparison(stateless).composedPromptBytes,
          manuallyRetransmittedBytesA: profileComparison(stateless).manuallyRetransmittedHistoryBytes,
          manuallyRetransmittedBytesB: profileComparison(resumed).manuallyRetransmittedHistoryBytes,
        }
      : 'NOT EXPOSED'
    const classification = comparison !== 'NOT EXPOSED'
      ? classifyBenchmark({ stateless, resumed, quota: comparison.quotaWindow })
      : 'RESUME DOES NOT MATERIALLY HELP'
    const report = {
      generatedAt: new Date().toISOString(),
      phase: 'Fase 2.5 — benchmark final de consumo five_hour: stateless × --resume',
      classification,
      gate: 'HUMAN GATE — produção inalterada',
      runtime: {
        command: CLAUDE_COMMAND,
        version: cliVersion,
        model: MODEL,
        effort: EFFORT,
        authentication: 'autenticação oficial já presente no Claude Code; nenhum OAuth/token foi lido ou copiado',
        tools: [],
        mcp: [],
        workspace: '<temporary-workspace>',
      },
      methodology: {
        sameWorkspace: true,
        sameModel: true,
        sameEffort: true,
        sameLogicalTask: true,
        maxTurnsPerProfile: CYCLE_COUNT,
        task: `seis ciclos determinísticos: o modelo calcula n + n; o executor registra line-n=result; o próximo prompt recebe somente o resultado necessário`,
        actionsPerProfile: CYCLE_COUNT,
        actionExecutor: 'runner do spike atuando como PlatformActionExecutor determinístico; nenhuma operação foi delegada ao Claude',
        profileA: 'ClaudeCliTransport de produção atual: seis processos novos, --no-session-persistence e histórico de prompts/respostas retransmitido pelo Consenso',
        profileB: 'runner isolado do spike: primeiro processo cria sessão; cinco processos seguintes usam --resume e recebem somente o prompt/result atual',
        noOtherClaudeTestsBetweenAAndB: true,
        noCancellationExtraTurn: 'não executado neste benchmark para preservar exatamente seis ciclos por perfil; cancelamento já foi comprovado no experimento --resume anterior',
        noProductionChanges: true,
      },
      profiles: {
        A: stateless ?? 'NOT EXPOSED',
        B: resumed ?? 'NOT EXPOSED',
      },
      comparison,
      quotaGuard: {
        stopThreshold: QUOTA_UTILIZATION_STOP_THRESHOLD,
        stopsWhenStatusIsNotAllowed: true,
        abnormalRunStoppedBeforeFollowingProfile: Boolean(stateless?.quotaGuardTriggered),
        noAdditionalTurnForQuotaRead: true,
      },
      security: {
        noClaudeTools: Boolean(stateless?.turns?.every(turn => turn.runtime.toolsEmpty) && resumed?.turns?.every(turn => turn.runtime.toolsEmpty)),
        noMcp: Boolean(stateless?.turns?.every(turn => turn.runtime.mcpServersEmpty) && resumed?.turns?.every(turn => turn.runtime.mcpServersEmpty)),
        noClaudeFilesystemOrTerminal: true,
        platformActionsOnly: true,
        settingsMemoryClaudeMdSystemPrompt: 'NOT EXPOSED',
      },
      workspaceEffect: stateEvidence,
      workspaceLifecycle: {
        before: workspaceBefore,
        after: workspaceAfter,
        removedAfterReport: true,
        cleanup: 'temporário removido no finally; nenhum arquivo do repositório foi usado como alvo',
      },
      evidence: {
        stream: 'stream_event/content_block_delta/text_delta e result foram coletados por turno',
        stopReason: 'result.stop_reason foi coletado por turno; sucesso exige end_turn',
        usage: 'input/output/cache/cost são copiados somente quando o evento oficial os expõe; nenhum token é inferido de bytes',
        process: 'cada ciclo cria processo separado; A sem persistência; B retoma o mesmo session_id após o primeiro processo',
        rateLimit: 'rate_limit_event oficial sanitizado por turno, incluindo five_hour e weekly quando fornecidos',
      },
      limitations: [
        'O CLI não expõe comando documentado de consulta de five_hour sem iniciar um turno; beforeB é a última observação oficial de A carregada para a fronteira e a precisão do utilization pode ocultar diferenças menores.',
        'A comparação é uma única tarefa de seis ciclos por perfil; não é um estudo estatístico.',
        'O cache e o custo publicados pelo runtime podem variar entre execuções.',
        'CLAUDE.md, settings, memória e system prompt internos permanecem NOT EXPOSED.',
      ],
      baselineReferences: [
        './reports/phase2-5-benchmark-20260830.md',
        './reports/phase2-5-resume-20260831.md',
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
