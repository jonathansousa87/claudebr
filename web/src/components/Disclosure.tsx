import { ChevronRight } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

export type DisclosureProps = {
  className: string
  summary: ReactNode
  children: ReactNode
  initialOpen?: boolean
}

/** Details nativo com chevron visível e uma região que pode animar o collapse. */
export function Disclosure({ className, summary, children, initialOpen = false }: DisclosureProps) {
  const [open, setOpen] = useState(initialOpen)

  useEffect(() => {
    setOpen(initialOpen)
  }, [initialOpen])

  return (
    <details
      className={`${className} disclosure`}
      open={open}
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary className="disclosure-summary flex cursor-pointer list-none items-center gap-1.5" aria-expanded={open}>
        <ChevronRight
          aria-hidden="true"
          className={`disclosure-chevron size-3.5 shrink-0 transition-transform${open ? ' rotate-90' : ''}`}
        />
        <span className="disclosure-summary-content min-w-0">{summary}</span>
      </summary>
      <div className="disclosure-content">
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
    </details>
  )
}
