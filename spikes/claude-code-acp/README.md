# Spike Claude Code ACP

Spike e registro de evidência do adapter oficial
`@agentclientprotocol/claude-agent-acp`, incluindo a validação que liberou sua
integração de produção no `claudebr`.

## Estado em 2026-08-30

**Fase 0: GO. Fase 1: GO. Fase 1.5: `GO`; `REDUÇÃO CONFIRMADA` somente no
contraste A → B. Fase 2: `GO WITH LIMITATIONS`. Fase 2.5 CLI:
`VIABLE WITH LIMITATIONS`; aguardando avaliação humana antes da Fase 3.** O
adapter oficial é reproduzível,
o handshake ACP v1 funciona, e a integração de Chat, cérebro e participante foi
exercitada com sessões e turnos reais. A Fase 1.5 mediu o caminho mínimo sem
iniciar permissões/filesystem, implementador ou revisor.

Não foram lidos, copiados ou injetados tokens OAuth. O processo filho recebe o
ambiente normal do Claude Code para que o próprio runtime mantenha sua
autenticação oficial.

## Proveniência confirmada

| Item | Evidência |
| --- | --- |
| Adapter | `@agentclientprotocol/claude-agent-acp@0.70.0` |
| Origem | `https://github.com/agentclientprotocol/claude-agent-acp` |
| Binário do pacote | `claude-agent-acp` → `dist/index.js` |
| Backend | Claude Agent SDK oficial |
| SDK usado pelo adapter | `@anthropic-ai/claude-agent-sdk@0.3.232` |
| SDK ACP usado pelo adapter | `@agentclientprotocol/sdk@1.3.0` |
| Requisito do adapter | Node `>=22` |
| Node local | `v22.23.2` |
| Claude Code no PATH | `2.1.251` |
| Claude Code encaminhado pelo adapter | `2.1.232` |

Os dois números do Claude Code são intencionalmente distintos: o primeiro é o
CLI instalado no PATH; o segundo é o CLI empacotado/resolvido pelo Agent SDK
da versão do adapter testada.

Fontes oficiais:

- [adapter ACP oficial](https://github.com/agentclientprotocol/claude-agent-acp)
- [pacote npm do adapter](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp)
- [biblioteca TypeScript do ACP](https://agentclientprotocol.com/libraries/typescript)
- [visão geral oficial do Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)
- [referência oficial do Claude Code CLI](https://code.claude.com/docs/en/cli-usage)

O README do adapter declara que ele é um agente ACP baseado no Claude Agent
SDK e suporta ferramentas, permissões, imagens e sessões. A documentação do
ACP recomenda a biblioteca TypeScript oficial para clientes/agentes; este
cliente raw do spike existe apenas para observar o wire protocol com o menor
escopo possível e não é ainda a API pública de produção.

## Comando real

O executor usa exatamente o binário publicado pelo pacote, via `npx`, com a
versão pinada:

```text
npx --yes @agentclientprotocol/claude-agent-acp@0.70.0
```

O adapter oficial aceitou `--version` e retornou `0.70.0`. O encaminhamento
oficial `--cli --version` retornou `2.1.232 (Claude Code)`.

O comando de teste de baixa cota da Fase 0 é:

```bash
npm exec tsc -- -p spikes/claude-code-acp/tsconfig.json
node --test --test-concurrency=1 spikes/claude-code-acp/.dist/client.test.js
node spikes/claude-code-acp/.dist/run.js \
  --cwd /tmp/claude-code-acp-phase0 \
  --protocol-log spikes/claude-code-acp/protocol-log/phase0-real.jsonl \
  --report spikes/claude-code-acp/reports/phase0-real-20260830.json
```

O executor faz somente `initialize` e `session/new` por padrão. `--auth-method`
só chama `authenticate` se o ID tiver sido anunciado pelo runtime; nenhuma
autorização é presumida. Não há `--prompt` no executor da Fase 0 para não
consumir cota acidentalmente.

Para turnos reais de teste, usar somente `haiku` ou `sonnet` e esforço `low` ou
`medium`. Esse limite de cota é uma regra de teste, não uma inferência sobre o
catálogo do runtime.

O gate real da Fase 1 foi executado com `sonnet`, primeiro em `low` e depois em
`medium`. A descoberta também anunciou `haiku`, mas o teste não gastou cota com
essa combinação.

## Wire observado

O cliente envia:

1. `initialize` com `protocolVersion: 1`, `fs` desabilitado, `terminal` falso,
   `auth.terminal` falso e `clientInfo` do spike;
2. `session/new` com `cwd` absoluto e `mcpServers: []`;
3. EOF no stdin para encerramento normal.

No teste real de 2026-08-30:

- `initialize` respondeu `protocolVersion: 1`;
- `authMethods` veio como lista vazia;
- `agentInfo` foi `@agentclientprotocol/claude-agent-acp`, título `Claude
  Agent`, versão `0.70.0`;
- capabilities incluíram `loadSession`, `sessionCapabilities` para
  `additionalDirectories`, `close`, `delete`, `fork`, `list` e `resume`, além
  de prompt com imagem/contexto incorporado;
- `session/new` retornou opções reais de `mode`, `model`, `effort` e `agent`;
- o processo terminou com código `0` após EOF.

O adapter não recebeu notificação `initialized` porque o contrato ACP v1
observado não exigiu essa mensagem. Isso será reavaliado somente se uma fase
posterior reproduzir uma necessidade real.

## Autenticação

O comando oficial `claude auth status` retornou, de forma sanitizada:

```json
{
  "loggedIn": true,
  "authMethod": "claude.ai",
  "apiProvider": "firstParty"
}
```

Identidade, organização e qualquer segredo foram omitidos do registro. O
handshake ACP não anunciou `authMethods` porque o cliente não ofereceu
`auth.terminal`; não houve chamada ACP `authenticate`. `session/new` concluiu
normalmente com a autenticação já mantida pelo Claude Code/Agent SDK.

Existe uma ressalva oficial: a documentação do Agent SDK informa que login de
`claude.ai` em produtos de terceiros requer aprovação prévia. Portanto, a
autenticação local está confirmada para este ambiente, mas a autorização de
produto/uso e o turno de modelo continuam gates independentes antes de
produção.

## Segurança e observabilidade

- `shell: false` e streams separados;
- o cliente nunca concede permissão: por padrão responde
  `reject_once` a `session/request_permission`;
- IDs de sessão, chaves com aparência de segredo e strings extensas são
  sanitizados no protocolo salvo;
- o relatório não guarda email, organização, tokens, cookies, headers ou
  credenciais;
- a autenticação continua pertencendo ao runtime oficial, não ao adapter do
  Consenso.

## Testes offline

`client.test.ts` usa `fake-agent.mjs` como agente ACP realista sobre stdio, não
HTTP. Os testes cobrem:

- initialize, autenticação ACP opcional, session/new e prompt com
  `session/update`;
- chunks e `stopReason: end_turn`;
- resposta defensiva de permissão sem aprovação implícita;
- erro JSON-RPC sem ser confundido com erro de transporte;
- encerramento por EOF.

## Evidências

- [matriz de capabilities](./reports/capability-matrix.md)
- [benchmark da Fase 0](./reports/benchmark.md)
- [relatório real sanitizado](./reports/phase0-real-20260830.json)
- [protocolo real sanitizado](./protocol-log/phase0-real.jsonl)
- [gate E2E real da Fase 1](./reports/phase1-e2e-20260830.json)
- [fingerprint antes/depois da Fase 1](./reports/phase1-final-fingerprint-20260830.json)
- [benchmark Fase 1.5 — evidência JSON](./reports/phase1-5-benchmark-20260830.json)
- [benchmark Fase 1.5 — análise](./reports/phase1-5-benchmark-20260830.md)
- [diagnóstico de contexto/cache](./reports/phase1-5-context-diagnosis-20260830.md)
- [gate E2E real da Fase 2](./reports/phase2-e2e-20260830.json)
- [resultado e limitações da Fase 2](./reports/phase2-e2e-20260830.md)
- [fingerprint antes/depois da Fase 2](./reports/phase2-final-fingerprint-20260830.json)

## Resultado da Fase 1

O gate real confirmou, no pacote pinado
`@agentclientprotocol/claude-agent-acp@0.70.0`:

- `initialize` com `protocolVersion: 1` e `authMethods: []`;
- `session/new`, `session/prompt` e streaming por `session/update`;
- `stopReason: end_turn` nos turnos concluídos;
- segundo turno na mesma sessão com `session/resume`;
- retomada em nova instância com `session/load`;
- cancelamento real por `session/cancel`;
- encerramento por EOF;
- modelo `sonnet`, esforços `low` e `medium` confirmados por
  `session/set_config_option`;
- `systemPrompt` encaminhado no `_meta` oficial do adapter. O efeito semântico
  não foi presumido a partir de um único turno.

Os quatro E2Es obrigatórios passaram: Chat, segunda mensagem na mesma sessão,
Claude Code como participante e Claude Code como cérebro. Nos dois cenários de
consenso, a contraparte legada foi um fixture determinístico; a perna do Claude
Code foi sempre real, autenticada pelo fluxo local oficial, com a sessão e o
stream registrados no relatório sanitizado.

O comando recomendado para reproduzir o gate a partir do projeto é:

```bash
npm run build
node --input-type=module -e "await import('./spikes/claude-code-acp/phase1-e2e.mjs')"
```

O processo precisa encontrar a autenticação oficial já configurada pelo Claude
Code. O relatório não persiste prompts completos, identificadores reais de
sessão, credenciais ou tokens.

## Resultado da Fase 1.5 — benchmark de contexto/consumo

Os cinco perfis comparáveis executaram a mesma tarefa textual determinística no
mesmo workspace temporário, com `sonnet`, esforço `low` e uma sessão nova por
perfil. Todos terminaram com `end_turn`; não houve tool call.

O perfil mínimo autenticado (`claude -p` com `--safe-mode`, ferramentas
desabilitadas e sem persistência) reportou cache read de 3.289 contra 16.683 no
perfil default e cache write de 2.034 contra 21.655. Input/output permaneceram
2/16 nos dois perfis. O resultado do benchmark é, portanto,
**`REDUÇÃO CONFIRMADA` somente no contraste A → B**, sem generalizar a
porcentagem para outras tarefas e sem atribuir essa economia ao caminho
Pi/Consenso → Claude ACP.

O ACP direto não expôs breakdown de input/output/cache: C e D forneceram apenas
`usage_update.used`, `size` e `cost`, marcados como `NOT EXPOSED` para tokens.
O adapter E expôs `inputTokens: 2`, `outputTokens: 16`,
`cachedReadTokens: 29.432`, `cachedWriteTokens: 0` e `totalTokens: 29.450`.
Esse cache read ficou acima de A (`16.683`) e B (`3.289`). Assim, o custo de
tokens do ACP não é comparável ponta a ponta, embora seu overhead de
lifecycle/streaming seja observável. O [diagnóstico de contexto/cache](./reports/phase1-5-context-diagnosis-20260830.md)
explica a diferença sem propor otimização.

O `systemPrompt` mínimo foi obedecido semanticamente (`SYSTEM_OVERRIDE_OK`),
mas o prompt interno permaneceu `NOT EXPOSED`; o aceite do override não prova
remoção de instruções internas. O relatório sanitizado preserva os IDs de
sessão como aliases, hashes/tamanhos de prompts e todos os campos de usage
recebidos, sem credenciais.

O benchmark completo, a metodologia, os bytes de protocolo, as limitações e a
recomendação Pi → Claude estão em
[`phase1-5-benchmark-20260830.md`](./reports/phase1-5-benchmark-20260830.md).

## Resultado da Fase 2 — permissões, filesystem e terminal

O gate é **`GO WITH LIMITATIONS`**. O adapter usa o request ACP oficial
`session/request_permission`, normaliza Write/Bash com payload objeto ou JSON
serializado, aplica realpath/containment, nega `..`, symlink externo, path
inválido e comando fora da allowlist, e apresenta a projeção sanitizada no
`InteractionCard`. Timeout e cancelamento viram deny explícito; negativas são
publicadas no transcript.

O E2E real usou `sonnet`/`low` e comprovou escrita aprovada em disco, escrita
negada sem alteração, comando allowlisted, comando perigoso negado, symlink
externo rejeitado e cancelamento com `session/cancel`. A leitura segura e o
`printf` não produziram request: o Agent SDK/ACP os autorizou internamente no
modo `default`. O traversal também não chegou a solicitar ferramenta nessa
execução. Por isso a política do Consenso controla todos os requests entregues
por ACP, mas o ACP 0.70.0 não comprovou um hook para interceptar toda operação
que o runtime autoriza antes do request. Isso é uma limitação externa, não uma
permissão automática criada pela plataforma.

Detalhes, payloads sanitizados, decisões e provas em disco estão em
[`phase2-e2e-20260830.md`](./reports/phase2-e2e-20260830.md) e no JSON ao lado.
Fase 3 e Fase 4 continuam não iniciadas.

## Fase 2.5 — transporte claude -p mínimo

O ACP continua congelado como backend de referência. O spike isolado em
spikes/claude-code-cli/ testa um ClaudeCliTransport que usa somente o CLI
oficial, com --safe-mode, --tools "", --no-session-persistence, stream-json,
model sonnet e effort low. O Consenso mantém contexto, histórico, tools,
filesystem, terminal, permissions e lifecycle.

O benchmark real A/B/E/F de 2026-08-30 terminou com sucesso e o gate foi
CLI TRANSPORT VIABLE WITH LIMITATIONS. A evidência, incluindo usage,
streaming, histórico em dois processos, probe sem tools, override de
systemPrompt e cancelamento por SIGTERM, está no
[relatório do transporte CLI](../claude-code-cli/reports/phase2-5-benchmark-20260830.md).
O ACP não foi alterado ou substituído.

## Próximo gate

Parar para aprovação humana. Não iniciar a Fase 3 ou a Fase 4 sem nova
aprovação explícita. O adapter de Chat, o benchmark e a ponte de permissões da
Fase 2 estão registrados; os gates posteriores continuam independentes.
