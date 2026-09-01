import { CheckCircle2, ListChecks, MessageCircle } from 'lucide-react'

import { EmptyState } from '@/components/product/EmptyState'

export const FIRST_RUN_NEXT_STEP = 'Comece escrevendo uma solicitação técnica no campo abaixo.'

export function FirstRunWelcome() {
  return (
    <EmptyState
      kind="conversation"
      id="welcome"
      title="Nova conversa"
      description="Debata estratégias, valide com evidências de código e alcance consenso técnico entre Claude e Codex em português."
      className="welcome mx-auto mt-[6vh] max-w-[640px] gap-4 border-0 bg-transparent p-0 max-[820px]:mt-[3vh]"
      headerClassName="max-w-[640px]"
      titleClassName="text-[28px] tracking-[-0.02em]"
      descriptionClassName="max-w-[640px] text-sm leading-[1.6] text-ink-secondary"
    >
      <p className="welcome-next-step mb-3 text-xs text-ink-muted">{FIRST_RUN_NEXT_STEP}</p>
      <div className="welcome-hints grid w-full grid-cols-3 gap-3 text-left max-[820px]:grid-cols-1">
        <div className="hint-item flex items-start gap-2.5">
          <ListChecks className="mt-0.5 size-4 shrink-0 text-ink-muted" data-hint-icon aria-hidden="true" />
          <div className="min-w-0">
            <strong className="mb-0.5 block text-[13px] font-medium">Planejar &amp; Investigar</strong>
            <span className="block text-[11px] leading-[1.45] text-ink-muted">Analisa repositório, grafo de símbolos e impacto antes de tocar arquivos.</span>
          </div>
        </div>
        <div className="hint-item flex items-start gap-2.5">
          <MessageCircle className="mt-0.5 size-4 shrink-0 text-ink-muted" data-hint-icon aria-hidden="true" />
          <div className="min-w-0">
            <strong className="mb-0.5 block text-[13px] font-medium">Debate de Consenso</strong>
            <span className="block text-[11px] leading-[1.45] text-ink-muted">Claude e Codex refinam o plano em rodadas de convergência técnica.</span>
          </div>
        </div>
        <div className="hint-item flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ink-muted" data-hint-icon aria-hidden="true" />
          <div className="min-w-0">
            <strong className="mb-0.5 block text-[13px] font-medium">Implementar &amp; Provar</strong>
            <span className="block text-[11px] leading-[1.45] text-ink-muted">Execução econômica com validação estrita e revisão de diffs.</span>
          </div>
        </div>
      </div>
    </EmptyState>
  )
}
