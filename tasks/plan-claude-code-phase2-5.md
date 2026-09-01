# Fase 2.5 — spike do transporte Claude Code CLI mínimo

Status: concluída com **CLI TRANSPORT VIABLE WITH LIMITATIONS**; parada no
gate humano. A Fase 3 não foi iniciada.

## Escopo

- manter o backend ACP atual congelado como referência;
- encapsular o CLI oficial em ClaudeCliTransport;
- usar somente claude -p com safe-mode, tools vazias e sem persistência;
- manter contexto/histórico/tools/filesystem/terminal/permissions/lifecycle no
  Consenso;
- medir A/B/E/F na mesma tarefa, workspace, modelo e esforço;
- validar streaming, usage, system prompt, histórico explícito e cancelamento;
- não alterar a matriz de papéis.

## Fatias verificáveis

- [x] Contrato de argv com shell=false, --tools "" e
  --no-session-persistence.
- [x] Parser de stream-json com delta incremental, result e stop_reason.
- [x] Captura de input/output/cache quando reportados; ausência como
  NOT EXPOSED.
- [x] Histórico de dois turnos retransmitido explicitamente pelo Consenso em
  processos distintos.
- [x] Cancelamento real por encerramento do subprocesso e cleanup.
- [x] Testes offline com fake do processo CLI.
- [x] Benchmark real A/B/E/F com Sonnet/low e autenticação oficial.
- [x] Evidências sanitizadas, README, fingerprint e npm run check.

## Guard-rails

- não ler/copiar OAuth, tokens ou credenciais;
- não usar chamadas Anthropic diretas, Agent SDK, claude-agent-acp, MCP ou
  tools do Claude Code;
- não executar filesystem/terminal por solicitação do Claude;
- não transformar bytes em tokens;
- não remover ou substituir o adapter ACP existente;
- não iniciar Fase 3 ou Fase 4.

## Resultado real — 2026-08-30

O comando real foi executado com Claude Code 2.1.251, modelo sonnet, esforço
low e autenticação oficial. A tarefa textual comum terminou com sucesso nos
quatro perfis:

| Perfil | Cache read/write | Input/output | Stop |
| --- | ---: | ---: | --- |
| A default | 16.683 / 21.656 | 2 / 16 | end_turn |
| B claude -p mínimo original | 3.289 / 2.035 | 2 / 16 | end_turn |
| E adapter ACP atual | 13.538 / 15.894 | 2 / 16 | end_turn |
| F ClaudeCliTransport | 5.324 / 0 | 2 / 16 | end_turn |

O F teve três deltas textuais incrementais, zero tool calls, e o usage oficial
do CLI expôs os quatro campos de tokens solicitados. O override de
systemPrompt foi obedecido. O probe de tools retornou CLI_NO_TOOLS_OK sem
alterar o workspace. Dois turnos usaram dois processos novos, sem resume,
continue ou persistência. O cancelamento real produziu SIGTERM, erro de
cancelamento e fechamento observado do filho.

O benchmark completo está em
spikes/claude-code-cli/reports/phase2-5-benchmark-20260830.md e no JSON ao
lado. O cliente e o teste estão em src/claude-cli-transport.ts e
src/claude-cli-transport.test.ts.
O fingerprint de verificação está em
spikes/claude-code-cli/reports/phase2-5-final-fingerprint-20260830.json.

## Gate

**CLI TRANSPORT VIABLE WITH LIMITATIONS.**

O transporte CLI é funcionalmente viável para inferência textual programática.
O gate mantém limitações por causa do prompt/harness interno e do
comportamento de cache não expostos, da necessidade de retransmitir histórico
explicitamente e do cancelamento process-level. O ACP permanece baseline de
referência.

Próxima ação: parar para aprovação humana. Não iniciar Fase 3 nem Fase 4.
