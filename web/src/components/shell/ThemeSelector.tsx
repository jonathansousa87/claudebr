import { useRef, useState } from 'react'
import { Check, Palette } from 'lucide-react'

import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { THEME_OPTIONS, useTheme } from '@/hooks/useTheme'

export function ThemeSelector() {
  const { theme, pending, setTheme } = useTheme()
  const [open, setOpen] = useState(false)
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([])
  const current = THEME_OPTIONS.find(option => option.id === theme) ?? THEME_OPTIONS[0]!

  const chooseTheme = (index: number) => {
    const option = THEME_OPTIONS[index]
    if (!option) return
    setTheme(option.id)
  }

  return (
    <footer className="theme-selector shrink-0 border-t border-line px-1 pb-1 pt-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="theme-selector-trigger flex min-h-11 w-full items-center gap-2 rounded-sm border border-transparent px-2 text-left text-[11.5px] text-ink-muted transition-colors hover:border-line hover:bg-surface hover:text-ink-primary focus-visible:border-line-focus"
            aria-label={`Tema atual: ${current.label}`}
            aria-expanded={open}
          >
            <Palette className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">Tema · {current.label}</span>
            {pending && <span className="shrink-0 text-[10px] text-warning">pendente</span>}
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="end"
          className="theme-selector-popover w-[min(280px,calc(100vw-24px))] p-3"
        >
          <PopoverTitle className="text-[13px] text-ink-primary">Tema da interface</PopoverTitle>
          <PopoverDescription className="mt-1 text-[11px] leading-[1.45]">
            A escolha é aplicada localmente e sincronizada com a sessão.
          </PopoverDescription>
          <div className="mt-2 grid gap-1" role="radiogroup" aria-label="Tema da interface">
            {THEME_OPTIONS.map((option, index) => {
              const selected = option.id === theme
              return (
                <button
                  key={option.id}
                  ref={element => {
                    radioRefs.current[index] = element
                  }}
                  type="button"
                  role="radio"
                  aria-label={`${option.label}: ${option.description}`}
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  className="theme-option flex min-h-11 items-center gap-2 rounded-sm border border-transparent px-2 py-1.5 text-left transition-colors hover:border-line hover:bg-surface-hover focus-visible:border-line-focus focus-visible:outline-none"
                  onClick={() => chooseTheme(index)}
                  onKeyDown={event => {
                    if (event.key !== 'ArrowDown' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowLeft') return
                    event.preventDefault()
                    const direction = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
                    const nextIndex = (index + direction + THEME_OPTIONS.length) % THEME_OPTIONS.length
                    chooseTheme(nextIndex)
                    radioRefs.current[nextIndex]?.focus()
                  }}
                >
                  <span className={`theme-swatch theme-swatch-${option.id} size-5 shrink-0 rounded-xs border border-line-strong`} data-theme-preview={option.id} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <strong className="block text-[12px] font-medium text-ink-primary">{option.label}</strong>
                    <span className="block text-[10.5px] leading-[1.35] text-ink-muted">{option.description}</span>
                  </span>
                  {selected && <Check className="size-3.5 shrink-0 text-consensus" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
          {pending && (
            <p className="mt-2 mb-0 text-[10.5px] leading-[1.4] text-warning" role="status" aria-live="polite">
              Tema local aplicado · sincronização pendente.
            </p>
          )}
        </PopoverContent>
      </Popover>
    </footer>
  )
}
