import {
  AcpClient,
  AcpProtocolError,
  AcpRpcError,
  AcpTransportError,
  toJsonObject,
  type AcpClientOptions,
  type AcpDiagnostic,
  type AcpEvent,
  type AcpMetrics,
  type AcpPromptEndEvent,
  type AcpServerRequestHandler,
  type AcpSessionUpdateEvent,
  type AcpSpawnOptions,
  type AcpTransportReason,
  type AuthenticateResult,
  type InitializeResult,
  type JsonObject,
  type JsonPrimitive,
  type JsonValue,
  type NewSessionResult,
  type NormalizedSessionUpdate,
  type PromptOptions,
  type PromptResult,
  type RpcError,
  type RpcId,
  type RpcMessage,
  type RpcNotification,
  type RpcRequest,
  type RpcResponse,
  type ShutdownResult,
  type SpawnAcpProcess,
} from './acp/acp-client.js'

/**
 * Compatibility names for the proven Kiro 2.19.0 client. The wire transport
 * is shared with other ACP runtimes; these aliases keep the Kiro adapter API
 * stable while retaining Kiro's spawn arguments and error names.
 */
export type KiroJsonPrimitive = JsonPrimitive
export type KiroJsonValue = JsonValue
export type KiroJsonObject = JsonObject
export type KiroRpcId = RpcId
export type KiroRpcErrorPayload = RpcError
export type KiroRpcRequest = RpcRequest
export type KiroRpcNotification = RpcNotification
export type KiroRpcResponse = RpcResponse
export type KiroRpcMessage = RpcMessage
export type KiroDiagnostic = AcpDiagnostic
export type KiroMetrics = Omit<AcpMetrics, 'turns'>
export type KiroInitializeResult = InitializeResult
export type KiroSession = NewSessionResult

export type KiroPromptContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string; uri?: string }

export type KiroPrompt = string | KiroPromptContentBlock[]
export type KiroNormalizedSessionUpdate = NormalizedSessionUpdate
export type KiroPromptResult = PromptResult
export type KiroPromptOptions = PromptOptions
export type KiroSessionUpdateEvent = AcpSessionUpdateEvent
export type KiroPromptEndEvent = AcpPromptEndEvent
export type KiroEvent = AcpEvent
export type KiroShutdownResult = ShutdownResult
export type KiroTransportReason = AcpTransportReason
export type KiroSpawnOptions = AcpSpawnOptions
export type KiroSpawnProcess = SpawnAcpProcess
export type KiroServerRequestHandler = AcpServerRequestHandler

export class KiroAcpTransportError extends AcpTransportError {
  constructor(reason: KiroTransportReason, message: string) {
    super(reason, message)
    this.name = 'KiroAcpTransportError'
  }
}

export class KiroAcpRpcError extends AcpRpcError {
  constructor(method: string, id: KiroRpcId, error: KiroRpcErrorPayload) {
    super(method, id, error)
    this.name = 'KiroAcpRpcError'
  }
}

export class KiroAcpProtocolError extends AcpProtocolError {
  constructor(message: string) {
    super(message)
    this.name = 'KiroAcpProtocolError'
  }
}

export type KiroAcpClientOptions = {
  command?: string
  model?: string
  agent?: string
  effort?: string
  agentEngine?: 'v1' | 'v2' | 'v3'
  cwd?: string
  env?: NodeJS.ProcessEnv
  requestTimeoutMs?: number
  shutdownTimeoutMs?: number
  killTimeoutMs?: number
  spawnProcess?: KiroSpawnProcess
  onNotification?: (message: KiroRpcNotification) => void
  onServerRequest?: KiroServerRequestHandler
  onLog?: (message: string) => void
  onWireMessage?: (message: KiroRpcMessage) => void
}

const DEFAULT_COMMAND = 'kiro-cli'
const DEFAULT_AGENT_ENGINE = 'v2'

function buildSpawnArgs(options: KiroAcpClientOptions): string[] {
  const args = ['acp']
  if (options.agent !== undefined) args.push('--agent', options.agent)
  if (options.model !== undefined) args.push('--model', options.model)
  if (options.effort !== undefined) args.push('--effort', options.effort)
  args.push('--agent-engine', options.agentEngine ?? DEFAULT_AGENT_ENGINE)
  return args
}

export class KiroAcpClient extends AcpClient {
  constructor(options: KiroAcpClientOptions = {}) {
    const shared: AcpClientOptions = {
      command: options.command ?? DEFAULT_COMMAND,
      args: buildSpawnArgs(options),
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs }),
      ...(options.shutdownTimeoutMs === undefined ? {} : { shutdownTimeoutMs: options.shutdownTimeoutMs }),
      ...(options.killTimeoutMs === undefined ? {} : { killTimeoutMs: options.killTimeoutMs }),
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        auth: { terminal: false },
      },
      clientInfo: {
        name: 'claudebr-kiro-acp-client',
        version: '0.1.0',
      },
      permissionResponseStyle: 'flat',
      errorNames: {
        transport: 'KiroAcpTransportError',
        rpc: 'KiroAcpRpcError',
        protocol: 'KiroAcpProtocolError',
      },
      ...(options.spawnProcess === undefined ? {} : { spawnProcess: options.spawnProcess }),
      ...(options.onNotification === undefined ? {} : { onNotification: options.onNotification }),
      ...(options.onServerRequest === undefined ? {} : { onServerRequest: options.onServerRequest }),
      ...(options.onLog === undefined ? {} : { onLog: options.onLog }),
      ...(options.onWireMessage === undefined ? {} : { onWireMessage: options.onWireMessage }),
    }
    super(shared)
  }
}

export function toKiroJsonObject(value: unknown, context: string): KiroJsonObject {
  return toJsonObject(value, context)
}

export type {
  AuthenticateResult,
  InitializeResult,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  NewSessionResult,
  PromptOptions,
  PromptResult,
  RpcError,
  RpcId,
  RpcMessage,
  RpcNotification,
  RpcRequest,
  RpcResponse,
}
