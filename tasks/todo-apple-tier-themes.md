# Checklist: sistema Apple-tier de temas

Plano: [`tasks/plan-apple-tier-themes.md`](plan-apple-tier-themes.md)

## Backend

- [x] `src/user-preferences.ts` com store de memória e SQLite.
- [x] Testes de persistência, validação e fallback.
- [x] `GET`/`PUT /api/preferences` com store injetável.
- [x] Prova textual antes/depois do handler.

## Frontend

- [x] Boot inline + fallback em `main.tsx`.
- [x] `useTheme` autoritativo, otimista e resiliente.
- [x] Tokens `obsidian`/`apple`/`light` e `color-scheme` dinâmico.
- [x] Auditoria de hardcodes e highlight.js escopado.
- [x] Seletor acessível no rodapé do inspector.

## Evidência

- [x] Capturas antes/depois para desktop idle/active e mobile idle nos três temas.
- [x] Baselines Playwright do tema `obsidian` regeneradas.
- [x] `npm run check` verde.
- [x] Revisão concluída; sem commit/merge.
