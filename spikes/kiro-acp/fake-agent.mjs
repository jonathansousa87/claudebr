const scenario = process.env.FAKE_ACP_SCENARIO ?? 'normal'
const expectedPromptField = process.env.FAKE_ACP_PROMPT_FIELD ?? 'prompt'
const streamMethod = process.env.FAKE_ACP_STREAM_METHOD ?? 'session/update'
const requiresInitialized = process.env.FAKE_ACP_REQUIRE_INITIALIZED === '1'
const hangOnClose = process.env.FAKE_ACP_HANG_ON_CLOSE === '1'

let inputBuffer = ''
let initialized = false
let pendingPermission = null
let pendingPrompt = null
let cancelRequested = false
let outputQueue = Promise.resolve()

function delay() {
  return new Promise(resolve => setImmediate(resolve))
}

async function writeFragmented(text) {
  for (let index = 0; index < text.length; index += 3) {
    process.stdout.write(text.slice(index, index + 3))
    await delay()
  }
}

function sendRaw(text) {
  outputQueue = outputQueue.then(() => writeFragmented(text))
  return outputQueue
}

function send(message) {
  return sendRaw(`${JSON.stringify(message)}\n`)
}

function response(id, result) {
  return send({ jsonrpc: '2.0', id, result })
}

function errorResponse(id, code, message) {
  return send({ jsonrpc: '2.0', id, error: { code, message } })
}

function streamUpdate(sessionId, update) {
  if (streamMethod === 'session/notification') {
    const type = update.sessionUpdate === 'agent_message_chunk'
      ? 'AgentMessageChunk'
      : update.sessionUpdate
    const content = update.content?.text ?? update.content
    return send({
      jsonrpc: '2.0',
      method: 'session/notification',
      params: { sessionId, type, content },
    })
  }
  return send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { sessionId, update },
  })
}

async function emitPromptResult(request, stopReason = 'end_turn') {
  const sessionId = request.params.sessionId
  await streamUpdate(sessionId, {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'message-1',
    content: { type: 'text', text: 'Olá, ' },
  })
  await streamUpdate(sessionId, {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'message-1',
    content: { type: 'text', text: 'ACP!' },
  })
  await streamUpdate(sessionId, {
    sessionUpdate: 'usage_update',
    used: 12,
    size: 100,
  })
  if (streamMethod === 'session/notification') {
    await streamUpdate(sessionId, { sessionUpdate: 'TurnEnd' })
  }
  await response(request.id, { stopReason })
}

function permissionRequest() {
  pendingPermission = { id: 900, sessionId: 'fake-session-1' }
  return send({
    jsonrpc: '2.0',
    id: pendingPermission.id,
    method: 'session/request_permission',
    params: {
      sessionId: pendingPermission.sessionId,
      toolCall: {
        toolCallId: 'tool-1',
        kind: 'execute',
        status: 'pending',
        title: 'synthetic test tool',
      },
      options: [
        { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'reject-once', name: 'Reject once', kind: 'reject_once' },
      ],
    },
  })
}

async function handlePermissionResponse(message) {
  if (!pendingPermission || message.id !== pendingPermission.id) return
  const result = message.result
  const outcome = result?.outcome
  await send({
    jsonrpc: '2.0',
    method: 'test/permission_decision',
    params: { outcome },
  })
  const stopReason = cancelRequested || outcome?.outcome === 'cancelled' ? 'cancelled' : 'end_turn'
  const prompt = pendingPrompt
  pendingPermission = null
  pendingPrompt = null
  cancelRequested = false
  if (prompt) await emitPromptResult(prompt, stopReason)
}

async function handleControlResponse(message) {
  if (scenario === 'unsupported-request' && message.id === 901 && message.error) {
    const prompt = pendingPrompt
    pendingPrompt = null
    if (prompt) await response(prompt.id, { stopReason: 'end_turn' })
    return
  }
  await handlePermissionResponse(message)
}

async function handleRequest(message) {
  if (message.method === 'initialized') {
    initialized = true
    return
  }

  if (message.method === 'session/cancel') {
    cancelRequested = true
    return
  }

  if (message.method === 'session/new') {
    if (requiresInitialized && !initialized) {
      await errorResponse(message.id, -32002, 'initialized notification required')
      return
    }
    await response(message.id, {
      sessionId: 'fake-session-1',
      modes: null,
    })
    return
  }

  if (message.method === 'session/close') {
    await response(message.id, {})
    return
  }

  if (message.method === 'initialize') {
    if (scenario === 'invalid-json') await sendRaw('this is not JSON\n')
    if (scenario === 'notification-error') {
      await send({ jsonrpc: '2.0', error: { code: -32601, message: 'Method not found' } })
    }
    const result = scenario === 'invalid-result'
      ? null
      : {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: true,
            promptCapabilities: { image: false },
            sessionCapabilities: { close: {} },
          },
          agentInfo: { name: 'fake-agent', version: '1.0.0' },
        }
    await response(message.id, result)
    return
  }

  if (scenario === 'correlation' && (message.method === 'test/one' || message.method === 'test/two')) {
    if (message.method === 'test/two') {
      await send({ jsonrpc: '2.0', method: 'test/notice', params: { received: true } })
      await response(2, { reply: 'two' })
      await response(1, { reply: 'one' })
    }
    return
  }

  if (message.method === 'test/timeout') return

  if (message.method === 'session/prompt') {
    if (scenario === 'error') {
      await errorResponse(message.id, -32001, 'synthetic prompt error')
      return
    }
    if (!(message.params && Object.prototype.hasOwnProperty.call(message.params, expectedPromptField))) {
      await errorResponse(message.id, -32602, `expected prompt field ${expectedPromptField}`)
      return
    }
    if (scenario === 'timeout') return
    if (scenario === 'permission') {
      pendingPrompt = message
      await permissionRequest()
      return
    }
    if (scenario === 'unsupported-request') {
      pendingPrompt = message
      await send({
        jsonrpc: '2.0',
        id: 901,
        method: 'test/unsupported_request',
        params: { sessionId: sessionIdFor(message) },
      })
      return
    }
    await emitPromptResult(message)
  }
}

function sessionIdFor(message) {
  return message.params?.sessionId ?? 'fake-session-1'
}

async function handleLine(line) {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (!message || typeof message !== 'object') return
  if (Object.prototype.hasOwnProperty.call(message, 'method')) {
    await handleRequest(message)
  } else if (
    Object.prototype.hasOwnProperty.call(message, 'result') ||
    Object.prototype.hasOwnProperty.call(message, 'error')
  ) {
    await handleControlResponse(message)
  }
}

process.stdin.on('data', chunk => {
  inputBuffer += chunk.toString('utf8')
  let newlineIndex = inputBuffer.indexOf('\n')
  while (newlineIndex >= 0) {
    const line = inputBuffer.slice(0, newlineIndex).replace(/\r$/, '')
    inputBuffer = inputBuffer.slice(newlineIndex + 1)
    if (line.trim()) void handleLine(line)
    newlineIndex = inputBuffer.indexOf('\n')
  }
})

process.stdin.on('end', async () => {
  if (hangOnClose) return
  await outputQueue
  process.exit(0)
})

if (hangOnClose) setInterval(() => undefined, 1_000)

if (scenario === 'exit-nonzero') {
  setTimeout(() => process.exit(7), 5)
}
