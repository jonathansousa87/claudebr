import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown } from 'lucide-react'
import * as React from 'react'

import { cn } from '@/lib/utils'

/** Select do shadcn/ui reestilizado nos tokens do produto. */
const Select = SelectPrimitive.Root
const SelectGroup = SelectPrimitive.Group
const SelectValue = SelectPrimitive.Value

function SelectTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger className={cn('select-trigger inline-flex h-9 min-w-40 items-center justify-between gap-2 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink-primary outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-1', className)} {...props}>
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="select-icon size-3.5 opacity-60" aria-hidden="true" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  position = 'popper',
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        className={cn('select-content z-50 min-w-[var(--radix-select-trigger-width)] rounded-md border border-line-strong bg-surface-elevated p-1 shadow-panel', className)}
        position={position}
        {...props}
      >
        <SelectPrimitive.Viewport className="select-viewport max-h-[280px] overflow-auto">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return <SelectPrimitive.Label className={cn('select-label px-2 pb-0.5 pt-1.5 text-xs uppercase tracking-[0.06em] text-ink-muted', className)} {...props} />
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item className={cn('select-item relative flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm text-ink-primary outline-none data-highlighted:bg-surface-active', className)} {...props}>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <span className="select-item-indicator text-consensus [&_svg]:size-[13px]">
        <SelectPrimitive.ItemIndicator>
          <Check aria-hidden="true" />
        </SelectPrimitive.ItemIndicator>
      </span>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return <SelectPrimitive.Separator className={cn('select-separator my-1 h-px bg-line', className)} {...props} />
}

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
}
