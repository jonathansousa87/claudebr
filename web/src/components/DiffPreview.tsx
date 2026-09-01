import type { DiffPreviewData } from '@/state/conversation'

const OPERATION_LABELS: Record<string, string> = {
  edit: 'Alteração proposta',
  write: 'Conteúdo do arquivo',
  notebook: 'Alteração no notebook',
}

/** Prévia de diff — portada de `createDiffPreview` em `web/app.js`. */
export function DiffPreview({ diff }: { diff: DiffPreviewData }) {
  return (
    <section className="diff-preview overflow-hidden rounded-sm border border-line bg-canvas">
      <div className="diff-heading flex items-center justify-between gap-3 border-b border-line bg-surface-subtle px-2.5 py-1.5 text-[11px] text-ink-muted">
        <span>{OPERATION_LABELS[diff.operation ?? ''] ?? 'Alteração'}</span>
        <code className="overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[11px] text-ink-primary" title={diff.path}>{diff.path}</code>
      </div>
      <div className="diff-code grid max-h-[380px] grid-cols-[42px_20px_minmax(max-content,1fr)] content-start overflow-auto py-1" aria-live="off">
        {(diff.removed ?? []).map((line, index) => (
          <div className="diff-line removed contents" key={`r${index}`}>
            <span className="diff-number min-h-5 border-r border-line px-1.5 py-0.25 text-right font-mono text-[11.5px] leading-[1.5] text-ink-subtle select-none [background:var(--color-diff-remove-soft)]">{index + 1}</span>
            <span className="diff-marker min-h-5 px-1 py-0.25 text-center font-mono text-[11.5px] font-bold leading-[1.5] text-[var(--color-diff-remove)] select-none [background:var(--color-diff-remove-soft)]">−</span>
            <code className="min-h-5 whitespace-pre px-1 py-0.25 pr-2.5 font-mono text-[11.5px] leading-[1.5] text-[var(--color-diff-remove)] [background:var(--color-diff-remove-soft)]">{line || ' '}</code>
          </div>
        ))}
        {(diff.added ?? []).map((line, index) => (
          <div className="diff-line added contents" key={`a${index}`}>
            <span className="diff-number min-h-5 border-r border-line px-1.5 py-0.25 text-right font-mono text-[11.5px] leading-[1.5] text-ink-subtle select-none [background:var(--color-diff-add-soft)]">{index + 1}</span>
            <span className="diff-marker min-h-5 px-1 py-0.25 text-center font-mono text-[11.5px] font-bold leading-[1.5] text-[var(--color-diff-add)] select-none [background:var(--color-diff-add-soft)]">+</span>
            <code className="min-h-5 whitespace-pre px-1 py-0.25 pr-2.5 font-mono text-[11.5px] leading-[1.5] text-[var(--color-diff-add)] [background:var(--color-diff-add-soft)]">{line || ' '}</code>
          </div>
        ))}
      </div>
      {diff.truncated && <p className="diff-truncated m-0 border-t border-line px-2.5 py-1.5 text-[10.5px] text-ink-muted">Prévia limitada às primeiras 300 linhas.</p>}
    </section>
  )
}
