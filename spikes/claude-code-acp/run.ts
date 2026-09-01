import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import {
  ClaudeAcpRpcError,
  ClaudeAcpSpikeClient,
  ClaudeAcpTransportError,
  type InitializeResult,
  type JsonValue,
  type RpcMessage,
} from './client.js'

const ADAPTER_PACKAGE = '@agentclientprotocol/claude-agent-acp@0.70.0'
const DEFAULT_LOG_PATH = 'spikes/claude-code-acp/protocol-log/phase0-real.jsonl'

type RunOptions = {
  cwd: string
  authMethod?: string
  logPath: string
  reportPath?: string
  command?: string
  args?: string[]
}

type RunReport = {
  generatedAt: string
  status: 'success' | 'failure'
  command: string
  args: string[]
  cwd: string
  adapter: {
    package: string
    version: string
    backend: 'Claude Agent SDK'
    nodeRequirement: '>=22'
  }
  authentication: {
    initializeAuthMethods: JsonValue | 'not-announced'
    requestedMethod: string | null
    result: 'not-requested' | 'completed' | 'failed'
  }
  initialize?: {
    protocolVersion?: JsonValue
    agentCapabilities?: JsonValue
    agentInfo?: JsonValue
    authMethods?: JsonValue
  }
  session?: {
    sessionId: '<redacted>'
    configOptions?: JsonValue
    models?: JsonValue
  }
  metrics: ClaudeAcpSpikeClient['metrics']
  protocolLog: string
  error?: {
    kind: 'rpc' | 'transport' | 'protocol' | 'unknown'
    message: string
    code?: number
    reason?: string
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sanitize(value: unknown, key?: string): JsonValue {
  if (key && /(token|secret|password|authorization|cookie|credential|api[-_]?key|refresh)/i.test(key)) {
    return '<redacted>'
  }
  if (typeof value === 'string') {
    if (key === 'sessionId') return '<session-id>'
    return value.length > 500 ? `${value.slice(0, 500)}…<truncated>` : value
  }
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : '<non-finite>'
  if (Array.isArray(value)) return value.map(item => sanitize(item))
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [entryKey, sanitize(entryValue, entryKey)]))
  }
  return '<unsupported>'
}

function parseArgs(argv: readonly string[]): RunOptions {
  const options: RunOptions = { cwd: process.cwd(), logPath: DEFAULT_LOG_PATH }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--cwd') {
      options.cwd = resolve(requireValue(argv, ++index, '--cwd'))
    } else if (argument === '--auth-method') {
      options.authMethod = requireValue(argv, ++index, '--auth-method')
    } else if (argument === '--protocol-log') {
      options.logPath = requireValue(argv, ++index, '--protocol-log')
    } else if (argument === '--report') {
      options.reportPath = requireValue(argv, ++index, '--report')
    } else if (argument === '--command') {
      options.command = requireValue(argv, ++index, '--command')
    } else if (argument === '--args') {
      options.args = requireValue(argv, ++index, '--args').split(' ').filter(Boolean)
    } else if (argument === '--help' || argument === '-h') {
      printUsage()
      process.exit(0)
    } else {
      throw new Error(`Unknown option: ${argument}`)
    }
  }
  return options
}

function requireValue(argv: readonly string[], index: number, option: string): string {
  const value = argv[index]
  if (!value) throw new Error(`${option} requires a value`)
  return value
}

function printUsage(): void {
  process.stdout.write(
    `Usage: node spikes/claude-code-acp/.dist/run.js [options]\n\n` +
    `Options:\n` +
    `  --cwd <path>\n` +
    `  --auth-method <advertised-id>\n` +
    `  --protocol-log <path>\n` +
    `  --report <path>\n` +
    `  --command <executable>\n` +
    `  --args <space-separated-args>\n`,
  )
}

function authMethodsFrom(initialize: InitializeResult): JsonValue | 'not-announced' {
  return initialize.authMethods === undefined ? 'not-announced' : initialize.authMethods
}

function advertisedAuthMethodIds(value: JsonValue | 'not-announced'): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (!isRecord(item) || typeof item.id !== 'string') return []
    return [item.id]
  })
}

function errorSnapshot(error: unknown): RunReport['error'] {
  if (error instanceof ClaudeAcpRpcError) {
    return { kind: 'rpc', code: error.code, message: error.rpcMessage }
  }
  if (error instanceof ClaudeAcpTransportError) {
    return { kind: 'transport', reason: error.reason, message: error.message }
  }
  if (error instanceof Error) {
    return {
      kind: error.name === 'ClaudeAcpProtocolError' ? 'protocol' : 'unknown',
      message: error.message,
    }
  }
  return { kind: 'unknown', message: 'unknown spike failure' }
}

async function writeProtocolLog(path: string, messages: readonly RpcMessage[]): Promise<void> {
  const absolutePath = resolve(path)
  await mkdir(resolve(absolutePath, '..'), { recursive: true })
  const content = messages.map(message => JSON.stringify(sanitize(message))).join('\n')
  await writeFile(absolutePath, content ? `${content}\n` : '', { encoding: 'utf8', mode: 0o600 })
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const messages: RpcMessage[] = []
  const client = new ClaudeAcpSpikeClient({
    command: options.command,
    args: options.args,
    cwd: options.cwd,
    onWireMessage: message => messages.push(message),
  })
  const command = options.command ?? (process.platform === 'win32' ? 'npx.cmd' : 'npx')
  const args = options.args ?? ['--yes', ADAPTER_PACKAGE]
  let initialize: InitializeResult | undefined
  let authResult: RunReport['authentication']['result'] = 'not-requested'
  let session: { sessionId: string; configOptions?: JsonValue; models?: JsonValue } | undefined
  let failure: RunReport['error']

  try {
    initialize = await client.initialize()
    const authMethods = authMethodsFrom(initialize)
    if (options.authMethod !== undefined) {
      if (!advertisedAuthMethodIds(authMethods).includes(options.authMethod)) {
        throw new Error(`auth method não anunciado pelo initialize: ${options.authMethod}`)
      }
      await client.authenticate(options.authMethod)
      authResult = 'completed'
    }
    const created = await client.newSession(options.cwd)
    session = {
      sessionId: created.sessionId,
      ...(created.configOptions === undefined ? {} : { configOptions: created.configOptions }),
      ...(created.models === undefined ? {} : { models: created.models }),
    }
  } catch (error) {
    failure = errorSnapshot(error)
    if (options.authMethod !== undefined && authResult === 'not-requested') authResult = 'failed'
  } finally {
    await client.close()
    await writeProtocolLog(options.logPath, messages)
  }

  const authMethods = initialize === undefined ? 'not-announced' : authMethodsFrom(initialize)
  const report: RunReport = {
    generatedAt: new Date().toISOString(),
    status: failure === undefined ? 'success' : 'failure',
    command,
    args,
    cwd: options.cwd,
    adapter: {
      package: '@agentclientprotocol/claude-agent-acp',
      version: '0.70.0',
      backend: 'Claude Agent SDK',
      nodeRequirement: '>=22',
    },
    authentication: {
      initializeAuthMethods: authMethods,
      requestedMethod: options.authMethod ?? null,
      result: authResult,
    },
    ...(initialize === undefined ? {} : {
      initialize: {
        ...(initialize.protocolVersion === undefined ? {} : { protocolVersion: initialize.protocolVersion }),
        ...(initialize.agentCapabilities === undefined ? {} : { agentCapabilities: sanitize(initialize.agentCapabilities) }),
        ...(initialize.agentInfo === undefined ? {} : { agentInfo: sanitize(initialize.agentInfo) }),
        ...(initialize.authMethods === undefined ? {} : { authMethods: sanitize(initialize.authMethods) }),
      },
    }),
    ...(session === undefined ? {} : {
      session: {
        sessionId: '<redacted>' as const,
        ...(session.configOptions === undefined ? {} : { configOptions: sanitize(session.configOptions) }),
        ...(session.models === undefined ? {} : { models: sanitize(session.models) }),
      },
    }),
    metrics: client.metrics,
    protocolLog: resolve(options.logPath),
    ...(failure === undefined ? {} : { error: failure }),
  }
  if (options.reportPath !== undefined) {
    const reportPath = resolve(options.reportPath)
    await mkdir(resolve(reportPath, '..'), { recursive: true })
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  if (failure !== undefined) process.exitCode = 1
}

main().catch(error => {
  process.stderr.write(`${error instanceof Error ? error.message : 'spike failed'}\n`)
  process.exitCode = 1
})
