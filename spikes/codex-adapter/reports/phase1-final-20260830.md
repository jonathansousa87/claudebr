# Gate Fase 1 — Codex App Server, sessão e Chat

Data: **2026-08-30**. Escopo encerrado em Fase 1; Fase 1.5 e Fase 2 não
foram iniciadas.

## Decisão

**GO WITH LIMITATIONS**.

O transporte, a sessão, o Chat, o cérebro, o participante, o cancelamento e
o encerramento limpo passaram no E2E real. As limitações conhecidas estão no
fim deste documento.

## Arquitetura final

- `src/codex-adapter.ts` é o adapter fino. Ele expõe os ports já consumidos
  pelo Consenso, mantém o `threadId` da sessão de conveniência, delega
  `model`/`effort` por turno e não cria uma camada ACP.
- `src/codex-app-server.ts` é o cliente oficial de transporte: processo
  `codex app-server`, stdio JSONL delimitado por newline, request ids,
  `thread/start`/`thread/resume`, `turn/start`, eventos incrementais e
  `turn/completed`.
- `item/agentMessage/delta` vira `message_delta` incremental; o
  `item/completed` do `agentMessage` vira uma mensagem autoritativa única.
- `src/turn-orchestrator.ts`, `src/consensus-debate.ts` e o estado web apenas
  encaminham esses deltas para os eventos existentes (`claude_delta`) e
  associam `speakerRuntime: "codex"`; não há fallback silencioso para outro
  runtime.
- A observação de protocolo é uma seam opcional de diagnóstico, usada pelo
  E2E com dados sanitizados. Não captura credenciais nem altera o transporte.

A referência oficial consultada foi o [README do Codex App
Server](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md).

## Evidência E2E real

Artefato completo: [codex-phase1-e2e-20260830.json](./codex-phase1-e2e-20260830.json).
Todos os turnos reais usaram exclusivamente `gpt-5.6-luna` com `effort: "low"`.

### Sessão direta, dois turnos, streaming e recovery

- Thread: `01a0547e-f45c-7692-87cd-329946d093fb`.
- Primeiro turno: `completed`, 4 `message_delta` incrementais e 1 mensagem
  autoritativa.
- Segundo turno: mesma thread, 9 `message_delta` incrementais e o marcador
  contextual `PHASE1_DIRECT_CONTEXT_20260830`.
- Cancelamento: `turn/start` real observado; `turn/interrupt` observado;
  resultado `aborted`; o `threadId` permaneceu identificável.
- Recovery: `thread/resume` na mesma thread, `completed`, marcador
  `RECOVERY_OK` e 3 deltas incrementais.

### Cérebro

- Thread: `01a0547f-248b-7fc1-9467-439a609c458f`.
- O protocolo observou rodadas `[1, 2]`, resultado `impasse` após as 2 rodadas
  configuradas e as fases `started`, `codex` e `impasse`.
- Foram observados 4 `turn/start`/`turn/completed` reais do cérebro e do
  participante, todos com `gpt-5.6-luna`/`low`.
- `ORIGINAL TASK` e `SENTINELA_PHASE1_LUNA` chegaram ao input efetivo do
  protocolo.
- Houve 1.539 deltas de mensagem no fluxo do debate.

### Participante

- O participante foi identificado como `Codex participante Luna B`, runtime
  `codex`, em thread `01a0547f-dead-7be1-bbf7-f681c16ddf68`.
- O participante A (`gpt-5.6-luna`/`low`) falou antes; o input do participante
  B registrou `peerPositions: true`, além de `originalTask: true` e
  `sentinel: true`.
- O fluxo do participante B produziu 127 deltas incrementais; os
  `item/completed` e os `participant_status` do protocolo confirmaram a
  conclusão.

### Chat real

- Conversation: `f88f9ac9-cde9-47ea-9841-ea235ebabad6`.
- Primeiro turno: thread `01a05480-1432-7aa2-aed6-368fc6f8c66b`, 25 chunks de
  resposta HTTP e 21 deltas incrementais.
- Segundo turno: mesma thread e mesma conversa, 12 chunks, 9 deltas e o
  marcador `PHASE1_CHAT_CONTEXT_20260830` na resposta contextual.
- Participante: runtime `codex`, thread própria
  `01a05480-3415-7d82-9780-2073356b057d`, marcador `PARTICIPANT_LUNA_OK`,
  estados `running` → `done`, 14 deltas e resposta observada.
- Os eventos do Chat não registraram `claude`, `kiro` ou `antigravity` como
  runtime do cérebro/participante Codex.

### Protocolo e shutdown

Foram observados, entre outros: `initialize`, `initialized`, `account/read`,
`model/list`, `thread/start`, `thread/resume`, `turn/start`,
`item/agentMessage/delta`, `item/completed`, `turn/completed` e
`turn/interrupt`. O fluxo é JSONL por newline, sem cabeçalhos JSON-RPC.

Os três adapters reais terminaram com `code: 0`, `signal: null` e
`escalation: "eof"`; o HTTP server foi fechado e o relatório não encontrou
evidência de processo órfão. A verificação posterior de processos também não
encontrou nenhum `codex app-server` ativo.

## Testes e regressão

- Testes offline adicionados para adapter, stream authoritative/incremental,
  cancelamento, recovery, shutdown, roteamento de cérebro/participante e
  deduplicação no estado web.
- `npm run check`: **verde** — build Vite, todas as suites Node e **235 testes
  Vitest** aprovados.
- As suites existentes de Claude Code, Kiro, Antigravity e ACP também ficaram
  verdes no mesmo gate.
- O E2E real foi gerado por `scripts/codex-phase1-e2e.mjs` após o build; o
  script `npm run e2e:codex-phase1` encapsula esse mesmo fluxo. As chamadas de
  modelo reais foram somente Luna/low. Os testes unitários usam doubles
  offline e não consomem cota.

## Limitações conhecidas

1. O App Server não documenta um RPC de shutdown. O adapter encerra stdin com
   EOF e só escala para `SIGTERM`/`SIGKILL` se necessário; nesta execução o
   EOF bastou e o processo saiu com código 0.
2. Para impedir que notificações tardias atravessem gerações, o cancelamento
   envia `turn/interrupt` e invalida o processo local. A recuperação provada
   é `thread/resume` em uma nova geração; o turno interrompido não é retomado
   do ponto exato.
3. No turno específico de cancelamento, o timer venceu antes de chegar um
   delta (`turn-start-timeout`). O cancelamento foi real e o interrupt foi
   observado; o streaming incremental foi provado separadamente nos turnos
   concluídos de sessão direta, Chat, cérebro, participante e recovery.
4. Filesystem, terminal, sandbox de implementação, bridge de permissões,
   implementador e revisor não foram ampliados nem validados nesta fase; isso
   fica fora do escopo aprovado da Fase 1.
5. O App Server expõe notificações de usage/rate limit, mas este adapter ainda
   não normaliza preço/custo.

**PARAR para aprovação humana.**
