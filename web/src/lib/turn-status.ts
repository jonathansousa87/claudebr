import { StreamConnectionError } from './api'

export const TURN_INTERRUPTED_MESSAGE =
  'Execução interrompida. O que já chegou foi preservado; envie outra mensagem para continuar.'

export const STREAM_INTERRUPTED_MESSAGE =
  'A conexão com o servidor caiu no meio do turno. A resposta parcial foi preservada; envie uma nova mensagem para continuar.'

export function isTurnDisconnected(error: unknown): boolean {
  if (error instanceof StreamConnectionError) return true
  const message = error instanceof Error ? error.message : String(error)
  return /failed to fetch|network|load failed|connection/i.test(message)
}

export function turnErrorMessage(error: unknown): string {
  if (isTurnDisconnected(error)) return STREAM_INTERRUPTED_MESSAGE

  const message = error instanceof Error ? error.message.trim() : String(error).trim()
  return message || 'Não foi possível concluir o turno.'
}
