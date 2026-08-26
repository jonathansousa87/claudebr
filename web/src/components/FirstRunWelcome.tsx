export const FIRST_RUN_NEXT_STEP = 'Comece escrevendo uma solicitação técnica no campo abaixo.'

export function FirstRunWelcome() {
  return (
    <div className="welcome" id="welcome">
      <div className="welcome-badge">MULTI-AGENT WORKSPACE</div>
      <h2>Engenharia Colaborativa com Agentes</h2>
      <p>
        Debata estratégias, valide com evidências de código e alcance consenso técnico entre Claude e Codex em
        português.
      </p>
      <p className="welcome-next-step">{FIRST_RUN_NEXT_STEP}</p>
      <div className="welcome-hints">
        <div className="hint-card">
          <span className="hint-num">01</span>
          <strong>Planejar &amp; Investigar</strong>
          <span>Analisa repositório, grafo de símbolos e impacto antes de tocar arquivos.</span>
        </div>
        <div className="hint-card">
          <span className="hint-num">02</span>
          <strong>Debate de Consenso</strong>
          <span>Claude e Codex refinam o plano em rodadas de convergência técnica.</span>
        </div>
        <div className="hint-card">
          <span className="hint-num">03</span>
          <strong>Implementar &amp; Provar</strong>
          <span>Execução econômica com validação estrita e revisão de diffs.</span>
        </div>
      </div>
    </div>
  )
}
