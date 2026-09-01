import assert from 'node:assert/strict'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, test } from 'node:test'
import {
  CodexAppServer,
  type CodexServerRequest,
  CodexTransportError,
  CONSENSO_CODEX_PERMISSION_PROFILE,
  createConsensoCodexAppServerArgs,
  declinedCodexServerRequest,
  DEFAULT_CODEX_CHAT_INSTRUCTIONS,
  DEFAULT_CODEX_DEBATE_INSTRUCTIONS,
  extractConsensus,
  stripTerminalControlSequences,
  type CodexStreamEvent,
} from './codex-app-server.js'

type CodexMessage = {
  id?: number
  method?: string
  params?: Record<string, unknown>
  result?: unknown
}

type FakeCodexProcess = ChildProcessWithoutNullStreams & {
  received: CodexMessage[]
  reply: (message: unknown) => void
  killCount: number
}

/** A Codex process whose every reply is decided by the test. */
function fakeProcess(
  respond: (message: CodexMessage, self: FakeCodexProcess) => void = () => undefined,
): FakeCodexProcess {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough
    stdout: PassThrough
    stderr: PassThrough
    kill: () => boolean
  }
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  const fake = child as unknown as FakeCodexProcess
  fake.received = []
  fake.killCount = 0
  fake.reply = message => {
    child.stdout.write(`${JSON.stringify(message)}\n`)
  }
  child.kill = () => {
    fake.killCount += 1
    return true
  }
  let buffered = ''
  child.stdin.on('data', data => {
    buffered += String(data)
    const lines = buffered.split('\n')
    buffered = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      const message = JSON.parse(line) as CodexMessage
      fake.received.push(message)
      queueMicrotask(() => respond(message, fake))
    }
  })
  return fake
}

/** Answers the handshake and thread lifecycle; ignores everything else. */
function answerHandshake(message: CodexMessage, self: FakeCodexProcess): boolean {
  if (message.method === 'initialize') self.reply({ id: message.id, result: {} })
  else if (message.method === 'account/read') {
    self.reply({ id: message.id, result: { requiresOpenaiAuth: false } })
  } else if (message.method === 'model/list') {
    self.reply({ id: message.id, result: { data: [{ id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true }] } })
  } else if (message.method === 'thread/start') {
    self.reply({ id: message.id, result: { thread: { id: 'codex-thread-nova' } } })
  } else if (message.method === 'thread/resume') {
    self.reply({ id: message.id, result: { thread: { id: message.params?.threadId } } })
  } else return false
  return true
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function isTransport(reason: 'timeout' | 'aborted' | 'closed'): (error: unknown) => boolean {
  return error => error instanceof CodexTransportError && error.reason === reason
}

/** Spawns each generation from `responders`, reusing the last one afterwards. */
function generations(
  responders: Array<(message: CodexMessage, self: FakeCodexProcess) => void>,
): { spawn: () => FakeCodexProcess; spawned: FakeCodexProcess[] } {
  const spawned: FakeCodexProcess[] = []
  return {
    spawned,
    spawn: () => {
      const responder = responders[spawned.length] ?? responders[responders.length - 1]!
      const fake = fakeProcess((message, self) => responder(message, self))
      spawned.push(fake)
      return fake
    },
  }
}

function fakeElicitingCodexProcess(responses: unknown[]): ChildProcessWithoutNullStreams {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough
    stdout: PassThrough
    stderr: PassThrough
    kill: () => boolean
  }
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = () => true
  let input = ''
  const send = (message: unknown) => child.stdout.write(`${JSON.stringify(message)}\n`)
  child.stdin.on('data', data => {
    input += String(data)
    const lines = input.split('\n')
    input = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      const message = JSON.parse(line) as {
        id?: number
        method?: string
        result?: unknown
      }
      queueMicrotask(() => {
        if (message.method === 'initialize') send({ id: message.id, result: {} })
        else if (message.method === 'account/read') {
          send({ id: message.id, result: { requiresOpenaiAuth: false } })
        } else if (message.method === 'thread/start') {
          send({ id: message.id, result: { thread: { id: 'codex-thread-1' } } })
        } else if (message.method === 'turn/start') {
          send({ id: message.id, result: { turn: { id: 'codex-turn-1' } } })
          send({
            id: 900,
            method: 'mcpServer/elicitation/request',
            params: {
              threadId: 'codex-thread-1',
              turnId: 'codex-turn-1',
              serverName: 'code-review-graph',
              mode: 'form',
              message: 'Escolha o escopo da análise.',
              requestedSchema: {
                type: 'object',
                properties: { scope: { type: 'string', enum: ['current', 'all'] } },
                required: ['scope'],
              },
            },
          })
        } else if (message.id === 900 && 'result' in message) {
          responses.push(message.result)
          send({
            method: 'item/completed',
            params: {
              threadId: 'codex-thread-1',
              turnId: 'codex-turn-1',
              item: { type: 'agentMessage', text: 'Análise concluída.\nCONSENSO: SIM' },
            },
          })
          send({
            method: 'turn/completed',
            params: { threadId: 'codex-thread-1', turn: { id: 'codex-turn-1', status: 'completed' } },
          })
        }
      })
    }
  })
  return child as unknown as ChildProcessWithoutNullStreams
}

function fakeCodexProcess(
  onRequest?: (request: { id?: number; method: string; params?: Record<string, unknown> }) => void,
): ChildProcessWithoutNullStreams {
  const child = new EventEmitter() as EventEmitter & {
    stdin: PassThrough
    stdout: PassThrough
    stderr: PassThrough
    kill: () => boolean
  }
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.kill = () => true
  let input = ''
  const send = (message: unknown) => child.stdout.write(`${JSON.stringify(message)}\n`)
  child.stdin.on('data', data => {
    input += String(data)
    const lines = input.split('\n')
    input = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      const request = JSON.parse(line) as { id?: number; method: string; params?: Record<string, unknown> }
      onRequest?.(request)
      queueMicrotask(() => {
        if (request.method === 'initialize') send({ id: request.id, result: {} })
        else if (request.method === 'account/read') {
          send({ id: request.id, result: { requiresOpenaiAuth: false } })
        } else if (request.method === 'thread/start') {
          send({ id: request.id, result: { thread: { id: 'codex-thread-1' } } })
        } else if (request.method === 'model/list') {
          send({
            id: request.id,
            result: {
              data: [
                {
                  id: 'gpt-5.6-sol',
                  model: 'gpt-5.6-sol',
                  displayName: 'GPT-5.6-Sol',
                  isDefault: true,
                  // The shape codex-cli 0.147.0 really returns: a list of
                  // objects, and a default that is `low`, not `medium`.
                  supportedReasoningEfforts: [
                    { reasoningEffort: 'low', description: 'Fast responses' },
                    { reasoningEffort: 'high', description: 'Greater depth' },
                    { reasoningEffort: 'ultra', description: 'Maximum reasoning' },
                  ],
                  defaultReasoningEffort: 'low',
                },
                { id: 'gpt-5.6-luna', model: 'gpt-5.6-luna', displayName: 'GPT-5.6-Luna', isDefault: false },
              ],
              nextCursor: null,
            },
          })
        } else if (request.method === 'turn/start') {
          send({ id: request.id, result: { turn: { id: 'codex-turn-1' } } })
          send({
            method: 'item/reasoning/summaryTextDelta',
            params: { threadId: 'codex-thread-1', turnId: 'codex-turn-1', delta: 'Verificando.', summaryIndex: 0 },
          })
          send({
            method: 'item/completed',
            params: {
              threadId: 'codex-thread-1',
              turnId: 'codex-turn-1',
              item: { type: 'agentMessage', text: 'A solução está correta.\nCONSENSO: SIM' },
            },
          })
          send({
            method: 'turn/completed',
            params: { threadId: 'codex-thread-1', turn: { id: 'codex-turn-1', status: 'completed' } },
          })
        }
      })
    }
  })
  return child as unknown as ChildProcessWithoutNullStreams
}

describe('Codex consensus protocol', () => {
  test('extracts an affirmative consensus marker without showing it to the user', () => {
    assert.deepEqual(extractConsensus('A solução está correta.\n\nCONSENSO: SIM'), {
      text: 'A solução está correta.',
      agreed: true,
    })
  })

  test('extracts SIM with single or multiple non-blocking improvements', () => {
    assert.deepEqual(
      extractConsensus('A solução está correta.\nMELHORIA: Usar Map em vez de objeto\nCONSENSO: SIM'),
      {
        text: 'A solução está correta.\nMELHORIA: Usar Map em vez de objeto',
        agreed: true,
        improvements: ['Usar Map em vez de objeto'],
      },
    )
    assert.deepEqual(
      extractConsensus(
        'Plano sólido.\nMELHORIA: Adicionar tipagem no retorno\nMELHORIA: Documentar no README\nCONSENSO: SIM',
      ),
      {
        text: 'Plano sólido.\nMELHORIA: Adicionar tipagem no retorno\nMELHORIA: Documentar no README',
        agreed: true,
        improvements: ['Adicionar tipagem no retorno', 'Documentar no README'],
      },
    )
  })

  test('keeps disagreement content and recognizes accents, plain ASCII and blockers', () => {
    assert.deepEqual(extractConsensus('Ainda falta validar o rollback.\nCONSENSO: NÃO'), {
      text: 'Ainda falta validar o rollback.',
      agreed: false,
    })
    assert.equal(extractConsensus('posição\nCONSENSO: NAO').agreed, false)
    assert.deepEqual(
      extractConsensus(
        'O endpoint proposto quebra retrocompatibilidade.\nBLOQUEIO: Risco real\nCONSENSO: NÃO',
      ),
      {
        text: 'O endpoint proposto quebra retrocompatibilidade.\nBLOQUEIO: Risco real',
        agreed: false,
        blocker: 'Risco real',
      },
    )
  })

  test('ignores improvements placed after the consensus marker', () => {
    assert.deepEqual(
      extractConsensus('CONSENSO: SIM\nMELHORIA: Esta melhoria veio depois e é ignorada'),
      {
        text: '',
        agreed: true,
      },
    )
  })

  test('does not infer consensus when the required marker is absent', () => {
    assert.deepEqual(extractConsensus('Talvez esteja correto.'), { text: 'Talvez esteja correto.' })
  })

  test('recognizes markdown formatted markers (bold, italic, code, blockquotes, lists) without leaking them to text', () => {
    assert.deepEqual(extractConsensus('Posição boa.\n\n**CONSENSO: SIM**'), {
      text: 'Posição boa.',
      agreed: true,
    })
    assert.deepEqual(extractConsensus('Posição boa.\n\n**CONSENSO:** **SIM**'), {
      text: 'Posição boa.',
      agreed: true,
    })
    assert.deepEqual(extractConsensus('Posição boa.\n\n> CONSENSO: SIM'), {
      text: 'Posição boa.',
      agreed: true,
    })
    assert.deepEqual(extractConsensus('Posição boa.\n\n- CONSENSO: SIM'), {
      text: 'Posição boa.',
      agreed: true,
    })
    assert.deepEqual(extractConsensus('Posição boa.\n\n1. CONSENSO: SIM'), {
      text: 'Posição boa.',
      agreed: true,
    })
    assert.deepEqual(extractConsensus('Posição boa.\n\n_CONSENSO: NÃO_'), {
      text: 'Posição boa.',
      agreed: false,
    })
    assert.deepEqual(extractConsensus('Posição boa.\n\n`CONSENSO: SIM`'), {
      text: 'Posição boa.',
      agreed: true,
    })
  })

  test('does not match false positive substrings like CONSENSO: SIMULAÇÃO', () => {
    assert.deepEqual(extractConsensus('Posição sobre CONSENSO: SIMULAÇÃO e testes.'), {
      text: 'Posição sobre CONSENSO: SIMULAÇÃO e testes.',
    })
  })
})

describe('Codex read-only permissions', () => {
  test('starts the official server with an exact-read, root-denying profile', () => {
    const args = createConsensoCodexAppServerArgs('/project')
    assert.deepEqual(args.slice(0, 3), [
      'app-server',
      '-c',
      `default_permissions=\"${CONSENSO_CODEX_PERMISSION_PROFILE}\"`,
    ])
    assert.match(args[4] ?? '', new RegExp(`permissions\\.${CONSENSO_CODEX_PERMISSION_PROFILE}`))
    assert.match(args[4] ?? '', /":root"=\"deny\"/)
    assert.match(args[4] ?? '', /\"\/project\"=\"read\"/)
  })

  test('declines command and file changes instead of authorizing them', () => {
    assert.deepEqual(declinedCodexServerRequest('item/commandExecution/requestApproval'), {
      decision: 'decline',
    })
    assert.deepEqual(declinedCodexServerRequest('item/fileChange/requestApproval'), {
      decision: 'decline',
    })
  })

  test('does not grant extra permissions or invent user answers', () => {
    assert.deepEqual(declinedCodexServerRequest('item/permissions/requestApproval'), {
      permissions: {},
      scope: 'turn',
    })
    assert.deepEqual(declinedCodexServerRequest('item/tool/requestUserInput'), { answers: {} })
  })

  test('declines MCP elicitation with the response shape required by app-server', () => {
    assert.deepEqual(declinedCodexServerRequest('mcpServer/elicitation/request'), {
      action: 'decline',
      content: null,
    })
  })

  test('removes terminal control sequences from Codex warnings', () => {
    assert.equal(
      stripTerminalControlSequences('\u001b[2m2026-08-16T03:17:57Z\u001b[0m \u001b[31mERROR\u001b[0m missing field `action`'),
      '2026-08-16T03:17:57Z ERROR missing field `action`',
    )
  })
})

describe('Codex app-server stream', () => {
  test('maps item/agentMessage/delta incrementally and emits one authoritative completion', async () => {
    const fake = fakeProcess((message, self) => {
      if (message.method === 'turn/start') {
        self.reply({ id: message.id, result: { turn: { id: 'codex-turn-stream' } } })
        self.reply({
          method: 'item/started',
          params: {
            threadId: 'codex-thread-nova',
            turnId: 'codex-turn-stream',
            item: { type: 'agentMessage', id: 'message-stream', text: '', phase: 'final_answer' },
          },
        })
        self.reply({
          method: 'item/agentMessage/delta',
          params: {
            threadId: 'codex-thread-nova',
            turnId: 'codex-turn-stream',
            itemId: 'message-stream',
            delta: 'primeiro ',
          },
        })
        self.reply({
          method: 'item/agentMessage/delta',
          params: {
            threadId: 'codex-thread-nova',
            turnId: 'codex-turn-stream',
            itemId: 'message-stream',
            delta: 'delta',
          },
        })
        self.reply({
          method: 'item/completed',
          params: {
            threadId: 'codex-thread-nova',
            turnId: 'codex-turn-stream',
            item: { type: 'agentMessage', id: 'message-stream', text: 'primeiro delta', phase: 'final_answer' },
          },
        })
        self.reply({
          method: 'turn/completed',
          params: { threadId: 'codex-thread-nova', turn: { id: 'codex-turn-stream', status: 'completed' } },
        })
        return
      }
      answerHandshake(message, self)
    })
    const client = new CodexAppServer('/project', () => fake)
    try {
      const threadId = await client.startOrResumeThread()
      const events: CodexStreamEvent[] = []
      const result = await client.runTurn(threadId, 'stream', event => events.push(event))

      assert.deepEqual(events.filter(event => event.type === 'message_delta').map(event => event.delta), [
        'primeiro ',
        'delta',
      ])
      assert.deepEqual(events.filter(event => event.type === 'message').map(event => event.text), ['primeiro delta'])
      assert.equal(result.text, 'primeiro delta')
    } finally {
      client.close()
    }
  })

  test('exposes opt-in protocol evidence and closes the App Server through EOF', async () => {
    const wire: Array<{ direction: string; method?: unknown; id?: unknown; params?: unknown }> = []
    const fake = fakeProcess(answerHandshake)
    fake.stdin.on('end', () => fake.emit('exit', 0, null))
    const client = new CodexAppServer('/project', () => fake, 5_000, (direction, message) => {
      wire.push({ direction, method: message.method, id: message.id, params: message.params })
    })
    await client.startOrResumeThread()

    const shutdown = await client.closeGracefully()

    assert.deepEqual(shutdown, { code: 0, signal: null, escalation: 'eof' })
    assert.equal(wire.some(entry => entry.direction === 'outgoing' && entry.method === 'initialize'), true)
    assert.deepEqual(
      (wire.find(entry => entry.direction === 'outgoing' && entry.method === 'initialize')?.params as Record<string, unknown>)
        ?.capabilities,
      { experimentalApi: true },
    )
    assert.equal(wire.some(entry => entry.direction === 'outgoing' && entry.method === 'thread/start'), true)
    assert.equal(wire.some(entry => entry.direction === 'incoming' && entry.method === undefined && entry.id !== undefined), true)
    assert.equal(fake.killCount, 0)
  })

  test('does not escalate a process that already exposes a terminal exit state', async () => {
    const fake = fakeProcess(answerHandshake)
    const client = new CodexAppServer('/project', () => fake)
    await client.startOrResumeThread()

    const terminalState = fake as unknown as { exitCode: number | null; signalCode: NodeJS.Signals | null }
    terminalState.exitCode = 0
    terminalState.signalCode = null
    const shutdown = await client.closeGracefully()

    assert.deepEqual(shutdown, { code: 0, signal: null, escalation: 'eof' })
    assert.equal(fake.killCount, 0)
  })

  test('waits for the client to answer an MCP elicitation before continuing', async () => {
    const responses: unknown[] = []
    const requests: CodexServerRequest[] = []
    const client = new CodexAppServer('/project', () => fakeElicitingCodexProcess(responses))
    try {
      await client.probe()
      const threadId = await client.startOrResumeThread()
      const result = await client.runTurn(
        threadId,
        'Debata a solução.',
        () => undefined,
        undefined,
        undefined,
        async request => {
          requests.push(request)
          return { action: 'accept', content: { scope: 'current' } }
        },
      )

      assert.equal(requests[0]?.method, 'mcpServer/elicitation/request')
      assert.deepEqual(responses, [{ action: 'accept', content: { scope: 'current' } }])
      assert.equal(result.text, 'Análise concluída.\nCONSENSO: SIM')
    } finally {
      client.close()
    }
  })

  test('lists picker-visible models reported by Codex', async () => {
    const client = new CodexAppServer('/project', () => fakeCodexProcess())
    try {
      assert.deepEqual(await client.listModels(), [
        {
          id: 'gpt-5.6-sol',
          displayName: 'GPT-5.6-Sol',
          isDefault: true,
          supportedEfforts: ['low', 'high', 'ultra'],
          defaultEffort: 'low',
        },
        // A model that declares nothing offers nothing: the selector must not
        // invent levels the route may silently drop.
        { id: 'gpt-5.6-luna', displayName: 'GPT-5.6-Luna', isDefault: false, supportedEfforts: [] },
      ])
    } finally {
      client.close()
    }
  })

  test('applies the selected model to a resumed thread turn', async () => {
    const requests: Array<{ method: string; params?: Record<string, unknown> }> = []
    const client = new CodexAppServer('/project', () => fakeCodexProcess(request => requests.push(request)))
    try {
      await client.probe()
      const threadId = await client.startOrResumeThread()
      await client.runTurn(threadId, 'Debata a solução.', () => undefined, undefined, 'gpt-5.6-luna')

      const turn = requests.find(request => request.method === 'turn/start')
      assert.equal(turn?.params?.model, 'gpt-5.6-luna')
      assert.equal(turn?.params?.permissions, CONSENSO_CODEX_PERMISSION_PROFILE)
    } finally {
      client.close()
    }
  })

  // Probed against codex-cli 0.147.0: `effort` is a known field of `turn/start`
  // — sending an integer there is refused with "expected a string", while a
  // field the server does not know is ignored without a word. The Codex models
  // carry their own levels (`supportedReasoningEfforts`), and gpt-5.6-sol
  // defaults to `low`, so an absent effort is cheap here and must stay absent
  // rather than be filled in with a level nobody chose.
  test('sends the chosen effort with the turn, and nothing when none was chosen', async () => {
    const requests: Array<{ method: string; params?: Record<string, unknown> }> = []
    const client = new CodexAppServer('/project', () => fakeCodexProcess(request => requests.push(request)))
    try {
      await client.probe()
      const threadId = await client.startOrResumeThread()
      await client.runTurn(threadId, 'Debata.', () => undefined, undefined, 'gpt-5.6-luna', undefined, 'xhigh')

      const turn = requests.find(request => request.method === 'turn/start')
      assert.equal(turn?.params?.effort, 'xhigh')
    } finally {
      client.close()
    }
  })

  test('omits the effort entirely when the user picked none', async () => {
    const requests: Array<{ method: string; params?: Record<string, unknown> }> = []
    const client = new CodexAppServer('/project', () => fakeCodexProcess(request => requests.push(request)))
    try {
      await client.probe()
      const threadId = await client.startOrResumeThread()
      await client.runTurn(threadId, 'Debata.', () => undefined)

      const turn = requests.find(request => request.method === 'turn/start')
      assert.equal('effort' in (turn?.params ?? {}), false)
    } finally {
      client.close()
    }
  })

  test('resumes the thread reported by the previous session', async () => {
    const fake = fakeProcess(answerHandshake)
    const client = new CodexAppServer('/project', () => fake)
    try {
      assert.equal(await client.startOrResumeThread('codex-thread-antiga'), 'codex-thread-antiga')

      const resume = fake.received.find(message => message.method === 'thread/resume')
      assert.equal(resume?.params?.threadId, 'codex-thread-antiga')
      assert.equal(fake.received.some(message => message.method === 'thread/start'), false)
    } finally {
      client.close()
    }
  })

  test('starts a new thread only when the old one is refused by Codex', async () => {
    const fake = fakeProcess((message, self) => {
      if (message.method === 'thread/resume') {
        self.reply({ id: message.id, error: { message: 'thread não encontrada' } })
        return
      }
      answerHandshake(message, self)
    })
    const client = new CodexAppServer('/project', () => fake)
    try {
      assert.equal(await client.startOrResumeThread('codex-thread-antiga'), 'codex-thread-nova')
      assert.equal(fake.received.some(message => message.method === 'thread/start'), true)
    } finally {
      client.close()
    }
  })

  test('uses default debate instructions when no instructions are given', async () => {
    const fake = fakeProcess(answerHandshake)
    const client = new CodexAppServer('/project', () => fake)
    try {
      await client.startOrResumeThread()
      const start = fake.received.find(message => message.method === 'thread/start')
      assert.equal(start?.params?.developerInstructions, DEFAULT_CODEX_DEBATE_INSTRUCTIONS)
      assert.equal(start?.params?.permissions, CONSENSO_CODEX_PERMISSION_PROFILE)
      assert.match(String(start?.params?.developerInstructions), /português do Brasil/i)
      assert.doesNotMatch(String(start?.params?.developerInstructions), /in English/i)
      assert.match(String(start?.params?.developerInstructions), /CONSENSO: SIM/)
    } finally {
      client.close()
    }
  })

  test('sends custom chat developer instructions without consensus markers', async () => {
    const fake = fakeProcess(answerHandshake)
    const client = new CodexAppServer('/project', () => fake)
    try {
      await client.startOrResumeThread(undefined, undefined, DEFAULT_CODEX_CHAT_INSTRUCTIONS)
      const start = fake.received.find(message => message.method === 'thread/start')
      assert.equal(start?.params?.developerInstructions, DEFAULT_CODEX_CHAT_INSTRUCTIONS)
      assert.equal(start?.params?.permissions, CONSENSO_CODEX_PERMISSION_PROFILE)
      assert.match(String(start?.params?.developerInstructions), /português do Brasil/i)
      assert.doesNotMatch(String(start?.params?.developerInstructions), /in English/i)
      assert.doesNotMatch(String(start?.params?.developerInstructions), /CONSENSO/)
    } finally {
      client.close()
    }
  })

  test('starts implementation threads with Brazilian Portuguese instructions', async () => {
    const fake = fakeProcess(answerHandshake)
    const client = new CodexAppServer('/project', () => fake)
    try {
      await client.startImplementationThread(undefined, {
        approvalPolicy: 'on-request',
        sandboxPolicy: { type: 'workspaceWrite', networkAccess: true },
      })
      const start = fake.received.find(message => message.method === 'thread/start')
      assert.match(String(start?.params?.developerInstructions), /português do Brasil/i)
      assert.doesNotMatch(String(start?.params?.developerInstructions), /in English/i)
      assert.deepEqual(start?.params?.approvalPolicy, {
        granular: {
          mcp_elicitations: true,
          request_permissions: true,
          rules: true,
          sandbox_approval: true,
          skill_approval: false,
        },
      })
      assert.equal(start?.params?.permissions, CONSENSO_CODEX_PERMISSION_PROFILE)
      assert.equal('sandbox' in (start?.params ?? {}), false)
      assert.equal(start?.params?.approvalsReviewer, 'user')
    } finally {
      client.close()
    }
  })

  test('keeps reviewer threads read-only and independent from implementer approval policy', async () => {
    const fake = fakeProcess(answerHandshake)
    const client = new CodexAppServer('/project', () => fake)
    try {
      await client.startReviewThread()
      const start = fake.received.find(message => message.method === 'thread/start')
      assert.equal(start?.params?.approvalPolicy, 'never')
      assert.equal(start?.params?.permissions, CONSENSO_CODEX_PERMISSION_PROFILE)
      assert.equal('sandbox' in (start?.params ?? {}), false)
    } finally {
      client.close()
    }
  })

  test('entrega o item fileChange observado e mantém o perfil exact-read', async () => {
    const target = '/project/allowed.txt'
    let observedRequest: CodexServerRequest | undefined
    const fake = fakeProcess((message, self) => {
      if (answerHandshake(message, self)) return
      if (message.method === 'turn/start') {
        self.reply({ id: message.id, result: { turn: { id: 'codex-turn-permission' } } })
        self.reply({
          method: 'item/started',
          params: {
            threadId: 'codex-thread-nova',
            turnId: 'codex-turn-permission',
            item: {
              type: 'fileChange',
              id: 'file-change-1',
              changes: [{ path: target, kind: { type: 'add' }, diff: 'conteúdo privado' }],
              status: 'inProgress',
            },
          },
        })
        self.reply({
          id: 700,
          method: 'item/fileChange/requestApproval',
          params: {
            threadId: 'codex-thread-nova',
            turnId: 'codex-turn-permission',
            itemId: 'file-change-1',
            reason: 'aprovar alteração',
          },
        })
      } else if (message.id === 700 && message.result) {
        self.reply({
          method: 'item/completed',
          params: {
            threadId: 'codex-thread-nova',
            turnId: 'codex-turn-permission',
            item: {
              type: 'fileChange',
              id: 'file-change-1',
              changes: [{ path: target, kind: { type: 'add' }, diff: 'conteúdo privado' }],
              status: 'completed',
            },
          },
        })
        self.reply({
          method: 'turn/completed',
          params: {
            threadId: 'codex-thread-nova',
            turn: { id: 'codex-turn-permission', status: 'completed' },
          },
        })
      }
    })
    const client = new CodexAppServer('/project', () => fake)
    try {
      await client.startOrResumeThread()
      const result = await client.runImplementationTurn(
        'codex-thread-nova',
        'probe',
        () => undefined,
        undefined,
        { approvalPolicy: 'on-request', sandboxPolicy: { type: 'workspaceWrite', networkAccess: true } },
        undefined,
        async request => {
          observedRequest = request
          return { decision: 'accept' }
        },
      )

      assert.equal(result.status, 'completed')
      assert.equal(observedRequest?.method, 'item/fileChange/requestApproval')
      assert.deepEqual(observedRequest?.item?.changes, [{ path: target, kind: { type: 'add' }, diff: 'conteúdo privado' }])
      const turn = fake.received.find(message => message.method === 'turn/start')
      assert.equal(turn?.params?.permissions, CONSENSO_CODEX_PERMISSION_PROFILE)
      assert.equal('sandboxPolicy' in (turn?.params ?? {}), false)
      assert.equal(turn?.params?.approvalsReviewer, 'user')
      assert.deepEqual(fake.received.find(message => message.id === 700)?.result, { decision: 'accept' })
    } finally {
      client.close()
    }
  })

  test('keeps one thread and collects reasoning plus the final position', async () => {
    const client = new CodexAppServer('/project', () => fakeCodexProcess())
    try {
      assert.deepEqual(await client.probe(), { available: true })
      const threadId = await client.startOrResumeThread()
      const streamed: string[] = []
      const result = await client.runTurn(threadId, 'Debata a solução.', event => {
        if (event.type === 'reasoning') streamed.push(event.delta)
      })

      assert.equal(threadId, 'codex-thread-1')
      assert.deepEqual(streamed, ['Verificando.'])
      assert.equal(result.reasoning, 'Verificando.')
      assert.equal(result.text, 'A solução está correta.\nCONSENSO: SIM')
    } finally {
      client.close()
    }
  })
})

describe('Codex app-server transport failures', () => {
  test('gives up on a request the Codex never answers', async () => {
    const client = new CodexAppServer('/project', () => fakeProcess(), 20)
    try {
      const status = await client.probe()

      assert.equal(status.available, false)
      assert.match(status.error ?? '', /não respondeu a initialize/)
    } finally {
      client.close()
    }
  })

  test('drops the expired request and ignores the reply that arrives later', async () => {
    const slow = (message: CodexMessage, self: FakeCodexProcess) => {
      setTimeout(() => self.reply({ id: message.id, result: {} }), 80)
    }
    const codex = generations([slow, answerHandshake])
    const client = new CodexAppServer('/project', codex.spawn, 20)
    try {
      assert.equal((await client.probe()).available, false)
      await delay(120)

      assert.deepEqual(await client.probe(), { available: true })
      assert.equal(codex.spawned.length, 2)
      // Request ids never restart, so the late reply of the first generation
      // cannot be mistaken for a request of the second one.
      assert.equal(codex.spawned[1]?.received[0]?.id, 2)
    } finally {
      client.close()
    }
  })

  test('ignores late events and replies from a previous generation', async () => {
    const codex = generations([() => undefined, answerHandshake])
    const client = new CodexAppServer('/project', codex.spawn, 20)
    try {
      assert.equal((await client.probe()).available, false)
      const listing = client.listModels()
      const abandoned = codex.spawned[0]!
      abandoned.emit('exit', 1)
      abandoned.emit('error', new Error('processo antigo caiu'))
      abandoned.reply({ id: 1, result: {} })

      assert.deepEqual(await listing, [
        { id: 'gpt-5.6-sol', displayName: 'GPT-5.6-Sol', isDefault: true, supportedEfforts: [] },
      ])
    } finally {
      client.close()
    }
  })

  test('reports a cancelled probe as cancelled, never as unavailable', async () => {
    const controller = new AbortController()
    const client = new CodexAppServer('/project', () => fakeProcess(), 5_000)
    try {
      const probing = client.probe(controller.signal)
      controller.abort()

      await assert.rejects(probing, isTransport('aborted'))
    } finally {
      client.close()
    }
  })

  test('releases every consumer waiting on a shared initialization', async () => {
    const controller = new AbortController()
    const client = new CodexAppServer('/project', () => fakeProcess(), 5_000)
    try {
      const probing = client.probe(controller.signal)
      const listing = client.listModels()
      controller.abort()

      const [probed, listed] = await Promise.allSettled([probing, listing])
      assert.equal(probed.status, 'rejected')
      assert.equal(listed.status, 'rejected')
    } finally {
      client.close()
    }
  })

  test('cancels thread/resume without falling back to a new thread', async () => {
    const controller = new AbortController()
    const fake = fakeProcess((message, self) => {
      if (message.method?.startsWith('thread/')) return
      answerHandshake(message, self)
    })
    const client = new CodexAppServer('/project', () => fake, 5_000)
    try {
      assert.deepEqual(await client.probe(), { available: true })
      const resuming = client.startOrResumeThread('codex-thread-antiga', controller.signal)
      await delay(5)
      controller.abort()

      await assert.rejects(resuming, isTransport('aborted'))
      assert.equal(fake.received.some(message => message.method === 'thread/start'), false)
    } finally {
      client.close()
    }
  })

  test('does not wait twice when thread/resume expires', async () => {
    const fake = fakeProcess((message, self) => {
      if (message.method?.startsWith('thread/')) return
      answerHandshake(message, self)
    })
    const client = new CodexAppServer('/project', () => fake, 20)
    try {
      assert.deepEqual(await client.probe(), { available: true })

      await assert.rejects(client.startOrResumeThread('codex-thread-antiga'), isTransport('timeout'))
      assert.equal(fake.received.some(message => message.method === 'thread/start'), false)
    } finally {
      client.close()
    }
  })
})

describe('Codex turn cancellation', () => {
  const silentTurn = (message: CodexMessage, self: FakeCodexProcess) => {
    if (message.method === 'turn/start') return
    answerHandshake(message, self)
  }

  test('refuses a turn that was cancelled before it started', async () => {
    const controller = new AbortController()
    const fake = fakeProcess(answerHandshake)
    const client = new CodexAppServer('/project', () => fake, 5_000)
    try {
      const threadId = await client.startOrResumeThread()
      controller.abort()

      await assert.rejects(
        client.runTurn(threadId, 'Debata a solução.', () => undefined, controller.signal),
        isTransport('aborted'),
      )
      assert.equal(fake.received.some(message => message.method === 'turn/start'), false)
    } finally {
      client.close()
    }
  })

  test('cancels while turn/start is still in flight', async () => {
    const controller = new AbortController()
    const fake = fakeProcess(silentTurn)
    const client = new CodexAppServer('/project', () => fake, 5_000)
    try {
      const threadId = await client.startOrResumeThread()
      const turn = client.runTurn(threadId, 'Debata a solução.', () => undefined, controller.signal)
      await delay(5)
      controller.abort()

      await assert.rejects(turn, isTransport('aborted'))
      assert.equal(fake.killCount, 1)
    } finally {
      client.close()
    }
  })

  test('interrupts a started turn and drops the transport with it', async () => {
    const controller = new AbortController()
    const fake = fakeProcess((message, self) => {
      if (message.method === 'turn/start') {
        self.reply({ id: message.id, result: { turn: { id: 'codex-turn-1' } } })
        return
      }
      answerHandshake(message, self)
    })
    const client = new CodexAppServer('/project', () => fake, 5_000)
    try {
      const threadId = await client.startOrResumeThread()
      const turn = client.runTurn(threadId, 'Debata a solução.', () => undefined, controller.signal)
      await delay(10)
      controller.abort()

      await assert.rejects(turn, isTransport('aborted'))
      assert.equal(fake.received.some(message => message.method === 'turn/interrupt'), true)
      assert.equal(fake.killCount, 1)
    } finally {
      client.close()
    }
  })

  test('accepts a new turn after a cancelled one', async () => {
    const controller = new AbortController()
    const completingTurn = (message: CodexMessage, self: FakeCodexProcess) => {
      if (message.method === 'turn/start') {
        self.reply({ id: message.id, result: { turn: { id: 'codex-turn-2' } } })
        self.reply({
          method: 'item/completed',
          params: {
            threadId: 'codex-thread-nova',
            item: { type: 'agentMessage', text: 'Posição revisada.' },
          },
        })
        self.reply({
          method: 'turn/completed',
          params: { threadId: 'codex-thread-nova', turn: { id: 'codex-turn-2', status: 'completed' } },
        })
        return
      }
      answerHandshake(message, self)
    }
    const codex = generations([silentTurn, completingTurn])
    const client = new CodexAppServer('/project', codex.spawn, 5_000)
    try {
      const threadId = await client.startOrResumeThread()
      const cancelled = client.runTurn(threadId, 'Debata a solução.', () => undefined, controller.signal)
      await delay(5)
      controller.abort()
      await assert.rejects(cancelled, isTransport('aborted'))

      const resumedThreadId = await client.startOrResumeThread(threadId)
      const result = await client.runTurn(resumedThreadId, 'Continue.', () => undefined)

      assert.equal(result.text, 'Posição revisada.')
      assert.equal(codex.spawned.length, 2)
    } finally {
      client.close()
    }
  })

  test('never answers an old elicitation on the stdin of a new process', async () => {
    const controller = new AbortController()
    let releaseAnswer!: (value: Record<string, unknown>) => void
    const answered = new Promise<Record<string, unknown>>(resolve => {
      releaseAnswer = resolve
    })
    const elicitingTurn = (message: CodexMessage, self: FakeCodexProcess) => {
      if (message.method === 'turn/start') {
        self.reply({ id: message.id, result: { turn: { id: 'codex-turn-1' } } })
        self.reply({
          id: 900,
          method: 'mcpServer/elicitation/request',
          params: { threadId: 'codex-thread-nova', serverName: 'code-review-graph', mode: 'form' },
        })
        return
      }
      answerHandshake(message, self)
    }
    const codex = generations([elicitingTurn, answerHandshake])
    const client = new CodexAppServer('/project', codex.spawn, 5_000)
    try {
      const threadId = await client.startOrResumeThread()
      const turn = client.runTurn(
        threadId,
        'Debata a solução.',
        () => undefined,
        controller.signal,
        undefined,
        async () => answered,
      )
      await delay(10)
      controller.abort()
      await assert.rejects(turn, isTransport('aborted'))

      // A new generation takes over while the browser is still deciding.
      await client.startOrResumeThread(threadId)
      releaseAnswer({ action: 'accept', content: { scope: 'current' } })
      await delay(10)

      assert.equal(codex.spawned.length, 2)
      assert.equal(codex.spawned[1]!.received.some(message => 'result' in message), false)
    } finally {
      client.close()
    }
  })
})
