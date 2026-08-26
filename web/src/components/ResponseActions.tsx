import { Check, Copy, Download } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export type ResponseActionsProps = {
  text: string
  meta: string
  timestamp?: number
  fileName?: string
}

function timestampInMilliseconds(timestamp: number): number {
  return timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp
}

function relativeTimestamp(timestamp: number): string {
  const elapsed = Math.max(0, Date.now() - timestampInMilliseconds(timestamp))
  if (elapsed < 60_000) return 'agora'
  const minutes = Math.round(elapsed / 60_000)
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.round(hours / 24)
  return `há ${days} d`
}

/** Ações leves que aparecem no hover ou ao receber foco por teclado. */
export function ResponseActions({ text, meta, timestamp, fileName = 'resposta.md' }: ResponseActionsProps) {
  const [copied, setCopied] = useState(false)
  const resetCopied = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(resetCopied.current), [])

  async function copyMarkdown() {
    if (!window.navigator.clipboard?.writeText) return
    try {
      await window.navigator.clipboard.writeText(text)
      setCopied(true)
      window.clearTimeout(resetCopied.current)
      resetCopied.current = window.setTimeout(() => setCopied(false), 1200)
    } catch {
      // A permissão pode ser negada; seleção manual continua disponível.
    }
  }

  function downloadMarkdown() {
    if (typeof window.URL.createObjectURL !== 'function') return
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
    const url = window.URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.click()
    window.URL.revokeObjectURL(url)
  }

  return (
    <div className="response-actions hover-reveal mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-muted" aria-label="Ações da resposta">
      <button
        type="button"
        className="inline-flex min-h-7 items-center gap-1 rounded-xs px-1.5 transition hover:bg-surface-hover hover:text-ink-primary"
        onClick={() => void copyMarkdown()}
        aria-label={copied ? 'Markdown copiado' : 'Copiar markdown'}
      >
        {copied ? <Check aria-hidden="true" className="size-3.5 text-consensus" /> : <Copy aria-hidden="true" className="size-3.5" />}
        <span>{copied ? 'Copiado' : 'Copiar'}</span>
      </button>
      <button
        type="button"
        className="inline-flex min-h-7 items-center gap-1 rounded-xs px-1.5 transition hover:bg-surface-hover hover:text-ink-primary"
        onClick={downloadMarkdown}
        aria-label="Baixar markdown"
      >
        <Download aria-hidden="true" className="size-3.5" />
        <span>Baixar .md</span>
      </button>
      <span className="response-meta rounded-xs border border-line px-1.5 py-0.5 font-mono" title={timestamp ? new Date(timestampInMilliseconds(timestamp)).toLocaleString('pt-BR') : undefined}>
        {meta}
      </span>
      {timestamp !== undefined && (
        <time className="response-time tabular-nums" dateTime={new Date(timestampInMilliseconds(timestamp)).toISOString()}>
          {relativeTimestamp(timestamp)}
        </time>
      )}
    </div>
  )
}
