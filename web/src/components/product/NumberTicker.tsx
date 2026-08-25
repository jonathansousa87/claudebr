import { useInView, useMotionValue, useSpring } from 'motion/react'
import * as React from 'react'

/**
 * Number Ticker (padrão MagicUI): o número sobe quando entra na tela e quando
 * o valor muda. Existe preso a um evento — no produto, o `usage`. Aqui é o
 * rosto do custo ao vivo (`US$ 0,42`) e do contexto (`18.4k`).
 */
export function NumberTicker({
  value,
  format = number => number.toLocaleString('pt-BR'),
  delay = 0,
  className,
}: {
  value: number
  format?: (value: number) => string
  delay?: number
  className?: string
}) {
  const ref = React.useRef<HTMLSpanElement | null>(null)
  const motionValue = useMotionValue(0)
  const springValue = useSpring(motionValue, { damping: 40, stiffness: 220 })
  const isInView = useInView(ref, { once: true, margin: '0px' })
  const [display, setDisplay] = React.useState(() => format(0))

  React.useEffect(() => {
    if (!isInView) return
    const timer = setTimeout(() => motionValue.set(value), delay * 1000)
    return () => clearTimeout(timer)
  }, [isInView, motionValue, value, delay])

  React.useEffect(() => {
    return springValue.on('change', (latest: number) => {
      setDisplay(format(latest))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [springValue])

  return (
    <span ref={ref} className={className}>
      {display}
    </span>
  )
}

/** Formato monetário do produto: US$ com vírgula decimal. */
export function formatUsdTicker(value: number): string {
  return `US$ ${value.toFixed(2).replace('.', ',')}`
}

/** Formato compacto de tokens: 18.4k. */
export function formatTokensCompact(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace('.', '.')}k`
  return String(Math.round(value))
}
