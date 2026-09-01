import { motion, useReducedMotion } from 'framer-motion'
import type { ReactNode } from 'react'

import { usePageVisibility } from '@/hooks/use-page-visibility'

export type ConversationMotionVariant = 'message' | 'panel' | 'resolution'

const MOTION_INITIAL: Record<ConversationMotionVariant, Record<string, number>> = {
  message: { opacity: 0, y: 6 },
  panel: { opacity: 0, y: 8 },
  resolution: { opacity: 0, y: 4, scale: 0.99 },
}

export function ConversationItemMotion({
  children,
  active = true,
  variant = 'message',
  className,
}: {
  children: ReactNode
  /** Only new/live items get an entrance; historical rows remain stable. */
  active?: boolean
  variant?: ConversationMotionVariant
  className?: string
}) {
  const reducedMotion = useReducedMotion() === true
  const pageVisible = usePageVisibility()
  const motionEnabled = active && !reducedMotion

  return (
    <motion.div
      className={`conversation-item-motion min-w-0${className ? ` ${className}` : ''}`}
      data-motion-enabled={motionEnabled ? 'true' : 'false'}
      data-motion-paused={pageVisible ? 'false' : 'true'}
      data-motion-variant={variant}
      data-motion-active={active ? 'true' : 'false'}
      initial={motionEnabled && pageVisible ? MOTION_INITIAL[variant] : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: motionEnabled && pageVisible ? 0.18 : 0, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  )
}
