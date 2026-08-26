import * as React from 'react'

import { cn } from '@/lib/utils'

/**
 * Borda com gradiente animado (padrão Eldora UI). No produto ela acende num
 * evento só: o cartão do participante que está em execução. Lado a lado com a
 * versão desligada é onde se decide quanta luminosidade ela carrega antes de
 * virar neon.
 */
export function AnimatedBorder({
  active,
  className,
  children,
}: {
  active: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('animated-border', active && 'animated-border-active', className)}>
      <div className="animated-border-inner">{children}</div>
    </div>
  )
}

const DOT_COLORS = ['claude', 'codex', 'consensus', 'warning', 'danger'] as const

/**
 * Loader dotmatrix: um por participante enquanto pensa, na cor do runtime.
 * Some quando o estado vira done — movimento que reporta estado, nunca enfeite.
 */
export function DotMatrixLoader({
  color = 'claude',
  className,
}: {
  color?: (typeof DOT_COLORS)[number]
  className?: string
}) {
  return (
    <span className={cn('dotmatrix', `dotmatrix-${color}`, className)} role="status" aria-label="Processando">
      {Array.from({ length: 5 }).map((_, index) => (
        <span key={index} className="dotmatrix-dot" style={{ animationDelay: `${index * 120}ms` }} />
      ))}
    </span>
  )
}

/**
 * Beam de coordenação: liga o cérebro ao primeiro participante em execução.
 * A camada fica atrás dos cartões e só existe enquanto `participant_status`
 * está em `running` — a animação reporta o fluxo ativo, não decoração.
 */
export function AnimatedBeam({
  active,
  source,
  target,
  runtime,
  targetIndex,
}: {
  active: boolean
  source: string
  target: string
  runtime: 'claude' | 'codex'
  targetIndex: number
}) {
  if (!active) return null
  const accessibleName = `${source} → ${target}`
  const safeTargetIndex = Math.max(1, Math.round(targetIndex))

  return (
    <div
      className={cn('animated-beam', 'animated-beam-active', `animated-beam-${runtime}`)}
      data-source={source}
      data-target={target}
      data-target-index={safeTargetIndex}
      role="img"
      aria-label={accessibleName}
      style={{ '--beam-target-index': safeTargetIndex } as React.CSSProperties}
    >
      <span className="animated-beam-track" aria-hidden="true" />
      <span className="animated-beam-pulse" aria-hidden="true" />
    </div>
  )
}
