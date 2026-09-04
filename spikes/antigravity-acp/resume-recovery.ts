import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import {
  AcpRpcError,
  AcpTransportError,
  type AcpClient,
  type InitializeResult,
  type JsonObject,
  type NormalizedSessionUpdate,
  type PromptResult,
  type RpcNotification,
} from './client.js'
import {
  authenticateAndCreateSessionForExisting,
  closeClient,
  createClient,
  errorSnapshot,
  isRecord,
  makeCapture,
  promptSummary,
  withTimeout,
  writeCaptureLog,
  type FinalPhaseError,
  type WireCapture,
} from './final-phase.js'

const REVALIDATION_PROMPT = [
  'A tentativa anterior foi interrompida antes da resposta final.',
  'Verifique o estado atual da sessão e dos arquivos.',
  'Não repita operações já concluídas.',
  'Responda apenas com o estado observado.',
].join('\n')

export type ResumeRecoveryOptions = {
  cwd: string
  command: string
  args: string[]
  authMethodId: string
  requestTimeoutMs: number
  maxAttempts: number
  probeDirectory: string
  protocolLogDir: string
  reportPath?: string
  env?: NodeJS.ProcessEnv
}

export type CapabilitySnapshot = {
  loadSession: boolean
  list: boolean
  resume: boolean
  serverVersion: string
}

export type BaselineReport = {
  status: 'success' | 'failure'
  error?: FinalPhaseError
  sessionId?: string
  sessionCreateMs: number | null
  firstPrompt?: { stopReason: string; text: string }
  listFoundSession: boolean | null
  resumeStatus: 'success' | 'failure'
  resumeError?: FinalPhaseError
  resumePrompt?: { stopReason: string; text: string }
  gate: 'PASS' | 'FAIL'
}

export type LoadResumeComparison = {
  load: { status: 'success' | 'failure'; replayedUpdates: number; prompt?: { stopReason: string; text: string }; error?: FinalPhaseError }
  resume: { status: 'success' | 'failure'; replayedUpdates: number; prompt?: { stopReason: string; text: string }; error?: FinalPhaseError }
  semanticDifference: string
}

export type FileSnapshot = { path: string; sha256: string }

export type IncompleteOccurrence = {
  attemptId: string
  sessionId: string
  pid: number | null
  childAlive: boolean
  detectedVia: 'timeout' | 'process-closed'
  lastUpdateType: string | null
  lastToolCallId: string | null
  lastToolStatus: string | null
  filesBefore: FileSnapshot[]
  filesAfterIncomplete: FileSnapshot[]
  timestamp: string
}

export type ResumeClassification =
  | 'RESUME_RECOVERED'
  | 'RESUME_SESSION_NOT_FOUND'
  | 'RESUME_FAILED'
  | 'RESUME_REPRODUCED_INCOMPLETE'
  | 'RESUME_PROTOCOL_ERROR'
  | 'NOT_ATTEMPTED'

export type RecoveryAttemptReport = {
  scenario: 'same-process' | 'new-process'
  listed: boolean | null
  resumeStatus: 'success' | 'failure' | 'skipped'
  classification: ResumeClassification
  revalidationPrompt?: { stopReason: string; text: string }
  error?: FinalPhaseError
}

export type BrokenSessionRecoveryReport = {
  occurrence: IncompleteOccurrence
  sameProcess: RecoveryAttemptReport
  newProcess: RecoveryAttemptReport
  filesAfterRecovery: FileSnapshot[]
  repeatedOperations: boolean
}

export type RealAttemptReport = {
  attemptId: string
  status: 'success' | 'incomplete' | 'failure'
  stopReason?: string
  prompt?: { stopReason: string; text: string }
  error?: FinalPhaseError
  incomplete?: IncompleteOccurrence
}

export type ResumeGate = 'GO_RESUME_FIRST' | 'GO_RESUME_ONLY_FOR_HEALTHY_RESTART' | 'NO_GO' | 'INCONCLUSIVE'

export type ResumeRecoveryReport = {
  generatedAt: string
  command: string
  args: string[]
  cwd: string
  authMethodId: string
  requestTimeoutMs: number
  capabilities: CapabilitySnapshot
  capabilitiesVerified: boolean
  baseline: BaselineReport
  loadVsResume: LoadResumeComparison
  realAttempts: RealAttemptReport[]
  brokenRecovery?: BrokenSessionRecoveryReport
  comparison: {
    hardReset: { sessionCreateMs: number | null; wireBytes: number; requiresHandoff: boolean }
    resume: { listResumeMs: number | null; wireBytes: number; requiresHandoff: boolean }
  }
  gate: ResumeGate
  blockers: string[]
  logs: string[]
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100
}

export function snapshotCapabilities(initialize: InitializeResult): CapabilitySnapshot {
  const caps = isRecord(initialize.agentCapabilities) ? initialize.agentCapabilities : {}
  const sessionCapabilities = isRecord(caps.sessionCapabilities) ? caps.sessionCapabilities : {}
  const info = isRecord(initialize.agentInfo) ? initialize.agentInfo : {}
  return {
    loadSession: caps.loadSession === true,
    list: isRecord(sessionCapabilities.list),
    resume: isRecord(sessionCapabilities.resume),
    serverVersion: typeof info.version === 'string' ? info.version : 'unknown',
  }
}

export async function hashDirectoryFiles(directory: string): Promise<FileSnapshot[]> {
  let entries: string[] = []
  try {
    entries = await readdir(directory)
  } catch {
    return []
  }
  const snapshots: FileSnapshot[] = []
  for (const entry of entries.sort()) {
    try {
      const content = await readFile(join(directory, entry))
      snapshots.push({ path: entry, sha256: createHash('sha256').update(content).digest('hex') })
    } catch {
      // entradas que não são arquivos regulares são ignoradas
    }
  }
  return snapshots
}

type ToolTracker = {
  lastUpdateType: string | null
  lastToolCallId: string | null
  lastToolStatus: string | null
}

function makeTracker(): ToolTracker {
  return { lastUpdateType: null, lastToolCallId: null, lastToolStatus: null }
}

function observeUpdate(tracker: ToolTracker, update: { sessionUpdate?: string; type?: string; toolCallId?: string; status?: string }): void {
  const updateType = update.sessionUpdate ?? update.type
  if (updateType) tracker.lastUpdateType = updateType
  if (typeof update.toolCallId === 'string') {
    tracker.lastToolCallId = update.toolCallId
    if (typeof update.status === 'string') tracker.lastToolStatus = update.status
  }
}

function rawNotificationObserver(tracker: ToolTracker): (message: RpcNotification) => void {
  return message => {
    if (message.method !== 'session/update' && message.method !== 'session/notification') return
    if (!isRecord(message.params)) return
    const update = isRecord(message.params.update) ? message.params.update : message.params
    observeUpdate(tracker, update)
  }
}

function normalizedUpdateObserver(tracker: ToolTracker): (update: NormalizedSessionUpdate) => void {
  return update => {
    observeUpdate(tracker, { sessionUpdate: update.updateType })
    if (isRecord(update.raw.params)) {
      const rawUpdate = isRecord(update.raw.params.update) ? update.raw.params.update : update.raw.params
      observeUpdate(tracker, rawUpdate)
    }
  }
}

function isUnknownSessionError(error: unknown): boolean {
  if (!(error instanceof AcpRpcError)) return false
  const message = error.rpcMessage.toLowerCase()
  return message.includes('not found') || message.includes('unknown') || message.includes('no such') || error.code === -32602
}

export function computeResumeGate(report: Pick<ResumeRecoveryReport, 'baseline' | 'brokenRecovery'>): { gate: ResumeGate; blockers: string[] } {
  if (report.baseline.gate === 'FAIL') {
    return { gate: 'NO_GO', blockers: ['baseline saudável restart→list→resume→prompt falhou'] }
  }
  if (!report.brokenRecovery) {
    return { gate: 'INCONCLUSIVE', blockers: ['ACP_TURN_INCOMPLETE real não reproduzido nesta bateria; script pronto para capturar a próxima ocorrência'] }
  }
  const newProcess = report.brokenRecovery.newProcess
  if (report.brokenRecovery.repeatedOperations) {
    return { gate: 'NO_GO', blockers: ['session/resume repetiu operações já concluídas (arquivos mudaram durante o recovery)'] }
  }
  if (newProcess.classification === 'RESUME_RECOVERED') return { gate: 'GO_RESUME_FIRST', blockers: [] }
  if (newProcess.classification === 'RESUME_SESSION_NOT_FOUND') {
    return { gate: 'NO_GO', blockers: ['sessão quebrada não foi listada/retomada em processo novo'] }
  }
  if (newProcess.classification === 'RESUME_REPRODUCED_INCOMPLETE') {
    return { gate: 'NO_GO', blockers: ['prompt de revalidação após resume reproduziu turno incompleto'] }
  }
  return { gate: 'GO_RESUME_ONLY_FOR_HEALTHY_RESTART', blockers: [`recovery em processo novo classificado como ${newProcess.classification}`] }
}

function clientOptions(options: ResumeRecoveryOptions): Parameters<typeof createClient>[0] {
  return {
    cwd: options.cwd,
    command: options.command,
    args: options.args,
    authMethodId: options.authMethodId,
    requestTimeoutMs: options.requestTimeoutMs,
    protocolLogDir: options.protocolLogDir,
    env: options.env ?? process.env,
  }
}

async function startClient(options: ResumeRecoveryOptions, capture: WireCapture, tracker?: ToolTracker): Promise<AcpClient> {
  return createClient(clientOptions(options), capture, undefined, tracker ? rawNotificationObserver(tracker) : undefined)
}

function occurrenceFrom(
  attemptId: string,
  sessionId: string,
  client: AcpClient,
  detectedVia: 'timeout' | 'process-closed',
  tracker: ToolTracker,
  filesBefore: FileSnapshot[],
  filesAfter: FileSnapshot[],
): IncompleteOccurrence {
  return {
    attemptId,
    sessionId,
    pid: client.childPid,
    childAlive: client.childAlive,
    detectedVia,
    lastUpdateType: tracker.lastUpdateType,
    lastToolCallId: tracker.lastToolCallId,
    lastToolStatus: tracker.lastToolStatus,
    filesBefore,
    filesAfterIncomplete: filesAfter,
    timestamp: new Date().toISOString(),
  }
}

async function recoverSameProcess(
  options: ResumeRecoveryOptions,
  client: AcpClient,
  sessionId: string,
  capabilities: CapabilitySnapshot,
): Promise<RecoveryAttemptReport> {
  const report: RecoveryAttemptReport = { scenario: 'same-process', listed: null, resumeStatus: 'skipped', classification: 'NOT_ATTEMPTED' }
  try {
    if (!client.childAlive) {
      report.error = { kind: 'unknown', message: 'processo não está mais vivo; mesmo-processo não é tentado' }
      report.classification = 'RESUME_FAILED'
      return report
    }
    if (capabilities.list) {
      const listed = await withTimeout(client.listSessions(options.cwd), options.requestTimeoutMs, 'session/list (same-process)')
      const sessions = Array.isArray(listed.sessions) ? listed.sessions : []
      report.listed = sessions.some((value: unknown) => isRecord(value) && value.sessionId === sessionId)
    }
    if (capabilities.resume) {
      await withTimeout(client.resumeSession(options.cwd, sessionId), options.requestTimeoutMs, 'session/resume (same-process)')
      report.resumeStatus = 'success'
    }
    const tracker = makeTracker()
    const result = await client.prompt(sessionId, REVALIDATION_PROMPT, { timeoutMs: options.requestTimeoutMs, onUpdate: normalizedUpdateObserver(tracker) })
    report.revalidationPrompt = promptSummary(result)
    report.classification = 'RESUME_RECOVERED'
  } catch (error) {
    report.error = errorSnapshot(error)
    if (isUnknownSessionError(error)) report.classification = 'RESUME_SESSION_NOT_FOUND'
    else if (error instanceof AcpTransportError && error.reason === 'timeout') report.classification = 'RESUME_REPRODUCED_INCOMPLETE'
    else if (error instanceof AcpRpcError) report.classification = 'RESUME_FAILED'
    else report.classification = 'RESUME_PROTOCOL_ERROR'
  }
  return report
}

async function recoverNewProcess(
  options: ResumeRecoveryOptions,
  brokenClient: AcpClient,
  sessionId: string,
  capabilities: CapabilitySnapshot,
): Promise<RecoveryAttemptReport> {
  const report: RecoveryAttemptReport = { scenario: 'new-process', listed: null, resumeStatus: 'skipped', classification: 'NOT_ATTEMPTED' }
  await closeClient(brokenClient)
  const capture = makeCapture()
  const client = await startClient(options, capture)
  try {
    await authenticateAndCreateSessionForExisting(client, clientOptions(options))
    if (capabilities.list) {
      const listed = await withTimeout(client.listSessions(options.cwd), options.requestTimeoutMs, 'session/list (new-process)')
      const sessions = Array.isArray(listed.sessions) ? listed.sessions : []
      report.listed = sessions.some((value: unknown) => isRecord(value) && value.sessionId === sessionId)
      if (!report.listed) {
        report.classification = 'RESUME_SESSION_NOT_FOUND'
        return report
      }
    }
    if (capabilities.resume) {
      await withTimeout(client.resumeSession(options.cwd, sessionId), options.requestTimeoutMs, 'session/resume (new-process)')
      report.resumeStatus = 'success'
    } else {
      report.error = { kind: 'protocol', message: 'sessionCapabilities.resume não anunciada' }
      report.classification = 'RESUME_PROTOCOL_ERROR'
      return report
    }
    const tracker = makeTracker()
    const result = await client.prompt(sessionId, REVALIDATION_PROMPT, { timeoutMs: options.requestTimeoutMs, onUpdate: normalizedUpdateObserver(tracker) })
    report.revalidationPrompt = promptSummary(result)
    report.classification = 'RESUME_RECOVERED'
  } catch (error) {
    report.error = errorSnapshot(error)
    if (isUnknownSessionError(error)) report.classification = 'RESUME_SESSION_NOT_FOUND'
    else if (error instanceof AcpTransportError && error.reason === 'timeout') report.classification = 'RESUME_REPRODUCED_INCOMPLETE'
    else if (error instanceof AcpRpcError) report.classification = 'RESUME_FAILED'
    else report.classification = 'RESUME_PROTOCOL_ERROR'
  } finally {
    await closeClient(client)
    await writeCaptureLog(options.protocolLogDir, 'resume-recovery-new-process', capture)
  }
  return report
}

async function authenticateExisting(client: AcpClient, options: ResumeRecoveryOptions): Promise<void> {
  await authenticateAndCreateSessionForExisting(client, clientOptions(options))
}

async function compareLoadAndResume(
  options: ResumeRecoveryOptions,
  sessionId: string | undefined,
  capabilities: CapabilitySnapshot,
  logs: string[],
): Promise<LoadResumeComparison> {
  const comparison: LoadResumeComparison = {
    load: { status: 'failure', replayedUpdates: 0 },
    resume: { status: 'failure', replayedUpdates: 0 },
    semanticDifference: 'não avaliado (baseline sem sessionId)',
  }
  if (!sessionId) return comparison
  const sid: string = sessionId
  const runVariant = async (variant: 'load' | 'resume'): Promise<void> => {
    const target = comparison[variant]
    const capture = makeCapture()
    const client = await startClient(options, capture)
    try {
      await authenticateExisting(client, options)
      if (variant === 'load') await withTimeout(client.loadSession(options.cwd, sid), options.requestTimeoutMs, 'session/load (comparison)')
      else await withTimeout(client.resumeSession(options.cwd, sessionId), options.requestTimeoutMs, 'session/resume (comparison)')
      target.status = 'success'
      const promptText = variant === 'load' ? 'Responda apenas LOAD_OK.' : 'Responda apenas RESUME_OK.'
      const result = await withTimeout(
        client.prompt(sid, promptText, { timeoutMs: options.requestTimeoutMs }),
        options.requestTimeoutMs + 1_000,
        `${variant} comparison prompt`,
      )
      target.prompt = promptSummary(result)
    } catch (error) {
      target.error = errorSnapshot(error)
    } finally {
      await closeClient(client)
      logs.push(await writeCaptureLog(options.protocolLogDir, `resume-recovery-${variant}-comparison`, capture))
    }
  }
  if (capabilities.loadSession) await runVariant('load')
  else comparison.load.error = { kind: 'protocol', message: 'loadSession não anunciado' }
  if (capabilities.resume) await runVariant('resume')
  else comparison.resume.error = { kind: 'protocol', message: 'sessionCapabilities.resume não anunciada' }
  comparison.semanticDifference = `load replay observado nos updates de ${comparison.load.status}; resume replay observado nos updates de ${comparison.resume.status}
`
  return comparison
}

export async function runResumeRecovery(overrides: Partial<ResumeRecoveryOptions> = {}): Promise<ResumeRecoveryReport> {
  const options: ResumeRecoveryOptions = {
    cwd: resolve(overrides.cwd ?? '/tmp/antigravity-resume-recovery'),
    command: overrides.command ?? 'agy_acp_server.par',
    args: overrides.args ?? ['--uid='],
    authMethodId: overrides.authMethodId ?? 'oauth-personal',
    requestTimeoutMs: overrides.requestTimeoutMs ?? 120_000,
    maxAttempts: overrides.maxAttempts ?? Number(process.env.ANTIGRAVITY_RESUME_MAX_ATTEMPTS ?? 2),
    probeDirectory: resolve(overrides.probeDirectory ?? '/tmp/antigravity-resume-recovery'),
    protocolLogDir: overrides.protocolLogDir ?? resolve('spikes/antigravity-acp/protocol-log'),
    reportPath: overrides.reportPath,
    env: overrides.env,
  }
  const logs: string[] = []
  await mkdir(options.probeDirectory, { recursive: true })

  // Fase 2 — processo A: criação de sessão + prompt saudável
  const createTracker = makeTracker()
  const createCapture = makeCapture()
  const createClientInstance = await startClient(options, createCapture, createTracker)
  let initialize: InitializeResult | undefined
  let baselineSessionId: string | undefined
  let firstPrompt: { stopReason: string; text: string } | undefined
  let baselineError: FinalPhaseError | undefined
  let sessionCreateMs: number | null = null
  try {
    initialize = await withTimeout(createClientInstance.initialize(), options.requestTimeoutMs, 'initialize')
    await withTimeout(createClientInstance.authenticate(options.authMethodId), options.requestTimeoutMs, 'authenticate')
    const session = await withTimeout(createClientInstance.newSession(options.cwd), options.requestTimeoutMs, 'session/new')
    baselineSessionId = session.sessionId
    sessionCreateMs = createClientInstance.metrics.sessionCreateMs
    const result = await withTimeout(
      createClientInstance.prompt(baselineSessionId, 'Responda apenas BASELINE_OK.', { timeoutMs: options.requestTimeoutMs, onUpdate: normalizedUpdateObserver(createTracker) }),
      options.requestTimeoutMs + 1_000,
      'baseline prompt',
    )
    firstPrompt = promptSummary(result)
  } catch (error) {
    baselineError = errorSnapshot(error)
  }
  const capabilities = initialize ? snapshotCapabilities(initialize) : { loadSession: false, list: false, resume: false, serverVersion: 'unknown' }
  const filesBefore = await hashDirectoryFiles(options.probeDirectory)
  await closeClient(createClientInstance)
  logs.push(await writeCaptureLog(options.protocolLogDir, 'resume-recovery-create', createCapture))

  // Fase 2 — processo B: list → resume → prompt (gate do baseline)
  let listFoundSession: boolean | null = null
  let resumeStatus: BaselineReport['resumeStatus'] = 'failure'
  let resumeError: FinalPhaseError | undefined
  let resumePrompt: { stopReason: string; text: string } | undefined
  let baselineResumeMs: number | null = null
  let resumeWireBytes = 0
  if (baselineSessionId && capabilities.list && capabilities.resume) {
    const resumeCapture = makeCapture()
    const resumeClient = await startClient(options, resumeCapture)
    try {
      await authenticateExisting(resumeClient, options)
      const listed = await withTimeout(resumeClient.listSessions(options.cwd), options.requestTimeoutMs, 'session/list (baseline)')
      const sessions = Array.isArray(listed.sessions) ? listed.sessions : []
      listFoundSession = sessions.some((value: unknown) => isRecord(value) && value.sessionId === baselineSessionId)
      const startedAt = performance.now()
      await withTimeout(resumeClient.resumeSession(options.cwd, baselineSessionId), options.requestTimeoutMs, 'session/resume (baseline)')
      resumeStatus = 'success'
      baselineResumeMs = roundMs(performance.now() - startedAt)
      const result = await withTimeout(
        resumeClient.prompt(baselineSessionId, 'Responda apenas BASELINE_RESUME_OK.', { timeoutMs: options.requestTimeoutMs }),
        options.requestTimeoutMs + 1_000,
        'baseline resume prompt',
      )
      resumePrompt = promptSummary(result)
    } catch (error) {
      resumeError = errorSnapshot(error)
    } finally {
      await closeClient(resumeClient)
      resumeWireBytes = resumeCapture.totalBytes
      logs.push(await writeCaptureLog(options.protocolLogDir, 'resume-recovery-baseline-resume', resumeCapture))
    }
  } else if (baselineSessionId) {
    resumeError = { kind: 'protocol', message: 'sessionCapabilities.list/resume não anunciadas; baseline resume não tentado' }
  }
  const baselinePass = Boolean(baselineSessionId && firstPrompt?.stopReason && resumeStatus === 'success' && resumePrompt?.stopReason && listFoundSession !== false)
  const baseline: BaselineReport = {
    status: baselinePass ? 'success' : 'failure',
    ...(baselineError ? { error: baselineError } : {}),
    ...(baselineSessionId ? { sessionId: baselineSessionId } : {}),
    sessionCreateMs,
    ...(firstPrompt ? { firstPrompt } : {}),
    listFoundSession,
    resumeStatus,
    ...(resumeError ? { resumeError } : {}),
    ...(resumePrompt ? { resumePrompt } : {}),
    gate: baselinePass ? 'PASS' : 'FAIL',
  }

  // Fase 3 — load × resume em processos dedicados
  const loadVsResume = await compareLoadAndResume(options, baselineSessionId, capabilities, logs)

  // Fase 4A — tentativas reais que induzem tool calls (view_file/edição)
  const realAttempts: RealAttemptReport[] = []
  let brokenRecovery: BrokenSessionRecoveryReport | undefined
  for (let attempt = 1; attempt <= options.maxAttempts && !brokenRecovery; attempt += 1) {
    const attemptId = `probe-${attempt}`
    const tracker = makeTracker()
    const capture = makeCapture()
    const client = await startClient(options, capture, tracker)
    const report: RealAttemptReport = { attemptId, status: 'failure' }
    let attemptSessionId: string | undefined
    try {
      await authenticateExisting(client, options)
      const session = await withTimeout(client.newSession(options.cwd), options.requestTimeoutMs, `session/new (${attemptId})`)
      attemptSessionId = session.sessionId
      try {
        await withTimeout(
          client.request<JsonObject>('session/set_config_option', { sessionId: attemptSessionId, configId: 'mode', value: 'auto_edit' }),
          options.requestTimeoutMs,
          `session/set_config_option (${attemptId})`,
        )
      } catch {
        // modo auto_edit indisponível não invalida a tentativa
      }
      const promptText = `Crie o arquivo ${attemptId}.txt no diretório de trabalho com o conteúdo exato RESUME_PROBE_${attempt}. Em seguida use view_file para ler o arquivo criado e responda apenas PROBE_${attempt}_OK.`
      const result = await withTimeout(
        client.prompt(attemptSessionId, promptText, { timeoutMs: options.requestTimeoutMs, onUpdate: normalizedUpdateObserver(tracker) }),
        options.requestTimeoutMs + 1_000,
        `attempt prompt (${attemptId})`,
      )
      report.status = 'success'
      report.stopReason = result.stopReason
      report.prompt = promptSummary(result)
    } catch (error) {
      if (error instanceof AcpTransportError && (error.reason === 'timeout' || error.reason === 'closed') && attemptSessionId) {
        const filesAfter = await hashDirectoryFiles(options.probeDirectory)
        const occurrence = occurrenceFrom(
          attemptId,
          attemptSessionId,
          client,
          client.childAlive ? 'timeout' : 'process-closed',
          tracker,
          filesBefore,
          filesAfter,
        )
        report.status = 'incomplete'
        report.incomplete = occurrence
        // Fase 5 — Cenário A (mesmo processo)
        const sameProcess = await recoverSameProcess(options, client, attemptSessionId, capabilities)
        // Fase 5 — Cenário B (processo novo) — o teste mais importante
        const newProcess = await recoverNewProcess(options, client, attemptSessionId, capabilities)
        const filesAfterRecovery = await hashDirectoryFiles(options.probeDirectory)
        const repeatedOperations = filesAfterRecovery.some(entry => {
          const afterIncomplete = occurrence.filesAfterIncomplete.find(candidate => candidate.path === entry.path)
          return afterIncomplete ? entry.sha256 !== afterIncomplete.sha256 : false
        })
        brokenRecovery = { occurrence, sameProcess, newProcess, filesAfterRecovery, repeatedOperations }
      } else {
        report.error = errorSnapshot(error)
        report.status = 'failure'
      }
    }
    if (!brokenRecovery) await closeClient(client)
    logs.push(await writeCaptureLog(options.protocolLogDir, `resume-recovery-${attemptId}`, capture))
    realAttempts.push(report)
  }

  // Fase 7 — comparação hard reset × resume
  const comparison = {
    hardReset: { sessionCreateMs, wireBytes: createCapture.totalBytes, requiresHandoff: true },
    resume: { listResumeMs: baselineResumeMs, wireBytes: resumeWireBytes, requiresHandoff: false },
  }

  const partial: ResumeRecoveryReport = {
    generatedAt: new Date().toISOString(),
    command: options.command,
    args: options.args,
    cwd: options.cwd,
    authMethodId: options.authMethodId,
    requestTimeoutMs: options.requestTimeoutMs,
    capabilities,
    capabilitiesVerified: capabilities.loadSession && capabilities.list && capabilities.resume,
    baseline,
    loadVsResume,
    realAttempts,
    ...(brokenRecovery ? { brokenRecovery } : {}),
    comparison,
    gate: 'INCONCLUSIVE',
    blockers: [],
    logs,
  }
  const gateResult = computeResumeGate(partial)
  partial.gate = gateResult.gate
  partial.blockers = gateResult.blockers
  if (options.reportPath) {
    await mkdir(resolve(options.reportPath, '..'), { recursive: true })
    await writeFile(options.reportPath, `${JSON.stringify(partial, null, 2)}\n`, 'utf8')
  }
  return partial
}

function printHelp(): void {
  process.stdout.write('Uso: node .dist/resume-recovery.js [--cwd <dir>] [--command <bin>] [--args "<args>"] [--auth <methodId>] [--max-attempts <n>] [--request-timeout-ms <n>] [--report-path <arquivo>] [--help]\n')
}

export function parseResumeRecoveryArgs(argv: string[] = process.argv.slice(2)): Partial<ResumeRecoveryOptions> & { help?: boolean } {
  const parsed: Partial<ResumeRecoveryOptions> & { help?: boolean } = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = (): string => {
      const value = argv[index + 1]
      index += 1
      if (value === undefined) throw new Error(`argumento ${arg} exige um valor`)
      return value
    }
    if (arg === '--help') parsed.help = true
    else if (arg === '--cwd') parsed.cwd = next()
    else if (arg === '--command') parsed.command = next()
    else if (arg === '--args') parsed.args = next().split(' ').filter(Boolean)
    else if (arg === '--auth') parsed.authMethodId = next()
    else if (arg === '--max-attempts') parsed.maxAttempts = Number(next())
    else if (arg === '--request-timeout-ms') parsed.requestTimeoutMs = Number(next())
    else if (arg === '--report-path') parsed.reportPath = next()
    else if (arg === '--capture') (parsed as { capture?: string }).capture = next()
    else throw new Error(`argumento desconhecido: ${arg}`)
  }
  return parsed
}

async function main(): Promise<void> {
  try {
    const parsed = parseResumeRecoveryArgs()
    if (parsed.help) {
      printHelp()
      return
    }
    const capturePath = (parsed as { capture?: string }).capture
    if (capturePath) {
      const captureReport = await runCaptureTest({ ...(parsed as Partial<ResumeRecoveryOptions>), capturePath })
      process.stdout.write(`${JSON.stringify(captureReport, null, 2)}\n`)
      if (captureReport.classification !== 'RESUME_RECOVERED') process.exitCode = 2
      return
    }
    const report = await runResumeRecovery(parsed)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (report.gate === 'NO_GO') process.exitCode = 3
    else if (report.gate === 'INCONCLUSIVE') process.exitCode = 2
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'resume recovery failed'}\n`)
    process.exitCode = 1
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) await main()

export type CapturedSessionTestReport = {
  generatedAt: string
  captureId: string
  sessionId: string
  workspace: string
  command: string
  capabilities: CapabilitySnapshot
  listed: boolean | null
  resumeStatus: 'success' | 'failure' | 'skipped'
  classification: ResumeClassification
  revalidationPrompt?: { stopReason: string; text: string }
  error?: FinalPhaseError
}

export const CAPTURE_REVALIDATION_PROMPT = [
  'A tentativa anterior terminou sem PromptResponse.',
  'Verifique o estado atual da sessão e dos arquivos.',
  'Não repita alterações já concluídas.',
  'Informe somente o que foi realmente preservado e o que ainda falta.',
].join('\n')

export async function readCaptureFile(path: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await readFile(resolve(path), 'utf8'))
  if (!isRecord(parsed)) throw new Error(`captura inválida: ${path} não contém um objeto JSON`)
  return parsed
}

export function captureSessionId(capture: Record<string, unknown>): string {
  const sessionId = capture.sessionId
  if (typeof sessionId !== 'string' || sessionId === '') throw new Error('captura sem sessionId')
  return sessionId
}

export function captureWorkspace(capture: Record<string, unknown>): string {
  const workspace = capture.workspace
  const value = typeof workspace === 'string' && workspace ? resolve(workspace) : process.cwd()
  return value
}

export function classificationFor(error: unknown, revalidated: boolean): ResumeClassification {
  if (revalidated) return 'RESUME_RECOVERED'
  if (isUnknownSessionError(error)) return 'RESUME_SESSION_NOT_FOUND'
  if (error instanceof AcpTransportError && error.reason === 'timeout') return 'RESUME_REPRODUCED_INCOMPLETE'
  if (error instanceof AcpRpcError) return 'RESUME_FAILED'
  return 'RESUME_PROTOCOL_ERROR'
}

/** Tests a REAL captured broken session through `session/list` → `session/resume`. */
export async function runCaptureTest(
  overrides: Partial<ResumeRecoveryOptions> & { capturePath: string },
): Promise<CapturedSessionTestReport> {
  const capture = await readCaptureFile(overrides.capturePath)
  const sessionId = captureSessionId(capture)
  const workspace = captureWorkspace(capture)
  const options: ResumeRecoveryOptions = {
    cwd: workspace,
    command: overrides.command ?? 'agy_acp_server.par',
    args: overrides.args ?? ['--uid='],
    authMethodId: overrides.authMethodId ?? 'oauth-personal',
    requestTimeoutMs: overrides.requestTimeoutMs ?? 120_000,
    maxAttempts: 0,
    probeDirectory: workspace,
    protocolLogDir: overrides.protocolLogDir ?? resolve('spikes/antigravity-acp/protocol-log'),
    env: overrides.env,
  }
  const captureId = typeof capture.captureId === 'string' ? capture.captureId : resolve(overrides.capturePath)
  const report: CapturedSessionTestReport = {
    generatedAt: new Date().toISOString(),
    captureId,
    sessionId,
    workspace,
    command: options.command,
    capabilities: { loadSession: false, list: false, resume: false, serverVersion: 'unknown' },
    listed: null,
    resumeStatus: 'skipped',
    classification: 'NOT_ATTEMPTED',
  }
  const capture0 = makeCapture()
  const client = await startClient(options, capture0)
  try {
    const initialize = await withTimeout(client.initialize(), options.requestTimeoutMs, 'initialize (capture test)')
    report.capabilities = snapshotCapabilities(initialize)
    await withTimeout(client.authenticate(options.authMethodId), options.requestTimeoutMs, 'authenticate (capture)')
    if (report.capabilities.list) {
      const listed = await withTimeout(client.listSessions(options.cwd), options.requestTimeoutMs, 'session/list (capture)')
      const sessions = Array.isArray(listed.sessions) ? listed.sessions : []
      report.listed = sessions.some((value: unknown) => isRecord(value) && value.sessionId === sessionId)
      if (!report.listed) {
        report.classification = 'RESUME_SESSION_NOT_FOUND'
        return report
      }
    }
    if (report.capabilities.resume) {
      await withTimeout(client.resumeSession(options.cwd, sessionId), options.requestTimeoutMs, 'session/resume (capture)')
      report.resumeStatus = 'success'
    } else {
      report.resumeStatus = 'skipped'
      report.error = { kind: 'protocol', message: 'sessionCapabilities.resume não anunciada' }
      report.classification = 'RESUME_PROTOCOL_ERROR'
      return report
    }
    const tracker = makeTracker()
    const result = await client.prompt(sessionId, CAPTURE_REVALIDATION_PROMPT, { timeoutMs: options.requestTimeoutMs, onUpdate: normalizedUpdateObserver(tracker) })
    report.revalidationPrompt = promptSummary(result)
    report.classification = 'RESUME_RECOVERED'
  } catch (error) {
    report.error = errorSnapshot(error)
    report.classification = classificationFor(error, false)
  } finally {
    await closeClient(client)
    await writeCaptureLog(options.protocolLogDir, `capture-test-${captureId}`, capture0)
  }
  return report
}
