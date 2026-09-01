import readline from 'node:readline'

let permissionResolver

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function result(id, value) {
  send({ jsonrpc: '2.0', id, result: value })
}

function error(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
}

async function handle(message) {
  if (message.method === 'initialize') {
    result(message.id, {
      protocolVersion: 1,
      agentCapabilities: { loadSession: false, promptCapabilities: { image: false } },
      authMethods: [{ id: 'oauth-personal', name: 'OAuth Personal' }],
      agentInfo: { name: 'fake-claude-agent-acp', version: '0.1.0' },
    })
    return
  }
  if (message.method === 'authenticate') {
    result(message.id, { authenticated: message.params?.methodId })
    return
  }
  if (message.method === 'session/new') {
    if (process.env.FAKE_ACP_SCENARIO === 'session-error') {
      error(message.id, -32001, 'session/new failed in fake agent')
      return
    }
    result(message.id, { sessionId: 'fake-claude-session' })
    return
  }
  if (message.method === 'session/prompt') {
    const sessionId = message.params?.sessionId ?? 'fake-claude-session'
    if (process.env.FAKE_ACP_SCENARIO === 'permission') {
      send({
        jsonrpc: '2.0',
        id: 900,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: { toolCallId: 'fake-tool', title: 'Writing a file', kind: 'edit', status: 'pending' },
          options: [{ kind: 'allow_once', name: 'Allow once', optionId: 'allow_once' }, { kind: 'reject_once', name: 'Reject once', optionId: 'reject_once' }],
        },
      })
      await new Promise(resolve => { permissionResolver = resolve })
    }
    for (const text of ['O', 'K']) {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
        },
      })
    }
    result(message.id, { stopReason: 'end_turn' })
    return
  }
  if (message.method === 'session/cancel') return
  if (message.id !== undefined) error(message.id, -32601, `unknown method ${message.method}`)
}

const input = readline.createInterface({ input: process.stdin })
input.on('line', line => {
  try {
    const message = JSON.parse(line)
    if (message.id === 900 && permissionResolver) {
      const resolvePermission = permissionResolver
      permissionResolver = undefined
      resolvePermission(message.result)
      return
    }
    void handle(message)
  } catch {
    // The client test only sends valid JSON. Keep the fake silent on malformed input.
  }
})
input.on('close', () => process.exit(0))
