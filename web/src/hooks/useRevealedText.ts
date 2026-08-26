import { useEffect, useRef, useState } from 'react'

export type RevealedTextOptions = {
  text: string
  live?: boolean
  instant?: boolean
  /** Linhas fora da viewport podem ser materializadas sem gastar frames. */
  visible?: boolean
}

export type RevealedText = {
  text: string
  done: boolean
}

const BASE_CHARS_PER_FRAME = 6
const MAX_CHARS_PER_FRAME = 96

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

function isVisibleDocument(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden'
}

function charsPerFrame(remaining: number): number {
  // A small response feels typed; a large response drains its queue faster so
  // the animation remains bounded instead of trapping the user for minutes.
  const boost = Math.floor(remaining / 400)
  return Math.min(MAX_CHARS_PER_FRAME, BASE_CHARS_PER_FRAME + boost)
}

function initialText(options: RevealedTextOptions, reducedMotion: boolean): string {
  if (!options.live || options.instant || reducedMotion || options.visible === false || options.text.length === 0) {
    return options.text
  }
  return ''
}

function addMediaListener(media: MediaQueryList, listener: (event: MediaQueryListEvent) => void): () => void {
  if (media.addEventListener) {
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }
  media.addListener(listener)
  return () => media.removeListener(listener)
}

/**
 * Reveal a completed live response at frame cadence while keeping replay and
 * accessibility paths immediate.
 */
export function useRevealedText(options: RevealedTextOptions): RevealedText {
  const { text, live = false, instant = false, visible = true } = options
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion)
  const [revealedText, setRevealedText] = useState(() => initialText(options, prefersReducedMotion()))
  const revealedTextRef = useRef(revealedText)
  revealedTextRef.current = revealedText

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    return addMediaListener(media, event => setReducedMotion(event.matches))
  }, [])

  useEffect(() => {
    let cancelled = false
    const existingText = revealedTextRef.current
    const preservedText = text.startsWith(existingText) ? existingText : ''
    let revealedLength = preservedText.length
    let frame: number | null = null

    const finish = () => {
      if (cancelled) return
      revealedLength = text.length
      setRevealedText(text)
    }

    if (!live || instant || reducedMotion || visible === false || text.length === 0) {
      finish()
      return () => {
        cancelled = true
      }
    }

    if (preservedText !== revealedTextRef.current) {
      revealedTextRef.current = preservedText
      setRevealedText(preservedText)
    }

    const revealFrame = () => {
      frame = null
      if (cancelled || !isVisibleDocument()) return
      const remaining = text.length - revealedLength
      if (remaining <= 0) {
        finish()
        return
      }
      revealedLength = Math.min(text.length, revealedLength + charsPerFrame(remaining))
      setRevealedText(text.slice(0, revealedLength))
      if (revealedLength < text.length) frame = window.requestAnimationFrame(revealFrame)
    }

    const onVisibilityChange = () => {
      if (!isVisibleDocument() || cancelled || frame !== null) return
      frame = window.requestAnimationFrame(revealFrame)
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    frame = window.requestAnimationFrame(revealFrame)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [instant, live, reducedMotion, text, visible])

  const done = !live || instant || reducedMotion || visible === false || revealedText === text
  return { text: revealedText, done }
}
