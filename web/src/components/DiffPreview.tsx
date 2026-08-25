import type { DiffPreviewData } from '@/state/conversation'

const OPERATION_LABELS: Record<string, string> = {
  edit: 'Alteração proposta',
  write: 'Conteúdo do arquivo',
  notebook: 'Alteração no notebook',
}

/** Prévia de diff — portada de `createDiffPreview` em `web/app.js`. */
export function DiffPreview({ diff }: { diff: DiffPreviewData }) {
  return (
    <section className="diff-preview">
      <div className="diff-heading">
        <span>{OPERATION_LABELS[diff.operation ?? ''] ?? 'Alteração'}</span>
        <code title={diff.path}>{diff.path}</code>
      </div>
      <div className="diff-code" aria-live="off">
        {(diff.removed ?? []).map((line, index) => (
          <div className="diff-line removed" key={`r${index}`}>
            <span className="diff-number">{index + 1}</span>
            <span className="diff-marker">−</span>
            <code>{line || ' '}</code>
          </div>
        ))}
        {(diff.added ?? []).map((line, index) => (
          <div className="diff-line added" key={`a${index}`}>
            <span className="diff-number">{index + 1}</span>
            <span className="diff-marker">+</span>
            <code>{line || ' '}</code>
          </div>
        ))}
      </div>
      {diff.truncated && <p className="diff-truncated">Prévia limitada às primeiras 300 linhas.</p>}
    </section>
  )
}
