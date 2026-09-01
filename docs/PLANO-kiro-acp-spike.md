# PLANO — Spike Kiro ACP

Status: spike validado e `KiroAcpClient` extraído contra o ambiente real em
2026-08-29.

## Pré-condição e estado real

- `spikes/` não existe (confirmado). Criar tudo sob `spikes/kiro-acp/`. NÃO tocar em `src/`, `web/`, registry de providers, `tasks/plan.md` (outro trabalho aberto) nem auth. `tasks/todo-kiro-acp.md` pode ser criado como checklist (não sobrescrever `tasks/todo.md`).
- Ambiente: Node v22.23.2, `"type": "module"`, engines `>=22.13` — script roda com Node nativo, sem Bun, sem dependências npm novas.
- **Descoberta empírica (2026-08-29)**: `kiro-cli 2.19.0` instalado (`~/.local/bin/kiro-cli`) e **auth já persistida** (`~/.kiro/` existe com `agents`, `sessions`, `extensions`, `powers`).
- **Descoberta empírica decisiva — seleção de modelo é flag de spawn, não método de protocolo.** `kiro-cli acp --help` expõe: `--model <MODEL>` (model ID da primeira sessão), `--agent <AGENT>`, `--effort <EFFORT>` (low/medium/high/xhigh/max), `--agent-engine <ENGINE>` (v1 | v2 default | v3), `-a/--trust-all-tools` e `--trust-tools` — **estes dois PROIBIDOS no spike**. Consequência: NÃO assumir `session/set_config_option` nem `session/set_model` como mecanismo primário. A troca de modelo no spike é feita na invocação (`--model`); qualquer método de protocolo de modelo só é testado SE anunciado nas capabilities do `initialize` (registrar como extensão Kiro, fora da spec ACP genérica). O enunciado que prescrevia `session/set_config_option` como preferido está superado por esta evidência.

## Estrutura

```
spikes/kiro-acp/
├── README.md          # relatório final: fluxo, mensagens, métricas, limitações, recomendação
├── client.ts          # transporte ACP (JSON-RPC newline-delimited sobre stdio)
├── run.ts             # script do spike (lifecycle completo + métricas + relatório)
├── fake-agent.mjs     # agente ACP falso para testes offline
├── client.test.ts     # node:test
└── tsconfig.json      # estrito, ESM, outDir .dist/
```

## Fases

### Fase 0 — Handshake e lifecycle (problema nº 1 a resolver)
O histórico mostra kiro-cli 2.19.0 respondendo `initialize` mas morrendo antes de `session/new`. Primeira meta do spike é atravessar o lifecycle:
1. `spawn('kiro-cli', ['acp'])` — `shell: false`, stdout/stderr separados (stderr = logs, stdout = JSON-RPC puro). Usar `--verbose` em execuções de diagnóstico para capturar a causa da morte prematura.
2. Sequência mínima a testar: `initialize` → capturar capabilities → **verificar empiricamente se o runtime exige/aceita a notificação `initialized`** → `session/new` → `session/prompt`. A doc do Kiro mostra initialize → session/new → session/prompt sem mencionar `initialized`, mas vários runtimes ACP bloqueiam `session/new` sem ela — pode ser exatamente a causa da morte observada. O spike deve testar primeiro sem `initialized`; se `session/new` não responder, repetir com a notificação e registrar qual dos dois comportamentos o kiro-cli 2.19.0 segue (a conclusão vai para o README e fixa o contrato do futuro cliente).
3. Loop de leitura despacha **3 formas JSON-RPC**, não 2: (a) response (tem `id`, correlaciona com request pendente), (b) notification (`method` sem `id`), (c) **request do servidor** (`method` E `id`, exige resposta). Tratar tudo como notificação trava silenciosamente no `session/request_permission`.
4. `session/new` com `cwd` absoluto do projeto; `session/prompt` com prompt de texto simples **sem ferramentas** no cenário principal. ATENÇÃO: nome do parâmetro diverge entre docs — a spec ACP v1 usa `"prompt": [...]` e a doc do Kiro exemplifica `"content": [...]`. Testar `prompt` primeiro; se rejeitado, testar `content` e registrar qual o runtime aceita. Em caso de rejeição, capturar e registrar o **erro JSON-RPC retornado** (código/mensagem): ele distingue incompatibilidade de schema de outra versão de protocolo.
5. Streaming: consumir `session/update` (ACP v1: `sessionUpdate: "agent_message_chunk"`; spec garante que todo agente baseline suporta session/update) concorrentemente com o request pendente. A doc do Kiro (atualizada em 2026-08-04) documenta deliberadamente `session/notification`/`AgentMessageChunk`/`TurnEnd` — tratar como **divergência Kiro ↔ ACP v1 a ser determinada empiricamente** (compatibilidade/extensão do runtime, não erro editorial) e fixar a versão compatível do kiro-cli no README.
6. Final do prompt: response com `stopReason` (enum da spec: `end_turn`, `max_tokens`, `max_turn_requests`, `refusal`, `cancelled`). Se resolver antes do trabalho multiagente terminar (Kiro issue #7724), registrar o sintoma; a doc do Kiro confirma o update `TurnEnd` — o cliente definitivo considera `turn_end`/ociosidade.
7. `session/cancel` é notification; ao cancelar, o cliente DEVE responder todos os `session/request_permission` pendentes com outcome `cancelled` (spec). Diagnóstico de verbosidade do agente: usar as env vars documentadas pelo Kiro (`KIRO_LOG_LEVEL=debug`, `KIRO_CHAT_LOG_FILE=<arquivo>`) — mais confiável que flags.

### Fase 1 — Métricas
- `processStartMs`, `initializeMs`, `sessionCreateMs`, **TTFB** (prompt → primeiro chunk), `promptDurationMs` (prompt → resolução do request), `shutdownMs`, `streamChunkCount`, `responseCharacters`, `exitCode`, `exitSignal`.
- Três números de streaming, não um: TTFB, duração total e contagem de deltas.
- `usage`: registrar apenas campos reais de `usage_update`/PromptResponse (a versão de protocolo do `initialize` determina a presença). Ausente ⇒ `usage: unavailable`. **Proibido estimar tokens por caracteres.**



### Fase 2 — Permissões, encerramento e timeout
- **Permissões (deadlock nº 1)**: cenário principal usa prompt sem tools. Fallback obrigatório: handler para `session/request_permission` que responde **deny explícito com log** — nunca auto-approve. Registrar o comportamento de tools para o futuro KiroAcpClient.
- **Encerramento**: a spec ACP base não define `session/end` — passo condicional: usar `session/close` só se `sessionCapabilities.close` estiver anunciada. Ordem real: fechar stdin (EOF é o shutdown padrão de servers stdio) → aguardar evento `close` (não `exit`) → SIGTERM após timeout → SIGKILL só como último recurso. Exit code capturado separadamente do resultado lógico da sessão.
- **Timeouts**: por request (ex.: 120 s configurável no prompt) E teto global do script (60–120 s).

### Fase 3 — Segurança (invariante)
O spike NUNCA: lê `~/.kiro`, tokens, cookies, OAuth; altera credenciais; injeta headers/tokens; configura endpoint de modelo; usa gateway OpenAI-compatible, proxy HTTP ou `--trust-all-tools`; aprova permissões; loga ambiente ou credenciais. Autenticação é do próprio kiro-cli (verificada como persistida).

### Fase 4 — Testes offline (fake-agent.mjs + client.test.ts)
fake-agent simula: handshake completo (com variante configurável: aceitar `initialized` ou não, para testar ambos os comportamentos do cliente), criação de sessão, streaming em múltiplos chunks, response final com `stopReason`, `usage_update`, request de permissão (esperando deny), erro JSON-RPC, JSON inválido, timeout, exit não-zero, encerramento limpo.
Testes verificam: fragmentação de stdout, correlação por `id`, dispatch das 3 formas, ordem dos chunks, métricas, ausência de auto-approval, exit code/sinal, ausência de campos de credenciais em toda mensagem enviada.
Teste real com kiro-cli é **opt-in** (`run.ts` manual), nunca parte do `npm test`.


## Execução

```bash
command -v kiro-cli && kiro-cli --version   # feito: 2.19.0
kiro-cli acp --help                          # feito: flags registradas acima
# após implementar:
npm exec tsc -- -p spikes/kiro-acp/tsconfig.json
node --test spikes/kiro-acp/.dist/client.test.js
node spikes/kiro-acp/.dist/run.js            # opt-in, manual, com timeout global
npm run check                                # ambiente com escrita (recria dist/ e .test-dist/)
```

Variações a testar no spike real (uma por execução, registrando cada resultado):
1. default (`--agent-engine v2`)
2. `--agent-engine v1` e `v3` (a causa provável da morte prematura pode ser o engine)
3. `--model <id>` com um modelo real listado pelo próprio CLI; nunca inventar IDs
4. Diagnóstico com o trio de env vars documentadas pelo Kiro (para o caso initialize OK → morre antes de session/new):
   ```bash
   KIRO_LOG_LEVEL=debug \
   KIRO_CHAT_LOG_FILE=/tmp/kiro-acp-debug.log \
   KIRO_ACP_RECORD_PATH=/tmp/kiro-acp-wire.jsonl \
   kiro-cli acp
   ```
   `KIRO_ACP_RECORD_PATH` grava o tráfego ACP wire em JSONL — mais valioso que logs, pois mostra a última mensagem antes da morte do processo. Logs Linux em `$XDG_RUNTIME_DIR/kiro-log/kiro-chat.log`; sessões persistem em `~/.kiro/sessions/cli/` (somente leitura, nunca alterar). `--verbose` complementa.

## Critérios de aceite

Spike concluído quando demonstrar: kiro-cli acp como filho; `initialize` concluído + comportamento do runtime quanto a `initialized` determinado empiricamente (enviado ou não necessário, registrado); `session/new` retornando sessionId; prompt enviado (via `prompt` ou `content`, registrado); ≥1 chunk em streaming (via `session/update` ou `session/notification`, registrado); resposta final com `stopReason`; seleção de modelo via `--model` comprovada (ou via protocolo se anunciado, ou explicitamente unsupported); métricas completas; usage real ou `unavailable`; erro/exit capturados; encerramento limpo (EOF→SIGTERM→SIGKILL); nenhuma credencial manipulada; testes offline verdes; README documentando fluxo, mensagens mínimas, lifecycle, streaming, modelo (padrão ACP vs extensão Kiro), limitações e recomendação objetiva — sem decidir sozinho sobre registry/entrada no produto (decisão do usuário).

## Depois do spike (concluído)

Como os critérios passaram, `KiroAcpClient` foi extraído em
`src/kiro-acp.ts`. O contrato principal comprovado é:

```ts
interface KiroAcpClient {
  initialize(): Promise<InitializeResult>;
  newSession(cwd: string): Promise<Session>;
  prompt(sessionId: string, prompt: string | ContentBlock[]): Promise<PromptResult>;
  promptStream(sessionId: string, prompt: string | ContentBlock[]): AsyncIterable<KiroEvent>;
  close(): Promise<ShutdownResult>; // EOF → SIGTERM → SIGKILL
}
```

O prompt usa `prompt` como primeira tentativa e só cai para `content` após
`-32602`. O modelo é selecionado por `--model` no spawn; não há
`session/set_model`, `session/set_config_option`, `initialized` ou
`session/close` no adapter. As extensões do Kiro são aceitas como updates e
requests JSON-RPC, sem inventar métodos concretos.

## Limitações conhecidas

- kiro-cli 2.19.0: `initialize` respondeu mas o processo encerrou antes de `session/new` em tentativa preliminar (com outro engine, erro de filesystem read-only). O spike trata isso como o primeiro problema a resolver, não como bloqueador.
- O runtime real usa `session/update`/`agent_message_chunk`; o adapter também aceita a extensão documentada `session/notification`/`AgentMessageChunk` e `TurnEnd`. A seleção real de modelo é a flag `--model` do spawn, e o encerramento real é EOF; essas decisões estão fixadas no adapter e no README.
- Kiro issue #7724: `session/prompt` pode resolver antes do trabalho multiagente terminar — cliente definitivo considera `turn_end`/ociosidade.
- O `kiro-cli` 2.19.0 anunciou `promptCapabilities.image: true`, `audio: false` e
  `embeddedContext: false`; imagens são blocos ACP v1 no mesmo
  `session/prompt`. PDF/documento não entra no contrato sem nova prova.
