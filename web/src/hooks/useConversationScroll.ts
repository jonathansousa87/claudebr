import { useCallback, useEffect, useRef, useState } from 'react'

const THRESHOLD = 50

function scheduleFrame(callback: FrameRequestCallback): number {
  if (typeof window.requestAnimationFrame === 'function') return window.requestAnimationFrame(callback)
  return window.setTimeout(() => callback(performance.now()), 16)
}

function cancelFrame(frame: number): void {
  if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frame)
  else window.clearTimeout(frame)
}

/**
 * A rolagem acompanha o fim da conversa enquanto o leitor está no fim; qualquer
 * gesto de afastamento (roda para cima, toque, teclas de leitura) pausa o
 * acompanhamento e oferece o botão de retorno. Portado de `conversation-scroll.js`.
 */
export function useConversationScroll(containerRef: React.RefObject<HTMLElement | null>) {
  const [following, setFollowing] = useState(true)
  const followingRef = useRef(true)
  const followFrame = useRef<number | null>(null)
  const settleFrame = useRef<number | null>(null)
  const setFollow = useCallback((value: boolean) => {
    followingRef.current = value
    setFollowing(value)
  }, [])

  const distanceFromBottom = useCallback(() => {
    const container = containerRef.current
    if (!container) return 0
    return Math.max(0, container.scrollHeight - container.clientHeight - container.scrollTop)
  }, [containerRef])

  const scrollNow = useCallback(() => {
    const container = containerRef.current
    if (!container || !followingRef.current) return
    container.scrollTop = container.scrollHeight
  }, [containerRef])

  const scheduleFollow = useCallback(() => {
    if (!followingRef.current || followFrame.current !== null) return
    followFrame.current = scheduleFrame(() => {
      followFrame.current = null
      scrollNow()
    })
  }, [scrollNow])

  const scrollToBottom = useCallback(
    (force = false) => {
      const container = containerRef.current
      if (!container) return
      if (!force && !followingRef.current) return
      if (force) setFollow(true)
      scrollNow()
      // O layout pode crescer no frame seguinte quando content-visibility ou
      // um bloco de código termina de medir; repetir uma vez evita parar antes
      // do último pixel sem empilhar smooth-scrolls.
      if (settleFrame.current !== null) cancelFrame(settleFrame.current)
      settleFrame.current = scheduleFrame(() => {
        settleFrame.current = null
        scrollNow()
      })
    },
    [containerRef, scrollNow, setFollow],
  )

  // Novos itens só rolam a tela quando o leitor já está no fim. O agendamento
  // também cobre a mudança de estado do botão e o primeiro layout.
  useEffect(() => {
    if (following) scrollToBottom()
  }, [following, scrollToBottom])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const onScroll = () => {
      const atBottom = distanceFromBottom() <= THRESHOLD
      followingRef.current = atBottom
      setFollowing(atBottom)
    }
    const pauseFollowing = () => {
      followingRef.current = false
      setFollowing(false)
    }
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) pauseFollowing()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) pauseFollowing()
    }
    const onGrowth = () => scheduleFollow()
    container.addEventListener('scroll', onScroll, { passive: true })
    container.addEventListener('wheel', onWheel, { passive: true })
    container.addEventListener('touchstart', pauseFollowing, { passive: true })
    container.addEventListener('keydown', onKeyDown)

    const resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onGrowth)
    resizeObserver?.observe(container)
    const mutationObserver = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(onGrowth)
    mutationObserver?.observe(container, { childList: true, characterData: true, subtree: true })

    return () => {
      container.removeEventListener('scroll', onScroll)
      container.removeEventListener('wheel', onWheel)
      container.removeEventListener('touchstart', pauseFollowing)
      container.removeEventListener('keydown', onKeyDown)
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      if (followFrame.current !== null) cancelFrame(followFrame.current)
      if (settleFrame.current !== null) cancelFrame(settleFrame.current)
      followFrame.current = null
      settleFrame.current = null
    }
  }, [containerRef, distanceFromBottom, scheduleFollow, setFollow])

  return { following, scrollToBottom }
}
