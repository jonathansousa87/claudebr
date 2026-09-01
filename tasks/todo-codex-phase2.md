# TODO — Codex Adapter, Fase 2

## Descoberta

- [x] Capturar JSONL real do App Server v0.150.1 em fixture isolado.
- [x] Catalogar requests/responses de command, file change, permissions,
      sandbox e rede.
- [x] Sanitizar e anexar evidências ao relatório.

## Implementação

- [x] Estender normalizador comum para o schema atual sem quebrar providers.
- [x] Adicionar sanitização de payload e campos de contexto.
- [x] Implementar `CodexPermissionBridge` deny-by-default.
- [x] Integrar item context, approval response e decisão do Consenso.
- [x] Corrigir defaults de rede para nunca ampliar a política da plataforma.
- [x] Preservar shutdown, recovery e runtimes existentes.

## Testes e provas

- [x] RED/GREEN unit tests de normalização, realpath, containment, traversal,
      symlink, cwd, leitura, escrita, comando e rede.
- [x] RED/GREEN testes de timeout e cancelamento sem deadlock.
- [x] Provas de disco/hash e comando efetivamente não executado.
- [x] E2E real com Luna, IDs/eventos/turnos e processo limpo.
- [x] Regressão Chat/cérebro/participante Codex.
- [x] Regressão Claude/Kiro/Antigravity.
- [x] `npm run check` verde.

## Relatório e gate

- [x] Documentar eventos reais, arquitetura, matriz, E2Es, sandbox, rede,
      recovery, hashes/diffs, limitações e métricas não expostas.
- [x] Declarar `GO`, `GO WITH LIMITATIONS` ou `NO-GO`.
- [x] Parar e solicitar aprovação humana; não iniciar Fase 3.
