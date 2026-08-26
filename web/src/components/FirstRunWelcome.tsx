export const FIRST_RUN_NEXT_STEP = 'Comece escrevendo uma solicitação técnica no campo abaixo.'

export function FirstRunWelcome() {
  return (
    <div className="welcome mx-auto mt-[6vh] max-w-[640px] text-center max-[820px]:mt-[3vh]" id="welcome">
      <div className="welcome-badge mb-3.5 inline-block rounded-xs border border-line-strong bg-surface px-2 py-0.5 text-[10px] font-bold tracking-[0.1em] text-action-hover">MULTI-AGENT WORKSPACE</div>
      <h2 className="mb-2.5 text-2xl font-semibold tracking-[-0.02em] text-ink-primary">Engenharia Colaborativa com Agentes</h2>
      <p className="mx-auto mb-7 text-sm leading-[1.6] text-ink-secondary">
        Debata estratégias, valide com evidências de código e alcance consenso técnico entre Claude e Codex em
        português.
      </p>
      <p className="welcome-next-step -mt-4 mb-7 text-xs font-semibold text-action-hover">{FIRST_RUN_NEXT_STEP}</p>
      <div className="welcome-hints grid grid-cols-3 gap-3 text-left max-[820px]:grid-cols-1">
        <div className="hint-card rounded-sm border border-line bg-surface-subtle p-3.5">
          <span className="hint-num mb-1.5 block font-mono text-[11px] font-bold text-action">01</span>
          <strong className="mb-1 block text-[12.5px] font-semibold">Planejar &amp; Investigar</strong>
          <span className="block text-[11px] leading-[1.45] text-ink-muted">Analisa repositório, grafo de símbolos e impacto antes de tocar arquivos.</span>
        </div>
        <div className="hint-card rounded-sm border border-line bg-surface-subtle p-3.5">
          <span className="hint-num mb-1.5 block font-mono text-[11px] font-bold text-action">02</span>
          <strong className="mb-1 block text-[12.5px] font-semibold">Debate de Consenso</strong>
          <span className="block text-[11px] leading-[1.45] text-ink-muted">Claude e Codex refinam o plano em rodadas de convergência técnica.</span>
        </div>
        <div className="hint-card rounded-sm border border-line bg-surface-subtle p-3.5">
          <span className="hint-num mb-1.5 block font-mono text-[11px] font-bold text-action">03</span>
          <strong className="mb-1 block text-[12.5px] font-semibold">Implementar &amp; Provar</strong>
          <span className="block text-[11px] leading-[1.45] text-ink-muted">Execução econômica com validação estrita e revisão de diffs.</span>
        </div>
      </div>
    </div>
  )
}
