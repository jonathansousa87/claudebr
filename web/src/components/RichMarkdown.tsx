import { useEffect, useMemo, useRef, useState } from 'react'

import { useRevealedText } from '@/hooks/useRevealedText'
import { renderMarkdownSegments } from '@/lib/markdown/render'
import { CodeBlock } from './CodeBlock'

export type RichMarkdownProps = {
  /** Markdown bruto da versão nova do protocolo. */
  text?: string
  /** HTML legado já renderizado pelo servidor. */
  html?: string
  live?: boolean
  enabled?: boolean
  instant?: boolean
  /** Chegando em tempo real (deltas): cursor de streaming aceso. */
  streaming?: boolean
}

/**
 * Renderiza markdown seguro no cliente e conserva o caminho de histórico
 * antigo. O único HTML aceito aqui é produzido pelo markdown-it/highlight.js
 * ou veio do servidor legado, que mantém `html: false`.
 */
export function RichMarkdown({ text, html = '', live = false, enabled = true, instant = false, streaming = false }: RichMarkdownProps) {
  const proseRef = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(true)
  const revealed = useRevealedText({
    text: text ?? '',
    live: text !== undefined && live,
    instant: instant || !enabled || text === undefined,
    visible,
  })
  const displayText = text === undefined ? undefined : revealed.text

  // Uma resposta que saiu da viewport não precisa consumir frames para
  // terminar uma animação que o leitor não está vendo. Depois de materializada,
  // a linha permanece completa mesmo que volte a entrar na tela.
  useEffect(() => {
    const element = proseRef.current
    if (!element || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => !entry.isIntersecting)) setVisible(false)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const segments = useMemo(
    () => (displayText === undefined || !enabled ? [] : renderMarkdownSegments(displayText)),
    [displayText, enabled],
  )

  if (text === undefined || !enabled) {
    return <div ref={proseRef} className="message-prose" dangerouslySetInnerHTML={{ __html: html }} />
  }

  return (
    <div
      ref={proseRef}
      className="message-prose"
      data-markdown-source="client"
      data-revealing={live && !revealed.done ? 'true' : undefined}
      data-streaming={streaming ? 'true' : undefined}
    >
      {segments.map((segment, index) =>
        segment.kind === 'code' ? (
          <CodeBlock
            key={`code-${index}`}
            lang={segment.lang}
            text={segment.text}
            html={segment.html}
            live={live && !revealed.done}
          />
        ) : (
          <div key={`markdown-${index}`} dangerouslySetInnerHTML={{ __html: segment.html }} />
        ),
      )}
    </div>
  )
}
