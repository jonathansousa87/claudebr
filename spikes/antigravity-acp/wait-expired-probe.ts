/**
 * Experimento opt-in (spike, não produção): prova o que acontece DEPOIS que o
 * cliente ACP declara o fim do turno (timeout do request) enquanto o runtime
 * pode continuar executando. Hipótese: CLIENT_WAIT_EXPIRED_WITH_ACTIVE_RUNTIME.
 *
 * Fluxo: tarefa real longa → timeout curto DELIBERADO do cliente → T0
 * → sem cancel, sem retry, sem close → observar 120s de stdout + hashes de
 * arquivos → classificar eventos tardios → cleanup garantido.
 */
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { writeFileSync } from 'node:fs'
import { authenticateAndCreateSessionForExisting, closeClient, createClient, isRecord, makeCapture, writeCaptureLog, type FinalPhaseOptions } from './final-phase.js'
import type { JsonValue, RpcRequest } from './client.js'
import { hashDirectoryFiles } from './resume-recovery.js'

export type WaitExpiredOptions = {
  cwd: string
  command: string
  args: string[]
  authMethodId: string
  /** DELIBERADAMENTE curto: é o que dispara o T0 enquanto o runtime continua. */
  clientTimeoutMs: number
  observeWindowMs: number
  protocolLogDir: string
  reportPath?: string
  env?: NodeJS.ProcessEnv
}

export type LateEvent = { atMs: number; delayAfterT0Ms: number; updateType: string; toolCallId?: string; status?: string }
export type FsSample = { atMs: number; delayAfterT0Ms: number; changed: string[] }
export type WaitExpiredReport = {
  generatedAt: string
  cwd: string
  clientTimeoutMs: number
  observeWindowMs: number
  pid: number | null
  requestStartedAtMs: number
  requestExpiredAtMs: number | null
  promptFinished?: { stopReason: string; textHead: string; updates: number }
  t0DelayMs: number
  lateEvents: LateEvent[]
  lateResponses: Array<{ delayAfterT0Ms: number; id: unknown; stopReason?: string; error?: unknown }>
  fsSamples: FsSample[]
  classification: 'LATE_PROMPT_RESPONSE' | 'LATE_SESSION_UPDATE' | 'LATE_TOOL_COMPLETION' | 'NO_LATE_PROTOCOL_EVENT' | 'TASK_FINISHED_BEFORE_TIMEOUT'
  mutationAfterT0: boolean
  childAliveAtEnd: boolean
  unmatchedDiagnostics: number
}

function resolveWaitExpiredOptions(overrides: Partial<WaitExpiredOptions>): WaitExpiredOptions {
  return {
    cwd: resolve(overrides.cwd ?? process.cwd()),
    command: overrides.command ?? 'agy_acp_server.par',
    args: overrides.args ?? ['--uid='],
    authMethodId: overrides.authMethodId ?? 'oauth-personal',
    clientTimeoutMs: overrides.clientTimeoutMs ?? 25_000,
    observeWindowMs: overrides.observeWindowMs ?? 120_000,
    protocolLogDir: resolve(overrides.protocolLogDir ?? 'spikes/antigravity-acp/protocol-log'),
    ...(overrides.reportPath ? { reportPath: resolve(overrides.reportPath) } : {}),
    ...(overrides.env ? { env: overrides.env } : {}),
  }
}

export async function runWaitExpiredProbe(overrides: Partial<WaitExpiredOptions> = {}): Promise<WaitExpiredReport> {
  const options = resolveWaitExpiredOptions(overrides)
  await mkdir(options.cwd, { recursive: true })
  await mkdir(options.protocolLogDir, { recursive: true })
  const capture = makeCapture()
  const lateEvents: LateEvent[] = []
  const startedAt = performance.now()
  let t0: number | null = null

  const finalOptions: FinalPhaseOptions = {
    cwd: options.cwd,
    command: options.command,
    args: [...options.args],
    authMethodId: options.authMethodId,
    requestTimeoutMs: options.clientTimeoutMs,
    protocolLogDir: options.protocolLogDir,
    ...(options.env ? { env: options.env } : {}),
  }
  const allowFirstPermission = (request: RpcRequest): JsonValue => {
    const params = isRecord(request.params) ? request.params : {}
    const permissionOptions = Array.isArray(params.options) ? params.options : []
    const allow = permissionOptions.find(option => isRecord(option) && option.kind === 'allow_once')
      ?? permissionOptions.find(option => isRecord(option) && typeof option.optionId === 'string')
    if (isRecord(allow) && typeof allow.optionId === 'string') {
      return { outcome: { outcome: 'selected', optionId: allow.optionId } }
    }
    return { outcome: { outcome: 'cancelled' } }
  }
  const client = createClient(finalOptions, capture, undefined, message => {
    // client-level onNotification: continua disparando DEPOIS do timeout
    const params = isRecord(message.params) ? message.params : {}
    const update = isRecord(params.update) ? params.update : {}
    const updateType = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : message.method
    const tool = isRecord(update) ? update : {}
    lateEvents.push({
      atMs: Math.round(performance.now() - startedAt),
      delayAfterT0Ms: t0 === null ? -1 : Math.round(performance.now() - t0),
      updateType,
      ...(typeof tool.toolCallId === 'string' ? { toolCallId: tool.toolCallId } : {}),
      ...(typeof tool.status === 'string' ? { status: tool.status } : {}),
    })
  }, allowFirstPermission)

  let requestExpiredAtMs: number | null = null
  let expired = false
  let promptFinished: { stopReason: string; textHead: string; updates: number } | undefined
  try {
    await client.start()
    await authenticateAndCreateSessionForExisting(client, finalOptions)
    const session = await client.newSession(options.cwd)
    const task = [
      'Voce deve executar todas estas etapas antes de responder, sem perguntar nada:',
      '1. Crie os arquivos alpha.txt, beta.txt, gamma.txt, delta.txt, epsilon.txt.',
      '2. Em cada arquivo escreva 60 linhas numeradas com conteudo unico e detalhado.',
      '3. Leia cada um dos cinco arquivos com view_file, um por vez.',
      '4. Gere um diff -u entre alpha.txt e beta.txt e depois reescreva beta.txt inteiro.',
      '5. Leia novamente todos os arquivos e reescreva gamma.txt com um resumo dos outros.',
      'So envie a resposta final depois de concluir todas as etapas.',
    ].join(' ')
    const requestStartedAtMs = Math.round(performance.now() - startedAt)
    try {
      const result = await client.prompt(session.sessionId, task, { timeoutMs: options.clientTimeoutMs })
      promptFinished = { stopReason: result.stopReason, textHead: result.text.slice(0, 200), updates: result.updates.length }
    } catch {
      // T0: o cliente desistiu. O runtime pode continuar.
      expired = true
      t0 = performance.now()
      requestExpiredAtMs = Math.round(t0 - startedAt)
    }

    const baseline = await hashDirectoryFiles(options.cwd)
    const fsSamples: FsSample[] = []
    const sampleAt = async (delayMs: number): Promise<void> => {
      const target = t0! + delayMs
      const wait = target - performance.now()
      if (wait > 0) await new Promise(res => setTimeout(res, wait))
      const now = await hashDirectoryFiles(options.cwd)
      const changed = now.filter(entry => baseline.find(base => base.path === entry.path)?.sha256 !== entry.sha256 || !baseline.some(base => base.path === entry.path)).map(entry => entry.path)
      fsSamples.push({ atMs: Math.round(performance.now() - startedAt), delayAfterT0Ms: delayMs, changed })
    }
    await sampleAt(10_000)
    await sampleAt(30_000)
    await sampleAt(60_000)
    await sampleAt(120_000)

    const late = client.lateResponses.map(entry => ({
      delayAfterT0Ms: t0 === null ? -1 : Math.round(entry.at - t0),
      id: entry.id,
      ...(isRecord(entry.result) && typeof entry.result.stopReason === 'string' ? { stopReason: entry.result.stopReason } : {}),
      ...(entry.error ? { error: entry.error } : {}),
    }))
    const postT0Events = lateEvents.filter(entry => entry.delayAfterT0Ms >= 0)
    const latePromptResponse = late.find(entry => typeof entry.stopReason === 'string')
    const lateToolCompletion = postT0Events.find(entry => /tool_call/.test(entry.updateType) && (entry.status === 'completed' || entry.status === 'failed'))
    const classification: WaitExpiredReport['classification'] = !expired
      ? 'TASK_FINISHED_BEFORE_TIMEOUT'
      : latePromptResponse
        ? 'LATE_PROMPT_RESPONSE'
        : lateToolCompletion
          ? 'LATE_TOOL_COMPLETION'
          : postT0Events.length > 0
            ? 'LATE_SESSION_UPDATE'
            : 'NO_LATE_PROTOCOL_EVENT'
    const mutationAfterT0 = fsSamples.some(sample => sample.delayAfterT0Ms > 0 && sample.changed.length > 0)
    const report: WaitExpiredReport = {
      generatedAt: new Date().toISOString(),
      cwd: options.cwd,
      clientTimeoutMs: options.clientTimeoutMs,
      observeWindowMs: options.observeWindowMs,
      pid: client.childPid,
      requestStartedAtMs,
      requestExpiredAtMs,
      ...(promptFinished ? { promptFinished } : {}),
      t0DelayMs: requestExpiredAtMs ?? -1,
      lateEvents: postT0Events,
      lateResponses: late,
      fsSamples,
      classification,
      mutationAfterT0,
      childAliveAtEnd: client.childAlive,
      unmatchedDiagnostics: client.diagnostics.filter(entry => entry.kind === 'unmatched-response').length,
    }
    const reportPath = options.reportPath ?? 'docs/antigravity-wait-expired-probe.json'
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    await writeCaptureLog(options.protocolLogDir, 'wait-expired-probe', capture)
    return report
  } finally {
    // cleanup garantido: nenhum processo órfão, mesmo no experimento
    await closeClient(client)
  }
}

export function parseWaitExpiredArgs(argv: string[] = process.argv.slice(2)): Partial<WaitExpiredOptions> & { help?: boolean } {
  const options: Partial<WaitExpiredOptions> = {}
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag === '--help' || flag === '-h') return { help: true }
    const value = argv[index + 1]
    if (value === undefined) throw new Error(`${flag} requires a value`)
    if (flag === '--cwd') options.cwd = resolve(value)
    else if (flag === '--command') options.command = value
    else if (flag === '--args') options.args = value.split(' ').filter(Boolean)
    else if (flag === '--client-timeout-ms') options.clientTimeoutMs = Number(value)
    else if (flag === '--observe-window-ms') options.observeWindowMs = Number(value)
    else if (flag === '--protocol-log-dir') options.protocolLogDir = value
    else if (flag === '--report') options.reportPath = value
    else throw new Error(`unknown option: ${flag}`)
    index += 1
  }
  return options
}

const isDirectRun = process.argv[1]?.includes('wait-expired-probe')
if (isDirectRun) {
  const parsed = parseWaitExpiredArgs()
  if (parsed.help) {
    process.stdout.write('Usage: node .dist/wait-expired-probe.js --cwd <dir> --client-timeout-ms <ms> --observe-window-ms <ms> --report <path>\n')
  } else {
    const report = await runWaitExpiredProbe(parsed)
    process.stdout.write(`${JSON.stringify({ classification: report.classification, mutationAfterT0: report.mutationAfterT0, lateEvents: report.lateEvents.length, lateResponses: report.lateResponses.length })}\n`)
  }
}
