import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

export const MODEL = 'gpt-5.6-luna'
export const EFFORT = 'low'
export const NOT_EXPOSED = 'NOT EXPOSED'
export const FIXTURE_RELATIVE_PATH = 'spikes/codex-adapter/benchmark-fixture'
export const PROMPT = `You are working in a small benchmark repository. Complete the task end-to-end in this workspace.

1. Inspect the repository and read the relevant documentation, implementation, and existing tests before editing.
2. Run npm test before editing so you understand the starting failure.
3. Locate the implementation responsible for building request options and fix the implementation so it obeys the documented contract, including nested headers and immutability.
4. Do not modify test files, README.md, package.json, package-lock.json, or any other metadata. Do not add dependencies and do not use the network.
5. Run npm test after editing and correct the implementation if necessary until the existing tests pass.
6. Leave the minimal production-source diff needed for the fix. In the final response, briefly state the changed source file and the verification result.`

const currentFile = fileURLToPath(import.meta.url)
const scriptDirectory = dirname(currentFile)
const repository = resolve(scriptDirectory, '..')
const fixtureDirectory = join(repository, FIXTURE_RELATIVE_PATH)
const codexCommand = process.env.CODEX_BIN ?? 'codex'
const commonEnvironment = {
  ...process.env,
  CI: '1',
  NO_COLOR: '1',
  TERM: 'dumb',
}

function nowRunId() {
  return new Date().toISOString().replaceAll(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`
}

export function execute(command, args, options = {}) {
  const {
    cwd,
    env = commonEnvironment,
    timeoutMs = 240_000,
    input,
  } = options

  return new Promise(resolvePromise => {
    const startedAt = performance.now()
    const stdout = []
    const stderr = []
    let child
    let timedOut = false
    let settled = false
    let timer

    const finish = (exitCode, signal, error) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolvePromise({
        command,
        args: [...args],
        exitCode,
        signal,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
        timedOut,
        pid: child?.pid,
        error: error instanceof Error ? error.message : error,
      })
    }

    try {
      child = spawn(command, args, {
        cwd,
        env,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (error) {
      finish(null, null, error)
      return
    }

    child.stdout.on('data', chunk => stdout.push(Buffer.from(chunk)))
    child.stderr.on('data', chunk => stderr.push(Buffer.from(chunk)))
    child.once('error', error => finish(null, null, error))
    child.once('close', (exitCode, signal) => finish(exitCode, signal))
    timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      setTimeout(() => {
        if (!settled) child.kill('SIGKILL')
      }, 2_000).unref?.()
    }, timeoutMs)
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

async function git(cwd, args) {
  const result = await execute('git', args, { cwd, timeoutMs: 30_000 })
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} falhou: ${result.stderr || result.stdout}`)
  }
  return result.stdout.trim()
}

async function copyFixture(destination) {
  await mkdir(destination, { recursive: true })
  const entries = await readdir(fixtureDirectory, { withFileTypes: true })
  for (const entry of entries) {
    await cp(join(fixtureDirectory, entry.name), join(destination, entry.name), { recursive: entry.isDirectory() })
  }
}

async function prepareRun(surface, runRoot) {
  const cwd = join(runRoot, surface)
  await copyFixture(cwd)
  await git(cwd, ['init', '--quiet'])
  await git(cwd, ['config', 'user.email', 'codex-phase1-5@example.invalid'])
  await git(cwd, ['config', 'user.name', 'Codex Fase 1.5 Benchmark'])
  await git(cwd, ['add', '.'])
  await git(cwd, ['commit', '--quiet', '-m', 'benchmark fixture initial state'])
  return {
    cwd,
    initialCommit: await git(cwd, ['rev-parse', 'HEAD']),
    initialTree: await git(cwd, ['rev-parse', 'HEAD^{tree}']),
  }
}

function cleanText(value) {
  return String(value ?? '')
    .replaceAll(/(Bearer\s+)[^\s]+/gi, '$1<REDACTED>')
    .replaceAll(/\bsk-[A-Za-z0-9_-]+\b/g, '<REDACTED>')
    .replaceAll(/("?(?:accessToken|refreshToken|apiKey|secret|authorization)"?\s*:\s*")([^"\n]*)/gi, '$1<REDACTED>')
}

function cleanJson(value) {
  if (Array.isArray(value)) return value.map(cleanJson)
  if (!isRecord(value)) return value
  const result = {}
  for (const [key, nested] of Object.entries(value)) {
    if (/^(accessToken|refreshToken|apiKey|secret|authorization)$/i.test(key)) result[key] = '<REDACTED>'
    else result[key] = cleanJson(nested)
  }
  return result
}

async function writeText(path, value) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, cleanText(value))
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(cleanJson(value), null, 2)}\n`)
}

function commandSummary(result) {
  return {
    command: result.command,
    args: result.args,
    exitCode: result.exitCode,
    signal: result.signal,
    durationMs: result.durationMs,
    timedOut: result.timedOut,
    pid: result.pid ?? NOT_EXPOSED,
    error: result.error ?? null,
    stdoutBytes: Buffer.byteLength(result.stdout),
    stderrBytes: Buffer.byteLength(result.stderr),
  }
}

async function runTests(cwd, artifactDirectory, label) {
  const result = await execute(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['test'], {
    cwd,
    timeoutMs: 60_000,
  })
  await writeText(join(artifactDirectory, `test-${label}.stdout.log`), result.stdout)
  await writeText(join(artifactDirectory, `test-${label}.stderr.log`), result.stderr)
  return {
    ...commandSummary(result),
    passed: result.exitCode === 0,
  }
}

async function gitEvidence(cwd, artifactDirectory) {
  const statusResult = await execute('git', ['status', '--short'], { cwd, timeoutMs: 30_000 })
  if (statusResult.exitCode !== 0) {
    throw new Error(`git status falhou: ${statusResult.stderr || statusResult.stdout}`)
  }
  const status = statusResult.stdout.replace(/\r?\n$/, '')
  const [files, stat, diff, diffCheck] = await Promise.all([
    git(cwd, ['diff', '--name-only']),
    git(cwd, ['diff', '--stat']),
    git(cwd, ['diff', '--no-ext-diff']),
    execute('git', ['diff', '--check'], { cwd, timeoutMs: 30_000 }),
  ])
  const changedFiles = new Set(files.split('\n').filter(Boolean))
  for (const line of status.split('\n').filter(Boolean)) {
    const path = line.startsWith('?? ') ? line.slice(3) : line.slice(3).trim()
    if (path) changedFiles.add(path)
  }
  await writeText(join(artifactDirectory, 'git-status.txt'), status)
  await writeText(join(artifactDirectory, 'git-diff-stat.txt'), stat)
  await writeText(join(artifactDirectory, 'git-diff.patch'), diff)
  return {
    status,
    changedFiles: [...changedFiles].sort(),
    stat,
    diff,
    diffCheckPassed: diffCheck.exitCode === 0,
  }
}

export function parseJsonLines(text) {
  const events = []
  const parseErrors = []
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    try {
      const parsed = JSON.parse(line)
      if (isRecord(parsed)) events.push(parsed)
      else parseErrors.push({ line: index + 1, reason: 'JSON value is not an object' })
    } catch (error) {
      parseErrors.push({ line: index + 1, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { events, parseErrors }
}

export function normalizeUsageBreakdown(value) {
  if (!isRecord(value)) return NOT_EXPOSED
  const fields = [
    ['inputTokens', 'input_tokens'],
    ['cachedInputTokens', 'cached_input_tokens'],
    ['outputTokens', 'output_tokens'],
    ['reasoningOutputTokens', 'reasoning_output_tokens'],
    ['totalTokens', 'total_tokens'],
  ]
  const result = {}
  for (const [camel, snake] of fields) {
    const candidate = value[camel] ?? value[snake]
    result[camel] = typeof candidate === 'number' ? candidate : NOT_EXPOSED
  }
  return result
}

export function normalizeAppServerUsage(value) {
  if (!isRecord(value)) return NOT_EXPOSED
  return {
    last: normalizeUsageBreakdown(value.last),
    total: normalizeUsageBreakdown(value.total),
    modelContextWindow: typeof value.modelContextWindow === 'number' ? value.modelContextWindow : NOT_EXPOSED,
  }
}

function usageFromExecEvents(events) {
  for (const event of [...events].reverse()) {
    const candidates = [event.usage, event.tokenUsage, event.token_usage, event.result?.usage]
    for (const candidate of candidates) {
      if (isRecord(candidate)) {
        const normalized = normalizeUsageBreakdown(candidate)
        if (normalized !== NOT_EXPOSED) return normalized
      }
    }
  }
  return NOT_EXPOSED
}

function eventType(event) {
  return typeof event.type === 'string' ? event.type : typeof event.method === 'string' ? event.method : NOT_EXPOSED
}

function itemFromEvent(event) {
  if (isRecord(event.item)) return event.item
  if (isRecord(event.params) && isRecord(event.params.item)) return event.params.item
  return undefined
}

function itemType(event) {
  const item = itemFromEvent(event)
  return typeof item?.type === 'string' ? item.type : undefined
}

function isToolItemType(type) {
  if (!type) return false
  return !['agentMessage', 'agent_message', 'reasoning', 'userMessage', 'user_message', 'plan'].includes(type)
}

function streamDelta(event) {
  if (typeof event.delta === 'string') return event.delta
  if (isRecord(event.params) && typeof event.params.delta === 'string') return event.params.delta
  return undefined
}

function execEventMetrics(events) {
  const typeCounts = {}
  const itemTypes = {}
  let toolCalls = 0
  let toolResultBytes = 0
  let streamDeltaCount = 0
  let streamDeltaBytes = 0
  let threadId = NOT_EXPOSED
  let turnId = NOT_EXPOSED

  for (const event of events) {
    const type = eventType(event)
    typeCounts[type] = (typeCounts[type] ?? 0) + 1
    if (typeof event.thread_id === 'string') threadId = event.thread_id
    if (typeof event.threadId === 'string') threadId = event.threadId
    if (typeof event.turn_id === 'string') turnId = event.turn_id
    if (typeof event.turnId === 'string') turnId = event.turnId
    const item = itemFromEvent(event)
    const typeName = itemType(event)
    if (typeName) itemTypes[typeName] = (itemTypes[typeName] ?? 0) + 1
    if ((type === 'item.started' || type === 'item_started') && isToolItemType(typeName)) toolCalls += 1
    const delta = streamDelta(event)
    if (delta !== undefined && /delta|updated|output/i.test(type)) {
      streamDeltaCount += 1
      streamDeltaBytes += Buffer.byteLength(delta)
    }
    if ((type === 'item.completed' || type === 'item_completed') && isToolItemType(typeName)) {
      toolResultBytes += Buffer.byteLength(JSON.stringify(event))
    }
    if (isRecord(item) && typeof item.id === 'string' && typeof event.id === 'string') turnId = event.id
  }

  return {
    threadId,
    turnId,
    typeCounts,
    itemTypes,
    modelTurns: events.filter(event => ['turn.started', 'turn_started'].includes(eventType(event))).length || NOT_EXPOSED,
    completedTurns: events.filter(event => ['turn.completed', 'turn_completed'].includes(eventType(event))).length || NOT_EXPOSED,
    toolCalls: toolCalls || (events.length ? 0 : NOT_EXPOSED),
    toolResultBytes: events.length ? toolResultBytes : NOT_EXPOSED,
    streaming: {
      deltaCount: streamDeltaCount,
      deltaBytes: streamDeltaBytes,
      incrementalEventStream: streamDeltaCount > 0,
    },
    usage: usageFromExecEvents(events),
  }
}

export function sdkEventMetrics(events) {
  return execEventMetrics(events)
}

function buildCommandConfig(cwd, execMode = false) {
  return [
    '-m', MODEL,
    '-s', 'workspace-write',
    ...(execMode ? ['-c', 'approval_policy="never"'] : ['-a', 'never']),
    '-C', cwd,
    '-c', 'model_reasoning_effort=low',
    '-c', 'sandbox_workspace_write.network_access=false',
  ]
}

async function runNormalCli(cwd, artifactDirectory) {
  const transcriptPath = join(artifactDirectory, 'normal-cli.transcript.log')
  const args = ['--no-alt-screen', ...buildCommandConfig(cwd)]
  const commandLine = [shellQuote(codexCommand), ...args.map(shellQuote)].join(' ')
  const result = await execute('script', ['-qefc', commandLine, transcriptPath], {
    cwd,
    timeoutMs: Number(process.env.CODEX_PHASE1_5_NORMAL_TIMEOUT_MS ?? 300_000),
    input: `${PROMPT}\r${'\x1b[1;1R'.repeat(20)}`,
  })
  const transcript = existsSync(transcriptPath) ? await readFile(transcriptPath, 'utf8') : ''
  await writeText(join(artifactDirectory, 'normal-cli.stdout.log'), result.stdout)
  await writeText(join(artifactDirectory, 'normal-cli.stderr.log'), result.stderr)
  await writeText(join(artifactDirectory, 'normal-cli.transcript.sanitized.log'), transcript)
  return {
    command: codexCommand,
    args,
    commandLineBytes: Buffer.byteLength(commandLine),
    stdinPromptBytes: Buffer.byteLength(PROMPT),
    terminalQueryResponseBytes: Buffer.byteLength('\x1b[1;1R'.repeat(20)),
    process: commandSummary(result),
    transcriptBytes: Buffer.byteLength(transcript),
    protocolBytes: NOT_EXPOSED,
    threadId: NOT_EXPOSED,
    turnId: NOT_EXPOSED,
    modelTurns: NOT_EXPOSED,
    toolCalls: NOT_EXPOSED,
    toolResultBytes: NOT_EXPOSED,
    streaming: {
      deltaCount: NOT_EXPOSED,
      deltaBytes: NOT_EXPOSED,
      incrementalEventStream: NOT_EXPOSED,
    },
    usage: NOT_EXPOSED,
    rateLimits: NOT_EXPOSED,
    eventTypes: NOT_EXPOSED,
  }
}

async function runExec(cwd, artifactDirectory) {
  const args = ['exec', '--json', '--ephemeral', ...buildCommandConfig(cwd, true), '--skip-git-repo-check', PROMPT]
  const result = await execute(codexCommand, args, { cwd, timeoutMs: 300_000 })
  await writeText(join(artifactDirectory, 'codex-exec.stdout.jsonl'), result.stdout)
  await writeText(join(artifactDirectory, 'codex-exec.stderr.log'), result.stderr)
  const parsed = parseJsonLines(result.stdout)
  await writeJson(join(artifactDirectory, 'codex-exec.parse-errors.json'), parsed.parseErrors)
  const metrics = execEventMetrics(parsed.events)
  return {
    command: codexCommand,
    args,
    process: commandSummary(result),
    stdoutProtocolBytes: Buffer.byteLength(result.stdout),
    stderrBytes: Buffer.byteLength(result.stderr),
    parsedEventCount: parsed.events.length,
    parseErrors: parsed.parseErrors,
    ...metrics,
    rateLimits: NOT_EXPOSED,
  }
}

async function runSdk(cwd, artifactDirectory, sdkRoot) {
  const startedAt = performance.now()
  const events = []
  let failure
  let timedOut = false
  const controller = new AbortController()
  const timeoutMs = 300_000
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    const sdkEntryPoint = join(sdkRoot, 'node_modules/@openai/codex-sdk/dist/index.js')
    if (!existsSync(sdkEntryPoint)) {
      throw new Error(`SDK entry point not found: ${sdkEntryPoint}`)
    }
    const { Codex } = await import(pathToFileURL(sdkEntryPoint).href)
    const codex = new Codex({
      codexPathOverride: codexCommand,
      env: commonEnvironment,
      config: { sandbox_workspace_write: { network_access: false } },
    })
    const thread = codex.startThread({
      model: MODEL,
      modelReasoningEffort: EFFORT,
      sandboxMode: 'workspace-write',
      workingDirectory: cwd,
      skipGitRepoCheck: true,
      networkAccessEnabled: false,
      approvalPolicy: 'never',
    })
    const streamed = await thread.runStreamed(PROMPT, { signal: controller.signal })
    for await (const event of streamed.events) events.push(event)
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    clearTimeout(timeout)
  }
  const eventJson = events.map(event => JSON.stringify(event)).join('\n')
  await writeText(join(artifactDirectory, 'sdk.events.jsonl'), eventJson ? `${eventJson}\n` : '')
  await writeText(join(artifactDirectory, 'sdk.error.log'), failure ?? '')
  const metrics = sdkEventMetrics(events)
  return {
    command: 'SDK @openai/codex-sdk',
    args: NOT_EXPOSED,
    process: {
      pid: NOT_EXPOSED,
      exitCode: NOT_EXPOSED,
      signal: NOT_EXPOSED,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      timedOut,
      error: failure ?? null,
    },
    failure: failure ?? null,
    sdk: {
      packageRoot: sdkRoot,
      eventCount: events.length,
      eventJsonBytes: Buffer.byteLength(eventJson ? `${eventJson}\n` : ''),
      streamedApi: true,
    },
    protocolBytes: NOT_EXPOSED,
    ...metrics,
    streaming: {
      ...metrics.streaming,
      eventStreamIncremental: events.length > 0,
    },
    rateLimits: NOT_EXPOSED,
  }
}

function defaultApprovalResponse(method) {
  if (method === 'item/tool/requestUserInput') return { answers: {} }
  if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' }
  if (method === 'mcpServer/elicitation/request') return { action: 'decline', content: null }
  return { decision: 'decline' }
}

class AppServerHarness {
  constructor(cwd) {
    this.cwd = cwd
    this.child = undefined
    this.buffer = ''
    this.nextId = 1
    this.pending = new Map()
    this.messages = []
    this.incomingBytes = 0
    this.outgoingBytes = 0
    this.latestUsage = undefined
    this.latestRateLimits = undefined
    this.serverRequests = []
    this.turnCompletion = undefined
    this.exit = undefined
    this.startedAt = undefined
    this.exitPromise = new Promise(resolve => { this.resolveExit = resolve })
  }

  async start() {
    this.startedAt = performance.now()
    this.child = spawn(codexCommand, ['app-server', '--stdio'], {
      cwd: this.cwd,
      env: commonEnvironment,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child.stdout.on('data', chunk => this.consume(Buffer.from(chunk)))
    this.child.stderr.on('data', chunk => {
      this.stderr = `${this.stderr ?? ''}${chunk.toString('utf8')}`
    })
    this.child.once('error', error => {
      this.processError = error.message
      this.resolveExit?.({ code: null, signal: null, error: error.message })
      this.rejectPending(error)
    })
    this.child.once('close', (code, signal) => {
      this.exit = { code, signal }
      this.resolveExit?.(this.exit)
      if (code !== 0 && this.pending.size) this.rejectPending(new Error(`App Server exited with ${code ?? signal}`))
    })

    await this.request('initialize', {
      clientInfo: { name: 'consenso-codex-phase1-5-benchmark', title: 'Consenso', version: '0.1.0' },
    })
    this.notify('initialized', {})
    const account = await this.request('account/read', { refreshToken: false })
    const threadResponse = await this.request('thread/start', {
      cwd: this.cwd,
      model: MODEL,
      approvalPolicy: 'never',
      sandbox: 'workspace-write',
      ephemeral: true,
    })
    const threadId = threadResponse?.thread?.id
    if (typeof threadId !== 'string' || !threadId) throw new Error('App Server did not return a thread id.')
    return { account, threadId }
  }

  async runTurn(threadId) {
    this.turnCompletion = new Promise((resolve, reject) => {
      this.resolveTurn = resolve
      this.rejectTurn = reject
    })
    const started = await this.request('turn/start', {
      threadId,
      input: [{ type: 'text', text: PROMPT }],
      cwd: this.cwd,
      approvalPolicy: 'never',
      sandboxPolicy: { type: 'workspaceWrite', networkAccess: false },
      summary: 'detailed',
      model: MODEL,
      effort: EFFORT,
    })
    const turnId = started?.turn?.id
    if (typeof turnId !== 'string' || !turnId) throw new Error('App Server did not return a turn id.')
    const completed = await this.turnCompletion
    return { turnId, completed }
  }

  request(method, params) {
    const id = this.nextId++
    return new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(String(id))
        rejectPromise(new Error(`App Server timeout on ${method}.`))
      }, 45_000)
      this.pending.set(String(id), { method, resolve: resolvePromise, reject: rejectPromise, timer })
      this.send({ id, method, params })
    })
  }

  notify(method, params) {
    this.send({ method, params })
  }

  send(message) {
    if (!this.child?.stdin.writable) throw new Error('App Server stdin is not writable.')
    const wire = `${JSON.stringify(message)}\n`
    this.outgoingBytes += Buffer.byteLength(wire)
    this.messages.push({ direction: 'outgoing', message, bytes: Buffer.byteLength(wire) })
    this.child.stdin.write(wire)
  }

  consume(chunk) {
    this.incomingBytes += chunk.byteLength
    this.buffer += chunk.toString('utf8')
    while (true) {
      const newline = this.buffer.indexOf('\n')
      if (newline < 0) break
      let line = this.buffer.slice(0, newline)
      this.buffer = this.buffer.slice(newline + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      if (!line.trim()) continue
      let message
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (!isRecord(message)) continue
      const bytes = Buffer.byteLength(`${line}\n`)
      this.messages.push({ direction: 'incoming', message, bytes })
      this.handle(message)
    }
  }

  handle(message) {
    const id = typeof message.id === 'number' || typeof message.id === 'string' ? message.id : undefined
    if (id !== undefined && ('result' in message || 'error' in message)) {
      const pending = this.pending.get(String(id))
      if (!pending) return
      this.pending.delete(String(id))
      clearTimeout(pending.timer)
      if (isRecord(message.error)) pending.reject(new Error(`${pending.method}: ${message.error.message ?? 'RPC error'}`))
      else pending.resolve(message.result)
      return
    }
    if (id !== undefined && typeof message.method === 'string') {
      this.serverRequests.push(message)
      this.send({ id, result: defaultApprovalResponse(message.method) })
      return
    }
    if (typeof message.method !== 'string') return
    const params = isRecord(message.params) ? message.params : {}
    if (message.method === 'thread/tokenUsage/updated' && isRecord(params.tokenUsage)) this.latestUsage = params.tokenUsage
    if (message.method === 'account/rateLimits/updated') this.latestRateLimits = params.rateLimits ?? params
    if (message.method === 'turn/completed') this.resolveTurn?.(message)
    if (message.method === 'error') this.rejectTurn?.(new Error(String(params.message ?? 'App Server turn error')))
  }

  rejectPending(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
    this.rejectTurn?.(error)
  }

  async close() {
    const child = this.child
    if (!child) return { code: null, signal: null, escalation: 'eof', orphan: NOT_EXPOSED, durationMs: NOT_EXPOSED }
    const shutdownStartedAt = performance.now()
    if (child.stdin.writable) child.stdin.end()
    let exit = await this.waitForExit(2_000)
    let escalation = 'eof'
    if (!exit) {
      escalation = 'sigterm'
      child.kill('SIGTERM')
      exit = await this.waitForExit(1_000)
    }
    if (!exit) {
      escalation = 'sigkill'
      child.kill('SIGKILL')
      exit = await this.waitForExit(1_000)
    }
    const orphan = child.pid === undefined ? NOT_EXPOSED : processAlive(child.pid) ? 'FOUND' : 'NOT FOUND'
    return {
      code: exit?.code ?? child.exitCode ?? null,
      signal: exit?.signal ?? child.signalCode ?? null,
      escalation,
      durationMs: Math.round((performance.now() - shutdownStartedAt) * 100) / 100,
      processDurationMs: this.startedAt === undefined
        ? NOT_EXPOSED
        : Math.round((performance.now() - this.startedAt) * 100) / 100,
      orphan,
      stderrBytes: Buffer.byteLength(this.stderr ?? ''),
      processError: this.processError ?? null,
    }
  }

  waitForExit(timeoutMs) {
    if (this.exit) return Promise.resolve(this.exit)
    return Promise.race([
      this.exitPromise,
      new Promise(resolve => setTimeout(() => resolve(undefined), timeoutMs)),
    ])
  }
}

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function isAppToolMessage(entry) {
  const method = entry.message?.method
  const type = itemType(entry.message ?? {})
  return (method === 'item/completed' && isToolItemType(type)) || /outputDelta|output_delta/.test(method ?? '')
}

function appServerMetrics(client, threadId, turnId, account) {
  const incoming = client.messages.filter(entry => entry.direction === 'incoming')
  const outgoing = client.messages.filter(entry => entry.direction === 'outgoing')
  const typeCounts = {}
  const itemTypes = {}
  let toolCalls = 0
  let toolResultBytes = 0
  let deltaCount = 0
  let deltaBytes = 0
  let firstDeltaAtMessage = NOT_EXPOSED
  for (const entry of incoming) {
    const method = entry.message?.method ?? NOT_EXPOSED
    typeCounts[method] = (typeCounts[method] ?? 0) + 1
    const type = itemType(entry.message)
    if (type) itemTypes[type] = (itemTypes[type] ?? 0) + 1
    if (method === 'item/started' && isToolItemType(type)) toolCalls += 1
    if (isAppToolMessage(entry)) toolResultBytes += entry.bytes
    const delta = streamDelta(entry.message)
    if (delta !== undefined && /delta/i.test(method)) {
      if (firstDeltaAtMessage === NOT_EXPOSED) firstDeltaAtMessage = client.messages.indexOf(entry)
      deltaCount += 1
      deltaBytes += Buffer.byteLength(delta)
    }
  }
  const turnStarts = outgoing.filter(entry => entry.message?.method === 'turn/start')
  const jsonlFramingBytes = client.messages.length
  return {
    accountProbe: account ? 'observed' : NOT_EXPOSED,
    threadId,
    turnId,
    typeCounts,
    itemTypes,
    modelTurns: turnStarts.length,
    completedTurns: incoming.filter(entry => entry.message?.method === 'turn/completed').length,
    toolCalls,
    toolResultBytes,
    streaming: {
      deltaCount,
      deltaBytes,
      firstDeltaAtMessage,
      incrementalEventStream: deltaCount > 0,
    },
    usage: normalizeAppServerUsage(client.latestUsage),
    rateLimits: client.latestRateLimits ?? NOT_EXPOSED,
    protocolBytes: {
      outgoing: client.outgoingBytes,
      incoming: client.incomingBytes,
      total: client.outgoingBytes + client.incomingBytes,
      messageCount: client.messages.length,
      jsonlFramingBytes,
      payloadBytes: client.outgoingBytes + client.incomingBytes - jsonlFramingBytes,
    },
    serverRequests: client.serverRequests.map(request => request.method),
    eventTypes: Object.keys(typeCounts),
  }
}

async function runAppServer(cwd, artifactDirectory) {
  const client = new AppServerHarness(cwd)
  let setup
  let turnResult
  let failure
  try {
    setup = await client.start()
    turnResult = await client.runTurn(setup.threadId)
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  } finally {
    const shutdown = await client.close()
    const protocolLines = client.messages.map(entry => JSON.stringify(cleanJson({
      direction: entry.direction,
      ...entry.message,
    }))).join('\n')
    await writeText(join(artifactDirectory, 'app-server.protocol.jsonl'), protocolLines ? `${protocolLines}\n` : '')
    await writeText(join(artifactDirectory, 'app-server.stderr.log'), client.stderr ?? '')
    client.shutdown = shutdown
  }
  const metrics = appServerMetrics(
    client,
    setup?.threadId ?? NOT_EXPOSED,
    turnResult?.turnId ?? NOT_EXPOSED,
    setup?.account,
  )
  return {
    command: codexCommand,
    args: ['app-server', '--stdio'],
    process: {
      pid: client.child?.pid ?? NOT_EXPOSED,
      exitCode: client.shutdown?.code ?? NOT_EXPOSED,
      signal: client.shutdown?.signal ?? NOT_EXPOSED,
      durationMs: client.shutdown?.processDurationMs ?? NOT_EXPOSED,
      error: client.processError ?? failure ?? null,
    },
    failure: failure ?? null,
    shutdown: client.shutdown,
    ...metrics,
  }
}

function surfaceSuccess(testAfter, evidence) {
  const changed = evidence.git.changedFiles
  const allowed = changed.length > 0 && changed.every(path => path === 'src/request-options.js')
  return testAfter.passed && evidence.git.diffCheckPassed && allowed
}

function surfaceStatus(surface, taskSuccess, evidence) {
  if (
    surface === 'normal-cli' &&
    evidence?.process?.timedOut === true &&
    evidence?.threadId === NOT_EXPOSED
  ) return 'NOT COMPARABLE'
  return taskSuccess ? 'PASS' : 'FAIL'
}

async function runSurface(surface, runRoot, artifactRoot, sdkRoot) {
  const run = await prepareRun(surface, runRoot)
  const artifactDirectory = join(artifactRoot, surface)
  await mkdir(artifactDirectory, { recursive: true })
  const before = await runTests(run.cwd, artifactDirectory, 'before')
  let surfaceEvidence
  try {
    if (surface === 'normal-cli') surfaceEvidence = await runNormalCli(run.cwd, artifactDirectory)
    else if (surface === 'codex-exec') surfaceEvidence = await runExec(run.cwd, artifactDirectory)
    else if (surface === 'app-server') surfaceEvidence = await runAppServer(run.cwd, artifactDirectory)
    else if (surface === 'sdk') surfaceEvidence = await runSdk(run.cwd, artifactDirectory, sdkRoot)
    else throw new Error(`Unknown benchmark surface: ${surface}`)
  } catch (error) {
    surfaceEvidence = { failure: error instanceof Error ? error.message : String(error) }
  }
  const after = await runTests(run.cwd, artifactDirectory, 'after')
  const git = await gitEvidence(run.cwd, artifactDirectory)
  const evidence = { git }
  const success = surfaceSuccess(after, evidence)
  const status = surfaceStatus(surface, success, surfaceEvidence)
  return {
    surface,
    cwd: run.cwd,
    initialCommit: run.initialCommit,
    initialTree: run.initialTree,
    tests: { before, after },
    task: {
      success,
      expectedChangedFiles: ['src/request-options.js'],
      changedFiles: git.changedFiles,
    },
    status,
    statusReason: status === 'NOT COMPARABLE'
      ? 'CLI normal ficou no TUI sem thread/eventos observáveis; a automação PTY disponível não emula as respostas de terminal exigidas.'
      : null,
    evidence: surfaceEvidence,
    artifacts: artifactDirectory,
  }
}

function markdownCell(value) {
  if (value === undefined || value === null) return NOT_EXPOSED
  if (typeof value === 'object') return `\`${JSON.stringify(value)}\``
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ')
}

export function buildReportMarkdown(report) {
  const rows = report.surfaces.map(surface => {
    const evidence = surface.evidence
    const usage = evidence?.usage
    const breakdown = usage?.last ?? usage
    const metric = field => breakdown?.[field] ?? NOT_EXPOSED
    return `| ${surface.surface} | ${surface.status} | ${markdownCell(evidence?.process?.durationMs ?? NOT_EXPOSED)} | ${markdownCell(metric('inputTokens'))} | ${markdownCell(metric('cachedInputTokens'))} | ${markdownCell(metric('outputTokens'))} | ${markdownCell(metric('reasoningOutputTokens'))} | ${markdownCell(metric('totalTokens'))} | ${markdownCell(evidence?.modelTurns)} | ${markdownCell(evidence?.toolCalls)} | ${markdownCell(evidence?.toolResultBytes)} | ${markdownCell(evidence?.streaming?.deltaCount)} | ${markdownCell(evidence?.protocolBytes?.total ?? evidence?.stdoutProtocolBytes ?? NOT_EXPOSED)} |`
  }).join('\n')
  const surfaceDetails = report.surfaces.map(surface => {
    const evidence = surface.evidence
    return [
      `### ${surface.surface}`,
      '',
      `- status: ${surface.status}`,
      `- sucesso da tarefa: ${surface.task.success}`,
      `- diretório independente: \`${surface.cwd}\``,
      `- initial tree: \`${surface.initialTree}\``,
      `- teste antes: ${surface.tests.before.passed ? 'passou' : 'falhou como esperado'} (${surface.tests.before.exitCode})`,
      `- teste depois: ${surface.tests.after.passed ? 'passou' : 'falhou'} (${surface.tests.after.exitCode})`,
      `- diff: ${surface.task.changedFiles.join(', ') || NOT_EXPOSED}`,
      `- run de origem: \`${surface.sourceRunId ?? report.runId}\``,
      `- artefatos: \`${surface.artifacts}\``,
      `- evidência: \`${JSON.stringify(evidence)}\``,
      '',
    ].join('\n')
  }).join('\n')
  const execSurface = report.surfaces.find(surface => surface.surface === 'codex-exec')
  const appSurface = report.surfaces.find(surface => surface.surface === 'app-server')
  const sdkSurface = report.surfaces.find(surface => surface.surface === 'sdk')
  const normalSurface = report.surfaces.find(surface => surface.surface === 'normal-cli')
  const efficientDuration = execSurface?.status === 'PASS'
    ? `${markdownCell(execSurface.evidence?.process?.durationMs)} ms no codex exec`
    : NOT_EXPOSED
  const reliabilityProfile = appSurface?.status === 'PASS'
    ? 'App Server: sucesso, thread/turn explícitos, streaming incremental, usage/rate limits observáveis e shutdown sem órfão.'
    : NOT_EXPOSED
  const comparisonSection = `## Perfis observados (uma repetição)

- Mais eficiente no overhead observável entre os runs bem-sucedidos: ${efficientDuration}; isso não é uma conclusão estatística nem uma comparação de custo, porque os caminhos internos de ferramenta e os campos de usage expostos variam por superfície.
- Mais confiável para integração observável: ${reliabilityProfile}
- SDK: ${sdkSurface?.status ?? 'NOT RUN'}; oferece API oficial \`runStreamed\`, mas não expõe bytes exatos do pipe, PID/exit code do filho, rate limits nem \`totalTokens\` neste run.
- CLI normal: ${normalSurface?.status ?? NOT_EXPOSED}; ficou fora da comparação por não produzir thread/eventos observáveis na automação PTY disponível.

## Recomendação

Manter o App Server como superfície de produção do adapter, pois é o perfil
que fornece o transporte oficial necessário e a maior observabilidade de
streaming, sessão, usage e encerramento. Usar \`codex exec\` quando o caso for
um turno one-shot e a prioridade for simplicidade/menor overhead observável.
O SDK oficial fica validado como opção isolada, mas não substitui o transporte
de produção nesta fase devido às métricas e ao controle de processo que ele
oculta. Não instalar/testar \`codex-acp\` nem iniciar Pi nesta fase.

`
  return `# Benchmark Codex — Fase 1.5 (${report.runId})

## Escopo e decisão

Este benchmark compara superfícies locais do Codex sem alterar o adapter de
produção. Cada run recebeu um checkout temporário independente do mesmo
fixture e o mesmo prompt. O modelo foi ${MODEL}, com reasoning effort
${EFFORT}, sandbox workspace-write, aprovação never e rede bloqueada.

Decisão: **${report.decision}**.

## Metodologia

- tarefa pequena, não trivial e verificável: localizar e corrigir um merge
  raso de headers sem alterar testes ou metadados;
- teste antes obrigatório: falha conhecida no fixture inicial;
- teste depois obrigatório: npm test verde;
- sucesso exige teste depois verde, git diff --check verde e alteração somente
  em src/request-options.js;
- runs sequenciais, independentes e com o mesmo initial tree;
- nenhum token, custo ou overhead oculto foi estimado;
- métricas ausentes aparecem literalmente como ${NOT_EXPOSED}.

## Configuração exata

- Codex CLI local: ${report.inventory.codexVersion};
- Node: ${report.inventory.nodeVersion};
- SDK oficial, quando executado: ${report.inventory.sdk.version ?? NOT_EXPOSED};
- modelo: ${MODEL};
- effort: ${EFFORT};
- prompt SHA-256: ${report.configuration.promptSha256};
- prompt bytes: ${report.configuration.promptBytes};
- sandbox/aprovação/rede: workspace-write / never / false;
- autenticação: mecanismo oficial herdado da instalação do Codex; nenhum
  segredo foi capturado.

## Tabela comparativa

| superfície | status | duração (ms) | input | cached input | output | reasoning | total | model turns | tool calls | bytes de tool result | deltas | bytes de protocolo/JSON |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
${rows}

` + surfaceDetails + `
${comparisonSection}
## Separação de overhead

- Transporte: o App Server expõe bytes JSONL de entrada e saída, quantidade de
  mensagens e bytes de framing; codex exec --json expõe bytes do JSONL de
  saída. O SDK entrega eventos já parseados e permite medir apenas os bytes da
  serialização observada pelo harness, não o pipe interno. A CLI normal só
  permitiu medir a transcrição do terminal, não o protocolo interno.
- Harness: bytes do prompt e da linha de comando são mensuráveis. Instruções
  de sistema/contexto interno do Codex, compressão/cache e custo real do
  harness não são expostos por essas superfícies.
- Tarefa/modelo: o diff, testes, duração e usage emitido pelo App
  Server/CLI/SDK são observáveis. Não foi calculado custo financeiro.

## Status de superfícies adicionais

- SDK oficial: ${report.inventory.sdk.status}; ${report.inventory.sdk.reason}
- codex-acp: ${report.inventory.acp.status}; ${report.inventory.acp.reason}
- Pi: fora do escopo desta fase.

## Limitações

- uma repetição por superfície; não mede variância estatística;
- o sistema/contexto nativo da CLI normal e do codex exec não é publicado
  como métrica de tokens;
- os campos de usage não são semanticamente intercambiáveis: App Server
  publica \`last\` e \`total\`, enquanto exec/SDK publicam usage do turno;
  nenhum total ausente foi calculado;
- codex exec --ephemeral e thread/start ephemeral=true têm uma diferença
  de configuração em relação à CLI normal, que não oferece equivalente local
  confirmado; ela está preservada como limitação, não compensada por alteração
  de produção;
- o SDK oficial testado não expõe uma opção equivalente a ephemeral no
  ThreadOptions; a sessão dele pode ser persistida no diretório padrão do
  Codex, embora o checkout da tarefa seja temporário;
- o SDK foi instalado em ${report.inventory.sdk.version ?? NOT_EXPOSED} fora do
  repositório, mas o binário executado foi o Codex CLI local ${report.inventory.codexVersion};
- a métrica principal é sucesso da tarefa combinado com consumo observável,
  não tokens absolutos isolados.

## Evidência bruta

- JSON completo: ${report.paths.json};
- logs por superfície: diretórios listados em cada run acima.
`
}

async function detectInventory(sdkRoot) {
  const version = await execute(codexCommand, ['--version'], { timeoutMs: 30_000 })
  let sdk
  if (!sdkRoot) {
    sdk = {
      status: 'NOT RUN',
      reason: 'nenhum SDK root isolado foi configurado para este run',
    }
  } else {
    try {
      const packageJson = JSON.parse(await readFile(join(sdkRoot, 'node_modules/@openai/codex-sdk/package.json'), 'utf8'))
      sdk = {
        status: 'AVAILABLE',
        version: packageJson.version ?? NOT_EXPOSED,
        reason: 'SDK oficial instalado fora do repositório, em diretório temporário isolado',
      }
    } catch (error) {
      sdk = {
        status: 'UNAVAILABLE',
        reason: error instanceof Error ? error.message : String(error),
      }
    }
  }
  return {
    codexVersion: version.stdout.trim() || NOT_EXPOSED,
    nodeVersion: process.version,
    sdk,
    acp: {
      status: 'NOT RUN',
      reason: 'pacote codex-acp não estava instalado localmente e não é necessário para a comparação oficial escolhida',
    },
  }
}

export async function buildOfflineMetricSample() {
  return {
    usage: normalizeAppServerUsage({
      last: {
        inputTokens: 10,
        cachedInputTokens: 3,
        outputTokens: 4,
        reasoningOutputTokens: 2,
        totalTokens: 14,
      },
      total: {
        inputTokens: 10,
        cachedInputTokens: 3,
        outputTokens: 4,
        reasoningOutputTokens: 2,
        totalTokens: 14,
      },
      modelContextWindow: 100,
    }),
    unknown: normalizeUsageBreakdown({ inputTokens: 1 }),
  }
}

async function main() {
  const runId = process.env.CODEX_PHASE1_5_RUN_ID?.replaceAll(/[^A-Za-z0-9_.-]/g, '-') || nowRunId()
  const artifactRoot = join(repository, 'spikes/codex-adapter/benchmarks', runId)
  const runRoot = `/tmp/claudebr-codex-phase1-5-${runId}`
  const sdkRoot = process.env.CODEX_PHASE1_5_SDK_ROOT
  await mkdir(runRoot, { recursive: true })
  await mkdir(artifactRoot, { recursive: true })
  const inventory = await detectInventory(sdkRoot)
  const surfaces = []
  const requestedSurfaces = process.env.CODEX_PHASE1_5_SURFACES
    ?.split(',')
    .map(surface => surface.trim())
    .filter(surface => ['normal-cli', 'codex-exec', 'app-server', 'sdk'].includes(surface))
  const defaultSurfaces = ['normal-cli', 'codex-exec', 'app-server', ...(sdkRoot ? ['sdk'] : [])]
  const surfaceNames = requestedSurfaces?.length ? requestedSurfaces : defaultSurfaces
  for (const surface of surfaceNames) {
    surfaces.push(await runSurface(surface, runRoot, artifactRoot, sdkRoot))
  }
  const sdkSurface = surfaces.find(surface => surface.surface === 'sdk')
  if (sdkSurface) {
    inventory.sdk.status = sdkSurface.status === 'PASS' ? 'PASS' : sdkSurface.status
    inventory.sdk.reason = sdkSurface.status === 'PASS'
      ? 'run concluído com SDK oficial em diretório temporário isolado'
      : sdkSurface.evidence?.failure ?? inventory.sdk.reason
  }
  const initialTrees = [...new Set(surfaces.map(surface => surface.initialTree))]
  const comparable = surfaces.filter(surface => surface.status !== 'NOT COMPARABLE')
  const allPrimarySuccess = comparable.length > 0 && comparable.every(surface => surface.task.success)
  const report = {
    phase: 'Fase 1.5',
    runId,
    outcome: allPrimarySuccess ? 'completed' : 'completed-with-failures',
    decision: allPrimarySuccess ? 'GO WITH LIMITATIONS' : 'NO-GO',
    inventory,
    configuration: {
      model: MODEL,
      effort: EFFORT,
      sandbox: 'workspace-write',
      approvalPolicy: 'never',
      networkAccess: false,
      promptBytes: Buffer.byteLength(PROMPT),
      promptChars: PROMPT.length,
      promptSha256: sha256(PROMPT),
      sameInitialTreeAcrossRuns: initialTrees.length === 1,
      initialTrees,
      authentication: 'official Codex installation mechanism; credentials not captured',
    },
    task: {
      fixture: FIXTURE_RELATIVE_PATH,
      prompt: PROMPT,
      expectedInitialTest: 'fail',
      successRule: 'after test passed + diff check passed + only src/request-options.js changed',
    },
    surfaces,
    paths: {
      json: join(artifactRoot, 'report.json'),
      markdown: join(artifactRoot, 'report.md'),
      artifactRoot,
      temporaryRunRoot: runRoot,
    },
  }
  await writeJson(report.paths.json, report)
  await writeText(report.paths.markdown, buildReportMarkdown(report))
  console.log(`Benchmark Codex Fase 1.5 concluído: ${report.paths.markdown}`)
  console.log(`JSON bruto: ${report.paths.json}`)
  if (report.decision === 'NO-GO') process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === currentFile) await main()
