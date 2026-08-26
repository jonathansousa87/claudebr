import { motion, useReducedMotion } from 'framer-motion'
import type { ReactNode } from 'react'

export function ConversationItemMotion({ children }: { children: ReactNode }) {
  const reducedMotion = useReducedMotion() === true

  return (
    <motion.div
      className="conversation-item-motion min-w-0"
      data-motion-enabled={reducedMotion ? 'false' : 'true'}
      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.18, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  )
}
