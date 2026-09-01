# Tarefas: Fase 3 Claude Code via CLI

Plano: [`plan-claude-code-phase3-cli.md`](./plan-claude-code-phase3-cli.md)

## Tarefa 1 — contrato e executor de ações controladas

- [x] Tipos e schema da proposta `read_file` / `write_file` / `run_command` / `final`.
- [x] Validação de paths e comandos com as funções provider-neutral existentes.
- [x] Executor com decisão manual, política automática segura e política revisor read-only.
- [x] Testes de efeito em disco, hash, traversal, symlink, allowlist e deny.

## Tarefa 2 — saída estruturada e adapter CLI

- [x] Suporte a `--json-schema` no `ClaudeCliTransport`.
- [x] Adapter CLI stateless com histórico explícito, loop bounded e telemetria.
- [x] Testes fake do processo, cancelamento, action/final e usage.
- [x] Probe real autenticado com Sonnet/low.

## Checkpoint A

- [x] Testes focados e build verdes.
- [x] Nenhuma tool, MCP ou persistência Claude habilitada.

## Tarefa 3 — integração nos ports

- [x] Default de produção Claude Code usando CLI.
- [x] Reutilização de `TurnPorts`, `waitForInteraction` e `TurnProofPort`.
- [x] Chat e histórico bounded.
- [x] Regressão Codex/Kiro/Antigravity/Claude primário.

## Checkpoint B

- [x] Testes de servidor verdes.
- [x] Diff revisado antes do E2E real.

## Tarefa 4 — implementador e revisor reais

- [x] Implementador com teste vermelho → ações da plataforma → teste verde.
- [x] Aprovação explícita `allow_once` registrada no bridge do E2E.
- [x] `plan-proof`, hash e diff verificados.
- [x] Revisor real sem escrita e hash final inalterado.

## Tarefa 5 — gate/documentação

- [x] Evidências sanitizadas e relatório de telemetria.
- [x] Fingerprint antes/depois.
- [x] `npm run check` verde.
- [x] Gate Fase 3 registrado.
- [x] Parar para aprovação humana; Fase 4 não iniciada.
