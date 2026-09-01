import { ChevronDown, ShieldCheck } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { FieldDescription } from '@/components/ui/field'
import { COMPOSER_ICON_TRIGGER_CLASS } from './types'

export const PERMISSION_MODE_LABELS: Record<string, string> = {
  default: 'Manual',
  acceptEdits: 'Aceitar edições',
  plan: 'Só planejar (SDK)',
  auto: 'Automático',
}

const PERMISSION_MODE_DESCRIPTIONS: Record<string, string> = {
  default: 'Cada edição pede sua aprovação antes de rodar.',
  acceptEdits: 'Edições de arquivo passam direto; comandos arriscados ainda pedem aprovação.',
  plan: 'O SDK só planeja — nenhuma edição é aplicada nesta rodada.',
  auto: 'Roda do início ao fim sem parar para aprovação.',
}

type Props = {
  permissionMode: string
  onPermissionModeChange: (mode: string) => void
  showGroundProof: boolean
  groundProof: 'off' | 'on'
  onGroundProofChange: (value: 'off' | 'on') => void
  disabled?: boolean
}

export function PermissionPicker({
  permissionMode,
  onPermissionModeChange,
  showGroundProof,
  groundProof,
  onGroundProofChange,
  disabled,
}: Props) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={COMPOSER_ICON_TRIGGER_CLASS}
          aria-label={PERMISSION_MODE_LABELS[permissionMode] ?? permissionMode}
          title={`Permissão: ${PERMISSION_MODE_LABELS[permissionMode] ?? permissionMode}`}
        >
          <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel className="text-xs">Permissão</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={permissionMode} onValueChange={onPermissionModeChange}>
          {Object.entries(PERMISSION_MODE_LABELS).map(([value, label]) => (
            <DropdownMenuRadioItem key={value} value={value} className="flex-col items-start gap-0 py-1.5">
              <span className="text-sm">{label}</span>
              <FieldDescription className="text-xs leading-snug text-ink-muted">
                {PERMISSION_MODE_DESCRIPTIONS[value]}
              </FieldDescription>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {showGroundProof && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs">Prova do plano</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={groundProof}
              onValueChange={value => onGroundProofChange(value as 'off' | 'on')}
            >
              <DropdownMenuRadioItem value="off" className="py-1.5 text-sm">
                Não executar
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="on" className="py-1.5 text-sm">
                Executar antes de fechar
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
