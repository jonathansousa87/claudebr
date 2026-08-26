import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area'
import * as React from 'react'

import { cn } from '@/lib/utils'

function ScrollArea({
  className,
  children,
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Root>) {
  return (
    <ScrollAreaPrimitive.Root className={cn('scroll-area relative overflow-hidden', className)} {...props}>
      <ScrollAreaPrimitive.Viewport className="scroll-area-viewport size-full overflow-y-scroll [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{children}</ScrollAreaPrimitive.Viewport>
      <ScrollAreaPrimitive.Scrollbar className="scroll-area-bar absolute right-0 top-0 bottom-0 flex w-2 justify-center" orientation="vertical">
        <ScrollAreaPrimitive.Thumb className="scroll-area-thumb w-1.25 rounded-xs bg-ink-subtle" />
      </ScrollAreaPrimitive.Scrollbar>
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  )
}

export { ScrollArea }
