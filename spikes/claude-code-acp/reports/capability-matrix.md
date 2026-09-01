# Claude Code ACP — matriz da Fase 0

Data do teste real: **2026-08-30**  
Pacote: `@agentclientprotocol/claude-agent-acp@0.70.0`  
Comando: `npx --yes @agentclientprotocol/claude-agent-acp@0.70.0`  
Workspace: `/tmp/claude-code-acp-phase0`  
Política de cota para fases com inferência: somente `haiku`/`sonnet` com
esforço `low`/`medium`.

| Capacidade | Classificação | Evidência |
| --- | --- | --- |
| Pacote oficial disponível | `CONFIRMED` | npm Registry devolveu `0.70.0`; comando `--version` devolveu `0.70.0` |
| Origem do adapter | `CONFIRMED` | repositório `agentclientprotocol/claude-agent-acp` |
| Backend Claude Agent SDK | `CONFIRMED` | package metadata: `@anthropic-ai/claude-agent-sdk@0.3.232` |
| ACP SDK | `CONFIRMED` | package metadata: `@agentclientprotocol/sdk@1.3.0` |
| Node requerido | `CONFIRMED` | package metadata `>=22`; local `v22.23.2` |
| Claude Code no PATH | `CONFIRMED` | `claude --version` → `2.1.251 (Claude Code)` |
| Claude Code usado pelo adapter | `CONFIRMED` | `claude-agent-acp --cli --version` → `2.1.232 (Claude Code)` |
| Autenticação CLI local | `CONFIRMED` | `claude auth status`: `loggedIn: true`, `authMethod: claude.ai`, `apiProvider: firstParty`; identidade omitida |
| `initialize` | `CONFIRMED` | response ACP v1 real |
| `authMethods` | `CONFIRMED` | lista vazia com `auth.terminal: false`; nenhum login foi disparado pelo spike |
| `authenticate` ACP | `NOT TESTED` | não havia método anunciado; o teste offline cobre a rota opcional |
| `session/new` | `CONFIRMED` | response real com `sessionId` sanitizado |
| model catalog | `CONFIRMED` | `default`, `sonnet`, `claude-fable-5[1m]`, `opus`, `haiku` anunciados em `configOptions` |
| effort catalog | `CONFIRMED` | `default`, `low`, `medium`, `high`, `xhigh`, `max` anunciados |
| modes | `CONFIRMED` | `auto`, `default`, `acceptEdits`, `plan`, `dontAsk`, `bypassPermissions` |
| session load/resume/list/fork/close/delete | `CONFIRMED` | capabilities anunciadas; comportamento de cada método fica para Fase 1 |
| prompt real | `NOT TESTED` | deliberadamente adiado para preservar cota |
| streaming real | `NOT TESTED` | deliberadamente adiado para Fase 1 |
| cancelamento real | `NOT TESTED` | deliberadamente adiado para Fase 1 |
| filesystem/terminal real | `NOT TESTED` | deliberadamente adiado para Fase 2 |
| uso/cache de tokens | `NOT TESTED` | não há turno real nesta fase |
| EOF | `CONFIRMED` | exit code `0`, shutdown `eof`, sem SIGTERM/SIGKILL |
| ausência de credenciais no artefato | `CONFIRMED` | log e relatório sanitizados; `rg` não encontrou campos de segredo/identidade |
| uso de assinatura `claude.ai` por terceiro | `INFERRED`/`RISK` | runtime local está autenticado; docs oficiais exigem aprovação prévia para esse uso |

## Resultado

`GO` somente para continuar para a aprovação da Fase 1. Não é um `GO` de
produção: prompt, streaming, persistência, permissões, filesystem, terminal e
papéis ainda não foram validados.

## Fontes

- https://github.com/agentclientprotocol/claude-agent-acp
- https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp
- https://agentclientprotocol.com/libraries/typescript
- https://code.claude.com/docs/en/agent-sdk/overview
- https://code.claude.com/docs/en/cli-usage
