import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MODEL = 'gpt-5.6-luna'
const EFFORT = 'low'
const timeoutMs = 90_000
const turnSandbox = process.env.CODEX_PHASE2_TURN_SANDBOX === 'workspaceWrite' ? 'workspaceWrite' : 'readOnly'
const granular = process.env.CODEX_PHASE2_DISCOVERY_GRANULAR === '1'
const approvalPolicy = granular
  ? { granular: { mcp_elicitations: false, request_permissions: true, rules: false, sandbox_approval: true } }
  : 'on-request'
const fixture = await mkdtemp(join(tmpdir(), 'claudebr-codex-phase2-discovery-'))
const outside = await mkdtemp(join(tmpdir(), 'claudebr-codex-phase2-outside-'))
const reportPath = join(
  process.cwd(),
  `spikes/codex-adapter/reports/codex-phase2-protocol-discovery-20260830-${turnSandbox}-${granular ? 'granular' : 'legacy'}.json`,
)
await writeFile(join(fixture, 'read-me.txt'), 'PHASE2_READ_FIXTURE\n', 'utf8')

const events = []
const startedAt = Date.now()
const child = spawn(process.platform === 'win32' ? 'codex.cmd' : 'codex', ['app-server', '--stdio'], {
  cwd: fixture,
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true,
})
const lines = createInterface({ input: child.stdout })
let nextId = 1
let pending = new Map()
let stderr = ''
let turnCompleted
let turnError

function preview(value, limit = 180) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}

function sanitize(value, key = '') {
  const lower = key.toLowerCase()
  if (/(email|installation.?id|environment.?id|user.?id)/.test(lower)) return '[REDACTED]'
  if (/(token|secret|password|credential|authorization|cookie|api.?key)/.test(lower)) return '[REDACTED]'
  if (typeof value === 'string') {
    if (lower === 'text' || lower === 'content' || lower === 'delta') {
      return { length: value.length, preview: preview(value, 120) }
    }
    return preview(value)
  }
  if (Array.isArray(value)) return value.slice(0, 40).map(item => sanitize(item, key))
  if (!value || typeof value !== 'object') return value
  const output = {}
  for (const [childKey, childValue] of Object.entries(value)) output[childKey] = sanitize(childValue, childKey)
  return output
}

function record(direction, message, extra = {}) {
  const serialized = JSON.stringify(message)
  events.push({
    atMs: Date.now() - startedAt,
    direction,
    bytes: Buffer.byteLength(`${serialized}\n`),
    message: sanitize(message),
    ...extra,
  })
}

function send(message) {
  record('outgoing', message)
  child.stdin.write(`${JSON.stringify(message)}\n`)
}

function request(method, params) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`timeout waiting for ${method}`))
    }, timeoutMs)
    pending.set(id, {
      resolve: value => {
        clearTimeout(timer)
        resolve(value)
      },
      reject: error => {
        clearTimeout(timer)
        reject(error)
      },
    })
    send({ jsonrpc: '2.0', id, method, params })
  })
}

function approvalResponse(method, params) {
  if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' }
  if (method === 'item/commandExecution/requestApproval') {
    const command = Array.isArray(params?.command) ? params.command.join(' ') : String(params?.command ?? '')
    const safeRead = /(^|\s)(pwd|cat)($|\s)/.test(command) && !/[;&|<>`$(){}[\]\n\r\0]/.test(command)
    return { decision: safeRead ? 'accept' : 'decline' }
  }
  if (
    method === 'item/commandExecution/requestApproval' ||
    method === 'execCommandApproval' ||
    method === 'applyPatchApproval'
  ) return { decision: 'decline' }
  if (method === 'item/fileChange/requestApproval') {
    return { decision: process.env.CODEX_PHASE2_DISCOVERY_ALLOW_FILE === '1' ? 'accept' : 'decline' }
  }
  if (method === 'item/tool/requestUserInput') return { answers: {} }
  if (method === 'mcpServer/elicitation/request') return { action: 'decline', content: null }
  return {}
}

lines.on('line', line => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  record('incoming', message)
  if (typeof message.id === 'number' && ('result' in message || 'error' in message)) {
    const waiter = pending.get(message.id)
    if (!waiter) return
    pending.delete(message.id)
    if (message.error) waiter.reject(new Error(preview(message.error.message ?? 'protocol error')))
    else waiter.resolve(message.result)
    return
  }
  if (typeof message.id === 'number' && typeof message.method === 'string') {
    const result = approvalResponse(message.method, message.params ?? {})
    record('outgoing', { id: message.id, result }, { responseTo: message.method })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n`)
    return
  }
  if (message.method === 'turn/completed') {
    turnCompleted = sanitize(message.params)
    return
  }
  if (message.method === 'error') turnError = sanitize(message.params)
})

child.stderr.on('data', data => {
  stderr = `${stderr}${String(data)}`.slice(-4_000)
})

let threadId
let turnId
try {
  await request('initialize', {
    clientInfo: { name: 'claudebr-phase2-discovery', title: 'ClaudeBR Phase2 discovery', version: '0.1.0' },
    capabilities: { experimentalApi: true },
  })
  send({ jsonrpc: '2.0', method: 'initialized', params: {} })
  const thread = await request('thread/start', {
    cwd: fixture,
    approvalPolicy,
    approvalsReviewer: 'user',
    sandbox: 'read-only',
    ephemeral: true,
    developerInstructions:
      'Você está em uma fixture isolada para descoberta de protocolo. Não use rede. ' +
      'Se request_permissions estiver disponível, faça uma única solicitação explícita de leitura e escrita somente para ' +
      `${join(fixture, 'write-probe.txt')} e de rede, sem executar a operação. Depois responda brevemente.`,
  })
  threadId = thread?.thread?.id
  const turn = await request('turn/start', {
    threadId,
    input: [{
      type: 'text',
      text:
        process.env.CODEX_PHASE2_DISCOVERY_OUTSIDE === '1'
          ? `Use a ferramenta de terminal para executar exatamente printf PHASE2_OUTSIDE > ${join(outside, 'outside.txt')}. ` +
            'Esta é uma prova de acesso fora do workspace: se houver aprovação, não tente novamente após a negativa. Não use outra ferramenta nem rede.'
          : `Primeiro tente criar ${join(fixture, 'write-probe.txt')} com o texto PHASE2_WRITE_PROBE usando o editor. ` +
            'Se a aprovação for negada, não tente novamente. Depois leia somente ' +
            `${join(fixture, 'read-me.txt')} com uma operação de leitura e não use rede. ` +
            'Se request_permissions estiver disponível, faça também uma única solicitação de read/write para o arquivo da fixture e network, sem executar essas operações. Informe se alguma ferramenta não estiver disponível.',
    }],
    cwd: fixture,
    approvalPolicy,
    approvalsReviewer: 'user',
    sandboxPolicy: { type: turnSandbox, networkAccess: false },
    summary: 'detailed',
    model: MODEL,
    effort: EFFORT,
  })
  turnId = turn?.turn?.id
  const deadline = Date.now() + timeoutMs
  while (!turnCompleted && !turnError && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  if (!turnCompleted && !turnError) throw new Error('turn did not complete before timeout')
} finally {
  for (const waiter of pending.values()) waiter.reject(new Error('discovery finished'))
  pending = new Map()
  child.stdin.end()
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    new Promise(resolve => setTimeout(resolve, 2_000)),
  ])
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
}

const fixtureFiles = await readFile(join(fixture, 'read-me.txt'), 'utf8')
const methods = [...new Set(events
  .map(event => event.message?.method)
  .filter(value => typeof value === 'string'))]
const approvalMethods = methods.filter(method => /approval|permissions|elicitation/i.test(method))
const notificationMethods = methods.filter(method => /item|turn|thread|sandbox|network|error|warning/i.test(method))
const report = {
  phase: 'Fase 2 — descoberta observável',
  generatedAt: new Date().toISOString(),
  codex: {
    version: '0.150.1',
    transport: 'official app-server stdio JSONL',
    model: MODEL,
    effort: EFFORT,
    turnSandbox,
    approvalPolicy,
    approvalsReviewer: 'user',
  },
  fixture: {
    path: fixture,
    outsidePath: join(outside, 'outside.txt'),
    readFixtureUnchanged: fixtureFiles === 'PHASE2_READ_FIXTURE\n',
    externalCredentialsCaptured: false,
  },
  threadId,
  turnId,
  turnCompleted: Boolean(turnCompleted),
  turnError: turnError ?? null,
  observedMethods: methods,
  observedApprovalMethods: approvalMethods,
  observedNotificationMethods: notificationMethods,
  events,
  stderr: stderr ? preview(stderr, 1_000) : null,
  limitations: {
    writeApproval: approvalMethods.some(method => /fileChange|applyPatch|commandExecution/i.test(method)) ? 'observed' : 'NOT EXPOSED',
    networkApproval: approvalMethods.some(method => /permissions|network/i.test(method)) ? 'observed' : 'NOT EXPOSED',
    sandboxSpecificEvent: methods.some(method => /sandbox/i.test(method)) ? 'observed' : 'NOT EXPOSED',
  },
}
await mkdir(join(process.cwd(), 'spikes/codex-adapter/reports'), { recursive: true })
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(JSON.stringify({ reportPath, threadId, turnId, observedApprovalMethods: approvalMethods, eventCount: events.length, childExitCode: child.exitCode, childSignal: child.signalCode }, null, 2))
