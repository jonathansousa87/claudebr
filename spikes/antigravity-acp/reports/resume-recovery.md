# Spike: `session/list` + `session/resume` como recovery de `ACP_TURN_INCOMPLETE`

Data: 2026-09-02 · Runtime: `agy_acp_server_20260818_01_RC01` (oficial, oauth-personal)
Script: `resume-recovery.ts` → `node .dist/resume-recovery.js` · Evidência: `docs/antigravity-resume-recovery-real-e2e-20260902.json` · Wire logs: `protocol-log/resume-recovery-*.jsonl`

## Fase 1 — Capabilities (initialize real)

`loadSession: true`, `sessionCapabilities.list: {}`, `sessionCapabilities.resume: {}` — anunciadas e verificadas antes de qualquer chamada.

## Fase 2 — Baseline saudável (real): **PASS**

`session/new` → prompt (`end_turn`) → processo encerrado → processo novo → `session/list` (sessão listada: **true**) → `session/resume` → prompt → **`end_turn` / `BASELINE_RESUME_OK`**.

## Fase 3 — load × resume (real, processos dedicados)

| | session/load | session/resume |
| --- | --- | --- |
| Prompt pós-retomada | `LOAD_OK` / `end_turn` | `RESUME_OK` / `end_turn` |
| Updates retransmitidos no intervalo do método | **5** (`user_message_chunk`, `available_commands_update`, `agent_message_chunk`, …) | **0** |
| Wire bytes totais do processo | 6.735 | 5.817 |

Semântica confirmada no runtime real: `load` **retransmite o histórico**; `resume` **não retransmite nada** (conforme RFD `session-resume`, estabilizado 2026-04-22).

## Fase 4A — Reprodução real de `ACP_TURN_INCOMPLETE`

2 tarefas reais (criação de arquivo + `view_file` + resposta): ambas `end_turn` (`PROBE_1_OK`, `PROBE_2_OK`). A falha é intermitente e **não reproduziu** nesta bateria.

## Fase 4B — Harness determinístico (fake, valida o código de recovery)

Cenário `hang-prompt` no `fake-agent.mjs`: prompt emite `tool_call in_progress` e nunca responde → ocorrência capturada (`lastUpdateType=tool_call`, `lastToolStatus=in_progress`) → recovery: **mesmo processo: RESUME_RECOVERED; processo novo (list→resume): RESUME_RECOVERED**; `repeatedOperations: false`; gate `GO_RESUME_FIRST` no harness. Testes: `.dist/resume-recovery.test.js` 8/8.

## Fase 7 — hard reset × resume (medido no real)

| Estratégia | custo medido | handoff |
| --- | --- | --- |
| Hard reset atual (new process + `session/new`) | 614,5 ms (session/new) + setup wire 5.482 B | necessário |
| `session/list` + `session/resume` | 440,0 ms (list+resume) | desnecessário (contexto mantido no runtime) |

## Integridade (Fase 6)

Nos harnesses, hashes dos arquivos antes/depois do recovery idênticos — resume não repetiu operações e não reproduziu estado quebrado. No real, ambos os probes completaram sem falha.

## GATE: INCONCLUSIVE

- O runtime real não reproduziu `ACP_TURN_INCOMPLETE` nesta bateria (intermitência conhecida).
- Provado no real: `resume` recupera sessão **saudável** após restart, sem replay, mais barato que hard reset.
- Provado no fake: o caminho de recovery `list → resume → revalidação` funciona para sessão quebrada.
- **Não alterar o adapter de produção.** O script fica pronto: na próxima ocorrência real, rodar
  `node spikes/antigravity-acp/.dist/resume-recovery.js --max-attempts N` — se a sessão quebrada for capturada, a classificação automática (`RESUME_RECOVERED` / `RESUME_SESSION_NOT_FOUND` / `RESUME_REPRODUCED_INCOMPLETE` / …) definirá `GO_RESUME_FIRST` × `NO_GO`.

Nota: 20 falhas pré-existentes e ambientais em `client.test.js` (`spawn ENOENT`) ocorrem igualmente no HEAD sem estas mudanças; nenhuma regressão introduzida.
