import { useMemo, useState } from 'react'

export type LedgerEntry = {
  kind: string
  text: string
  createdAt?: number
  superseded?: boolean
}

// A ordem dos grupos é significado: o que não muda vem antes do que mudou.
const CONTEXT_LEDGER_KINDS = [
  { kind: 'invariant', label: 'Invariantes' },
  { kind: 'decision', label: 'Decisões vigentes' },
  { kind: 'frozen', label: 'Partes congeladas' },
  { kind: 'refuted', label: 'Já refutado' },
  { kind: 'next-step', label: 'Próximos passos' },
] as const

/**
 * Painel de contexto curado — portado de `updateContextLedger` em `web/app.js`.
 * Estado vazio nomeado: nunca um painel que some.
 */
export function ContextLedger({ entries }: { entries: LedgerEntry[] | null }) {
  const list = entries ?? []
  if (!list.length) {
    return (
      <div className="context-ledger-container">
        <p className="context-ledger-empty">Nenhum contexto registrado nesta conversa ainda.</p>
      </div>
    )
  }
  const groups = CONTEXT_LEDGER_KINDS.map(({ kind, label }) => {
    const matching = list
      .filter(entry => entry.kind === kind)
      // Ativas primeiro; aposentadas ficam no fim do grupo.
      .sort((a, b) =>
        Boolean(a.superseded) === Boolean(b.superseded) ? 0 : a.superseded ? 1 : -1,
      )
    return { kind, label, matching }
  }).filter(group => group.matching.length > 0)

  return (
    <div className="context-ledger-container">
      <div className="context-ledger-groups">
        {groups.map(({ kind, label, matching }) => {
          const allSuperseded = matching.every(entry => entry.superseded)
          return (
            <details
              key={kind}
              className={`context-ledger-group context-ledger-${kind}`}
              open={!allSuperseded}
            >
              <summary>{`${label} (${matching.length})`}</summary>
              <ul className="context-ledger-items">
                {matching.map((item, index) => (
                  <li
                    key={index}
                    className={`context-ledger-item ${item.superseded ? 'superseded' : 'active'}`}
                  >
                    {item.text}
                  </li>
                ))}
              </ul>
            </details>
          )
        })}
      </div>
    </div>
  )
}

type Command = { name: string; description?: string; argumentHint?: string }

export function CommandsSection({
  commands,
  onPick,
}: {
  commands: Command[]
  onPick: (name: string) => void
}) {
  const [filter, setFilter] = useState('')
  const visible = useMemo(() => {
    const normalized = filter.trim().toLowerCase().replace(/^\//, '')
    return commands.filter(command =>
      `${command.name} ${command.description}`.toLowerCase().includes(normalized),
    )
  }, [commands, filter])

  return (
    <section className="side-section commands-section">
      <div className="section-heading">
        <div className="section-label">Comandos</div>
        <span className="count">{commands.length}</span>
      </div>
      <label className="sr-only" htmlFor="command-search">
        Buscar comando
      </label>
      <div className="search-wrap">
        <input
          className="command-search"
          id="command-search"
          type="search"
          placeholder="Filtrar /comando"
          autoComplete="off"
          value={filter}
          onChange={event => setFilter(event.target.value)}
        />
      </div>
      <div className="command-list">
        {!visible.length ? (
          <p className="empty-note">
            {commands.length ? 'Nenhum comando encontrado.' : 'Envie a primeira mensagem para carregar os comandos.'}
          </p>
        ) : (
          visible.map(command => (
            <button
              key={command.name}
              className="command-button"
              title={command.description || command.argumentHint || command.name}
              onClick={() => onPick(command.name)}
            >
              /{command.name}
            </button>
          ))
        )}
      </div>
    </section>
  )
}
