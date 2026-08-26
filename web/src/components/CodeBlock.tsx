import { Check, ChevronDown, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export type CodeBlockProps = {
  lang: string
  text: string
  html: string
  live?: boolean
}

export function CodeBlock({ lang, text, html, live = false }: CodeBlockProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [copied, setCopied] = useState(false)
  const resetCopied = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(resetCopied.current), [])

  async function copyCode() {
    if (!window.navigator.clipboard?.writeText) return
    try {
      await window.navigator.clipboard.writeText(text)
      setCopied(true)
      window.clearTimeout(resetCopied.current)
      resetCopied.current = window.setTimeout(() => setCopied(false), 1200)
    } catch {
      // A denied clipboard permission should not turn a read-only answer into
      // a conversation error; the user can still select the code manually.
    }
  }

  const languageLabel = lang || 'texto'

  return (
    <section className={`code-block my-3 overflow-hidden rounded-sm border border-line bg-surface-subtle${live ? ' code-block-live' : ''}`} data-code-language={lang || undefined}>
      <header className="code-block-header flex min-h-8 items-center justify-between gap-2 border-b border-line bg-surface px-2.5 py-1">
        <span className="code-block-language font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
          {languageLabel}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="code-block-copy inline-flex min-h-7 items-center gap-1 rounded-xs px-1.5 text-[10.5px] text-ink-muted transition hover:bg-surface-hover hover:text-ink-primary"
            onClick={() => void copyCode()}
            aria-label={copied ? 'Copiado' : 'Copiar código'}
          >
            {copied ? <Check aria-hidden="true" className="size-3.5 text-consensus" /> : <Copy aria-hidden="true" className="size-3.5" />}
            <span>{copied ? 'Copiado' : 'Copiar'}</span>
          </button>
          <button
            type="button"
            className="code-block-collapse inline-flex min-h-7 items-center gap-1 rounded-xs px-1.5 text-[10.5px] text-ink-muted transition hover:bg-surface-hover hover:text-ink-primary"
            onClick={() => setCollapsed(value => !value)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expandir código' : 'Recolher código'}
          >
            <ChevronDown aria-hidden="true" className={`size-3.5 transition-transform${collapsed ? ' -rotate-90' : ''}`} />
            <span>{collapsed ? 'Expandir' : 'Recolher'}</span>
          </button>
        </div>
      </header>
      <div className={`code-block-content grid transition-[grid-template-rows] duration-160 ease-out${collapsed ? ' grid-rows-[0fr]' : ' grid-rows-[1fr]'}`} data-code-content data-testid="code-content" aria-hidden={collapsed}>
        <div className="min-h-0 overflow-hidden">
          <pre className="code-block-body max-w-full overflow-x-auto p-3 text-[12px] leading-[1.55]" data-code-body data-testid="code-body">
            <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
          </pre>
        </div>
      </div>
    </section>
  )
}
