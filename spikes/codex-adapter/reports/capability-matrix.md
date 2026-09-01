# Matriz de capabilities — Fase 0

Captura real em `2026-08-30`, com `codex-cli 0.150.1`. `CONFIRMED` significa
observado no binário local; `DOCUMENTED` significa encontrado em fonte oficial
mas não executado; `OFFLINE` significa coberto somente pelo fake do teste;
`NOT TESTED` significa deliberadamente deixado para uma fase posterior.

| Capability | Resultado | Evidência |
| --- | --- | --- |
| `codex --version` | `CONFIRMED` | `codex-cli 0.150.1` |
| origem do binário | `CONFIRMED` | link em `/home/kadabra/.local/bin/codex` para release `0.150.1` |
| stdio newline-delimited JSONL | `CONFIRMED` | `protocol-log/app-server-discovery-20260830.jsonl` |
| `initialize` | `CONFIRMED` | resposta com `userAgent`, `codexHome` e `platformFamily` |
| `initialized` | `CONFIRMED` | notificação enviada e o fluxo continuou |
| versão explícita de protocolo no `initialize` | `NOT EXPOSED` | a versão operacional aparece no `userAgent`, não em `protocolVersion` |
| `account/read` | `CONFIRMED` | conta presente; `refreshToken: false` enviado |
| método de autenticação | `NOT TESTED` | nenhum login foi iniciado; nenhum arquivo de credencial foi lido |
| `model/list` | `CONFIRMED` | seis modelos reais e seus esforços anunciados |
| seleção `gpt-5.6-luna` | `CONFIRMED` | `turn/start.model` no wire |
| esforço `low` | `CONFIRMED` | `turn/start.effort` no wire e turno concluído |
| `thread/start` | `CONFIRMED` | thread read-only criada |
| `thread/resume` | `DOCUMENTED` | schema/help disponíveis; não consumido no E2E |
| `turn/start` | `CONFIRMED` | turno Luna respondeu `OK` |
| streaming de resposta | `CONFIRMED` | `item/agentMessage/delta` e `item/completed` observados |
| conclusão | `CONFIRMED` | `turn/completed.status: completed` |
| `turn/interrupt` | `OFFLINE` | fake valida request; nenhum turno real foi cancelado |
| requests de aprovação | `OFFLINE` | fake valida deny-by-default; E2E não solicitou ferramenta |
| sandbox read-only | `CONFIRMED` | `sandboxPolicy.type: readOnly`, `networkAccess: false` no wire |
| approval policy deny | `CONFIRMED` | `approvalPolicy: never` no wire |
| filesystem/terminal | `NOT TESTED` | prompt impediu ferramentas; não houve aprovação automática |
| usage | `CONFIRMED` como evento | `thread/tokenUsage/updated` foi observado; payload de credencial não é armazenado |
| cache/context window | `NOT RETAINED` | campos de usage não entram no relatório resumido desta execução |
| rate limits | `CONFIRMED` como evento | `account/rateLimits/updated` observado; não usado para autorizar decisões |
| encerramento | `CONFIRMED` | EOF, código 0, escalation `eof` |
| `codex exec` one-shot | `CONFIRMED` | resposta JSONL `OK`, código 0, `--ephemeral`, `--model gpt-5.6-luna`, `--sandbox read-only` |
| `codex exec` approval policy | `NOT EXPOSED` | `--approve-for-me` existe, mas não foi usado; `--ask-for-approval` não foi anunciado |
| `codex exec` reasoning effort | `NOT EXPOSED` | o help local não anuncia uma opção equivalente |
| `codex exec` cancelamento/continuidade | `NOT TESTED` | `resume`/`fork` foram apenas anunciados no help |
| SDK TypeScript | `NOT TESTED` | `@openai/codex-sdk` não consta no workspace |
| ACP Codex | `NOT TESTED` | `@agentclientprotocol/codex-acp` não consta no workspace |

## Catalogo real

O catálogo capturado em `model/list` anunciou:

| Modelo | Default? | Esforços |
| --- | --- | --- |
| `gpt-5.6-sol` | sim | `low`, `medium`, `high`, `xhigh`, `max`, `ultra` |
| `gpt-5.6-terra` | não | `low`, `medium`, `high`, `xhigh`, `max`, `ultra` |
| `gpt-5.6-luna` | não | `low`, `medium`, `high`, `xhigh`, `max` |
| `gpt-5.5` | não | `low`, `medium`, `high`, `xhigh` |
| `gpt-5.4` | não | `low`, `medium`, `high`, `xhigh` |
| `gpt-5.4-mini` | não | `low`, `medium`, `high`, `xhigh` |

O fato de `gpt-5.6-sol` ser o default do catálogo não autoriza usá-lo nos
testes deste projeto. O runner do spike fixa `CODEX_TEST_MODEL` em
`gpt-5.6-luna` e `CODEX_TEST_EFFORT` em `low`.

## Gate

O transporte tem evidência suficiente para prototipar uma Fase 1 isolada,
desde que a aprovação humana aceite o risco de API experimental e mantenha
Luna/low para testes. Ainda não há evidência para habilitar ferramentas,
permissões, implementação, revisão ou alteração de produção.
