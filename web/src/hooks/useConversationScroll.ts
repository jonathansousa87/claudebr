import { useCallback, useEffect, useRef, useState } from 'react'

const THRESHOLD = 24

/**
 * A rolagem acompanha o fim da conversa enquanto o leitor está no fim; qualquer
 * gesto de afastamento (roda para cima, toque, teclas de leitura) pausa o
 * acompanhamento e oferece o botão de retorno. Portado de `conversation-scroll.js`.
 */
export function useConversationScroll(containerRef: React.RefObject<HTMLElement | null>) {
  const [following, setFollowing] = useState(true)
  const followingRef = useRef(true)
  const setFollow = useCallback((value: boolean) => {
    followingRef.current = value
    setFollowing(value)
  }, [])

  const distanceFromBottom = useCallback(() => {
    const container = containerRef.current
    if (!container) return 0
    return Math.max(0, container.scrollHeight - container.clientHeight - container.scrollTop)
  }, [containerRef])

  const scrollToBottom = useCallback(
    (force = false) => {
      const container = containerRef.current
      if (!container) return
      if (!force && !followingRef.current) return
      setFollow(true)
      container.scrollTop = container.scrollHeight
    },
    [containerRef, setFollow],
  )

  // Novos itens só rolam a tela quando o leitor já está no fim.
  useEffect(() => {
    if (following) scrollToBottom()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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
    container.addEventListener('scroll', onScroll, { passive: true })
    container.addEventListener('wheel', onWheel, { passive: true })
    container.addEventListener('touchstart', pauseFollowing, { passive: true })
    container.addEventListener('keydown', onKeyDown)
    return () => {
      container.removeEventListener('scroll', onScroll)
      container.removeEventListener('wheel', onWheel)
      container.removeEventListener('touchstart', pauseFollowing)
      container.removeEventListener('keydown', onKeyDown)
    }
  }, [containerRef, distanceFromBottom, setFollowing])

  return { following, scrollToBottom }
}
