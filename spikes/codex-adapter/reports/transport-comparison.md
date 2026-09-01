# Comparação de transportes — Fase 0

Data da captura: **2026-08-30**. Binário local: `codex-cli 0.150.1`.

## Evidência local

`command -v codex` apontou para `/home/kadabra/.local/bin/codex`, um link
para o release standalone em
`/home/kadabra/.codex/packages/standalone/releases/0.150.1-x86_64-unknown-linux-musl/bin/codex`.
`codex app-server --help` anunciou stdio como transporte default, websocket
experimental, `generate-ts` e `generate-json-schema`. `codex exec --help`
anunciou `--json`, `--model`, `--sandbox`, `--approve-for-me`, `--cd`,
`--ephemeral`, `resume` e `fork`; não anunciou uma opção de policy `never`.

O App Server foi exercitado sem modelo durante a descoberta e com uma única
chamada curta de `gpt-5.6-luna`/`low` no E2E. O wire está em
[app-server-live-luna-20260830.jsonl](../protocol-log/app-server-live-luna-20260830.jsonl).
SDK e ACP não estão presentes no `npm ls` local e não foram instalados.

## Matriz comparativa

| Critério | App Server | `codex exec` | `@openai/codex-sdk` | `@agentclientprotocol/codex-acp` |
| --- | --- | --- | --- | --- |
| Origem | interface oficial do Codex, experimental | CLI oficial | SDK oficial que envolve o CLI | adapter ACP mantido no projeto ACP |
| Observado localmente | sim, `0.150.1` | one-shot JSONL válido; help também capturado | não instalado | não instalado |
| Sessão persistente | `thread/start`/`resume`, observado start | `resume`/`fork`, CLI documenta; não exercitado | `Thread` e `run` documentados; não exercitado | sessão ACP documentada; não exercitada |
| Streaming | notificações JSONL observadas | `--json` documentado; não exercitado | `runStreamed` documentado; não exercitado | `session/update` documentado; não exercitado |
| Cancelamento | `turn/interrupt` no schema; cliente offline coberto | encerramento de processo; contrato de turno não exercitado | API depende do wrapper; não exercitada | `session/cancel` depende da tradução; não exercitada |
| Aprovação | requests bidirecionais; spike responde deny-by-default | `--approve-for-me`/sandbox documentados; policy default não exposta | delegado ao CLI | delegado ao App Server via adapter |
| Modelo e esforço | `model/list` real; Luna/low no wire | Luna no one-shot; esforço não exposto no help | opções dependentes do SDK; não instalado | configuração depende do adapter; não instalado |
| Overhead | um protocolo direto | menor superfície, mas one-shot | dependência e camada sobre CLI | duas interfaces e tradução ACP → App Server |
| Compatibilidade com o wrapper atual | alta: já existe cliente App Server em `src` | média: exigiria lifecycle próprio | média: exige nova dependência/runtime | média/baixa: adiciona processo e contrato ACP |

## Decisão recomendada

Recomenda-se **App Server stdio JSONL** para a Fase 1. Ele é a superfície
oficial que corresponde diretamente ao que o Consenso precisa: thread
persistente, stream de eventos, pedidos de servidor, seleção de modelo/esforço,
`turn/interrupt` e lifecycle explícito. A prova local confirma os elementos
essenciais com o binário instalado.

`codex exec` continua útil como fallback one-shot e ferramenta de benchmark,
mas não deve ser a sessão principal do chat. O SDK pode reduzir código quando
for aceita uma nova dependência, porém ainda encapsula o CLI e não foi
validado neste workspace. ACP só deve ser escolhido se a plataforma decidir
padronizar todos os agentes nessa interface; o adapter Codex ACP não remove a
necessidade de validar App Server, permissões e cancelamento.

## Riscos que permanecem

- O App Server é experimental e seu schema pode mudar entre releases.
- O `initialize` real não retornou um campo de versão de protocolo; a versão
  operacional ficou registrada no `userAgent` como `0.150.1`.
- O catálogo mostra que `gpt-5.6-luna` tem default `medium`, portanto o adapter
  deve encaminhar `effort: "low"` sempre que economia for requisito; nunca
  inferir o default de outro modelo.
- Hooks e servidores MCP do ambiente foram anunciados durante o turno. O
  adapter de produção precisará manter a política do Consenso independente de
  capacidades internas do Codex.
- Não houve teste real de `turn/interrupt`, approval request ou uso de
  ferramenta nesta Fase 0.

Fontes primárias usadas: [App Server README](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md),
[MCP interface](https://github.com/openai/codex/blob/main/codex-rs/docs/codex_mcp_interface.md),
[TypeScript SDK](https://github.com/openai/codex/blob/main/sdk/typescript/README.md),
[ACP v1](https://github.com/agentclientprotocol/agent-client-protocol) e
[Codex ACP](https://github.com/agentclientprotocol/codex-acp).
