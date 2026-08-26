import { useMemo, useState } from 'react'

import { DotPattern } from '@/components/ui/dot-pattern'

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
      <div className="context-ledger-container relative flex min-h-[72px] flex-col items-center justify-center gap-1 overflow-hidden rounded-sm border border-line bg-surface-subtle px-2">
        <DotPattern
          className="context-ledger-dot-pattern text-ink-muted/20"
          width={18}
          height={18}
          glow={false}
        />
        <p className="context-ledger-empty relative z-10 m-0 text-center text-[11px] leading-[1.4] text-ink-muted">Nenhum contexto registrado nesta conversa ainda.</p>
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
    <div className="context-ledger-container flex flex-col gap-1 overflow-y-auto">
      <div className="context-ledger-groups flex flex-col gap-1">
        {groups.map(({ kind, label, matching }) => {
          const allSuperseded = matching.every(entry => entry.superseded)
          return (
            <details
              key={kind}
              className={`context-ledger-group context-ledger-${kind} overflow-hidden rounded-sm border border-line bg-surface`}
              open={!allSuperseded}
            >
              <summary className="cursor-pointer select-none bg-white/[0.02] px-2 py-1 text-[10.5px] font-semibold text-ink-secondary hover:text-ink-primary">{`${label} (${matching.length})`}</summary>
              <ul className="context-ledger-items m-0 flex list-disc flex-col gap-0.75 px-2 pb-1.5 pl-5 pt-1">
                {matching.map((item, index) => (
                  <li
                    key={index}
                    className={`context-ledger-item text-[10.5px] leading-[1.35] text-ink-primary ${item.superseded ? 'superseded line-through text-ink-muted opacity-65' : 'active'}`}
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
    <section className="side-section commands-section mt-auto flex min-h-0 flex-1 flex-col border-t border-line pt-2.5">
      <div className="section-heading mb-2 flex items-center justify-between gap-2 px-0.5">
        <div className="section-label text-[10px] font-bold uppercase tracking-[0.08em] text-ink-muted">Comandos</div>
        <span className="count min-w-[18px] rounded-xs bg-surface px-1.25 py-px text-center font-mono text-[10px] text-ink-secondary">{commands.length}</span>
      </div>
      <label className="sr-only" htmlFor="command-search">
        Buscar comando
      </label>
      <div className="search-wrap mb-1.5">
        <input
          className="command-search w-full rounded-sm border border-line bg-surface px-2 py-1.5 text-[11.5px] text-ink-primary outline-none focus-visible:border-action"
          id="command-search"
          type="search"
          placeholder="Filtrar /comando"
          autoComplete="off"
          value={filter}
          onChange={event => setFilter(event.target.value)}
        />
      </div>
      <div className="command-list flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        {!visible.length ? (
          <p className="empty-note px-2 py-1.5 text-xs text-ink-muted">
            {commands.length ? 'Nenhum comando encontrado.' : 'Envie a primeira mensagem para carregar os comandos.'}
          </p>
        ) : (
          visible.map(command => (
            <button
              key={command.name}
              className="command-button block w-full overflow-hidden text-ellipsis whitespace-nowrap rounded-xs border-0 bg-transparent px-2 py-1.25 text-left font-mono text-[11px] text-ink-secondary hover:bg-surface-elevated hover:text-ink-primary"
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
