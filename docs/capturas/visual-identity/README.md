# Evidência visual — Liquid Instrument · Consensus Lattice

As imagens em `before/` são as capturas canônicas existentes antes da implementação dos componentes de produção. As imagens em `after/` foram geradas pela cena real de `/galeria`, com `toHaveScreenshot`, nos viewports normativos do plano: desktop e mobile.

## Seis baselines canônicas

| Estado | Antes — desktop | Depois — desktop | Antes — mobile | Depois — mobile |
| --- | --- | --- | --- | --- |
| `idle` | [before/desktop-idle.png](before/desktop-idle.png) | [after/desktop-idle.png](after/desktop-idle.png) | [before/mobile-idle.png](before/mobile-idle.png) | [after/mobile-idle.png](after/mobile-idle.png) |
| `active` | [before/desktop-active.png](before/desktop-active.png) | [after/desktop-active.png](after/desktop-active.png) | [before/mobile-active.png](before/mobile-active.png) | [after/mobile-active.png](after/mobile-active.png) |
| `resolved` | [before/desktop-resolved.png](before/desktop-resolved.png) | [after/desktop-resolved.png](after/desktop-resolved.png) | [before/mobile-resolved.png](before/mobile-resolved.png) | [after/mobile-resolved.png](after/mobile-resolved.png) |

As cenas mostram a árvore de produção completa: `TopBar`, `LeftSidebar`, `RightPanel`, `ParticipantCard`, `CircuitBoard`, `ConversationItemRenderer`, `RoundSeparator` e `Composer`. O painel direito fica fechado por padrão em mobile para preservar a conversa como coluna única; a abertura real por ação do TopBar está registrada em [after/mobile-inspector-active.png](after/mobile-inspector-active.png).

## Mapa de prova por tarefa

| Tarefa | Evidência desktop | Evidência mobile |
| --- | --- | --- |
| 3 — tipografia local | `after/desktop-active.png` e `after/desktop-resolved.png` | `after/mobile-active.png` e `after/mobile-resolved.png` |
| 5 — TopBar e session rail | `after/desktop-idle.png` e `after/desktop-active.png` | `after/mobile-idle.png` e `after/mobile-active.png` |
| 6 — Evidence Inspector | `after/desktop-active.png` e `after/desktop-resolved.png` | `after/mobile-inspector-active.png` |
| 7 — timeline | `after/desktop-active.png` e `after/desktop-resolved.png` | `after/mobile-active.png` e `after/mobile-resolved.png` |
| 9 — lattice | `after/desktop-active.png` e `after/desktop-resolved.png` | `after/mobile-inspector-active.png` |
| 10 — motion semântico | `after/desktop-active.png` e `after/desktop-resolved.png` | `after/mobile-active.png` e `after/mobile-resolved.png` |

Fontes locais verificadas: [Geist-Variable.woff2](../../../web/src/assets/fonts/Geist-Variable.woff2), [GeistMono-Variable.woff2](../../../web/src/assets/fonts/GeistMono-Variable.woff2) e [OFL.txt](../../../web/src/assets/fonts/OFL.txt). As seis baselines continuam aguardando aprovação humana; não houve merge.
