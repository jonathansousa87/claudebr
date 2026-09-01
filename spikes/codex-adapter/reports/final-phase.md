# Gate final da Fase 0 — Codex adapter

Data: **2026-08-30**. Esta é a entrega do gate pedido em
`docs/PLANO-codex-adapter-chat.md`. O documento não autoriza a Fase 1.

## Itens do gate

1. **Versão:** `codex-cli 0.150.1`; Node `v22.23.2`; npm `12.0.2`. A origem
   resolvida é o release standalone em
   `/home/kadabra/.codex/packages/standalone/releases/0.150.1-x86_64-unknown-linux-musl/bin/codex`.
2. **Autenticação observada:** `account/read` retornou uma conta presente e
   `requiresOpenaiAuth: true`; portanto o binário estava autenticado. O spike
   não determinou o método de login, não leu arquivos de credencial e não
   copiou tokens.
3. **Matriz:** App Server e `codex exec` foram exercitados; SDK e
   `@agentclientprotocol/codex-acp` não estão instalados. A comparação
   completa está em [transport-comparison.md](./transport-comparison.md) e a
   capability detalhada em [capability-matrix.md](./capability-matrix.md).
4. **Transporte recomendado:** Codex App Server sobre stdio JSONL, por ser a
   interface oficial direta com thread, streaming, requests, model/reasoning,
   interrupt e lifecycle.
5. **Capabilities:** `initialize`/`initialized`, `account/read`, `model/list`,
   `thread/start`, `turn/start`, delta de mensagem, completion, usage/rate
   limit notifications e EOF/código 0 foram observados no App Server. O
   `codex exec` one-shot emitiu JSONL e terminou com `OK`/código 0. Cancelamento
   real, approval real e ferramentas ficaram para etapa posterior.
6. **Baseline:** `npm run check` passou: build Vite, suites Node e `234`
   testes Vitest verdes. O fingerprint e a limitação do worktree dirty estão
   em [benchmark.md](./benchmark.md).
7. **Arquivos criados:**
   `README.md`, `client.ts`, `run.ts`, `tsconfig.json`, `client.test.ts`,
   `run.test.ts`, os relatórios e os logs JSONL em `protocol-log/`.
   O schema pode ser regenerado pelo comando documentado no README e fica
   ignorado por ser saída gerada do release local.
8. **Riscos:** App Server experimental; versão de protocolo não apareceu como
   campo explícito no `initialize`; `gpt-5.6-luna` anuncia default `medium`,
   então economia exige encaminhar `effort: "low"`; a policy de aprovação do
   `codex exec` não foi exposta no help; SDK/ACP, interrupt real, permissões,
   filesystem, terminal e continuidade após restart ainda não foram provados.
9. **Decisão:** **GO com limitações para iniciar uma Fase 1 isolada, somente
   após aprovação humana**. A decisão não habilita produção, ferramentas,
   implementação, revisão, registry, UI ou novos modelos.

## Provas reais e cota

Foram feitas somente duas chamadas reais mínimas de modelo no gate: uma pelo
App Server e uma pelo `codex exec`. Ambas usaram exclusivamente
`gpt-5.6-luna`; a chamada App Server enviou `effort: "low"`. A tentativa
inválida com `-a` foi recusada pelo CLI antes do modelo e não conta como turno.
Não foram usados Sol, Terra ou qualquer outro modelo em teste.

As provas reais foram executadas com modo read-only. No App Server, a policy
foi `approvalPolicy: "never"`; no `codex exec`, o help não oferece uma policy
equivalente, então o spike não usa `--approve-for-me` nem o bypass perigoso.
O cliente offline sempre recusa requests de aprovação.

## Evidências

- descoberta sem modelo: [app-server-discovery-20260830.jsonl](../protocol-log/app-server-discovery-20260830.jsonl)
- E2E App Server Luna: [app-server-live-luna-20260830.jsonl](../protocol-log/app-server-live-luna-20260830.jsonl)
- E2E `codex exec` Luna: [exec-live-luna-20260830.jsonl](../protocol-log/exec-live-luna-20260830.jsonl)
- fontes oficiais e decisão: [transport-comparison.md](./transport-comparison.md)

## Próximo passo

**PARA para aprovação humana.** Se aprovado, a Fase 1 deverá usar somente o
transporte App Server recomendado, manter `gpt-5.6-luna`/`low` nos testes e
provar segundo turno, cancelamento, shutdown, continuidade e integração Chat
antes de qualquer mudança adicional de produção.
