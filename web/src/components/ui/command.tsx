import { Command as CommandPrimitive } from 'cmdk'
import * as React from 'react'

import { cn } from '@/lib/utils'
import { Dialog, DialogContent } from './dialog'

/**
 * Command (⌘K) do shadcn/ui sobre cmdk. O comportamento de filtro e navegação
 * por teclado é do cmdk; a gramática visual é do produto.
 */
const Command = ({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) => (
  <CommandPrimitive className={cn('command w-full', className)} {...props} />
)

function CommandDialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: React.ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="command-dialog !max-h-none !overflow-visible !p-0" hideClose>
        <Command>{children}</Command>
      </DialogContent>
    </Dialog>
  )
}

const CommandInput = ({
  className,
  ...props
}: Omit<React.ComponentProps<typeof CommandPrimitive.Input>, 'defaultValue'>) => (
  <div className="command-input-wrap border-b border-line">
    <CommandPrimitive.Input className={cn('command-input w-full border-0 bg-transparent px-[15px] py-[13px] text-[14.5px] text-ink-primary outline-none placeholder:text-ink-muted', className)} {...props} />
  </div>
)

const CommandList = ({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) => (
  <CommandPrimitive.List className={cn('command-list max-h-[300px] overflow-y-auto p-1.5', className)} {...props} />
)

const CommandEmpty = (props: React.ComponentProps<typeof CommandPrimitive.Empty>) => (
  <CommandPrimitive.Empty className="command-empty p-4 text-center text-[13px] text-ink-muted" {...props} />
)

const CommandGroup = ({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Group>) => (
  <CommandPrimitive.Group className={cn('command-group [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-0.5 [&_[cmdk-group-heading]]:pt-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.06em] [&_[cmdk-group-heading]]:text-ink-muted', className)} {...props} />
)

const CommandItem = ({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Item>) => (
  <CommandPrimitive.Item className={cn('command-item flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm text-ink-primary data-[selected=true]:bg-surface-active', className)} {...props} />
)

export { Command, CommandDialog, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem }
