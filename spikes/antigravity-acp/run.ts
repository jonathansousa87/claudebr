import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AcpClient,
  AcpRpcError,
  AcpTransportError,
  type AcpDiagnostic,
  type AcpMetrics,
  type InitializeResult,
  type JsonObject,
  type JsonValue,
  type NormalizedPermissionRequest,
  type PermissionPathAssessment,
  type PromptContentBlock,
  type PromptResult,
  type RpcMessage,
} from './client.js'

const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
const DEFAULT_GLOBAL_TIMEOUT_MS = 90_000
const DEFAULT_PROMPT = 'Responda em uma frase curta, sem usar ferramentas.'
const DEFAULT_COMMAND = 'agy_acp_server.par'
const DEFAULT_ARGS = ['--uid=']

export type InitializedMode = 'omit' | 'send' | 'both'

export type ConfigProbe = {
  id: string
  value: string
}

export type ImageOrder = 'image-first' | 'text-first'

export type SpikePermissionObservation = {
  request: NormalizedPermissionRequest
  assessment: PermissionPathAssessment | null
}

export type SpikeOptions = {
  cwd: string
  command: string
  args: string[]
  prompt: string
  initialized: InitializedMode
  authMethodId?: string
  diagnostic: boolean
  requestTimeoutMs: number
  globalTimeoutMs: number
  protocolLogDir: string
  reportPath?: string
  configProbe?: ConfigProbe
  imagePaths: string[]
  imageOrder: ImageOrder
  cancelAfterMs?: number
  followUpPrompt?: string
  env?: NodeJS.ProcessEnv
}

export type SpikeError = {
  kind: 'rpc' | 'transport' | 'protocol' | 'unknown'
  message: string
  code?: number
  reason?: string
}

export type SpikeAttempt = {
  initializedNotification: boolean
  status: 'success' | 'failure'
  failurePhase?: 'start' | 'initialize' | 'authenticate' | 'session/new' | 'session/set_config_option' | 'session/prompt' | 'shutdown'
  protocolVersion?: JsonValue
  agentInfo?: JsonObject
  capabilities: {
    loadSession: boolean
    listSessions: boolean
    resumeSession: boolean
    promptImage: boolean
    promptAudio: boolean
    embeddedContext: boolean
  }
  authMethods: JsonValue[]
  authentication?: {
    methodId: string
    status: 'success' | 'failure'
    response?: JsonObject
    error?: SpikeError
  }
  sessionId?: string
  session?: JsonObject
  promptField?: 'prompt' | 'content'
  promptInput?: {
    kind: 'text' | 'content'
    imageOrder?: ImageOrder
    imagePaths: string[]
    blockTypes: string[]
  }
  streamingMethod?: string
  stopReason?: string
  cancellation?: {
    requested: boolean
    afterMs?: number
  }
  updateTypes: string[]
  followUp?: {
    stopReason: string
    text: string
    streamingMethod?: string
  }
  permissionRequests: SpikePermissionObservation[]
  usage: JsonObject | 'unavailable'
  metrics: AcpMetrics
  diagnostics: readonly AcpDiagnostic[]
  stderr: string
  logs: string[]
  wireLogPath: string
  configProbe?: {
    id: string
    requestedValue: string
    status: 'success' | 'failure'
    response?: JsonObject
    error?: SpikeError
  }
  error?: SpikeError
}

export type SpikeReport = {
  generatedAt: string
  registry: {
    id: string
    name: string
    version: string
    authors: string[]
    website: string
    platform: string
    archive: string
    command: string
    args: string[]
  }
  command: string
  args: string[]
  cwd: string
  initializedBehavior: 'not-sent-was-sufficient' | 'sent-required' | 'undetermined'
  auth: {
    status: 'not-tested-by-design' | 'required' | 'observed' | 'failed'
    methods: JsonValue[]
    authenticateAttempted: boolean
    methodId?: string
  }
  modelSelection: {
    status: 'not-tested' | 'observed'
    mechanism: 'not-determined' | 'session/set_config_option'
    configProbe?: ConfigProbe
  }
  attempts: SpikeAttempt[]
  recommendation: string
}

type Failure = {
  phase: NonNullable<SpikeAttempt['failurePhase']>
  error: unknown
}

type AttemptContext = {
  initialize?: InitializeResult
  authentication?: SpikeAttempt['authentication']
  sessionId?: string
  session?: JsonObject
  prompt?: PromptResult
  followUp?: PromptResult
  promptInput?: SpikeAttempt['promptInput']
  cancellationRequested?: boolean
  permissionRequests: SpikePermissionObservation[]
  failure?: Failure
}

function isRecord(value: unknown): value is Record<string, unknown> {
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

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new AcpTransportError('timeout', `${label} exceeded ${timeoutMs} ms`)), timeoutMs)
    timer.unref?.()
    promise.then(
      value => { clearTimeout(timer); resolvePromise(value) },
      error => { clearTimeout(timer); rejectPromise(error) },
    )
  })
}

function sanitizeText(value: string, workspaceRoot: string): string {
  return value
    .replaceAll(workspaceRoot, '<workspace>')
    .replace(/\/home\/[^/\s]+\/\.gemini\/[^\s)'"`]+/g, '<agent-config>')
    .replace(/\b(api[_-]?key|token|secret|password|authorization|cookie|credential)\b\s*[:=]\s*[^\s,;}]+/gi, '$1=<REDACTED>')
    .slice(0, 4_000)
}

function sanitizeValue(value: unknown, workspaceRoot: string, key?: string): JsonValue {
  if (key && /api[_-]?key|token|secret|password|authorization|cookie|credential/i.test(key)) return '<REDACTED>'
  if (key === 'data') return '<BINARY_DATA_REDACTED>'
  if (typeof value === 'string') return sanitizeText(value, workspaceRoot)
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : '<REDACTED>'
  if (Array.isArray(value)) return value.map(item => sanitizeValue(item, workspaceRoot))
  if (isRecord(value)) {
    const result: JsonObject = {}
    for (const [childKey, childValue] of Object.entries(value)) {
      if (isJsonValue(childValue)) result[childKey] = sanitizeValue(childValue, workspaceRoot, childKey)
    }
    return result
  }
  return '<REDACTED>'
}

export function sanitizeWireMessage(message: RpcMessage, workspaceRoot: string): string {
  return JSON.stringify(sanitizeValue(message, workspaceRoot))
}

function sanitizeDiagnostics(diagnostics: readonly AcpDiagnostic[], workspaceRoot: string): readonly AcpDiagnostic[] {
  return diagnostics.map(entry => ({
    ...entry,
    message: sanitizeText(entry.message, workspaceRoot),
  }))
}

function errorSnapshot(error: unknown): SpikeError {
  if (error instanceof AcpRpcError) return { kind: 'rpc', code: error.code, message: error.rpcMessage }
  if (error instanceof AcpTransportError) return { kind: 'transport', reason: error.reason, message: error.message }
  if (error instanceof Error) {
    return { kind: error.name === 'AcpProtocolError' ? 'protocol' : 'unknown', message: error.message }
  }
  return { kind: 'unknown', message: 'unknown spike failure' }
}

function boolProperty(value: unknown, key: string): boolean {
  return isRecord(value) && value[key] === true
}

function announcedProperty(value: unknown, key: string): boolean {
  return isRecord(value) && Object.prototype.hasOwnProperty.call(value, key)
}

function capabilitySnapshot(initialize: InitializeResult | undefined): SpikeAttempt['capabilities'] {
  const capabilities = initialize?.agentCapabilities
  const promptCapabilities = isRecord(capabilities) ? capabilities.promptCapabilities : undefined
  const sessionCapabilities = isRecord(capabilities) ? capabilities.sessionCapabilities : undefined
  return {
    loadSession: boolProperty(capabilities, 'loadSession'),
    listSessions: announcedProperty(sessionCapabilities, 'list'),
    resumeSession: announcedProperty(sessionCapabilities, 'resume'),
    promptImage: boolProperty(promptCapabilities, 'image'),
    promptAudio: boolProperty(promptCapabilities, 'audio'),
    embeddedContext: boolProperty(promptCapabilities, 'embeddedContext'),
  }
}

function authMethods(initialize: InitializeResult | undefined): JsonValue[] {
  return Array.isArray(initialize?.authMethods)
    ? initialize.authMethods.filter((value): value is JsonValue => isJsonValue(value))
    : []
}

function hasAdvertisedAuthMethod(initialize: InitializeResult | undefined, methodId: string): boolean {
  return authMethods(initialize).some(value => isRecord(value) && value.id === methodId)
}

function defaultOptions(overrides: Partial<SpikeOptions> = {}): SpikeOptions {
  const cwd = resolve(overrides.cwd ?? process.cwd())
  const args = overrides.args ? [...overrides.args] : [...DEFAULT_ARGS, ...(overrides.diagnostic ? ['--debug'] : [])]
  const imagePaths = (overrides.imagePaths ?? []).map(path => isAbsolute(path) ? path : resolve(path))
  return {
    command: DEFAULT_COMMAND,
    prompt: DEFAULT_PROMPT,
    initialized: overrides.authMethodId ? 'omit' : 'both',
    diagnostic: false,
    requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    globalTimeoutMs: DEFAULT_GLOBAL_TIMEOUT_MS,
    protocolLogDir: resolve('spikes/antigravity-acp/protocol-log'),
    ...overrides,
    args,
    cwd,
    imagePaths,
    imageOrder: overrides.imageOrder ?? 'image-first',
  }
}

async function writeWireLog(path: string, lines: readonly string[]): Promise<void> {
  await mkdir(resolve(path, '..'), { recursive: true })
  await writeFile(path, `${lines.length > 0 ? `${lines.join('\n')}\n` : ''}`, 'utf8')
}

export function inferMimeType(path: string): string {
  switch (extname(path).toLowerCase()) {
    case '.gif': return 'image/gif'
    case '.jpeg':
    case '.jpg': return 'image/jpeg'
    case '.png': return 'image/png'
    case '.webp': return 'image/webp'
    case '.bmp': return 'image/bmp'
    case '.svg': return 'image/svg+xml'
    default: return 'application/octet-stream'
  }
}

export type SpikeImageInput = {
  path: string
  data: string
  mimeType: string
}

export function buildPromptBlocks(
  text: string,
  images: readonly SpikeImageInput[],
  order: ImageOrder,
): PromptContentBlock[] {
  const textBlock: PromptContentBlock = { type: 'text', text }
  const imageBlocks = images.map(image => ({
    type: 'image',
    data: image.data,
    mimeType: image.mimeType,
  } satisfies PromptContentBlock))
  return order === 'text-first' ? [textBlock, ...imageBlocks] : [...imageBlocks, textBlock]
}

async function loadImages(paths: readonly string[]): Promise<SpikeImageInput[]> {
  return Promise.all(paths.map(async path => ({
    path,
    data: (await readFile(path)).toString('base64'),
    mimeType: inferMimeType(path),
  })))
}

function sanitizePermissionObservation(
  observation: SpikePermissionObservation,
  workspaceRoot: string,
): SpikePermissionObservation {
  return {
    ...observation,
    request: {
      ...observation.request,
      ...(observation.request.command === null
        ? {}
        : {
            command: Array.isArray(observation.request.command)
              ? observation.request.command.map(command => sanitizeText(command, workspaceRoot))
              : sanitizeText(observation.request.command, workspaceRoot),
          }),
      paths: observation.request.paths.map(path => sanitizeText(path, workspaceRoot)),
      ...(observation.request.workingDirectory === null
        ? {}
        : { workingDirectory: sanitizeText(observation.request.workingDirectory, workspaceRoot) }),
      rawPayload: sanitizeValue(observation.request.rawPayload, workspaceRoot) as JsonObject,
    },
    ...(observation.assessment
      ? {
          assessment: {
            ...observation.assessment,
            canonicalPaths: observation.assessment.canonicalPaths.map(path => sanitizeText(path, workspaceRoot)),
          },
        }
      : {}),
  }
}

async function runAttempt(options: SpikeOptions, sendInitialized: boolean, attemptNumber: number): Promise<SpikeAttempt> {
  const wire: string[] = []
  const logs: string[] = []
  const client = new AcpClient({
    command: options.command,
    args: options.args,
    cwd: options.cwd,
    env: options.env ?? process.env,
    requestTimeoutMs: options.requestTimeoutMs,
    shutdownTimeoutMs: Math.min(2_000, options.globalTimeoutMs),
    killTimeoutMs: 1_000,
    onLog: message => logs.push(sanitizeText(message, options.cwd)),
    onWireMessage: message => wire.push(sanitizeWireMessage(message, options.cwd)),
    permissionWorkspaceRoot: options.cwd,
    onPermissionRequestObserved: (request, assessment) => {
      context.permissionRequests.push({ request, assessment })
    },
  })
  const context: AttemptContext = { permissionRequests: [] }
  let phase: NonNullable<SpikeAttempt['failurePhase']> = 'initialize'
  let configProbe: SpikeAttempt['configProbe'] | undefined

  try {
    phase = 'initialize'
    context.initialize = await withTimeout(client.initialize(), options.requestTimeoutMs, 'initialize')
    if (sendInitialized) client.sendNotification('initialized')

    if (options.authMethodId) {
      phase = 'authenticate'
      if (!hasAdvertisedAuthMethod(context.initialize, options.authMethodId)) {
        throw new AcpRpcError('authenticate', null, {
          code: -32602,
          message: `authentication method was not advertised: ${options.authMethodId}`,
        })
      }
      try {
        const response = await withTimeout(client.authenticate(options.authMethodId), options.requestTimeoutMs, 'authenticate')
        context.authentication = {
          methodId: options.authMethodId,
          status: 'success',
          response,
        }
      } catch (error) {
        context.authentication = {
          methodId: options.authMethodId,
          status: 'failure',
          error: errorSnapshot(error),
        }
        throw error
      }
    }

    phase = 'session/new'
    const session = await withTimeout(client.newSession(options.cwd), options.requestTimeoutMs, 'session/new')
    context.sessionId = session.sessionId
    context.session = session

    if (options.configProbe) {
      phase = 'session/set_config_option'
      try {
        const response = await withTimeout(client.request<JsonValue>('session/set_config_option', {
          sessionId: session.sessionId,
          configId: options.configProbe.id,
          value: options.configProbe.value,
        }), options.requestTimeoutMs, 'session/set_config_option')
        configProbe = {
          id: options.configProbe.id,
          requestedValue: options.configProbe.value,
          status: 'success',
          response: isRecord(response) && isJsonValue(response) ? response : undefined,
        }
      } catch (error) {
        configProbe = {
          id: options.configProbe.id,
          requestedValue: options.configProbe.value,
          status: 'failure',
          error: errorSnapshot(error),
        }
      }
    }

    phase = 'session/prompt'
    const images = await loadImages(options.imagePaths)
    const promptInput = images.length === 0
      ? options.prompt
      : buildPromptBlocks(options.prompt, images, options.imageOrder)
    context.promptInput = {
      kind: images.length === 0 ? 'text' : 'content',
      ...(images.length === 0 ? {} : { imageOrder: options.imageOrder }),
      imagePaths: [...options.imagePaths],
      blockTypes: typeof promptInput === 'string' ? ['text'] : promptInput.map(block => block.type),
    }
    const promptPromise = typeof promptInput === 'string'
      ? client.prompt(session.sessionId, promptInput, { timeoutMs: options.requestTimeoutMs })
      : client.prompt(session.sessionId, promptInput, { timeoutMs: options.requestTimeoutMs })
    let cancelTimer: ReturnType<typeof setTimeout> | undefined
    if (options.cancelAfterMs !== undefined) {
      cancelTimer = setTimeout(() => {
        context.cancellationRequested = true
        client.cancel(session.sessionId)
      }, options.cancelAfterMs)
      cancelTimer.unref?.()
    }
    try {
      context.prompt = await withTimeout(promptPromise, options.requestTimeoutMs, 'session/prompt')
    } finally {
      if (cancelTimer) clearTimeout(cancelTimer)
    }
    if (options.followUpPrompt !== undefined) {
      phase = 'session/prompt'
      context.followUp = await withTimeout(
        client.prompt(session.sessionId, options.followUpPrompt, { timeoutMs: options.requestTimeoutMs }),
        options.requestTimeoutMs,
        'session/prompt follow-up',
      )
    }
  } catch (error) {
    context.failure = { phase, error }
  } finally {
    try {
      await withTimeout(client.close(), Math.min(options.globalTimeoutMs, 5_000), 'shutdown')
    } catch (error) {
      if (!context.failure) context.failure = { phase: 'shutdown', error }
    }
  }

  const wirePath = resolve(options.protocolLogDir, `attempt-${attemptNumber}-${sendInitialized ? 'initialized' : 'no-initialized'}.jsonl`)
  await writeWireLog(wirePath, wire)
  const metrics = client.metrics
  return {
    initializedNotification: sendInitialized,
    status: context.failure ? 'failure' : 'success',
    ...(context.failure ? { failurePhase: context.failure.phase, error: errorSnapshot(context.failure.error) } : {}),
    ...(context.initialize?.protocolVersion === undefined ? {} : { protocolVersion: context.initialize.protocolVersion }),
    ...(context.initialize?.agentInfo && isRecord(context.initialize.agentInfo) && isJsonValue(context.initialize.agentInfo)
      ? { agentInfo: context.initialize.agentInfo }
      : {}),
    capabilities: capabilitySnapshot(context.initialize),
    authMethods: authMethods(context.initialize),
    ...(context.authentication ? { authentication: context.authentication } : {}),
    ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
    ...(context.session && isJsonValue(context.session) ? { session: sanitizeValue(context.session, options.cwd) as JsonObject } : {}),
    ...(context.promptInput ? { promptInput: context.promptInput } : {}),
    ...(context.prompt === undefined
      ? {}
      : {
          promptField: context.prompt.promptField,
          streamingMethod: context.prompt.updates.find(update => /message.?chunk/i.test(update.updateType))?.wireMethod,
          stopReason: context.prompt.stopReason,
        }),
    updateTypes: context.prompt?.updates.map(update => update.updateType) ?? [],
    ...(context.followUp
      ? {
          followUp: {
            stopReason: context.followUp.stopReason,
            text: context.followUp.text,
            streamingMethod: context.followUp.updates.find(update => /message.?chunk/i.test(update.updateType))?.wireMethod,
          },
        }
      : {}),
    cancellation: {
      requested: context.cancellationRequested === true,
      ...(options.cancelAfterMs === undefined ? {} : { afterMs: options.cancelAfterMs }),
    },
    permissionRequests: context.permissionRequests.map(observation => sanitizePermissionObservation(observation, options.cwd)),
    usage: metrics.usage,
    metrics,
    diagnostics: sanitizeDiagnostics(client.diagnostics, options.cwd),
    stderr: sanitizeText(client.stderr, options.cwd),
    logs,
    wireLogPath: wirePath,
    ...(configProbe ? { configProbe } : {}),
  }
}

export async function runSpike(overrides: Partial<SpikeOptions> = {}): Promise<SpikeReport> {
  const options = defaultOptions(overrides)
  const flags = options.initialized === 'both'
    ? [false, true]
    : [options.initialized === 'send']
  const attempts: SpikeAttempt[] = []
  for (const [index, sendInitialized] of flags.entries()) {
    attempts.push(await runAttempt(options, sendInitialized, index + 1))
  }
  const omittedSuccess = attempts.find(attempt => !attempt.initializedNotification && attempt.status === 'success')
  const sentSuccess = attempts.find(attempt => attempt.initializedNotification && attempt.status === 'success')
  const initializedBehavior = omittedSuccess
    ? 'not-sent-was-sufficient'
    : sentSuccess && attempts.some(attempt => !attempt.initializedNotification && attempt.failurePhase === 'session/new')
      ? 'sent-required'
      : 'undetermined'
  const firstInitialize = attempts.find(attempt => attempt.authMethods.length > 0)
  const authRequired = attempts.some(attempt => attempt.error?.kind === 'rpc' && attempt.error.code === -32000)
  const successful = attempts.find(attempt => attempt.status === 'success')
  return {
    generatedAt: new Date().toISOString(),
    registry: {
      id: 'antigravity-acp',
      name: 'Google Antigravity',
      version: '1.0.0',
      authors: ['Google LLC'],
      website: 'https://antigravity.google/docs/ide/extensions',
      platform: 'linux-x86_64',
      archive: 'https://dl.google.com/agy-extensions/releases/linux/agy-acp-server-agy_acp_server_20260818_01_RC01-linux-x86_64.zip',
      command: './agy_acp_server.par',
      args: ['--uid='],
    },
    command: options.command,
    args: [...options.args],
    cwd: options.cwd,
    initializedBehavior,
    auth: {
      status: options.authMethodId
        ? attempts.some(attempt => attempt.authentication?.status === 'success')
          ? 'observed'
          : 'failed'
        : authRequired ? 'required' : firstInitialize ? 'observed' : 'not-tested-by-design',
      methods: firstInitialize?.authMethods ?? [],
      authenticateAttempted: Boolean(options.authMethodId),
      ...(options.authMethodId ? { methodId: options.authMethodId } : {}),
    },
    modelSelection: {
      status: options.configProbe && successful?.configProbe?.status === 'success' ? 'observed' : 'not-tested',
      mechanism: options.configProbe ? 'session/set_config_option' : 'not-determined',
      ...(options.configProbe ? { configProbe: options.configProbe } : {}),
    },
    attempts,
    recommendation: successful
      ? 'Manter o contrato observado em runtime e só considerar integração após autenticação, modelo, permissões, filesystem e shutdown serem comprovados.'
      : authRequired
        ? 'Não integrar ainda: o servidor oficial respondeu Authentication required; preparar autenticação pelo mecanismo oficial e repetir o teste, sem OAuth manual.'
        : 'Não integrar ainda: resolver a primeira fase falha e repetir o diagnóstico antes de extrair um adapter.',
  }
}

function positiveInteger(value: string, flag: string): number {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${flag} must be a positive integer`)
  return parsed
}

export function parseArgs(argv: string[] = process.argv.slice(2)): Partial<SpikeOptions> & { help?: boolean } {
  const options: Partial<SpikeOptions> = {}
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === '--help' || flag === '-h') return { help: true }
    if (flag === '--diagnostic') {
      options.diagnostic = true
      continue
    }
    const value = argv[index + 1]
    if (value === undefined) throw new Error(`${flag} requires a value`)
    if (flag === '--server' || flag === '--command') options.command = value
    else if (flag === '--cwd') options.cwd = isAbsolute(value) ? value : resolve(value)
    else if (flag === '--prompt') options.prompt = value
    else if (flag === '--image') options.imagePaths = [...(options.imagePaths ?? []), isAbsolute(value) ? value : resolve(value)]
    else if (flag === '--image-order') {
      if (value !== 'image-first' && value !== 'text-first') throw new Error('--image-order must be image-first or text-first')
      options.imageOrder = value
    }
    else if (flag === '--cancel-after-ms') options.cancelAfterMs = positiveInteger(value, flag)
    else if (flag === '--follow-up-prompt') options.followUpPrompt = value
    else if (flag === '--auth-method') {
      if (value.trim().length === 0) throw new Error('--auth-method must not be empty')
      options.authMethodId = value
    }
    else if (flag === '--initialized') {
      if (value !== 'omit' && value !== 'send' && value !== 'both') throw new Error('--initialized must be omit, send or both')
      options.initialized = value
    } else if (flag === '--request-timeout-ms') options.requestTimeoutMs = positiveInteger(value, flag)
    else if (flag === '--global-timeout-ms') options.globalTimeoutMs = positiveInteger(value, flag)
    else if (flag === '--protocol-log-dir') options.protocolLogDir = isAbsolute(value) ? value : resolve(value)
    else if (flag === '--report') options.reportPath = isAbsolute(value) ? value : resolve(value)
    else if (flag === '--config-id') {
      const configValue = argv[index + 2]
      if (configValue === undefined || argv[index + 1] === undefined) throw new Error(`${flag} requires <id> <value>`)
      options.configProbe = { id: value, value: configValue }
      index += 1
    } else if (flag === '--args') options.args = value.split(' ').filter(Boolean)
    else throw new Error(`unknown option: ${flag}`)
    index += 1
  }
  return options
}

function printHelp(): void {
  process.stdout.write(`Usage: node spikes/antigravity-acp/.dist/run.js [options]\n\nOptions:\n  --server <path>\n  --cwd <path>\n  --prompt <text>\n  --image <path>              (repeatable; sends ACP image content)\n  --image-order <image-first|text-first>\n  --auth-method <advertised-id>\n  --initialized <omit|send|both>\n  --config-id <id> <value>    (explicit ACP config probe)\n  --cancel-after-ms <ms>\n  --follow-up-prompt <text>\n  --args <space-separated-args>\n  --request-timeout-ms <ms>\n  --global-timeout-ms <ms>\n  --protocol-log-dir <path>\n  --report <path>\n  --diagnostic\n`)
}

async function main(): Promise<void> {
  try {
    const parsed = parseArgs()
    if (parsed.help) {
      printHelp()
      return
    }
    const report = await runSpike(parsed)
    const rendered = `${JSON.stringify(report, null, 2)}\n`
    process.stdout.write(rendered)
    if (parsed.reportPath) await writeFile(parsed.reportPath, rendered, 'utf8')
    if (report.attempts.every(attempt => attempt.status === 'failure')) process.exitCode = 1
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'spike failed'}\n`)
    process.exitCode = 1
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) await main()
