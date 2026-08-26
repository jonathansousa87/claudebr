import type { ReactElement, ReactNode } from 'react'

import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  trigger: ReactElement
  children: ReactNode
  popoverClassName?: string
  sheetClassName?: string
}

/**
 * Overlay de configuração: popover para ponteiro fino, Sheet para toque em
 * telas abaixo de 768px. O gatilho e o conteúdo permanecem os mesmos para
 * preservar estado, teclado e leitura do formulário.
 */
export function ResponsivePopover({
  open,
  onOpenChange,
  title,
  description,
  trigger,
  children,
  popoverClassName,
  sheetClassName,
}: Props) {
  const isMobile = useIsMobile()

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent
          side="bottom"
          closeLabel="Fechar"
          className={cn(
            'max-h-[min(88dvh,680px)] overflow-y-auto border-line bg-surface-subtle p-4 text-ink-primary',
            sheetClassName,
          )}
        >
          <SheetHeader className="p-0">
            <SheetTitle className="pr-8 text-left text-sm">{title}</SheetTitle>
            {description && <SheetDescription className="text-left text-xs text-ink-muted">{description}</SheetDescription>}
          </SheetHeader>
          <div className="min-h-0">{children}</div>
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className={cn('w-80 p-3', popoverClassName)}>
        <PopoverTitle className="mb-2 text-sm">{title}</PopoverTitle>
        {description && <p className="mb-2 text-xs text-ink-muted">{description}</p>}
        {children}
      </PopoverContent>
    </Popover>
  )
}
