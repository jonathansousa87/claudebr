# Lista de afazeres: Identidade Visual Consenso 2026

Plano: [`tasks/plan-visual-identity.md`](plan-visual-identity.md)  
Spec: [`SPEC-visual-identity.md`](../SPEC-visual-identity.md)

## Fase 1 — Contrato visual
- [x] Tarefa 1: consolidar a fonte de verdade (`SPEC-visual-identity.md`, `PRODUCT.md`, `DESIGN.md`, `tasks/plan-visual-identity.md`, `tasks/todo-visual-identity.md`)

## Fase 2 — Fundação material
- [x] Tarefa 2: migrar paleta, geometria e superfícies (`theme.css`, `app.css`, `DESIGN.md`, `Gallery.test.tsx`)
- [x] Tarefa 3: implementar tipografia local (escalas, tabular-nums, fallbacks)
- [x] Checkpoint A — Fundação (`npm run build:web`, testes da galeria, verificação de contraste)

## Fase 3 — Galeria de estados reais
- [x] Tarefa 4: compor três cenas canônicas com componentes reais de produção (`TopBar`, `LeftSidebar`, `RightPanel`, `Composer`, `FirstRunWelcome`, `ConversationItemRenderer` em `Gallery.tsx`, testes)

## Fase 4 — Instrument shell
- [x] Tarefa 5: redesenhar top bar e session rail (`TopBar.tsx`, `LeftSidebar.tsx`, `App.tsx`, testes)
- [x] Tarefa 6: transformar painel direito em evidence inspector (`RightPanel.tsx`, `ParticipantCard.tsx`, testes)
- [x] Checkpoint B — Shell (testes focados, navegação por teclado e responsividade)

## Fase 5 — Debate stage
- [x] Tarefa 7: implementar timeline operacional (`cards.tsx`, `ParticipantCard.tsx`, `markdown.css`, `theme.css`, testes)
- [x] Tarefa 8: transformar composer em command surface (`Composer.tsx`, `ModeDropdown.tsx`, `ParticipantsPopover.tsx`, testes)
- [x] Checkpoint C — Core workbench (`npm run check`, testes dos componentes)

## Fase 6 — Lattice e motion semântico
- [x] Tarefa 9: implementar mapa de estado visual (`circuit-board.tsx`, `RightPanel.tsx`, `ParticipantCard.tsx`, `DESIGN.md`, testes)
- [x] Tarefa 10: implementar vocabulário de motion (`ConversationItemMotion.tsx`, `App.tsx`, `app.css`, testes)

## Fase 7 — Prova de navegador e rollout
- [x] Tarefa 11: criar gate Playwright com `toHaveScreenshot()` contra as cenas reais (`playwright.config.ts`, `web/e2e/visual-identity.spec.ts`)
- [x] Tarefa 12: performance, acessibilidade e limpeza (`app.css`, `dotmatrix-loader.css`, `dotmatrix-hooks.ts`, `animated-beam.tsx`, testes)
- [ ] Tarefa 13: aprovação explícita das 6 baselines pelo responsável pelo produto (AGUARDANDO APROVAÇÃO HUMANA):
  - `web/e2e/snapshots/visual-identity.spec.ts-snapshots/desktop-idle-chromium-linux.png`
  - `web/e2e/snapshots/visual-identity.spec.ts-snapshots/desktop-active-chromium-linux.png`
  - `web/e2e/snapshots/visual-identity.spec.ts-snapshots/desktop-resolved-chromium-linux.png`
  - `web/e2e/snapshots/visual-identity.spec.ts-snapshots/mobile-idle-chromium-linux.png`
  - `web/e2e/snapshots/visual-identity.spec.ts-snapshots/mobile-active-chromium-linux.png`
  - `web/e2e/snapshots/visual-identity.spec.ts-snapshots/mobile-resolved-chromium-linux.png`
