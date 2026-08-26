import { ChevronDown } from 'lucide-react'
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
import { cn } from '@/lib/utils'

export const PERMISSION_MODE_LABELS: Record<string, string> = {
  default: '⏵ Manual',
  acceptEdits: '⏵⏵ Aceitar edições',
  plan: '⏸ Só planejar (SDK)',
  auto: '⏵⏵ Automático',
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
          className={cn(
            'inline-flex h-9 items-center gap-1.5 border border-line-strong bg-transparent px-3 text-sm text-ink-primary shadow-sm hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50',
          )}
        >
          <span>{PERMISSION_MODE_LABELS[permissionMode] ?? permissionMode}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel>Permissão</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={permissionMode} onValueChange={onPermissionModeChange}>
          {Object.entries(PERMISSION_MODE_LABELS).map(([value, label]) => (
            <DropdownMenuRadioItem key={value} value={value} className="flex-col items-start gap-0.5 py-2">
              <span className="text-sm font-medium">{label}</span>
              <FieldDescription>{PERMISSION_MODE_DESCRIPTIONS[value]}</FieldDescription>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {showGroundProof && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Prova do plano</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={groundProof}
              onValueChange={value => onGroundProofChange(value as 'off' | 'on')}
            >
              <DropdownMenuRadioItem value="off">Não executar</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="on">Executar antes de fechar</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
