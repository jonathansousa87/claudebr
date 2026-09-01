export type GenerationIndicatorProps = {
  busy: boolean
  status: string
  responseRevealing?: boolean
}

/** Estado de geração compacto, alinhado à mesma calha das mensagens. */
export function GenerationIndicator({ busy, status, responseRevealing = false }: GenerationIndicatorProps) {
  if (!busy || responseRevealing) return null

  return (
    <div className="message-row generation-indicator mx-auto mb-6 flex max-w-[var(--measure)] items-center gap-3 pl-9 text-[12px] text-ink-muted" role="status" aria-live="polite" aria-busy="true">
      <div className="flex items-center gap-2">
        <span className="generation-dots inline-flex items-center gap-0.75" aria-hidden="true">
          {[0, 1, 2].map(index => (
            <span
              className="generation-dot inline-block size-1.25 rounded-full bg-ink-muted animate-[pulse_1.1s_ease-in-out_infinite]"
              data-testid="generation-dot"
              key={index}
              style={{ animationDelay: `${index * 120}ms` }}
            />
          ))}
        </span>
        <span>{status || 'Gerando resposta…'}</span>
      </div>
    </div>
  )
}
