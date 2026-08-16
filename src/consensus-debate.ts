import MarkdownIt from 'markdown-it'
import {
  extractConsensus,
  type CodexServerRequest,
  type CodexServerRequestHandler,
  type CodexStreamEvent,
  type CodexTurnResult,
} from './codex-app-server.js'
import type { TranslationCache } from './translation-cache.js'
import {
  codexElicitationResult,
  readCodexThreadMapping,
  toolSummary,
  writeCodexThreadMapping,
  type InteractionResponse,
} from './web-protocol.js'
import { clampText } from './workflow-sessions.js'

const MAX_CONSENSUS_ROUNDS = 6
const ORIGINAL_TASK_CHARS = 2_000
const CLAUDE_POSITION_CHARS = 2_500
const CODEX_POSITION_CHARS = 4_000
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true })

export type ClaudeConsensusPolicy = {
  ephemeral: true
  tools: string[]
  disallowedTools?: string[]
  maxTurns: number
  maxBudgetUsd: number
  effort: 'low' | 'medium'
}

export const CONSENSUS_PREPARATION_POLICY: ClaudeConsensusPolicy = {
  ephemeral: true,
  tools: [
    'Read',
    'Grep',
    'Glob',
    'mcp__code-review-graph__detect_changes_tool',
    'mcp__code-review-graph__get_impact_radius_tool',
    'mcp__code-review-graph__get_minimal_context_tool',
    'mcp__code-review-graph__get_review_context_tool',
    'mcp__code-review-graph__query_graph_tool',
  ],
  maxTurns: 8,
  maxBudgetUsd: 1.5,
  effort: 'medium',
}

const CONSENSUS_REBUTTAL_POLICY: ClaudeConsensusPolicy = {
  ephemeral: true,
  tools: [],
  disallowedTools: ['mcp__*'],
  maxTurns: 1,
  maxBudgetUsd: 0.35,
  effort: 'low',
}

type StreamEvent = Record<string, unknown> & { type: string }

export type ConsensusCodexClient = {
  startOrResumeThread(threadId?: string, signal?: AbortSignal): Promise<string>
  runTurn(
    threadId: string,
    prompt: string,
    onEvent: (event: CodexStreamEvent) => void,
    signal?: AbortSignal,
    model?: string,
    onRequest?: CodexServerRequestHandler,
  ): Promise<CodexTurnResult>
}

export type ConsensusDebate = {
  codex: ConsensusCodexClient
  cache: TranslationCache
  sessionId: string
  /** The user task, already translated, as sent to Claude. */
  prompt: string
  /** Claude's opening position, produced before Codex joins. */
  claudePosition: string
  runClaudeRound: (prompt: string, policy?: ClaudeConsensusPolicy) => Promise<string>
  emit: (event: StreamEvent) => void
  appendHistory: (event: Record<string, unknown>, persist?: boolean) => Promise<void>
  requestElicitation: (event: StreamEvent) => Promise<InteractionResponse>
  signal?: AbortSignal
  model?: string
  displayModel?: string
  maxRounds?: number
}

export type ConsensusDebateResult =
  | { outcome: 'reached'; round: number }
  | { outcome: 'impasse'; rounds: number }

export async function runConsensusDebate(debate: ConsensusDebate): Promise<ConsensusDebateResult> {
  const { codex, cache, sessionId, prompt, emit, appendHistory } = debate
  const maxRounds = debate.maxRounds ?? MAX_CONSENSUS_ROUNDS
  let claudePosition = debate.claudePosition

  let codexThreadId = await readCodexThreadMapping(cache, sessionId)
  const resolvedThreadId = await codex.startOrResumeThread(codexThreadId, debate.signal)
  if (resolvedThreadId !== codexThreadId) {
    codexThreadId = resolvedThreadId
    await writeCodexThreadMapping(cache, sessionId, codexThreadId)
  }
  emit({ type: 'consensus', phase: 'started', rounds: maxRounds, threadId: codexThreadId })

  let reachedConsensus = false
  let reachedRound = 0
  for (let round = 1; round <= maxRounds; round += 1) {
    emit({ type: 'consensus', phase: 'codex', round, model: debate.displayModel })
    let reasoning = ''
    let rawReasoning = ''
    const activities: Array<Record<string, unknown>> = []
    const codexInstruction = round === 1
      ? 'Converse tecnicamente com o Claude: verifique o projeto em modo somente leitura, confronte a ' +
        'posição, aponte divergências com evidências e proponha uma solução comum. Não concorde apenas ' +
        'para encerrar.'
      : 'Continue o debate usando somente o contexto desta thread e a nova posição abaixo. Não use ' +
        'ferramentas nem reinspecione o projeto. Aponte apenas mudanças, divergências restantes e a ' +
        'próxima versão do plano.'
    const codexPrompt =
      (round === 1 ? `Tarefa original do usuário:\n${clampText(prompt, ORIGINAL_TASK_CHARS)}\n\n` : '') +
      `Posição mais recente do Claude Code:\n${clampText(claudePosition, CLAUDE_POSITION_CHARS)}\n\n` +
      codexInstruction
    const onCodexEvent = (event: CodexStreamEvent) => {
      if (event.type === 'reasoning') {
        if (event.raw) rawReasoning += event.delta
        else reasoning += event.delta
        emit({ type: 'codex_reasoning_delta', delta: event.delta, raw: event.raw, round })
      } else if (event.type === 'activity') {
        const activity = { type: 'codex_activity', name: event.name, details: toolSummary(event.details), round }
        activities.push(activity)
        emit(activity)
      } else if (event.type === 'diff') {
        const activity = { type: 'codex_activity', name: 'diff', details: event.diff, round }
        activities.push(activity)
        emit(activity)
      } else if (event.type === 'plan') {
        const activity = { type: 'codex_activity', name: 'plano', details: toolSummary(event.plan), round }
        activities.push(activity)
        emit(activity)
      } else if (event.type === 'warning') {
        emit({ type: 'codex_warning', message: event.message, round })
      }
    }
    const onCodexRequest = async (request: CodexServerRequest): Promise<Record<string, unknown>> => {
      const params = request.params
      const response = await debate.requestElicitation({
        type: 'interaction',
        kind: 'codex_elicitation',
        serverName: typeof params.serverName === 'string' ? params.serverName : 'MCP',
        mode: typeof params.mode === 'string' ? params.mode : 'form',
        message: typeof params.message === 'string' ? params.message : 'O Codex precisa de uma resposta.',
        requestedSchema:
          params.requestedSchema && typeof params.requestedSchema === 'object'
            ? params.requestedSchema
            : { type: 'object', properties: {} },
        url: typeof params.url === 'string' ? params.url : undefined,
        round,
      })
      return codexElicitationResult(response)
    }
    const codexResult = await codex.runTurn(
      codexThreadId,
      codexPrompt,
      onCodexEvent,
      debate.signal,
      debate.model,
      onCodexRequest,
    )
    const parsed = extractConsensus(codexResult.text)
    for (const activity of activities) await appendHistory(activity, false)
    const finalReasoning = reasoning || codexResult.reasoning
    const finalRawReasoning = rawReasoning || codexResult.rawReasoning
    if (finalReasoning || finalRawReasoning) {
      const thought = {
        type: 'codex_reasoning', text: finalReasoning, rawText: finalRawReasoning,
        round, model: debate.displayModel,
      }
      emit({ ...thought, type: 'codex_reasoning_complete' })
      await appendHistory(thought)
    }
    if (parsed.text) {
      const codexMessage = {
        type: 'codex_message', html: markdown.render(parsed.text), round,
        model: debate.displayModel,
      }
      emit(codexMessage)
      await appendHistory(codexMessage)
    }
    if (parsed.agreed === true) {
      reachedConsensus = true
      reachedRound = round
      emit({ type: 'consensus', phase: 'reached', round })
      await appendHistory({ type: 'consensus', phase: 'reached', round })
      break
    }
    if (round < maxRounds) {
      emit({ type: 'consensus', phase: 'claude', round: round + 1 })
      claudePosition = await debate.runClaudeRound(
        'Revise a posição de forma concisa, sem usar ferramentas. Responda somente com decisões, ' +
          'divergências restantes, evidências já disponíveis e o plano atualizado.\n\n' +
          `TAREFA ORIGINAL:\n${clampText(prompt, ORIGINAL_TASK_CHARS)}\n\n` +
          `SUA POSIÇÃO ANTERIOR:\n${clampText(claudePosition, CLAUDE_POSITION_CHARS)}\n\n` +
          `ANÁLISE DO CODEX:\n${clampText(parsed.text, CODEX_POSITION_CHARS)}`,
        CONSENSUS_REBUTTAL_POLICY,
      )
    }
  }
  if (reachedConsensus) {
    emit({ type: 'consensus', phase: 'ready' })
    await appendHistory({ type: 'consensus', phase: 'ready' })
    return { outcome: 'reached', round: reachedRound }
  } else {
    emit({ type: 'consensus', phase: 'impasse', rounds: maxRounds })
    await appendHistory({ type: 'consensus', phase: 'impasse', rounds: maxRounds })
    return { outcome: 'impasse', rounds: maxRounds }
  }
}
