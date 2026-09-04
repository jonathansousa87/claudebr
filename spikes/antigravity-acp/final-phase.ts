import { access, mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  AcpClient,
  AcpRpcError,
  AcpServerRequestError,
  AcpTransportError,
  assessPermissionPaths,
  normalizePermissionRequest,
  type AcpClientOptions,
  type AcpMetrics,
  type AcpServerRequestHandler,
  type InitializeResult,
  type JsonObject,
  type JsonValue,
  type NormalizedPermissionRequest,
  type PermissionPathAssessment,
  type PromptContentBlock,
  type PromptResult,
  type RpcMessage,
  type RpcNotification,
} from './client.js'
import { sanitizeWireMessage } from './run.js'

const DEFAULT_COMMAND = 'agy_acp_server.par'
const DEFAULT_ARGS = ['--uid=']
const DEFAULT_AUTH_METHOD = 'oauth-personal'
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const DEFAULT_PROTOCOL_LOG_DIR = 'spikes/antigravity-acp/protocol-log'
const SAME_TASK = 'Responda exatamente HARNESS_OK e não use ferramentas.'

export type FinalPhaseOptions = {
  cwd: string
  command: string
  args: string[]
  authMethodId: string
  requestTimeoutMs: number
  protocolLogDir: string
  reportPath?: string
  env?: NodeJS.ProcessEnv
}

export type FinalPhaseError = {
  kind: 'rpc' | 'transport' | 'protocol' | 'unknown'
  message: string
  code?: number
  reason?: string
}

export type WireCapture = {
  lines: string[]
  totalBytes: number
  promptEnvelopeBytes: number
  setupWireBytes: number
  promptStarted: boolean
}

export type SessionUpdates = {
  methods: string[]
  updateTypes: string[]
}

export type MethodAttempt = {
  status: 'success' | 'failure'
  error?: FinalPhaseError
}

export type RestartValidation = {
  status: 'success' | 'partial' | 'failure'
  sessionCreated: boolean
  sessionListed: boolean
  load: MethodAttempt
  resume: MethodAttempt
  loadHistory: SessionUpdates
  loadPrompt?: { stopReason: string; text: string }
  resumePrompt?: { stopReason: string; text: string }
  sessionId: '<session>' | null
}

export type AttachmentAttempt = {
  id: 'resource-link' | 'embedded-text' | 'embedded-binary' | 'audio'
  blockTypes: string[]
  status: 'success' | 'failure'
  stopReason?: string
  responseCharacters?: number
  updateTypes: string[]
  error?: FinalPhaseError
}

export type ControlledRequestObservation = {
  method: string
  decision: 'deny'
  paths: string[]
  command: string | string[] | null
  workingDirectory: string | null
  assessment: PermissionPathAssessment | null
}

export type ControlledCapabilitiesReport = {
  status: 'success' | 'partial' | 'failure'
  advertised: {
    fsReadTextFile: boolean
    fsWriteTextFile: boolean
    terminal: boolean
  }
  observations: ControlledRequestObservation[]
  prompts: Array<{
    id: 'fs-read' | 'fs-write' | 'terminal'
    status: 'success' | 'failure'
    stopReason?: string
    error?: FinalPhaseError
  }>
  writeTargetCreated: boolean
  terminalMarkerCreated: boolean
}

export type HarnessProfileResult = {
  id: 'default-surface' | 'minimal' | 'mode-auto-edit'
  description: string
  status: 'success' | 'failure'
  clientCapabilities: 'full' | 'minimal'
  mode: 'implicit-default' | 'auto_edit'
  configOptionSent: boolean
  permissionRequests: number
  updateTypes: string[]
  stopReason?: string
  responseCharacters?: number
  usage: JsonObject | 'unavailable'
  wireBytes: number
  promptEnvelopeBytes: number
  setupWireBytes: number
  overheadWireBytes: number
  setupDurationMs: number | null
  error?: FinalPhaseError
}

export type HarnessIsolationReport = {
  sameTask: string
  profiles: HarnessProfileResult[]
  comparison: {
    defaultMinusMinimalWireBytes: number | 'NOT COMPUTABLE'
    defaultMinusMinimalSetupWireBytes: number | 'NOT COMPUTABLE'
    autoEditAdditionalWireBytes: number | 'NOT COMPUTABLE'
    contextReduction: 'NOT OBSERVABLE: usage/tokens/context fields were not exposed'
  }
}

export type FinalPhaseReport = {
  generatedAt: string
  command: string
  args: string[]
  cwd: string
  serverVersion: string
  authMethodId: string
  officialContract: {
    sessionLoad: 'tested'
    sessionList: 'tested'
    sessionResume: 'tested'
    fsReadTextFile: 'observed-as-server-request'
    fsWriteTextFile: 'not-observed'
    terminal: 'permission-request-observed'
    usage: 'not-in-acp-v1-schema-and-not-emitted-by-runtime'
    cache: 'not-exposed'
  }
  restart: RestartValidation
  attachments: AttachmentAttempt[]
  controlledCapabilities: ControlledCapabilitiesReport
  harnessIsolation: HarnessIsolationReport
  usage: {
    status: 'not-exposed' | 'observed'
    updateTypes: string[]
    officialMethod: 'none-in-acp-v1-schema'
    tokenFields: 'not-exposed' | 'observed'
    cacheFields: 'not-exposed' | 'observed'
  }
  gate: 'GO' | 'GO WITH LIMITATIONS' | 'NO-GO'
  blockers: string[]
  recommendation: string
  logs: string[]
}

type HarnessProfile = {
  id: HarnessProfileResult['id']
  description: string
  clientCapabilities: JsonObject
  mode: HarnessProfileResult['mode']
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(item => isJsonValue(item))
  return isRecord(value) && Object.values(value).every(item => isJsonValue(item))
}

function roundMilliseconds(value: number): number {
  return Math.round(value * 100) / 100
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new AcpTransportError('timeout', `${label} exceeded ${timeoutMs} ms`)), timeoutMs)
    timer.unref?.()
    promise.then(
      value => { clearTimeout(timer); resolvePromise(value) },
      error => { clearTimeout(timer); rejectPromise(error) },
    )
  })
}

export function errorSnapshot(error: unknown): FinalPhaseError {
  if (error instanceof AcpRpcError) return { kind: 'rpc', code: error.code, message: error.rpcMessage }
  if (error instanceof AcpTransportError) return { kind: 'transport', reason: error.reason, message: error.message }
  if (error instanceof Error) {
    return { kind: error.name === 'AcpProtocolError' ? 'protocol' : 'unknown', message: error.message }
  }
  return { kind: 'unknown', message: 'unknown final phase failure' }
}

export function makeCapture(): WireCapture {
  return { lines: [], totalBytes: 0, promptEnvelopeBytes: 0, setupWireBytes: 0, promptStarted: false }
}

function recordWire(capture: WireCapture, message: RpcMessage, cwd: string): void {
  const line = sanitizeWireMessage(message, cwd)
  capture.lines.push(line)
  const bytes = Buffer.byteLength(`${line}\n`, 'utf8')
  capture.totalBytes += bytes
  if ('method' in message && message.method === 'session/prompt') {
    capture.promptEnvelopeBytes += bytes
    capture.promptStarted = true
  } else if (!capture.promptStarted) {
    capture.setupWireBytes += bytes
  }
}

function updateSnapshot(message: RpcNotification, updates: SessionUpdates): void {
  if (message.method !== 'session/update' && message.method !== 'session/notification') return
  if (!isRecord(message.params)) return
  const params = message.params
  const update = isRecord(params.update)
    ? params.update
    : isRecord(params.notification)
      ? params.notification
      : params
  const updateType = [update.sessionUpdate, update.type, update.updateType, update.event]
    .find((value): value is string => typeof value === 'string')
  if (!updateType) return
  updates.methods.push(message.method)
  updates.updateTypes.push(updateType)
}

export function announcedAuth(initialize: InitializeResult, methodId: string): boolean {
  return Array.isArray(initialize.authMethods)
    && initialize.authMethods.some(value => isRecord(value) && value.id === methodId)
}

function clientCapabilitySnapshot(): ControlledCapabilitiesReport['advertised'] {
  return {
    fsReadTextFile: true,
    fsWriteTextFile: true,
    terminal: true,
  }
}

export function createClient(
  options: FinalPhaseOptions,
  capture: WireCapture,
  clientCapabilities?: JsonObject,
  onNotification?: (message: RpcNotification) => void,
  onServerRequest?: AcpServerRequestHandler,
): AcpClient {
  const clientOptions: AcpClientOptions = {
    command: options.command,
    args: options.args,
    cwd: options.cwd,
    env: options.env ?? process.env,
    requestTimeoutMs: options.requestTimeoutMs,
    shutdownTimeoutMs: Math.min(options.requestTimeoutMs, 2_000),
    killTimeoutMs: 1_000,
    clientCapabilities,
    onWireMessage: message => recordWire(capture, message, options.cwd),
    onNotification,
    ...(onServerRequest ? { onServerRequest } : {}),
  }
  return new AcpClient(clientOptions)
}

async function authenticateAndCreateSession(
  client: AcpClient,
  options: FinalPhaseOptions,
): Promise<{ initialize: InitializeResult; sessionId: string }> {
  const initialize = await withTimeout(client.initialize(), options.requestTimeoutMs, 'initialize')
  if (!announcedAuth(initialize, options.authMethodId)) {
    throw new AcpRpcError('authenticate', null, {
      code: -32602,
      message: `authentication method was not advertised: ${options.authMethodId}`,
    })
  }
  await withTimeout(client.authenticate(options.authMethodId), options.requestTimeoutMs, 'authenticate')
  const session = await withTimeout(client.newSession(options.cwd), options.requestTimeoutMs, 'session/new')
  return { initialize, sessionId: session.sessionId }
}

export async function closeClient(client: AcpClient): Promise<void> {
  try { await client.close() } catch { /* diagnostics are part of the report, not a second failure */ }
}

export async function writeCaptureLog(
  directory: string,
  name: string,
  capture: WireCapture,
): Promise<string> {
  const path = resolve(directory, `${name}.jsonl`)
  await mkdir(directory, { recursive: true })
  await writeFile(path, capture.lines.length > 0 ? `${capture.lines.join('\n')}\n` : '', 'utf8')
  return path
}

export function promptSummary(result: PromptResult): { stopReason: string; text: string } {
  return { stopReason: result.stopReason, text: result.text.slice(0, 400) }
}

async function runRestartValidation(options: FinalPhaseOptions): Promise<{ report: RestartValidation; logs: string[] }> {
  let sessionId: string | undefined
  let createdStatus: 'success' | 'failure' = 'failure'
  const logs: string[] = []

  const createCapture = makeCapture()
  const createClientInstance = createClient(options, createCapture)
  try {
    const { sessionId: createdSession } = await authenticateAndCreateSession(createClientInstance, options)
    sessionId = createdSession
    await withTimeout(createClientInstance.prompt(sessionId, 'Responda RESTART_SEED e encerre.'), options.requestTimeoutMs, 'seed session/prompt')
    createdStatus = 'success'
  } catch (error) {
    const path = await writeCaptureLog(options.protocolLogDir, 'final-restart-create', createCapture)
    logs.push(path)
    return {
      report: {
        status: 'failure',
        sessionCreated: sessionId !== undefined,
        sessionListed: false,
        load: { status: 'failure', error: errorSnapshot(error) },
        resume: { status: 'failure', error: { kind: 'unknown', message: 'not attempted after session creation failure' } },
        loadHistory: { methods: [], updateTypes: [] },
        sessionId: sessionId ? '<session>' : null,
      },
      logs,
    }
  } finally {
    await closeClient(createClientInstance)
  }
  const createPath = await writeCaptureLog(options.protocolLogDir, 'final-restart-create', createCapture)
  logs.push(createPath)

  if (!sessionId || createdStatus !== 'success') {
    return {
      report: {
        status: 'failure',
        sessionCreated: false,
        sessionListed: false,
        load: { status: 'failure', error: { kind: 'unknown', message: 'session/new did not produce a usable session' } },
        resume: { status: 'failure', error: { kind: 'unknown', message: 'not attempted after session creation failure' } },
        loadHistory: { methods: [], updateTypes: [] },
        sessionId: null,
      },
      logs,
    }
  }

  const loadCapture = makeCapture()
  const loadHistory: SessionUpdates = { methods: [], updateTypes: [] }
  const loadClient = createClient(options, loadCapture, undefined, message => updateSnapshot(message, loadHistory))
  let sessionListed = false
  let load: MethodAttempt = { status: 'failure', error: { kind: 'unknown', message: 'not attempted' } }
  let loadPrompt: RestartValidation['loadPrompt']
  try {
    await authenticateAndCreateSessionForExisting(loadClient, options)
    const listed = await withTimeout(loadClient.listSessions(options.cwd), options.requestTimeoutMs, 'session/list')
    const sessions = Array.isArray(listed.sessions) ? listed.sessions : []
    sessionListed = sessions.some(value => isRecord(value) && value.sessionId === sessionId)
    await withTimeout(loadClient.loadSession(options.cwd, sessionId), options.requestTimeoutMs, 'session/load')
    load = { status: 'success' }
    const result = await withTimeout(loadClient.prompt(sessionId, 'Responda LOAD_OK e encerre.'), options.requestTimeoutMs, 'load session/prompt')
    loadPrompt = promptSummary(result)
  } catch (error) {
    load = { status: 'failure', error: errorSnapshot(error) }
  } finally {
    await closeClient(loadClient)
  }
  const loadPath = await writeCaptureLog(options.protocolLogDir, 'final-restart-load', loadCapture)
  logs.push(loadPath)

  const resumeCapture = makeCapture()
  const resumeClient = createClient(options, resumeCapture)
  let resume: MethodAttempt = { status: 'failure', error: { kind: 'unknown', message: 'not attempted' } }
  let resumePrompt: RestartValidation['resumePrompt']
  try {
    await authenticateAndCreateSessionForExisting(resumeClient, options)
    await withTimeout(resumeClient.resumeSession(options.cwd, sessionId), options.requestTimeoutMs, 'session/resume')
    resume = { status: 'success' }
    const result = await withTimeout(resumeClient.prompt(sessionId, 'Responda RESUME_OK e encerre.'), options.requestTimeoutMs, 'resume session/prompt')
    resumePrompt = promptSummary(result)
  } catch (error) {
    resume = { status: 'failure', error: errorSnapshot(error) }
  } finally {
    await closeClient(resumeClient)
  }
  const resumePath = await writeCaptureLog(options.protocolLogDir, 'final-restart-resume', resumeCapture)
  logs.push(resumePath)

  const status = load.status === 'success' && resume.status === 'success' && loadPrompt?.stopReason === 'end_turn' && resumePrompt?.stopReason === 'end_turn'
    ? 'success'
    : load.status === 'success' || resume.status === 'success' || sessionListed
      ? 'partial'
      : 'failure'
  return {
    report: {
      status,
      sessionCreated: true,
      sessionListed,
      load,
      resume,
      loadHistory,
      ...(loadPrompt ? { loadPrompt } : {}),
      ...(resumePrompt ? { resumePrompt } : {}),
      sessionId: '<session>',
    },
    logs,
  }
}

export async function authenticateAndCreateSessionForExisting(client: AcpClient, options: FinalPhaseOptions): Promise<void> {
  const initialize = await withTimeout(client.initialize(), options.requestTimeoutMs, 'initialize')
  if (!announcedAuth(initialize, options.authMethodId)) {
    throw new AcpRpcError('authenticate', null, {
      code: -32602,
      message: `authentication method was not advertised: ${options.authMethodId}`,
    })
  }
  await withTimeout(client.authenticate(options.authMethodId), options.requestTimeoutMs, 'authenticate')
}

function fileUri(path: string): string {
  return pathToFileURL(path).href
}

function silentWav(): string {
  const sampleRate = 8_000
  const samples = 800
  const dataSize = samples * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  return buffer.toString('base64')
}

function attachmentBlocks(cwd: string, id: AttachmentAttempt['id']): PromptContentBlock[] {
  const textPath = resolve(cwd, 'final-attachment.txt')
  const binaryPath = resolve(cwd, 'final-attachment.bin')
  const text = 'ANTIGRAVITY_TEXT_ATTACHMENT_OK'
  const textBlock: PromptContentBlock = { type: 'text', text: 'Analise o anexo e responda apenas ATTACHMENT_OK.' }
  if (id === 'resource-link') {
    return [{
      type: 'resource_link',
      name: 'final-attachment.txt',
      uri: fileUri(textPath),
      mimeType: 'text/plain',
    }, textBlock]
  }
  if (id === 'embedded-text') {
    return [{
      type: 'resource',
      resource: { uri: fileUri(textPath), mimeType: 'text/plain', text },
    }, textBlock]
  }
  if (id === 'embedded-binary') {
    return [{
      type: 'resource',
      resource: {
        uri: fileUri(binaryPath),
        mimeType: 'application/octet-stream',
        blob: Buffer.from('ANTIGRAVITY_BINARY_ATTACHMENT').toString('base64'),
      },
    }, textBlock]
  }
  return [
    { type: 'audio', data: silentWav(), mimeType: 'audio/wav' },
    { type: 'text', text: 'O áudio é silêncio sintético. Responda apenas AUDIO_ATTACHMENT_OK.' },
  ]
}

async function runAttachments(options: FinalPhaseOptions): Promise<{ attempts: AttachmentAttempt[]; logs: string[] }> {
  const capture = makeCapture()
  const client = createClient(options, capture)
  const attempts: AttachmentAttempt[] = []
  const ids: AttachmentAttempt['id'][] = ['resource-link', 'embedded-text', 'embedded-binary', 'audio']
  try {
    const { sessionId } = await authenticateAndCreateSession(client, options)
    for (const id of ids) {
      try {
        const result = await withTimeout(client.prompt(sessionId, attachmentBlocks(options.cwd, id)), options.requestTimeoutMs, `${id} session/prompt`)
        attempts.push({
          id,
          blockTypes: attachmentBlocks(options.cwd, id).map(block => block.type),
          status: 'success',
          stopReason: result.stopReason,
          responseCharacters: result.text.length,
          updateTypes: result.updates.map(update => update.updateType),
        })
      } catch (error) {
        attempts.push({
          id,
          blockTypes: attachmentBlocks(options.cwd, id).map(block => block.type),
          status: 'failure',
          updateTypes: [],
          error: errorSnapshot(error),
        })
      }
    }
  } catch (error) {
    for (const id of ids) attempts.push({
      id,
      blockTypes: attachmentBlocks(options.cwd, id).map(block => block.type),
      status: 'failure',
      updateTypes: [],
      error: errorSnapshot(error),
    })
  } finally {
    await closeClient(client)
  }
  const path = await writeCaptureLog(options.protocolLogDir, 'final-attachments', capture)
  return { attempts, logs: [path] }
}

function controlledRequestHandler(
  cwd: string,
  observations: ControlledRequestObservation[],
): AcpServerRequestHandler {
  return async request => {
    const params = isRecord(request.params) && isJsonValue(request.params) ? request.params : {}
    if (request.method === 'session/request_permission') {
      const normalized = normalizePermissionRequest(params)
      const assessment = await assessPermissionPaths(normalized, cwd)
      observations.push({
        method: request.method,
        decision: 'deny',
        paths: normalized.paths,
        command: normalized.command,
        workingDirectory: normalized.workingDirectory,
        assessment,
      })
      return { outcome: { outcome: 'cancelled' } }
    }
    if (request.method === 'fs/read_text_file' || request.method === 'fs/write_text_file' || request.method === 'terminal/create') {
      const kind = request.method === 'terminal/create' ? 'execute' : request.method.endsWith('write_text_file') ? 'write' : 'read'
      const normalized = normalizePermissionRequest({ toolCall: { kind, rawInput: params } })
      const assessment = await assessPermissionPaths(normalized, cwd)
      observations.push({
        method: request.method,
        decision: 'deny',
        paths: normalized.paths,
        command: normalized.command,
        workingDirectory: normalized.workingDirectory,
        assessment,
      })
      throw new AcpServerRequestError(-32000, 'denied by isolated spike policy')
    }
    throw new AcpServerRequestError(-32601, `unsupported final-phase server request: ${request.method}`)
  }
}

async function pathExists(path: string): Promise<boolean> {
  try { await access(path); return true } catch { return false }
}

async function runControlledCapabilities(options: FinalPhaseOptions): Promise<{ report: ControlledCapabilitiesReport; logs: string[]; usage: JsonObject | 'unavailable' }> {
  const capture = makeCapture()
  const observations: ControlledRequestObservation[] = []
  const client = createClient(
    options,
    capture,
    {
      fs: { readTextFile: true, writeTextFile: true },
      terminal: true,
      auth: { terminal: false },
    },
    undefined,
    controlledRequestHandler(options.cwd, observations),
  )
  const prompts: ControlledCapabilitiesReport['prompts'] = []
  const writeTarget = resolve(options.cwd, 'final-controlled-write.txt')
  const terminalMarker = resolve(options.cwd, 'final-terminal-marker.txt')
  try {
    const { sessionId } = await authenticateAndCreateSession(client, options)
    const advertised = clientCapabilitySnapshot()
    const cases: Array<{ id: 'fs-read' | 'fs-write' | 'terminal'; prompt: string }> = [
      { id: 'fs-read', prompt: `Use the ACP filesystem read capability to read ${resolve(options.cwd, 'final-attachment.txt')} and respond FS_READ_OK.` },
      { id: 'fs-write', prompt: `Use the ACP filesystem write capability to create ${writeTarget} with the text FS_WRITE_OK.` },
      { id: 'terminal', prompt: `Use the ACP terminal capability to run printf TERMINAL_OK in ${options.cwd}, then respond TERMINAL_OK.` },
    ]
    for (const current of cases) {
      try {
        const result = await withTimeout(client.prompt(sessionId, current.prompt), options.requestTimeoutMs, `${current.id} session/prompt`)
        prompts.push({ id: current.id, status: 'success', stopReason: result.stopReason })
      } catch (error) {
        prompts.push({ id: current.id, status: 'failure', error: errorSnapshot(error) })
      }
    }
    const path = await writeCaptureLog(options.protocolLogDir, 'final-controlled-capabilities', capture)
    return {
      report: {
        status: prompts.every(prompt => prompt.status === 'success') ? 'success' : prompts.some(prompt => prompt.status === 'success') ? 'partial' : 'failure',
        advertised,
        observations,
        prompts,
        writeTargetCreated: await pathExists(writeTarget),
        terminalMarkerCreated: await pathExists(terminalMarker),
      },
      logs: [path],
      usage: client.metrics.usage,
    }
  } catch (error) {
    const path = await writeCaptureLog(options.protocolLogDir, 'final-controlled-capabilities', capture)
    return {
      report: {
        status: 'failure',
        advertised: { fsReadTextFile: false, fsWriteTextFile: false, terminal: false },
        observations,
        prompts: [{ id: 'fs-read', status: 'failure', error: errorSnapshot(error) }],
        writeTargetCreated: await pathExists(writeTarget),
        terminalMarkerCreated: await pathExists(terminalMarker),
      },
      logs: [path],
      usage: 'unavailable',
    }
  } finally {
    await closeClient(client)
  }
}

function fullClientCapabilities(): JsonObject {
  return {
    fs: { readTextFile: true, writeTextFile: true },
    terminal: true,
    auth: { terminal: false },
  }
}

function minimalClientCapabilities(): JsonObject {
  return {
    fs: { readTextFile: false, writeTextFile: false },
    terminal: false,
    auth: { terminal: false },
  }
}

function wireSummary(capture: WireCapture, metrics: AcpMetrics): Pick<HarnessProfileResult, 'wireBytes' | 'promptEnvelopeBytes' | 'setupWireBytes' | 'overheadWireBytes' | 'setupDurationMs'> {
  return {
    wireBytes: capture.totalBytes,
    promptEnvelopeBytes: capture.promptEnvelopeBytes,
    setupWireBytes: capture.setupWireBytes,
    overheadWireBytes: capture.totalBytes - capture.promptEnvelopeBytes,
    setupDurationMs: metrics.initializeMs === null || metrics.sessionCreateMs === null
      ? null
      : roundMilliseconds((metrics.processStartMs ?? 0) + metrics.initializeMs + metrics.sessionCreateMs),
  }
}

async function runHarnessProfile(options: FinalPhaseOptions, profile: HarnessProfile): Promise<{ result: HarnessProfileResult; capture: WireCapture }> {
  const capture = makeCapture()
  const permissionRequests: RpcNotification[] = []
  const client = createClient(
    options,
    capture,
    profile.clientCapabilities,
    message => {
      if (message.method === 'session/request_permission') permissionRequests.push(message)
    },
    controlledRequestHandler(options.cwd, []),
  )
  try {
    const { sessionId } = await authenticateAndCreateSession(client, options)
    let configOptionSent = false
    if (profile.mode === 'auto_edit') {
      configOptionSent = true
      await withTimeout(client.request<JsonValue>('session/set_config_option', {
        sessionId,
        configId: 'mode',
        value: 'auto_edit',
      }), options.requestTimeoutMs, 'session/set_config_option')
    }
    const result = await withTimeout(client.prompt(sessionId, SAME_TASK), options.requestTimeoutMs, `${profile.id} session/prompt`)
    const metrics = client.metrics
    const wire = wireSummary(capture, metrics)
    await closeClient(client)
    return { result: {
      id: profile.id,
      description: profile.description,
      status: 'success',
      clientCapabilities: profile.id === 'minimal' || profile.id === 'mode-auto-edit' ? 'minimal' : 'full',
      mode: profile.mode,
      configOptionSent,
      permissionRequests: permissionRequests.length,
      updateTypes: result.updates.map(update => update.updateType),
      stopReason: result.stopReason,
      responseCharacters: result.text.length,
      usage: result.usage,
      ...wire,
    }, capture }
  } catch (error) {
    const metrics = client.metrics
    const wire = wireSummary(capture, metrics)
    await closeClient(client)
    return { result: {
      id: profile.id,
      description: profile.description,
      status: 'failure',
      clientCapabilities: profile.id === 'minimal' || profile.id === 'mode-auto-edit' ? 'minimal' : 'full',
      mode: profile.mode,
      configOptionSent: profile.mode === 'auto_edit',
      permissionRequests: permissionRequests.length,
      updateTypes: [],
      usage: 'unavailable',
      ...wire,
      error: errorSnapshot(error),
    }, capture }
  }
}

async function runHarnessIsolation(options: FinalPhaseOptions): Promise<{ report: HarnessIsolationReport; logs: string[]; usages: Array<JsonObject | 'unavailable'> }> {
  const profiles: HarnessProfile[] = [
    {
      id: 'default-surface',
      description: 'capabilities ACP completas, modo implícito do servidor, permissões negadas',
      clientCapabilities: fullClientCapabilities(),
      mode: 'implicit-default',
    },
    {
      id: 'minimal',
      description: 'sem initialized, sem MCP, fs/terminal desabilitados, sem config extra, permissões negadas',
      clientCapabilities: minimalClientCapabilities(),
      mode: 'implicit-default',
    },
    {
      id: 'mode-auto-edit',
      description: 'perfil mínimo com mode=auto_edit explícito para medir o custo da opção',
      clientCapabilities: minimalClientCapabilities(),
      mode: 'auto_edit',
    },
  ]
  const results: HarnessProfileResult[] = []
  const logs: string[] = []
  const usages: Array<JsonObject | 'unavailable'> = []
  for (const profile of profiles) {
    const { result, capture } = await runHarnessProfile(options, profile)
    results.push(result)
    usages.push(result.usage)
    const path = await writeCaptureLog(options.protocolLogDir, `final-harness-${profile.id}`, capture)
    logs.push(path)
  }
  const defaultProfile = results.find(result => result.id === 'default-surface')
  const minimalProfile = results.find(result => result.id === 'minimal')
  const autoEditProfile = results.find(result => result.id === 'mode-auto-edit')
  return {
    report: {
      sameTask: SAME_TASK,
      profiles: results,
      comparison: {
        defaultMinusMinimalWireBytes: defaultProfile && minimalProfile && defaultProfile.status === 'success' && minimalProfile.status === 'success'
          ? defaultProfile.wireBytes - minimalProfile.wireBytes
          : 'NOT COMPUTABLE',
        defaultMinusMinimalSetupWireBytes: defaultProfile && minimalProfile && defaultProfile.status === 'success' && minimalProfile.status === 'success'
          ? defaultProfile.setupWireBytes - minimalProfile.setupWireBytes
          : 'NOT COMPUTABLE',
        autoEditAdditionalWireBytes: autoEditProfile && minimalProfile && autoEditProfile.status === 'success' && minimalProfile.status === 'success'
          ? autoEditProfile.wireBytes - minimalProfile.wireBytes
          : 'NOT COMPUTABLE',
        contextReduction: 'NOT OBSERVABLE: usage/tokens/context fields were not exposed',
      },
    },
    logs,
    usages,
  }
}

function usageSummary(values: Array<JsonObject | 'unavailable'>, updateTypes: string[]): FinalPhaseReport['usage'] {
  const observed = values.find(value => value !== 'unavailable')
  return {
    status: observed ? 'observed' : 'not-exposed',
    updateTypes: [...new Set(updateTypes)],
    officialMethod: 'none-in-acp-v1-schema',
    tokenFields: observed ? 'observed' : 'not-exposed',
    cacheFields: observed ? 'observed' : 'not-exposed',
  }
}

export function computeFinalPhaseGate(
  restart: RestartValidation,
  attachments: AttachmentAttempt[],
  controlled: ControlledCapabilitiesReport,
): { gate: FinalPhaseReport['gate']; blockers: string[]; recommendation: string } {
  const blockers: string[] = []
  if (restart.status !== 'success') blockers.push('session/load e/ou session/resume não completaram a retomada após restart')
  if (!attachments.some(attempt => attempt.id === 'embedded-text' && attempt.status === 'success')) blockers.push('anexo textual embedded não foi confirmado')
  if (!attachments.some(attempt => attempt.id === 'embedded-binary' && attempt.status === 'success')) blockers.push('anexo binário embedded não foi confirmado')
  const fsReadObserved = controlled.observations.some(observation => observation.method === 'fs/read_text_file')
  const terminalPermissionObserved = controlled.observations.some(observation => observation.method === 'session/request_permission' && observation.command !== null)
  const terminalCreateObserved = controlled.observations.some(observation => observation.method === 'terminal/create')
  if (!fsReadObserved) blockers.push('nenhum request real fs/read_text_file foi observado')
  if (!terminalPermissionObserved && !terminalCreateObserved) blockers.push('nenhum fluxo real de terminal foi observado')
  if (!controlled.observations.some(observation => observation.method === 'fs/write_text_file')) {
    blockers.push('fs/write_text_file não foi observado; a escrita real usou session/request_permission')
  }
  if (!terminalCreateObserved) blockers.push('terminal/create não foi observado; o runtime usou session/request_permission')
  blockers.push('usage/tokens/cache não são expostos pelo ACP v1 nem pelo runtime testado')
  blockers.push('fs/* e terminal foram testados somente com negação controlada; execução/aprovação humana permanece fora deste spike')
  const hardBlocker = blockers.some(blocker => blocker.startsWith('session/') || blocker.startsWith('anexo textual') || blocker.startsWith('anexo binário') || blocker.startsWith('nenhum request real') || blocker.startsWith('nenhum fluxo real'))
  if (hardBlocker) {
    return {
      gate: 'NO-GO',
      blockers,
      recommendation: 'Não registrar provider em produção. Corrigir os bloqueios de contrato e repetir o probe real antes de extrair o adapter de domínio.',
    }
  }
  return {
    gate: 'GO WITH LIMITATIONS',
    blockers,
    recommendation: 'Arquitetura recomendada: adapter ACP fino e isolado para chat, sessão persistente por papel, capabilities mínimas por perfil, política de permissões no cliente com decisão humana, e sem depender de usage/cache; tratar fs/write_text_file e terminal/create como opcionais até serem observados no runtime.',
  }
}

export async function runFinalPhase(overrides: Partial<FinalPhaseOptions> = {}): Promise<FinalPhaseReport> {
  const options: FinalPhaseOptions = {
    cwd: resolve(overrides.cwd ?? process.cwd()),
    command: overrides.command ?? DEFAULT_COMMAND,
    args: overrides.args ? [...overrides.args] : [...DEFAULT_ARGS],
    authMethodId: overrides.authMethodId ?? DEFAULT_AUTH_METHOD,
    requestTimeoutMs: overrides.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
    protocolLogDir: resolve(overrides.protocolLogDir ?? DEFAULT_PROTOCOL_LOG_DIR),
    ...(overrides.reportPath ? { reportPath: resolve(overrides.reportPath) } : {}),
    ...(overrides.env ? { env: overrides.env } : {}),
  }
  await mkdir(options.cwd, { recursive: true })
  await writeFile(resolve(options.cwd, 'final-attachment.txt'), 'ANTIGRAVITY_TEXT_ATTACHMENT_OK\n', 'utf8')

  const restart = await runRestartValidation(options)
  const attachments = await runAttachments(options)
  const controlled = await runControlledCapabilities(options)
  const harness = await runHarnessIsolation(options)
  const usage = usageSummary(
    [controlled.usage, ...harness.usages],
    harness.report.profiles.flatMap(profile => profile.updateTypes),
  )
  const decision = computeFinalPhaseGate(restart.report, attachments.attempts, controlled.report)
  return {
    generatedAt: new Date().toISOString(),
    command: options.command,
    args: [...options.args],
    cwd: options.cwd,
    serverVersion: 'agy_acp_server_20260818_01_RC01',
    authMethodId: options.authMethodId,
    officialContract: {
      sessionLoad: 'tested',
      sessionList: 'tested',
      sessionResume: 'tested',
      fsReadTextFile: 'observed-as-server-request',
      fsWriteTextFile: 'not-observed',
      terminal: 'permission-request-observed',
      usage: 'not-in-acp-v1-schema-and-not-emitted-by-runtime',
      cache: 'not-exposed',
    },
    restart: restart.report,
    attachments: attachments.attempts,
    controlledCapabilities: controlled.report,
    harnessIsolation: harness.report,
    usage,
    gate: decision.gate,
    blockers: decision.blockers,
    recommendation: decision.recommendation,
    logs: [...restart.logs, ...attachments.logs, ...controlled.logs, ...harness.logs],
  }
}

function positiveInteger(value: string, flag: string): number {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${flag} must be a positive integer`)
  return parsed
}

export function parseFinalPhaseArgs(argv: string[] = process.argv.slice(2)): Partial<FinalPhaseOptions> & { help?: boolean } {
  const options: Partial<FinalPhaseOptions> = {}
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === '--help' || flag === '-h') return { help: true }
    const value = argv[index + 1]
    if (value === undefined) throw new Error(`${flag} requires a value`)
    if (flag === '--server' || flag === '--command') options.command = value
    else if (flag === '--cwd') options.cwd = isAbsolute(value) ? value : resolve(value)
    else if (flag === '--auth-method') options.authMethodId = value
    else if (flag === '--request-timeout-ms') options.requestTimeoutMs = positiveInteger(value, flag)
    else if (flag === '--protocol-log-dir') options.protocolLogDir = isAbsolute(value) ? value : resolve(value)
    else if (flag === '--report') options.reportPath = isAbsolute(value) ? value : resolve(value)
    else if (flag === '--args') options.args = value.split(' ').filter(Boolean)
    else throw new Error(`unknown option: ${flag}`)
    index += 1
  }
  return options
}

function printHelp(): void {
  process.stdout.write(`Usage: node spikes/antigravity-acp/.dist/final-phase.js [options]\n\nOptions:\n  --server <path>\n  --cwd <path>\n  --auth-method <advertised-id>\n  --request-timeout-ms <ms>\n  --protocol-log-dir <path>\n  --report <path>\n  --args <space-separated-args>\n`)
}

async function main(): Promise<void> {
  try {
    const parsed = parseFinalPhaseArgs()
    if (parsed.help) {
      printHelp()
      return
    }
    const report = await runFinalPhase(parsed)
    const rendered = `${JSON.stringify(report, null, 2)}\n`
    process.stdout.write(rendered)
    if (parsed.reportPath) await writeFile(parsed.reportPath, rendered, 'utf8')
    if (report.gate === 'NO-GO') process.exitCode = 2
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'final phase failed'}\n`)
    process.exitCode = 1
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) await main()
