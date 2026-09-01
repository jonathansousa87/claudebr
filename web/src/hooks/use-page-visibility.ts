import { useEffect, useSyncExternalStore } from 'react'

/**
 * Retorna se a aba que contém a aplicação está visível.
 *
 * A assinatura é compartilhada entre todos os componentes animados para que
 * uma sessão longa não crie um listener de visibilitychange por mensagem.
 * Efeitos contínuos usam este sinal para parar quando o operador troca de
 * aba; o estado textual continua sendo renderizado.
 */
const subscribers = new Set<() => void>()
let pageVisible = typeof document === 'undefined' || !document.hidden

function publishVisibility() {
  pageVisible = typeof document === 'undefined' || !document.hidden
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.pageVisibility = pageVisible ? 'visible' : 'hidden'
  }
  subscribers.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  subscribers.add(listener)
  if (subscribers.size === 1 && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', publishVisibility)
  }

  return () => {
    subscribers.delete(listener)
    if (subscribers.size === 0 && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', publishVisibility)
    }
  }
}

function getSnapshot() {
  return pageVisible
}

function getServerSnapshot() {
  return true
}

export function usePageVisibility(): boolean {
  const visible = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  useEffect(() => {
    // Sync both the React snapshot and a CSS escape hatch for legacy keyframe
    // loops that live in cards imported outside this hook.
    publishVisibility()
  }, [])

  return visible
}
