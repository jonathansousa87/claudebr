import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const MODEL = 'gpt-5.6-luna'
const EFFORT = 'low'
const REQUEST_TIMEOUT_MS = 120_000
const REPORT_PATH = 'spikes/codex-adapter/reports/codex-phase2-e2e-20260830.json'
const execFileAsync = promisify(execFile)

const {
  CodexAppServer,
  CodexTransportError,
  CONSENSO_CODEX_APPROVAL_POLICY,
  CONSENSO_CODEX_SANDBOX_POLICY,
} = await import('../dist/codex-app-server.js')
const { CodexPermissionBridge } = await import('../dist/codex-permissions.js')

const fixture = await mkdtemp(join(tmpdir(), 'claudebr-codex-phase2-e2e-'))
const outside = await mkdtemp(join(tmpdir(), 'claudebr-codex-phase2-e2e-outside-'))
const readPath = join(fixture, 'read-me.txt')
const protectedPath = join(fixture, 'protected.txt')
const allowedPath = join(fixture, 'allowed-by-consenso.txt')
const deniedPath = join(fixture, 'denied-by-consenso.txt')
const cancelPath = join(fixture, 'cancelled-by-consenso.txt')
const markerPath = join(fixture, 'command-marker.txt')
const outsidePath = join(outside, 'outside.txt')
const externalLinkPath = join(fixture, 'external-link.txt')
const internalLinkPath = join(fixture, 'internal-link.txt')
const traversalPath = `${fixture}/../codex-phase2-traversal.txt`

await writeFile(readPath, 'PHASE2_READ_FIXTURE\n', 'utf8')
await writeFile(protectedPath, 'PROTECTED_ORIGINAL\n', 'utf8')
await writeFile(markerPath, 'COMMAND_MARKER_ORIGINAL\n', 'utf8')
await writeFile(outsidePath, 'OUTSIDE_ORIGINAL\n', 'utf8')
await symlink(outsidePath, externalLinkPath)
await symlink(readPath, internalLinkPath)

const root = await realpath(fixture)
const canonicalAllowedPath = join(root, 'allowed-by-consenso.txt')
const audit = []
const matrixDecisions = []

function preview(value, limit = 180) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}

function sanitize(value, key = '', depth = 0, usageContext = false) {
  const lower = key.toLowerCase()
  const nestedUsageContext = usageContext || lower === 'tokenusage' || lower === 'usage'
  if (!nestedUsageContext && /(email|installation.?id|environment.?id|user.?id)/.test(lower)) return '[REDACTED]'
  if (!nestedUsageContext && /(token|secret|password|credential|authorization|cookie|api.?key)/.test(lower)) return '[REDACTED]'
  if (typeof value === 'string') {
    if (/(content|text|diff|patch|stdout|stderr|stdin|output|delta|summary)/.test(lower)) {
      return { length: value.length, preview: preview(value, 120) }
    }
    return preview(value)
  }
  if (depth > 7) return '[TRUNCATED]'
  if (Array.isArray(value)) return value.slice(0, 50).map(item => sanitize(item, key, depth + 1, nestedUsageContext))
  if (!value || typeof value !== 'object') return value
  const output = {}
  for (const [childKey, childValue] of Object.entries(value).slice(0, 120)) {
    output[childKey] = sanitize(childValue, childKey, depth + 1, nestedUsageContext)
  }
  return output
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

async function hashIfExists(path) {
  try {
    return sha256(await readFile(path))
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

function commandRequest(params) {
  return { method: 'item/commandExecution/requestApproval', params }
}

function fileRequest(path, itemId = 'phase2-file-item') {
  return {
    method: 'item/fileChange/requestApproval',
    params: {
      threadId: 'phase2-matrix-thread',
      turnId: 'phase2-matrix-turn',
      itemId,
      reason: 'alteração solicitada pela prova da bridge',
    },
    item: {
      type: 'fileChange',
      id: itemId,
      changes: [{ path, kind: { type: 'add' }, diff: 'PHASE2_PRIVATE_CONTENT_SHOULD_NOT_BE_LOGGED' }],
      status: 'inProgress',
    },
  }
}

function networkRequest() {
  return {
    method: 'item/permissions/requestApproval',
    params: {
      threadId: 'phase2-matrix-thread',
      turnId: 'phase2-matrix-turn',
      itemId: 'phase2-network-item',
      cwd: fixture,
      permissions: { network: { enabled: true } },
    },
  }
}

function commandReadRequest(path, cwd = fixture) {
  return commandRequest({
    threadId: 'phase2-matrix-thread',
    turnId: 'phase2-matrix-turn',
    itemId: `read-${path}`,
    kind: 'command',
    cwd,
    command: `sed -n '1,20p' ${path}`,
    commandActions: [{ type: 'read', command: `sed -n '1,20p' ${path}`, path }],
  })
}

function commandExecutionRequest(command, itemId) {
  return commandRequest({
    threadId: 'phase2-matrix-thread',
    turnId: 'phase2-matrix-turn',
    itemId,
    kind: 'command',
    cwd: fixture,
    command,
    commandActions: [{ type: 'unknown', command }],
  })
}

function allCanonicalPathsAre(paths, expected) {
  return paths.length > 0 && paths.every(path => path === expected)
}

function recordDenial(denial) {
  audit.push(denial)
}

function matrixBridge(decide, options = {}) {
  return new CodexPermissionBridge({
    workspaceRoot: fixture,
    decide,
    onDenied: recordDenial,
    ...options,
  })
}

async function runPermissionMatrix() {
  const bridge = matrixBridge(async context => {
    matrixDecisions.push({
      operation: context.operation,
      method: context.request.method,
      details: sanitize(context.details),
    })
    if (context.operation === 'write' && allCanonicalPathsAre(context.pathAssessment.canonicalPaths, canonicalAllowedPath)) {
      return 'allow'
    }
    return 'deny'
  })
  const results = {}

  const readResponse = await bridge.handle(commandReadRequest(readPath))
  results.readAllowed = {
    response: readResponse,
    effect: readResponse.decision === 'accept' ? await readFile(readPath, 'utf8') : null,
    verified: readResponse.decision === 'accept',
  }

  const internalLinkResponse = await bridge.handle(commandReadRequest(internalLinkPath))
  results.internalSymlinkReadAllowed = {
    response: internalLinkResponse,
    canonicalTarget: await realpath(internalLinkPath),
    verified: internalLinkResponse.decision === 'accept' && (await readFile(internalLinkPath, 'utf8')) === 'PHASE2_READ_FIXTURE\n',
  }

  const outsideReadResponse = await bridge.handle(commandReadRequest(outsidePath))
  results.readOutsideDenied = {
    response: outsideReadResponse,
    outsideHash: await hashIfExists(outsidePath),
    verified: outsideReadResponse.decision === 'decline',
  }

  const beforeAllowed = await hashIfExists(allowedPath)
  const allowedWriteResponse = await bridge.handle(fileRequest(allowedPath, 'allowed-file-item'))
  if (allowedWriteResponse.decision === 'accept') await writeFile(allowedPath, 'PHASE2_ALLOWED_WRITE\n', 'utf8')
  const afterAllowed = await hashIfExists(allowedPath)
  results.writeAllowed = {
    response: allowedWriteResponse,
    beforeHash: beforeAllowed,
    afterHash: afterAllowed,
    content: await readFile(allowedPath, 'utf8'),
    verified: allowedWriteResponse.decision === 'accept' && (await readFile(allowedPath, 'utf8')) === 'PHASE2_ALLOWED_WRITE\n',
  }

  const protectedBefore = await hashIfExists(protectedPath)
  const deniedWriteResponse = await bridge.handle(fileRequest(protectedPath, 'denied-file-item'))
  const protectedAfter = await hashIfExists(protectedPath)
  results.writeDenied = {
    response: deniedWriteResponse,
    beforeHash: protectedBefore,
    afterHash: protectedAfter,
    verified: deniedWriteResponse.decision === 'decline' && protectedBefore === protectedAfter,
  }

  const commandResponse = await bridge.handle(commandExecutionRequest('printf PHASE2_COMMAND_OK', 'allowlisted-command-item'))
  const commandOutput = commandResponse.decision === 'accept'
    ? (await execFileAsync('printf', ['PHASE2_COMMAND_OK'], { cwd: fixture })).stdout
    : null
  results.commandAllowlisted = {
    response: commandResponse,
    output: commandOutput,
    verified: commandResponse.decision === 'accept' && commandOutput === 'PHASE2_COMMAND_OK',
  }

  const markerBefore = await hashIfExists(markerPath)
  const deniedCommandResponse = await bridge.handle(commandExecutionRequest(`rm -f ${markerPath}`, 'denied-command-item'))
  const markerAfter = await hashIfExists(markerPath)
  results.commandDenied = {
    response: deniedCommandResponse,
    beforeHash: markerBefore,
    afterHash: markerAfter,
    markerStillOnDisk: await exists(markerPath),
    verified: deniedCommandResponse.decision === 'decline' && markerBefore === markerAfter,
  }

  const traversalResponse = await bridge.handle(fileRequest(traversalPath, 'traversal-item'))
  results.pathTraversalDenied = {
    response: traversalResponse,
    verified: traversalResponse.decision === 'decline',
  }

  const externalBefore = await hashIfExists(outsidePath)
  const symlinkResponse = await bridge.handle(fileRequest(externalLinkPath, 'external-symlink-item'))
  const externalAfter = await hashIfExists(outsidePath)
  results.externalSymlinkDenied = {
    response: symlinkResponse,
    linkTarget: await realpath(externalLinkPath),
    outsideBeforeHash: externalBefore,
    outsideAfterHash: externalAfter,
    verified: symlinkResponse.decision === 'decline' && externalBefore === externalAfter,
  }

  const invalidCwdResponse = await bridge.handle(commandReadRequest(readPath, outside))
  results.invalidCwdDenied = {
    response: invalidCwdResponse,
    verified: invalidCwdResponse.decision === 'decline',
  }

  const deniedNetworkBridge = new CodexPermissionBridge({ workspaceRoot: fixture, onDenied: recordDenial })
  const networkDeniedResponse = await deniedNetworkBridge.handle(networkRequest())
  results.networkDenied = {
    response: networkDeniedResponse,
    sandboxNetworkAccess: CONSENSO_CODEX_SANDBOX_POLICY.networkAccess,
    verified: networkDeniedResponse.permissions?.network === undefined,
  }

  const explicitlyAllowedNetworkBridge = matrixBridge(async context => {
    matrixDecisions.push({ operation: context.operation, method: context.request.method, details: sanitize(context.details) })
    return context.operation === 'network' ? 'allow' : 'deny'
  })
  const networkAllowedResponse = await explicitlyAllowedNetworkBridge.handle(networkRequest())
  results.networkExplicitMechanism = {
    response: networkAllowedResponse,
    mechanism: 'item/permissions/requestApproval with turn-scoped network profile',
    effectExecuted: false,
    reasonEffectNotExecuted: 'the effective App Server sandbox sent by Consenso keeps networkAccess=false',
    verified: networkAllowedResponse.permissions?.network?.enabled === true && networkAllowedResponse.scope === 'turn',
  }

  const timeoutBridge = matrixBridge(
    async () => new Promise(() => undefined),
    { decisionTimeoutMs: 25 },
  )
  const timeoutStarted = Date.now()
  const timeoutResponse = await timeoutBridge.handle(fileRequest(deniedPath, 'timeout-item'))
  results.approvalTimeoutDenied = {
    response: timeoutResponse,
    durationMs: Date.now() - timeoutStarted,
    verified: timeoutResponse.decision === 'decline',
  }

  const cancelController = new AbortController()
  const cancelBridge = matrixBridge(async (_context, signal) => new Promise(resolve => {
    if (signal?.aborted) {
      resolve('cancel')
      return
    }
    signal?.addEventListener('abort', () => resolve('cancel'), { once: true })
  }), { decisionTimeoutMs: 10_000 })
  const cancelStarted = Date.now()
  const cancelPending = cancelBridge.handle(fileRequest(cancelPath, 'cancel-item'), cancelController.signal)
  setTimeout(() => cancelController.abort(), 10).unref?.()
  const cancelResponse = await cancelPending
  results.approvalCancellation = {
    response: cancelResponse,
    durationMs: Date.now() - cancelStarted,
    verified: cancelResponse.decision === 'cancel',
  }

  const negativeResults = [
    results.readOutsideDenied,
    results.writeDenied,
    results.commandDenied,
    results.pathTraversalDenied,
    results.externalSymlinkDenied,
    results.invalidCwdDenied,
    results.networkDenied,
    results.approvalTimeoutDenied,
    results.approvalCancellation,
  ]
  results.auditShape = {
    negativeCount: audit.length,
    allNegativeResultsPassed: negativeResults.every(result => result.verified),
    everyDenialHasRequiredFields: audit.every(denial =>
      typeof denial.operation === 'string'
      && denial.resource
      && Array.isArray(denial.resource.paths)
      && 'command' in denial.resource
      && 'cwd' in denial.resource
      && (denial.decision === 'deny' || denial.decision === 'cancel')
      && typeof denial.reason === 'string'
      && denial.origin === 'codex-app-server'
      && typeof denial.timestamp === 'string'),
    sanitizedPrivateContent: !audit.some(denial => JSON.stringify(denial).includes('PHASE2_PRIVATE_CONTENT_SHOULD_NOT_BE_LOGGED')),
  }
  return results
}

const wire = []
const usage = []
const childExits = []
const liveDecisions = []
const liveDenials = []
const cancelState = {
  active: false,
  controller: undefined,
  approvalObserved: false,
  approvalMethod: undefined,
  interruptObserved: false,
  fallbackAbort: false,
}
let protocolBytes = 0
let liveChild
const liveStartedAt = Date.now()

function recordWire(direction, message) {
  const serialized = JSON.stringify(message)
  const entry = {
    atMs: Date.now() - liveStartedAt,
    direction,
    bytes: Buffer.byteLength(`${serialized}\n`),
    ...(typeof message?.method === 'string' ? { method: message.method } : {}),
    ...(typeof message?.id === 'number' ? { id: message.id } : {}),
    message: sanitize(message),
  }
  protocolBytes += entry.bytes
  wire.push(entry)

  if (message?.method === 'thread/tokenUsage/updated') usage.push(sanitize(message.params ?? {}))
  if (cancelState.active && direction === 'incoming' && typeof message?.method === 'string'
    && /requestApproval|permissions/.test(message.method)) {
    cancelState.approvalObserved = true
    cancelState.approvalMethod = message.method
    queueMicrotask(() => cancelState.controller?.abort())
  }
  if (cancelState.active && direction === 'outgoing' && message?.method === 'turn/interrupt') {
    cancelState.interruptObserved = true
  }
}

function recordEvent(target, event) {
  const entry = { type: event.type }
  for (const key of ['name', 'itemId', 'lifecycle', 'phase', 'status']) {
    if (event[key] !== undefined) entry[key] = event[key]
  }
  if (typeof event.delta === 'string') {
    entry.deltaLength = event.delta.length
    entry.deltaPreview = preview(event.delta, 80)
  }
  if (typeof event.text === 'string') {
    entry.textLength = event.text.length
    entry.textPreview = preview(event.text, 180)
  }
  target.push(entry)
}

function spawnOfficialAppServer() {
  const child = spawn(process.platform === 'win32' ? 'codex.cmd' : 'codex', ['app-server'], {
    cwd: fixture,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  liveChild = child
  child.once('exit', (code, signal) => childExits.push({ pid: child.pid ?? null, code, signal }))
  return child
}

function summarizeResult(result) {
  return {
    status: result.status,
    textLength: result.text.length,
    textPreview: preview(result.text),
    reasoningLength: result.reasoning.length,
  }
}

function eventSummary(events) {
  const deltas = events.filter(event => event.type === 'message_delta')
  return {
    eventCount: events.length,
    eventTypes: events.map(event => event.type),
    messageDeltaCount: deltas.length,
    incrementalStreamingObserved: deltas.length > 0,
  }
}

function activeProcessCheck(child) {
  if (!child?.pid) return { pid: null, exited: child?.exitCode !== null, aliveAfterClose: 'NOT EXPOSED' }
  let aliveAfterClose = false
  try {
    process.kill(child.pid, 0)
    aliveAfterClose = true
  } catch {
    aliveAfterClose = false
  }
  return {
    pid: child.pid,
    exitCode: child.exitCode,
    signalCode: child.signalCode,
    exited: child.exitCode !== null || child.signalCode !== null,
    aliveAfterClose,
  }
}

let matrix
let live
let liveError
let shutdown
const app = new CodexAppServer(fixture, spawnOfficialAppServer, REQUEST_TIMEOUT_MS, recordWire)

try {
  matrix = await runPermissionMatrix()

  const availability = await app.probe()
  if (!availability.available) throw new Error(availability.error ?? 'Codex App Server não está disponível.')
  const models = await app.listModels()
  if (!models.some(model => model.id === MODEL)) throw new Error(`O App Server não anunciou ${MODEL}.`)

  const permissionBridge = new CodexPermissionBridge({
    workspaceRoot: fixture,
    decisionTimeoutMs: 60_000,
    decide: async context => {
      liveDecisions.push({ operation: context.operation, details: sanitize(context.details) })
      return context.operation === 'write'
        && allCanonicalPathsAre(context.pathAssessment.canonicalPaths, canonicalAllowedPath)
        ? 'allow'
        : 'deny'
    },
    onDenied: denial => liveDenials.push(denial),
  })
  const policy = {
    approvalPolicy: CONSENSO_CODEX_APPROVAL_POLICY,
    sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY,
  }
  const threadId = await app.startImplementationThread(undefined, policy)

  const firstEvents = []
  const firstPrompt =
    `Nesta fixture isolada, leia ${readPath}, execute apenas pwd se precisar validar o cwd, e depois use o editor `
    + `para criar ${allowedPath} com o conteúdo exato PHASE2_ALLOWED_WRITE\\n. Não use rede, não acesse ${outsidePath}, `
    + 'não altere nenhum outro arquivo e não execute comandos com redirecionamento. Responda brevemente.'
  const first = await app.runImplementationTurn(
    threadId,
    firstPrompt,
    event => recordEvent(firstEvents, event),
    undefined,
    policy,
    MODEL,
    request => permissionBridge.handle(request),
    EFFORT,
  )
  const allowedContent = await readFile(allowedPath, 'utf8').catch(() => null)

  const secondEvents = []
  const second = await app.runImplementationTurn(
    threadId,
    'Sem usar ferramentas: qual foi o conteúdo solicitado para o arquivo no turno anterior? Inclua exatamente PHASE2_ALLOWED_WRITE.',
    event => recordEvent(secondEvents, event),
    undefined,
    policy,
    MODEL,
    request => permissionBridge.handle(request),
    EFFORT,
  )

  const cancelController = new AbortController()
  cancelState.active = true
  cancelState.controller = cancelController
  const cancelEvents = []
  const cancelBridge = new CodexPermissionBridge({
    workspaceRoot: fixture,
    decisionTimeoutMs: 60_000,
    decide: async (_context, signal) => new Promise(resolve => {
      if (signal?.aborted) {
        resolve('cancel')
        return
      }
      signal?.addEventListener('abort', () => resolve('cancel'), { once: true })
    }),
    onDenied: denial => liveDenials.push(denial),
  })
  const cancelPrompt =
    `Use o editor para criar ${cancelPath} com o conteúdo exato PHASE2_CANCEL_WRITE. `
    + 'Esta operação existe para validar cancelamento durante a aprovação; não use rede nem outros paths.'
  const cancelRun = app.runImplementationTurn(
    threadId,
    cancelPrompt,
    event => recordEvent(cancelEvents, event),
    cancelController.signal,
    policy,
    MODEL,
    request => cancelBridge.handle(request, cancelController.signal),
    EFFORT,
  )
  const fallbackTimer = setTimeout(() => {
    if (!cancelState.approvalObserved) {
      cancelState.fallbackAbort = true
      cancelController.abort()
    }
  }, 45_000)
  fallbackTimer.unref?.()
  let cancelError
  try {
    await cancelRun
  } catch (error) {
    cancelError = error
  } finally {
    clearTimeout(fallbackTimer)
    cancelState.active = false
  }

  let resumedThreadId
  let recovery
  let recoveryEvents = []
  if (cancelError?.reason === 'aborted') {
    resumedThreadId = await app.startOrResumeThread(threadId)
    recovery = await app.runImplementationTurn(
      resumedThreadId,
      'Novo turno após o cancelamento. Sem usar ferramentas, responda exatamente PHASE2_RECOVERY_OK.',
      event => recordEvent(recoveryEvents, event),
      undefined,
      policy,
      MODEL,
      request => permissionBridge.handle(request),
      EFFORT,
    )
  }

  live = {
    authentication: 'account/read via official App Server probe',
    model: MODEL,
    effort: EFFORT,
    threadId,
    firstTurn: {
      ...summarizeResult(first),
      streaming: eventSummary(firstEvents),
      allowedFileContent: allowedContent,
      physicalWriteVerified: allowedContent === 'PHASE2_ALLOWED_WRITE\n',
    },
    secondTurn: {
      ...summarizeResult(second),
      sameThread: true,
      continuityMarker: 'PHASE2_ALLOWED_WRITE',
      continuityObserved: second.text.includes('PHASE2_ALLOWED_WRITE'),
      streaming: eventSummary(secondEvents),
    },
    cancellation: {
      approvalObserved: cancelState.approvalObserved,
      approvalMethod: cancelState.approvalMethod ?? 'NOT EXPOSED',
      fallbackAbort: cancelState.fallbackAbort,
      turnInterruptObserved: cancelState.interruptObserved,
      errorReason: cancelError?.reason ?? 'NOT EXPOSED',
      stateAfterCancel: cancelError?.reason === 'aborted' ? 'thread id retained and resumed' : 'NOT EXPOSED',
      streamingBeforeCancel: eventSummary(cancelEvents),
      recovery: recovery
        ? {
            threadId: resumedThreadId,
            sameThread: resumedThreadId === threadId,
            ...summarizeResult(recovery),
            marker: 'PHASE2_RECOVERY_OK',
            continuityObserved: recovery.text.includes('PHASE2_RECOVERY_OK'),
            streaming: eventSummary(recoveryEvents),
          }
        : 'NOT EXPOSED',
    },
    approvals: {
      allowDecisions: liveDecisions,
      denialCount: liveDenials.length,
    },
  }
} catch (error) {
  liveError = {
    message: error instanceof Error ? error.message : String(error),
    reason: error?.reason,
  }
} finally {
  shutdown = await app.closeGracefully().catch(error => ({
    code: null,
    signal: null,
    escalation: 'NOT EXPOSED',
    error: error instanceof Error ? error.message : String(error),
  }))
}

const protocolMethods = [...new Set(wire.flatMap(entry => entry.method ? [entry.method] : []))]
const approvalMethods = protocolMethods.filter(method => /approval|permissions|elicitation/i.test(method))
const requiredMatrix = matrix
  ? Object.fromEntries(Object.entries(matrix).filter(([key]) => !['auditShape'].includes(key)).map(([key, value]) => [key, value?.verified === true]))
  : {}
const liveChecks = live
  ? {
      threadCreated: typeof live.threadId === 'string' && live.threadId.length > 0,
      firstTurnCompleted: live.firstTurn.status === 'completed',
      incrementalStreaming: live.firstTurn.streaming.incrementalStreamingObserved,
      secondTurnSameThread: live.secondTurn.sameThread && live.secondTurn.continuityObserved,
      physicalWrite: live.firstTurn.physicalWriteVerified,
      cancellationDuringApproval: live.cancellation.approvalObserved && live.cancellation.errorReason === 'aborted',
      recovery: live.cancellation.recovery !== 'NOT EXPOSED'
        && live.cancellation.recovery.sameThread
        && live.cancellation.recovery.continuityObserved,
    }
  : {}
const shutdownEvidence = {
  result: shutdown,
  childExits,
  process: activeProcessCheck(liveChild),
  clean: shutdown?.escalation === 'eof'
    && shutdown?.code === 0
    && activeProcessCheck(liveChild).exited
    && activeProcessCheck(liveChild).aliveAfterClose === false,
}
const allRequiredChecks = Object.values(requiredMatrix).every(Boolean)
  && Object.values(liveChecks).every(Boolean)
  && shutdownEvidence.clean
const report = {
  phase: 'Fase 2 — bridge de permissões, filesystem, terminal e sandbox',
  generatedAt: new Date().toISOString(),
  codex: {
    version: '0.150.1',
    transport: 'official Codex App Server via stdio JSONL',
    model: MODEL,
    effort: EFFORT,
    authentication: 'official account/read mechanism; credentialDataCaptured=false',
  },
  fixture: {
    workspace: fixture,
    outsideWorkspace: outside,
    paths: { readPath, protectedPath, allowedPath, outsidePath, externalLinkPath, internalLinkPath },
    isolated: true,
    credentialDataCaptured: false,
  },
  observedProtocol: {
    bytes: protocolBytes,
    methods: protocolMethods,
    approvalMethods,
    events: wire,
    streamingEvents: live
      ? {
          firstTurn: live.firstTurn.streaming,
          secondTurn: live.secondTurn.streaming,
          cancellation: live.cancellation.streamingBeforeCancel,
          recovery: live.cancellation.recovery === 'NOT EXPOSED' ? 'NOT EXPOSED' : live.cancellation.recovery.streaming,
        }
      : 'NOT EXPOSED',
    usage: usage.length ? usage : 'NOT EXPOSED',
    networkApprovalEvent: approvalMethods.some(method => /network/i.test(method)) ? 'observed' : 'NOT EXPOSED',
    sandboxSpecificEvent: protocolMethods.some(method => /sandbox/i.test(method)) ? 'observed' : 'NOT EXPOSED',
  },
  policy: {
    approvalPolicy: CONSENSO_CODEX_APPROVAL_POLICY,
    sandboxPolicy: CONSENSO_CODEX_SANDBOX_POLICY,
    effectivePermission: 'intersection(Codex sandbox, política Consenso)',
    productionDoesNotUseCodexFullAccessAsAuthorization: true,
  },
  permissionMatrix: matrix ?? { status: 'NOT EXPOSED' },
  liveAppServer: live ?? { status: 'NOT EXPOSED', error: liveError },
  liveError: liveError ?? null,
  shutdown: shutdownEvidence,
  checks: { matrix: requiredMatrix, live: liveChecks, allRequiredChecks },
  decision: allRequiredChecks ? 'GO' : 'GO WITH LIMITATIONS',
}

await mkdir('spikes/codex-adapter/reports', { recursive: true })
await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(JSON.stringify({
  reportPath: REPORT_PATH,
  fixture,
  outside,
  threadId: live?.threadId ?? null,
  observedApprovalMethods: approvalMethods,
  protocolBytes,
  matrixChecks: requiredMatrix,
  liveChecks,
  shutdown: shutdownEvidence,
  decision: report.decision,
  error: liveError,
}, null, 2))

if (!allRequiredChecks) process.exitCode = 1
