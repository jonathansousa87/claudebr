import { ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { COMPOSER_TRIGGER_CLASS } from './types'
import type { Mode } from '../Composer'

const MODES: Array<{ value: Mode; label: string }> = [
  { value: 'chat', label: 'Chat' },
  { value: 'planning', label: 'Planejamento' },
  { value: 'consensus', label: 'Consenso' },
]

/**
 * Seletor de modo (M4.2) — era um `ButtonGroup` de três botões sempre
 * visíveis; a revisão visual pediu o mesmo padrão dos outros seletores do
 * composer: um gatilho só, igual ao de modelo/permissão/participantes.
 */
export function ModeDropdown({
  mode,
  codexAvailable,
  onModeChange,
}: {
  mode: Mode
  codexAvailable: boolean
  onModeChange: (mode: Mode) => void
}) {
  const current = MODES.find(candidate => candidate.value === mode)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={COMPOSER_TRIGGER_CLASS}>
          <span>{current?.label ?? 'Chat'}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuRadioGroup value={mode} onValueChange={value => onModeChange(value as Mode)}>
          {MODES.map(({ value, label }) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              disabled={!codexAvailable && value !== 'chat'}
              title={!codexAvailable && value !== 'chat' ? 'Codex indisponível · use Chat' : undefined}
            >
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
