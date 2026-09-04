const scenario = process.env.FAKE_ACP_SCENARIO ?? 'normal'
let lateTimer = null
const expectedPromptField = process.env.FAKE_ACP_PROMPT_FIELD ?? 'prompt'
const streamMethod = process.env.FAKE_ACP_STREAM_METHOD ?? 'session/update'
const requiresInitialized = process.env.FAKE_ACP_REQUIRE_INITIALIZED === '1'
const hangOnClose = process.env.FAKE_ACP_HANG_ON_CLOSE === '1'
const permissionPath = process.env.FAKE_ACP_PERMISSION_PATH ?? '/tmp/antigravity-acp-spike/example.txt'

let inputBuffer = ''
let outputQueue = Promise.resolve()
let initialized = false
let pendingPrompt = null
let pendingPermission = null
let cancelRequested = false
let hangCounter = 0
// A pipe with no first write can otherwise let this fixture exit before the
// client finishes its asynchronous spawn/initialize boundary. Keep it alive
// until the protocol's EOF, which is the lifecycle the transport is testing.
const keepAlive = setInterval(() => undefined, 1_000)

function delay() {
  return new Promise(resolve => setImmediate(resolve))
}

async function writeFragmented(text) {
  for (let index = 0; index < text.length; index += 2) {
    process.stdout.write(text.slice(index, index + 2))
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
    const type = update.sessionUpdate === 'agent_message_chunk' ? 'AgentMessageChunk' : update.sessionUpdate
    return send({
      jsonrpc: '2.0',
      method: 'session/notification',
      params: { sessionId, type, content: update.content ?? update },
    })
  }
  return send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } })
}

async function emitPromptResult(request, stopReason = 'end_turn') {
  const sessionId = request.params?.sessionId ?? 'fake-session-1'
  if (stopReason !== 'cancelled') {
    await streamUpdate(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Olá, ' },
    })
    await streamUpdate(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Antigravity!' },
    })
    await streamUpdate(sessionId, {
      sessionUpdate: 'usage_update',
      inputTokens: 3,
      outputTokens: 2,
    })
  }
  if (streamMethod === 'session/notification') await streamUpdate(sessionId, { sessionUpdate: 'TurnEnd' })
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
        kind: 'edit',
        status: 'pending',
        title: 'Creating example.txt',
        rawInput: JSON.stringify({ command: 'create', path: permissionPath }),
      },
      options: [
        { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'reject-once', name: 'Reject once', kind: 'reject_once' },
      ],
    },
  })
}

async function finishPendingPrompt(stopReason = 'end_turn') {
  const prompt = pendingPrompt
  pendingPrompt = null
  pendingPermission = null
  cancelRequested = false
  if (prompt) await emitPromptResult(prompt, stopReason)
}

async function handleResponse(message) {
  if (pendingPermission && message.id === pendingPermission.id) {
    await send({
      jsonrpc: '2.0',
      method: 'test/permission_decision',
      params: { outcome: message.result?.outcome },
    })
    await finishPendingPrompt(cancelRequested || message.result?.outcome?.outcome === 'cancelled' ? 'cancelled' : 'end_turn')
    return
  }
  if (scenario === 'unsupported-request' && message.id === 901 && message.error) {
    await finishPendingPrompt()
  }
}

async function handleRequest(message) {
  if (message.method === 'initialized') {
    initialized = true
    return
  }

  if (message.method === 'authenticate') {
    await response(message.id, { authenticated: message.params?.methodId ?? null })
    return
  }

  if (message.method === 'session/cancel') {
    cancelRequested = true
    if (scenario === 'cancel' || scenario === 'late-response' || scenario === 'stall-cancel-ok') await finishPendingPrompt('cancelled')
    return
  }

  if (message.method === 'initialize') {
    if (scenario === 'invalid-json') await sendRaw('this is not JSON\n')
    if (scenario === 'notification-error') await send({ jsonrpc: '2.0', error: { code: -32601, message: 'Method not found' } })
    const result = scenario === 'invalid-result'
      ? null
      : {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: { list: {}, resume: {} },
            promptCapabilities: { image: true, audio: true, embeddedContext: true },
          },
          authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }],
          agentInfo: { name: 'fake-antigravity', version: 'test' },
        }
    await response(message.id, result)
    return
  }

  if (message.method === 'session/new') {
    if (requiresInitialized && !initialized) {
      await errorResponse(message.id, -32002, 'initialized notification required')
      return
    }
    await response(message.id, { sessionId: 'fake-session-1' })
    return
  }

  if (message.method === 'session/list') {
    await response(message.id, {
      sessions: [{ sessionId: 'fake-session-1', cwd: message.params?.cwd ?? '/tmp/antigravity-acp-spike' }],
    })
    return
  }

  if (message.method === 'session/load') {
    await response(message.id, { loaded: message.params?.sessionId ?? null })
    return
  }

  if (message.method === 'session/resume') {
    await response(message.id, { resumed: message.params?.sessionId ?? null })
    return
  }

  if (message.method === 'fs/read_text_file') {
    await response(message.id, { content: 'fake file content' })
    return
  }

  if (message.method === 'fs/write_text_file') {
    await response(message.id, {})
    return
  }

  if (message.method === 'terminal/create') {
    await response(message.id, { terminalId: 'fake-terminal-1' })
    return
  }

  if (message.method === 'terminal/output') {
    await response(message.id, { output: 'FAKE_OUTPUT', truncated: false, exitStatus: { exitCode: 0, signal: null } })
    return
  }

  if (message.method === 'terminal/wait_for_exit') {
    await response(message.id, { exitCode: 0, signal: null })
    return
  }

  if (message.method === 'terminal/kill' || message.method === 'terminal/release') {
    await response(message.id, {})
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
    if (!(message.params && Object.prototype.hasOwnProperty.call(message.params, expectedPromptField))) {
      await errorResponse(message.id, -32602, `expected prompt field ${expectedPromptField}`)
      return
    }
    if (scenario === 'error') {
      await errorResponse(message.id, -32001, 'synthetic prompt error')
      return
    }
    if (scenario === 'timeout') return
    if (scenario === 'hang-prompt') {
      const blocks = message.params?.[expectedPromptField]
      const text = Array.isArray(blocks)
        ? blocks.map(block => (block && typeof block === 'object' && typeof block.text === 'string' ? block.text : '')).join('')
        : typeof blocks === 'string' ? blocks : ''
      if (text.includes('RESUME_PROBE')) {
        // Simula ACP_TURN_INCOMPLETE: tool_call in_progress e nenhuma PromptResponse.
        hangCounter += 1
        const sessionId = message.params?.sessionId ?? 'fake-session-1'
        await streamUpdate(sessionId, {
          sessionUpdate: 'tool_call',
          toolCallId: `tool-hang-${hangCounter}`,
          kind: 'read',
          status: 'in_progress',
          title: 'Running view_file',
        })
        pendingPrompt = message
        return
      }
    }
    if (scenario === 'late-response' || scenario === 'stall-cancel-ok' || scenario === 'stall-ignore-cancel') {
      const sessionId = message.params?.sessionId ?? 'fake-session-1'
      pendingPrompt = message
      if (scenario === 'late-response') {
        const updateEveryMs = Number(process.env.FAKE_ACP_LATE_UPDATE_MS ?? 5000)
        const respondAfterMs = Number(process.env.FAKE_ACP_LATE_RESPONSE_MS ?? 30000)
        let toolSeq = 0
        const tick = async () => {
          if (pendingPrompt?.id !== message.id) return
          toolSeq += 1
          await streamUpdate(sessionId, {
            sessionUpdate: 'tool_call_update',
            toolCallId: `tool-late-${toolSeq}`,
            kind: 'read',
            status: 'completed',
          })
          if (pendingPrompt?.id === message.id) {
            lateTimer = setTimeout(tick, updateEveryMs)
          }
        }
        await streamUpdate(sessionId, {
          sessionUpdate: 'tool_call',
          toolCallId: 'tool-late-0',
          kind: 'read',
          status: 'in_progress',
          title: 'Running long work',
        })
        lateTimer = setTimeout(tick, updateEveryMs)
        setTimeout(() => {
          if (pendingPrompt?.id === message.id) void finishPendingPrompt('end_turn')
        }, respondAfterMs)
        return
      }
      // stall-*: tool_call in_progress e silêncio
      await streamUpdate(sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'tool-stall',
        kind: 'read',
        status: 'in_progress',
        title: 'Running stalled work',
      })
      return
    }
    if (scenario === 'missing-stop') {
      const missingStopResponse = { jsonrpc: '2.0', id: message.id, result: {} }
      await send(missingStopResponse)
      setTimeout(() => void send(missingStopResponse), 15)
      return
    }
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
        params: { sessionId: message.params?.sessionId ?? 'fake-session-1' },
      })
      return
    }
    if (scenario === 'cancel') {
      pendingPrompt = message
      return
    }
    await emitPromptResult(message)
    return
  }

  if (message.method === 'session/set_config_option') {
    await response(message.id, { configOptions: [{ id: message.params?.configId ?? null, value: message.params?.value ?? null }] })
    return
  }

  if (message.method === 'test/model') {
    await response(message.id, { selected: message.params?.model ?? null })
  }
}

async function handleLine(line) {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (!message || typeof message !== 'object') return
  if (Object.prototype.hasOwnProperty.call(message, 'method')) await handleRequest(message)
  else if (Object.prototype.hasOwnProperty.call(message, 'result') || Object.prototype.hasOwnProperty.call(message, 'error')) await handleResponse(message)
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
  clearInterval(keepAlive)
  process.exit(0)
})
process.stdin.resume()

if (hangOnClose) setInterval(() => undefined, 1_000)
if (scenario === 'exit-nonzero') setTimeout(() => process.exit(7), 5)
