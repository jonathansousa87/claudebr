import { ChevronDown, MessageSquare } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { COMPOSER_ICON_TRIGGER_CLASS } from './types'
import type { Mode } from '../Composer'

const MODES: Array<{ value: Mode; label: string }> = [
  { value: 'chat', label: 'Chat' },
  { value: 'consensus', label: 'Consenso' },
]

/**
 * Seletor de modo (M4.2) — dois modos: Chat (conversa livre, agentes
 * opcionais) e Consenso (análise, debate, validação e plano). O antigo
 * Planejamento foi absorvido pelo Consenso: o portão humano do plano agora
 * vive lá. Alternar entre os dois modos não perde contexto — o histórico e a
 * sessão são os mesmos; só muda o motor do próximo turno.
 */
export function ModeDropdown({
  mode,
  consensusAvailable,
  onModeChange,
}: {
  mode: Mode
  /** O Consenso roda com Codex disponível ou com agentes configurados. */
  consensusAvailable: boolean
  onModeChange: (mode: Mode) => void
}) {
  const current = MODES.find(candidate => candidate.value === mode)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={COMPOSER_ICON_TRIGGER_CLASS}
          aria-label={current?.label ?? 'Chat'}
          title={`Modo: ${current?.label ?? 'Chat'}`}
        >
          <MessageSquare aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuRadioGroup value={mode} onValueChange={value => onModeChange(value as Mode)}>
          {MODES.map(({ value, label }) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              disabled={!consensusAvailable && value !== 'chat'}
              title={!consensusAvailable && value !== 'chat' ? 'Sem Codex e sem agentes · use Chat' : undefined}
            >
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
