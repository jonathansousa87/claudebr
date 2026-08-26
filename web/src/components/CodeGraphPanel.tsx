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
  if (!files?.length) return <p className="graph-empty text-[11px] text-ink-muted">{emptyText}</p>
  return (
    <ul className="graph-file-list m-0 grid list-none gap-1 p-0">
      {files.slice(0, 10).map(file => (
        <li key={file}>
          <code className="block overflow-hidden text-ellipsis whitespace-nowrap text-left font-mono text-[10.5px] text-ink-secondary" title={file}>{file}</code>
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
      className={`code-graph-panel col-start-2 row-span-2 row-start-1 grid min-w-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-surface-subtle transition-[opacity,visibility,border-color] duration-150 max-[820px]:absolute max-[820px]:inset-0 max-[820px]:z-[16] max-[820px]:ml-auto max-[820px]:w-[min(380px,94vw)] max-[820px]:translate-x-[105%] max-[820px]:transition-transform ${open ? 'visible border-l border-line opacity-100 max-[820px]:translate-x-0' : 'invisible border-l border-transparent opacity-0'}`}
      id="code-graph-panel"
      aria-label="Mapa do código"
      aria-hidden={!open}
      data-open={open}
    >
      <header className="graph-panel-heading flex items-center justify-between border-b border-line px-4 py-3">
        <div>
          <h2 className="m-0 text-sm font-semibold">Mapa do código</h2>
          <p className="m-0 mt-0.5 text-[11px] text-ink-muted">Impacto das alterações atuais</p>
        </div>
        <button className="graph-close grid size-[26px] place-items-center rounded-xs border border-line bg-transparent text-ink-muted hover:border-line-strong hover:text-ink-primary" id="code-graph-close" type="button" aria-label="Fechar mapa do código" onClick={onClose}>
          <svg className="size-[13px] stroke-current" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="m5 5 10 10M15 5 5 15"></path>
          </svg>
        </button>
      </header>
      <div className="graph-panel-body min-w-80 overflow-y-auto px-4 py-3.5" id="code-graph-content">
        {!snapshot || !graph ? (
          snapshot && snapshot.state !== 'missing' ? (
            <div className="graph-state-message failure grid gap-1.5 text-xs text-ink-secondary">
              <strong>Não foi possível ler o mapa</strong>
              <p>{snapshot.error || 'O chat continua disponível. Tente consultar novamente.'}</p>
              <button className="w-fit rounded-xs border border-line bg-surface px-2 py-1 text-[10.5px] font-semibold text-ink-primary" type="button" onClick={() => refresh(true)}>
                Consultar novamente
              </button>
            </div>
          ) : snapshot ? (
            <div className="graph-state-message missing grid gap-1.5 text-xs text-ink-secondary">
              <strong>Mapa ainda não disponível</strong>
              <p>{snapshot.error || 'O chat continua disponível. Tente consultar novamente.'}</p>
              <code>code-review-graph build</code>
              <button className="w-fit rounded-xs border border-line bg-surface px-2 py-1 text-[10.5px] font-semibold text-ink-primary" type="button" onClick={() => refresh(true)}>
                Consultar novamente
              </button>
            </div>
          ) : (
            <div className="graph-skeleton grid gap-2.5 pt-1.5" aria-label="Carregando mapa do código">
              <span className="h-9 rounded-xs bg-[linear-gradient(90deg,rgba(255,255,255,0.03),rgba(255,255,255,0.08),rgba(255,255,255,0.03))] bg-[length:200%_100%] animate-[graph-shimmer_1.25s_ease_infinite]"></span>
              <span className="h-[72px] rounded-xs bg-[linear-gradient(90deg,rgba(255,255,255,0.03),rgba(255,255,255,0.08),rgba(255,255,255,0.03))] bg-[length:200%_100%] animate-[graph-shimmer_1.25s_ease_infinite]"></span>
              <span className="h-[110px] rounded-xs bg-[linear-gradient(90deg,rgba(255,255,255,0.03),rgba(255,255,255,0.08),rgba(255,255,255,0.03))] bg-[length:200%_100%] animate-[graph-shimmer_1.25s_ease_infinite]"></span>
              <span className="h-9 rounded-xs bg-[linear-gradient(90deg,rgba(255,255,255,0.03),rgba(255,255,255,0.08),rgba(255,255,255,0.03))] bg-[length:200%_100%] animate-[graph-shimmer_1.25s_ease_infinite]"></span>
            </div>
          )
        ) : (
          <>
            <div className={`graph-index-state grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 pb-2.5 ${snapshot.state}`}>
              <span className={`graph-state-dot size-1.75 rounded-full ${snapshot.state === 'stale' ? 'bg-warning' : 'bg-consensus'}`} aria-hidden="true"></span>
              <div>
                <strong className="text-[11.5px]">{snapshot.state === 'stale' ? 'Desatualizado' : 'Sincronizado'}</strong>
                <small className="block text-[10.5px] text-ink-muted">{formatGraphDate(graph.lastUpdated)}</small>
              </div>
              {updating ? (
                <button className="rounded-xs border border-line bg-surface px-2 py-1 text-[10.5px] font-semibold text-ink-primary" type="button" onClick={() => cancel()}>
                  {cancelling ? 'Cancelando…' : 'Cancelar'}
                </button>
              ) : (
                <button className="rounded-xs border border-line bg-surface px-2 py-1 text-[10.5px] font-semibold text-ink-primary disabled:opacity-50" type="button" disabled={busy()} onClick={() => update()}>
                  Atualizar grafo
                </button>
              )}
            </div>
            {snapshot.state === 'stale' && (
              <p className="graph-stale-note -mt-1 mb-2.5 rounded-sm border border-warning-soft px-2 py-1.5 text-[11.5px] leading-[1.4] text-warning">
                O índice está atrás das alterações atuais. Atualize o grafo antes de usar o raio de impacto.
              </p>
            )}
            <dl className="graph-metrics m-0 grid grid-cols-2 border-y border-line">
              <div className="border-b border-line py-2 pr-2.5">
                <dt className="text-[10px] font-bold uppercase text-ink-muted">Nós</dt>
                <dd className="m-0 mt-0.5 font-mono text-xs font-semibold">{graph.nodes.toLocaleString('pt-BR')}</dd>
              </div>
              <div className="border-b border-l border-line py-2 pl-2.5">
                <dt className="text-[10px] font-bold uppercase text-ink-muted">Arestas</dt>
                <dd className="m-0 mt-0.5 font-mono text-xs font-semibold">{graph.edges.toLocaleString('pt-BR')}</dd>
              </div>
              <div className="py-2 pr-2.5">
                <dt className="text-[10px] font-bold uppercase text-ink-muted">Arquivos</dt>
                <dd className="m-0 mt-0.5 font-mono text-xs font-semibold">{graph.files.toLocaleString('pt-BR')}</dd>
              </div>
              <div className="border-l border-line py-2 pl-2.5">
                <dt className="text-[10px] font-bold uppercase text-ink-muted">Risco</dt>
                <dd className={`m-0 mt-0.5 font-mono text-xs font-semibold ${graphRisk(analysis?.riskScore).tone === 'high' ? 'text-[#fca5a5]' : graphRisk(analysis?.riskScore).tone === 'medium' ? 'text-[#fcd34d]' : 'text-[#6ee7b7]'}`}>
                  {graphRisk(analysis?.riskScore).label} · {(analysis?.riskScore ?? 0).toFixed(2)}
                </dd>
              </div>
            </dl>
            <div className="graph-build-line flex justify-between py-1.5 text-[10.5px] text-ink-muted">
              <span>{graph.builtOnBranch || 'branch desconhecida'}</span>
              <code className="font-mono text-[10.5px]" title={graph.builtAtCommit}>{graph.builtAtCommit?.slice(0, 9) || '—'}</code>
            </div>
            <section className="graph-section graph-agent-section border-t border-line py-3">
              <h3 className="m-0 text-[11.5px] font-semibold">Atividade dos agentes</h3>
              <div className="graph-agent-row claude grid grid-cols-[50px_minmax(0,1fr)] gap-2 pt-1.5 text-[10.5px]">
                <strong className="text-claude">Claude</strong>
                <span className="text-ink-secondary">{agentActivity.claude}</span>
              </div>
              <div className="graph-agent-row codex grid grid-cols-[50px_minmax(0,1fr)] gap-2 pt-1.5 text-[10.5px]">
                <strong className="text-codex">Codex</strong>
                <span className="text-ink-secondary">{agentActivity.codex}</span>
              </div>
            </section>
            {snapshot.analysisError && (
              <div className="graph-inline-warning rounded-sm border border-warning/30 bg-warning-soft p-2 text-xs text-warning">
                <strong>Índice disponível; análise parcial.</strong>
                <span>{snapshot.analysisError}</span>
              </div>
            )}
            {analysis && (
              <>
                <section className="graph-section border-t border-line py-3">
                  <div className="graph-section-heading mb-1.5 flex justify-between">
                    <h3 className="m-0 text-[11.5px] font-semibold">Alterações atuais</h3>
                    <span className="text-[10.5px] text-ink-muted">{analysis.changedSymbols} símbolos</span>
                  </div>
                  <FileList files={analysis.changedFiles} emptyText="Nenhum arquivo alterado detectado." />
                </section>
                <section className="graph-section border-t border-line py-3">
                  <div className="graph-section-heading mb-1.5 flex justify-between">
                    <h3 className="m-0 text-[11.5px] font-semibold">Raio de impacto</h3>
                    <span className="text-[10.5px] text-ink-muted">
                      {analysis.totalImpacted} nós · 2 saltos{analysis.impactTruncated ? '+' : ''}
                    </span>
                  </div>
                  <FileList files={analysis.impactedFiles} emptyText="Nenhum arquivo adicional afetado." />
                </section>
                <section className="graph-section border-t border-line py-3">
                  <div className="graph-section-heading mb-1.5 flex justify-between">
                    <h3 className="m-0 text-[11.5px] font-semibold">Prioridades de revisão</h3>
                    <span className="text-[10.5px] text-ink-muted">{analysis.reviewPriorities?.length ?? 0}</span>
                  </div>
                  {analysis.reviewPriorities?.length ? (
                    <ol className="graph-priority-list m-0 grid list-none gap-1 p-0">
                      {analysis.reviewPriorities.map(item => (
                        <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-t border-line py-1.5" key={`${item.file}:${item.line}`}>
                          <div>
                            <strong className="text-[11px]">{item.name}</strong>
                            <code className="block font-mono text-[10px] text-ink-muted" title={item.file}>
                              {item.file}:{item.line}
                            </code>
                          </div>
                          <span className={graphRisk(item.riskScore).tone === 'high' ? 'text-[#fca5a5]' : graphRisk(item.riskScore).tone === 'medium' ? 'text-[#fcd34d]' : 'text-[#6ee7b7]'}>{item.riskScore.toFixed(2)}</span>
                        </li>
                      ))}
                    </ol>
                  ) : (
              <p className="graph-empty text-[11px] text-ink-muted">Nenhuma prioridade calculada.</p>
                  )}
                </section>
                <section className="graph-section border-t border-line py-3">
                  <div className="graph-section-heading mb-1.5 flex justify-between">
                    <h3 className="m-0 text-[11.5px] font-semibold">Testes relacionados</h3>
                    <span className="text-[10.5px] text-ink-muted">{analysis.relatedTests?.length ?? 0}</span>
                  </div>
                  <FileList files={analysis.relatedTests} emptyText="O grafo não relacionou testes às mudanças." />
                </section>
                <section className="graph-section border-t border-line py-3">
                  <div className="graph-section-heading mb-1.5 flex justify-between">
                    <h3 className="m-0 text-[11.5px] font-semibold">Lacunas de teste</h3>
                    <span className="text-[10.5px] text-ink-muted">{analysis.testGaps?.length ?? 0}</span>
                  </div>
                  {analysis.testGaps?.length ? (
                    <ul className="graph-gap-list m-0 grid list-none gap-1 p-0">
                      {analysis.testGaps.map(gap => (
                        <li className="flex flex-col gap-0.5" key={`${gap.file}:${gap.line}`}>
                          <strong className="text-[11px]">{gap.name}</strong>
                          <code className="font-mono text-[10px] text-ink-muted">
                            {gap.file}:{gap.line}
                          </code>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="graph-empty success text-[11px] text-consensus">Nenhuma lacuna indicada.</p>
                  )}
                </section>
                {analysis.contextSavings && (
                  <p className="graph-savings border-t border-line py-3 text-xs text-ink-secondary">
                    Contexto poupado pelo grafo: <strong>{analysis.contextSavings.savedPercent}%</strong> ·{' '}
                    {analysis.contextSavings.savedTokens.toLocaleString('pt-BR')} tokens estimados
                  </p>
                )}
              </>
            )}
            <pre className={`graph-update-log max-h-60 overflow-auto whitespace-pre-wrap text-xs${updating ? '' : ' hidden'}`} aria-live="off">
              {log}
            </pre>
          </>
        )}
      </div>
    </aside>
  )
}
