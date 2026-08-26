import * as TabsPrimitive from '@radix-ui/react-tabs'
import * as React from 'react'

import { cn } from '@/lib/utils'

/** Abas do shadcn/ui reestilizadas nos tokens do produto. */
const Tabs = TabsPrimitive.Root

function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn('tabs-list inline-flex gap-0.5 rounded-md border border-line bg-surface-subtle p-0.5', className)} {...props} />
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return <TabsPrimitive.Trigger className={cn("tabs-trigger min-w-0 rounded-sm border-0 bg-transparent px-2 py-1 text-center text-xs text-ink-secondary hover:text-ink-primary data-[state=active]:bg-surface-active data-[state=active]:text-ink-primary data-[state=inactive]:hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40", className)} {...props} />
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('tabs-content px-0.5 py-3 text-[13px] text-ink-secondary', className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
