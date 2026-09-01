# Plano de implementação: Identidade Visual Consenso 2026 (Liquid Instrument · Consensus Lattice)

Spec: [`SPEC-visual-identity.md`](../SPEC-visual-identity.md)  
Módulo: `visual-identity`  
Plano base: [`docs/PLANO-VISUAL.md`](../docs/PLANO-VISUAL.md)

## Visão geral

Implementar a nova identidade visual **Liquid Instrument · Consensus Lattice** no frontend da aplicação Consenso, mantendo integridade com contratos existentes, reducers, SSE, permissões manuais e sem tradução de código/comandos.

## Grafo de dependências

```text
Fase 1: visual-contract
           │
Fase 2: material-foundation (tokens OKLCH, superfícies, tipografia)
           │
Fase 3: state-gallery (cenas idle, active, resolved)
           │
   ┌───────┴───────┐
Fase 4: shell     Fase 5: debate-stage
(TopBar, Sidebar, (Cards, RoundSeparator,
 RightPanel)       Composer)
   └───────┬───────┘
           │
Fase 6: consensus-lattice & motion semântico
           │
Fase 7: quality-rollout (Playwright Chromium, screenshots, check)
```

## Fases e Tarefas

- **Fase 1 — Contrato visual** (Tarefa 1)
- **Fase 2 — Fundação material** (Tarefas 2 e 3)
- **Fase 3 — Galeria de estados reais** (Tarefa 4)
- **Fase 4 — Instrument shell** (Tarefas 5 e 6)
- **Fase 5 — Debate stage** (Tarefas 7 e 8)
- **Fase 6 — Lattice e motion semântico** (Tarefas 9 e 10)
- **Fase 7 — Prova de navegador e rollout** (Tarefas 11, 12 e 13)
