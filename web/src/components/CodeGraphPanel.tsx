import { useCallback, useEffect, useState } from 'react'
import { readNdjson } from '@/lib/api'

/**
 * Painel do mapa do código — portado de `web/code-graph-panel.js`.
 * O estado do índice é legível: pronto, desatualizado, ausente ou falho.
 */

type GraphSnapshot = {
  state: 'ready' | 'stale' | 'missing' | 'error'
  error?: string
  updating?: boolean
  analysisError?: string
  graph?: {
    nodes: number
    edges: number
    files: number
    lastUpdated?: string
    builtOnBranch?: string
    builtAtCommit?: string
  }
  analysis?: {
    riskScore?: number
    changedSymbols?: number
    changedFiles?: string[]
    totalImpacted?: number
    impactedFiles?: string[]
    impactTruncated?: boolean
    reviewPriorities?: Array<{ name: string; file: string; line: number; riskScore: number }>
    relatedTests?: string[]
    testGaps?: Array<{ name: string; file: string; line: number }>
    contextSavings?: { savedPercent: number; savedTokens: number }
  } | null
}

function formatGraphDate(value?: string) {
  if (!value) return 'Data não informada'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(date)
}

function graphRisk(score = 0) {
  if (score >= 0.75) return { label: 'Alto', tone: 'high' }
  if (score >= 0.45) return { label: 'Médio', tone: 'medium' }
  return { label: 'Baixo', tone: 'low' }
}

function FileList({ files, emptyText }: { files?: string[]; emptyText: string }) {
  if (!files?.length) return <p className="graph-empty">{emptyText}</p>
  return (
    <ul className="graph-file-list">
      {files.slice(0, 10).map(file => (
        <li key={file}>
          <code title={file}>{file}</code>
        </li>
      ))}
    </ul>
  )
}

export function CodeGraphPanel({
  open,
  busy,
  agentActivity,
  onClose,
  onError,
}: {
  open: boolean
  busy: () => boolean
  agentActivity: { claude: string; codex: string }
  onClose: () => void
  onError: (message: string) => void
}) {
  const [snapshot, setSnapshot] = useState<GraphSnapshot | undefined>()
  const [loaded, setLoaded] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [log, setLog] = useState('')
  const [cancelling, setCancelling] = useState(false)

  const refresh = useCallback(
    async (force = false) => {
      if (loaded && !force) return snapshot
      try {
        const response = await fetch('/api/code-graph')
        const body = (await response.json()) as GraphSnapshot & { error?: string }
        if (!response.ok) throw new Error(body.error || 'Não foi possível consultar o mapa do código.')
        setSnapshot(body)
        setUpdating(body.updating === true)
      } catch (error) {
        setSnapshot({ state: 'error', error: error instanceof Error ? error.message : String(error) })
      }
      setLoaded(true)
      return snapshot
    },
    [loaded, snapshot],
  )

  async function update() {
    if (busy() || updating) return
    setUpdating(true)
    setLog('')
    try {
      const response = await fetch('/api/code-graph/update', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmation: 'update-code-graph' }),
      })
      if (!response.ok) {
        const body = await response.json()
        throw new Error(body.error || 'Não foi possível atualizar o grafo.')
      }
      await readNdjson(response, (event: any) => {
        if (event.type === 'output') {
          setLog(current => current + event.text)
        } else if (event.type === 'completed') {
          setSnapshot(event.snapshot)
          setLoaded(true)
        } else if (event.type === 'failed' || event.type === 'cancelled') {
          throw new Error(event.message || 'Atualização do grafo interrompida.')
        }
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setLog(current => `${current}\n${message}`)
      setSnapshot(current =>
        current ? { ...current, analysisError: message } : { state: 'error', error: message },
      )
    } finally {
      setUpdating(false)
    }
  }

  async function cancel() {
    setCancelling(true)
    try {
      await fetch('/api/code-graph/cancel', { method: 'POST' })
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error))
    } finally {
      setCancelling(false)
    }
  }

  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  const graph = snapshot?.graph
  const analysis = snapshot?.analysis

  return (
    <aside
      className="code-graph-panel"
      id="code-graph-panel"
      aria-label="Mapa do código"
      aria-hidden={!open}
      data-open={open}
    >
      <header className="graph-panel-heading">
        <div>
          <h2>Mapa do código</h2>
          <p>Impacto das alterações atuais</p>
        </div>
        <button className="graph-close" id="code-graph-close" type="button" aria-label="Fechar mapa do código" onClick={onClose}>
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="m5 5 10 10M15 5 5 15"></path>
          </svg>
        </button>
      </header>
      <div className="graph-panel-body" id="code-graph-content">
        {!snapshot || !graph ? (
          snapshot && snapshot.state !== 'missing' ? (
            <div className="graph-state-message failure">
              <strong>Não foi possível ler o mapa</strong>
              <p>{snapshot.error || 'O chat continua disponível. Tente consultar novamente.'}</p>
              <button type="button" onClick={() => refresh(true)}>
                Consultar novamente
              </button>
            </div>
          ) : snapshot ? (
            <div className="graph-state-message missing">
              <strong>Mapa ainda não disponível</strong>
              <p>{snapshot.error || 'O chat continua disponível. Tente consultar novamente.'}</p>
              <code>code-review-graph build</code>
              <button type="button" onClick={() => refresh(true)}>
                Consultar novamente
              </button>
            </div>
          ) : (
            <div className="graph-skeleton" aria-label="Carregando mapa do código">
              <span></span>
              <span></span>
              <span></span>
              <span></span>
            </div>
          )
        ) : (
          <>
            <div className={`graph-index-state ${snapshot.state}`}>
              <span className="graph-state-dot" aria-hidden="true"></span>
              <div>
                <strong>{snapshot.state === 'stale' ? 'Desatualizado' : 'Sincronizado'}</strong>
                <small>{formatGraphDate(graph.lastUpdated)}</small>
              </div>
              {updating ? (
                <button type="button" onClick={() => cancel()}>
                  {cancelling ? 'Cancelando…' : 'Cancelar'}
                </button>
              ) : (
                <button type="button" disabled={busy()} onClick={() => update()}>
                  Atualizar grafo
                </button>
              )}
            </div>
            {snapshot.state === 'stale' && (
              <p className="graph-stale-note">
                O índice está atrás das alterações atuais. Atualize o grafo antes de usar o raio de impacto.
              </p>
            )}
            <dl className="graph-metrics">
              <div>
                <dt>Nós</dt>
                <dd>{graph.nodes.toLocaleString('pt-BR')}</dd>
              </div>
              <div>
                <dt>Arestas</dt>
                <dd>{graph.edges.toLocaleString('pt-BR')}</dd>
              </div>
              <div>
                <dt>Arquivos</dt>
                <dd>{graph.files.toLocaleString('pt-BR')}</dd>
              </div>
              <div>
                <dt>Risco</dt>
                <dd className={`risk-${graphRisk(analysis?.riskScore).tone}`}>
                  {graphRisk(analysis?.riskScore).label} · {(analysis?.riskScore ?? 0).toFixed(2)}
                </dd>
              </div>
            </dl>
            <div className="graph-build-line">
              <span>{graph.builtOnBranch || 'branch desconhecida'}</span>
              <code title={graph.builtAtCommit}>{graph.builtAtCommit?.slice(0, 9) || '—'}</code>
            </div>
            <section className="graph-section graph-agent-section">
              <h3>Atividade dos agentes</h3>
              <div className="graph-agent-row claude">
                <strong>Claude</strong>
                <span>{agentActivity.claude}</span>
              </div>
              <div className="graph-agent-row codex">
                <strong>Codex</strong>
                <span>{agentActivity.codex}</span>
              </div>
            </section>
            {snapshot.analysisError && (
              <div className="graph-inline-warning">
                <strong>Índice disponível; análise parcial.</strong>
                <span>{snapshot.analysisError}</span>
              </div>
            )}
            {analysis && (
              <>
                <section className="graph-section">
                  <div className="graph-section-heading">
                    <h3>Alterações atuais</h3>
                    <span>{analysis.changedSymbols} símbolos</span>
                  </div>
                  <FileList files={analysis.changedFiles} emptyText="Nenhum arquivo alterado detectado." />
                </section>
                <section className="graph-section">
                  <div className="graph-section-heading">
                    <h3>Raio de impacto</h3>
                    <span>
                      {analysis.totalImpacted} nós · 2 saltos{analysis.impactTruncated ? '+' : ''}
                    </span>
                  </div>
                  <FileList files={analysis.impactedFiles} emptyText="Nenhum arquivo adicional afetado." />
                </section>
                <section className="graph-section">
                  <div className="graph-section-heading">
                    <h3>Prioridades de revisão</h3>
                    <span>{analysis.reviewPriorities?.length ?? 0}</span>
                  </div>
                  {analysis.reviewPriorities?.length ? (
                    <ol className="graph-priority-list">
                      {analysis.reviewPriorities.map(item => (
                        <li key={`${item.file}:${item.line}`}>
                          <div>
                            <strong>{item.name}</strong>
                            <code title={item.file}>
                              {item.file}:{item.line}
                            </code>
                          </div>
                          <span className={`risk-${graphRisk(item.riskScore).tone}`}>{item.riskScore.toFixed(2)}</span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="graph-empty">Nenhuma prioridade calculada.</p>
                  )}
                </section>
                <section className="graph-section">
                  <div className="graph-section-heading">
                    <h3>Testes relacionados</h3>
                    <span>{analysis.relatedTests?.length ?? 0}</span>
                  </div>
                  <FileList files={analysis.relatedTests} emptyText="O grafo não relacionou testes às mudanças." />
                </section>
                <section className="graph-section">
                  <div className="graph-section-heading">
                    <h3>Lacunas de teste</h3>
                    <span>{analysis.testGaps?.length ?? 0}</span>
                  </div>
                  {analysis.testGaps?.length ? (
                    <ul className="graph-gap-list">
                      {analysis.testGaps.map(gap => (
                        <li key={`${gap.file}:${gap.line}`}>
                          <strong>{gap.name}</strong>
                          <code>
                            {gap.file}:{gap.line}
                          </code>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="graph-empty success">Nenhuma lacuna indicada.</p>
                  )}
                </section>
                {analysis.contextSavings && (
                  <p className="graph-savings">
                    Contexto poupado pelo grafo: <strong>{analysis.contextSavings.savedPercent}%</strong> ·{' '}
                    {analysis.contextSavings.savedTokens.toLocaleString('pt-BR')} tokens estimados
                  </p>
                )}
              </>
            )}
            <pre className={`graph-update-log${updating ? '' : ' hidden'}`} aria-live="off">
              {log}
            </pre>
          </>
        )}
      </div>
    </aside>
  )
}
