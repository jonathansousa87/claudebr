# Plano — Spike e Adapter Claude Code no Consenso

Data: 2026-08-30

## Objetivo

Validar e integrar o Claude Code ao Consenso seguindo o mesmo padrão já usado para Kiro e Antigravity:

1. spike isolado e reproduzível;
2. autenticação oficial;
3. adapter fino;
4. Chat/cérebro/participante;
5. ponte de permissões e filesystem;
6. implementador/revisor;
7. E2E real;
8. regressão dos runtimes existentes;
9. benchmark específico de contexto/consumo.

A hipótese principal deste spike é verificar se o Consenso/Pi pode controlar o máximo possível do contexto e da orquestração enquanto o Claude permanece acessível por um caminho oficialmente suportado, sem reutilizar credenciais OAuth diretamente no provider do Pi.

---

## Princípios e guard-rails globais

- Não ler, copiar, exportar ou reutilizar tokens OAuth do Claude Code.
- Não falsificar headers, user-agent, client-id ou identidade do Claude Code.
- Não usar proxy, MITM, gateway privado ou endpoint não documentado.
- Autenticação somente pelo fluxo oficial suportado pelo Claude Code / Claude Agent SDK.
- O spike começa isolado de produção.
- Nenhuma fase altera branches Claude/Codex/Kiro/Antigravity além do dispatch estritamente necessário.
- Toda fase começa e termina com `npm run check`.
- Registrar fingerprint do baseline antes de cada fase.
- Nenhuma fase é considerada concluída sem:
  - diff funcional não vazio nos arquivos-alvo;
  - testes;
  - prova E2E real correspondente.
- Cada fase termina em `PARA para aprovação humana`.
- Nenhum merge automático.
- A plataforma, e não o `stopReason`, decide se implementação/revisão realmente terminou quando houver prova em disco.
- Negative permission decisions devem aparecer no transcript com motivo.
- Timeout de permissão = deny explícito.
- `Auto`, `Accept edits`, `bypassPermissions` ou modos equivalentes do Claude nunca concedem permissão por si mesmos; a política final é do Consenso.
- O spike não depende de `usage` até confirmar empiricamente o que o adapter/ACP expõe.

---

# Fase 0 — Descoberta oficial e baseline

Antes de escrever integração de produção:

1. Confirmar a implementação atual:
   - `@agentclientprotocol/claude-agent-acp`;
   - publisher;
   - versão instalada/testada;
   - versão do Claude Code/Claude Agent SDK usada por ela;
   - versão ACP negociada;
   - Node requerido;
   - comando exato de execução.
2. Confirmar que o adapter usa o Claude Agent SDK oficial.
3. Registrar a saída literal de:
   - `claude --version`;
   - `claude --help`;
   - `npx -y @agentclientprotocol/claude-agent-acp --version` ou equivalente real.
4. Confirmar autenticação oficial sem leitura direta de tokens.
5. Rodar `npm run check` e registrar o baseline atual.
6. Criar:
   - `spikes/claude-code-acp/README.md`;
   - `spikes/claude-code-acp/reports/capability-matrix.md`;
   - `spikes/claude-code-acp/reports/benchmark.md`;
   - `spikes/claude-code-acp/protocol-log/`;
   - implementação mínima do cliente/run do spike.

### Gate Fase 0

Só continuar se:
- o adapter oficial/comunitário mantido pelo projeto ACP estiver disponível e reproduzível;
- o backend real for Claude Agent SDK / Claude Code oficial;
- autenticação funcionar pelo fluxo oficial;
- nenhum token precisar ser copiado ou injetado manualmente.

Caso contrário: `NO-GO`.

**PARA para aprovação humana.**

## Resultado da Fase 1 — 2026-08-30

**Gate: `GO`. Registro histórico; a aprovação humana para a Fase 1.5 foi
concedida posteriormente.**

O adapter de produção foi integrado ao Chat por meio do cliente ACP compartilhado,
sem duplicar a orquestração das portas existentes. A autenticação continua sendo
a autenticação oficial já mantida pelo Claude Code; nenhum token foi lido,
copiado ou injetado pela plataforma.

### Protocolo real comprovado

O relatório sanitizado [phase1-e2e-20260830.json](../spikes/claude-code-acp/reports/phase1-e2e-20260830.json)
registra o runtime `@agentclientprotocol/claude-agent-acp@0.70.0`:

- `initialize` respondeu `protocolVersion: 1` e `authMethods: []`;
- `session/new` criou a primeira sessão;
- `session/set_config_option` aceitou o modelo `sonnet` e os esforços `low` e
  `medium` usados no gate;
- `session/prompt` produziu notificações reais `session/update` com
  `agent_message_chunk` e o adapter emitiu deltas;
- os turnos terminaram com `stopReason: end_turn`;
- o segundo turno reutilizou a mesma sessão, com `session/resume`, sem criar
  outra sessão silenciosamente;
- uma nova instância retomou a mesma sessão por `session/load`;
- cancelamento real enviou `session/cancel`;
- o encerramento normal foi por EOF;
- `systemPrompt` foi encaminhado em
  `session/new.params._meta.claudeCode.options.systemPrompt`. O efeito
  semântico do override não foi inferido a partir de um único turno.

Para preservar cota, todos os turnos do gate usaram `sonnet`; o catálogo também
anunciou `haiku`, mas sua combinação com `effort` não foi usada no E2E. A
descoberta real anunciou `default`, `sonnet`, `claude-fable-5[1m]`, `opus` e
`haiku`, com níveis `low`, `medium`, `high`, `xhigh` e `max`.

### E2Es obrigatórios

- Chat Claude Code real: passou; a primeira resposta foi `PRIMEIRO.` e a
  segunda `SEGUNDO.` na mesma sessão sanitizada `<session-3>`.
- Segunda mensagem na mesma sessão: passou com `session/resume`, `low` no
  primeiro turno e `medium` no segundo, ambos com `end_turn`.
- Claude Code como participante: passou com a sessão `<session-4>`, modelo
  `sonnet`, esforço `low`, streaming e `end_turn`; o debate chegou a
  `consensus/ready`, recebeu a decisão humana do plano e encerrou a
  implementação explicitamente.
- Claude Code como cérebro: passou com a sessão `<session-5>`, modelo
  `sonnet`, esforço `low`, streaming e `end_turn`; o debate chegou a
  `consensus/ready`, recebeu a decisão humana do plano e encerrou a
  implementação explicitamente.

Nos dois E2Es de consenso, a contraparte legada foi determinística para isolar
o comportamento real do Claude Code e manter o teste dentro da cota. O Claude
Code foi sempre o runtime ACP real da perna sob teste.

O check pós-Fase 1 passou com todos os testes Node e 38 arquivos/235 testes
Vitest verdes. Codex, Kiro e Antigravity mantiveram seus branches e testes
existentes. O detalhe de fingerprint antes/depois está em
[phase1-final-fingerprint-20260830.json](../spikes/claude-code-acp/reports/phase1-final-fingerprint-20260830.json).

Esta fase não implementa permissões/filesystem, implementador, revisor ou
benchmark de consumo. O próximo passo só pode começar após nova aprovação
humana.

---

# Fase 1 — Spike ACP real: transporte, sessão e Chat

## Contrato mínimo a provar

Executar e registrar:

`initialize`
→ autenticação oficial, se solicitada
→ `session/new`
→ `session/prompt`
→ `session/update`
→ resposta final / `stopReason`
→ segundo turno na mesma sessão
→ cancelamento
→ fechamento normal

Também testar, se anunciado pelo adapter:

- `session/load`;
- `session/resume`;
- `session/list`;
- seleção de modelo;
- effort/thinking;
- system prompt override;
- append system prompt;
- multimodal;
- steering;
- usage.

## Sessão

- Uma sessão persistente por papel/participante.
- Restart do processo deve tentar recuperar a sessão somente por mecanismo oficial.
- EOF normal não é erro.
- Cancelamento do Consenso deve virar `session/cancel`.
- O adapter não pode criar nova sessão silenciosamente quando deveria reutilizar uma existente.

## System prompt

Testar explicitamente:

1. Claude ACP/SDK padrão;
2. `systemPrompt` mínimo;
3. append;
4. sessão reutilizada mantendo o override.

Objetivo: descobrir quanto do contexto do Claude Code pode realmente ser substituído/reduzido.

## Chat

Criar adapter de produção novo, seguindo o padrão dos adapters anteriores:

- `src/claude-code-adapter.ts`;
- testes dedicados;
- catálogo/modelos apenas depois de confirmar discovery real;
- streaming;
- cancelamento;
- sessão persistente;
- shutdown;
- mensagens finais;
- erro legível.

Não duplicar lógica já existente na porta de Chat.

## Cérebro

Após o Chat estar verde, validar Claude Code como cérebro usando o mesmo contrato dos runtimes existentes:

- recebe contexto preparado pela plataforma;
- mantém as sentinelas literais exigidas pelo Consenso;
- não usa `end_turn` como prova de conclusão da implementação;
- segunda rodada reutiliza a sessão correta.

## Participante

Validar como participante:

- recebe perspectivas anteriores;
- responde como opinião identificada;
- sua resposta entra no contexto do próximo participante;
- sentinelas de consenso são preservadas;
- runtime não cai em branch Claude/Codex/Kiro/Antigravity errado.

## E2E real obrigatório

Executar:

1. Chat Claude Code real;
2. segunda mensagem na mesma sessão;
3. Consenso com Claude Code como participante;
4. Consenso com Claude Code como cérebro.

Capturas e logs sanitizados.

### Gate Fase 1

`GO` apenas se:
- transporte ACP real está estável;
- sessão persiste;
- cancelamento funciona;
- cérebro e participante funcionam E2E;
- branches existentes não regrediram.

**PARA para aprovação humana.**

## Resultado da Fase 1.5 — 2026-08-30

**Gate: `GO`; `REDUÇÃO CONFIRMADA` somente no contraste A → B. A economia de
tokens no caminho Pi/Consenso → Claude ACP permanece `INCONCLUSIVO`; Fase 2
continua parada para aprovação humana.**

Os perfis A–E executaram uma tarefa textual determinística, com o mesmo prompt,
workspace temporário, modelo `sonnet`, esforço `low` e uma sessão nova por
perfil. Todos tiveram sucesso, uma model turn, zero tool calls e
`stopReason: end_turn`.

- A default reportou cache read/write `16.683/21.655`.
- B (`claude -p` mínimo autenticado, `--safe-mode`, ferramentas desabilitadas
  e sem persistência) reportou `3.289/2.034`, mantendo input/output `2/16`.
  A redução observada foi de `80,29%` em cache read, `90,61%` em cache write e
  `86,12%` no cache combinado.
- C e D, no ACP direto, anunciaram `usage_update` com `used`, `size` e `cost`,
  mas input/output/cache permaneceram `NOT EXPOSED`.
- E, pelo adapter de produção, expôs `inputTokens: 2`, `outputTokens: 16`,
  `cachedReadTokens: 29.432`, `cachedWriteTokens: 0` e `totalTokens: 29.450`.
  Esse cache read ficou acima de A (`16.683`) e B (`3.289`); isso não autoriza
  concluir economia no adapter.
- O override mínimo de `systemPrompt` foi obedecido (`SYSTEM_OVERRIDE_OK`). O
  texto de instruções internas permaneceu `NOT EXPOSED`; não há prova de que o
  override remova o harness interno. O campo `usage_update.used` caiu em D,
  mas wire, updates e latência aumentaram, então não foi classificado como
  redução de tokens.

O custo de tokens do ACP permanece não comparável ponta a ponta porque C/D não
expõem breakdown e E usa um formato diferente. O overhead de lifecycle e
streaming é observável, mas bytes não foram convertidos em tokens. A medição
completa, evidências sanitizadas, metodologia, limitações e recomendação
Pi → Claude estão em
[`phase1-5-benchmark-20260830.md`](../spikes/claude-code-acp/reports/phase1-5-benchmark-20260830.md)
e no [JSON bruto](../spikes/claude-code-acp/reports/phase1-5-benchmark-20260830.json).
O diagnóstico específico do cache de E está em
[`phase1-5-context-diagnosis-20260830.md`](../spikes/claude-code-acp/reports/phase1-5-context-diagnosis-20260830.md).

Nenhuma implementação da Fase 2, permission/filesystem, terminal, multimodalidade
ou matriz de papéis foi iniciada nesta fase. O harness do benchmark e os
relatórios são os únicos artefatos novos desta etapa.

---

# Fase 1.5 — Benchmark de contexto/consumo

Esta fase é obrigatória para Claude Code.

## Pergunta do gate

O caminho mínimo reduz de forma mensurável o overhead comparado ao Claude Code normal?

## Perfis

Executar a MESMA tarefa, mesmo modelo, mesmo repositório e mesmo prompt em pelo menos:

A. Claude Code interativo/default  
B. `claude -p` mínimo, se aplicável  
C. `claude-agent-acp` default  
D. `claude-agent-acp` com `systemPrompt` mínimo  
E. futuro caminho Pi → adapter, quando disponível

## Medir

- input tokens, quando expostos;
- output tokens;
- cache read/write, quando expostos;
- usage acumulado;
- número de chamadas/model turns;
- número de tool calls;
- bytes de wire protocol;
- tamanho do prompt/contexto observável;
- tempo total;
- sucesso da tarefa;
- diff/prova final.

Quando tokens/cache não forem expostos:
- marcar `NOT EXPOSED`;
- não inferir número falso;
- registrar métricas observáveis alternativas.

## Critério

O benchmark não precisa provar uma porcentagem fixa para liberar o adapter funcional, mas deve responder claramente:

- há redução;
- não há redução;
- ou é impossível medir com as APIs expostas.

Não declarar “economia de X%” sem evidência reproduzível.

**PARA para aprovação humana.**

---

# Fase 2 — Ponte de permissões, filesystem e terminal

Só começa após Fase 1 aprovada.

## Normalização

Reutilizar o contrato de permissões já adotado pelo Consenso:

```ts
type NormalizedPermissionRequest = {
  kind: string;
  command?: string;
  paths: string[];
  workingDirectory?: string;
  toolName?: string;
  rawPayload: unknown;
};
```

Implementar normalizador específico dos payloads reais do Claude ACP.

## Segurança de path

Obrigatório:

- `realpath`;
- containment no workspace;
- negar `..`;
- negar symlink que escape do workspace;
- negar path inexistente quando a operação exigir alvo existente;
- diferenciar leitura e escrita;
- registrar motivo do deny.

## Ponte humana

Fluxo:

request do Claude
→ normalização
→ `InteractionCard`
→ contexto legível: tool/path/comando
→ usuário Allow/Deny
→ resposta ACP
→ resultado verificado

Timeout = deny.

## Auto

Somente allowlist do Consenso pode conceder automaticamente:

- leitura segura dentro do workspace;
- comandos explicitamente allowlisted.

Desconhecido/perigoso:
- deny;
- registro no transcript.

Modos internos do Claude:
- `Manual`;
- `Accept edits`;
- `Plan`;
- `Auto`;
- `Bypass permissions`;

não substituem a decisão da plataforma.

## Provas obrigatórias

1. Leitura real de arquivo permitido.
2. Escrita Manual:
   - card aparece;
   - usuário permite;
   - arquivo realmente muda em disco.
3. Escrita negada:
   - agente recebe deny;
   - disco não muda.
4. Comando allowlisted executa.
5. Comando negado não executa.
6. Symlink externo/`..` é negado.
7. Cancelamento durante permission request não deixa request pendurado.

### Gate Fase 2

Só `GO` se:
- permissões são controladas pelo Consenso;
- escrita/comandos são comprovados em disco;
- bypass interno não contorna a política;
- negativas são observáveis.

**PARA para aprovação humana.**

---

## Resultado da Fase 2 — 2026-08-30

**Gate: `GO WITH LIMITATIONS`.** A ponte de permissões, filesystem e terminal
foi integrada ao adapter ACP oficial e passou o E2E real com
`@agentclientprotocol/claude-agent-acp@0.70.0`, modelo `sonnet` e esforço
`low`. A evidência sanitizada está em
`spikes/claude-code-acp/reports/phase2-e2e-20260830.json`.

### Contrato real e normalização

O request real `session/request_permission` observado para Write anunciou
`kind: edit`, `rawInput` com `file_path` e `content` e opções `reject_once`,
`allow_once` e `allow_always`. Para Bash, anunciou `kind: execute`,
`rawInput` com `command` (e, em alguns requests, `description`) e as mesmas
opções. O normalizador preserva o payload ACP para avaliação, aceita objeto ou
JSON serializado, mas o `InteractionCard` recebe somente a projeção limitada de
operação, tool, paths canonicalizados e comando; conteúdo do arquivo não é
exibido nem registrado.

A avaliação em `src/claude-code-permissions.ts` aplica realpath, containment no
workspace, rejeição lexical de `..`, rejeição de symlink externo, distinção
read/write/execute e allowlist explícita de comandos. Qualquer negativa recebe
motivo e é publicada no transcript. A ponte web transforma Allow/Deny,
timeout e cancelamento em decisão ACP one-shot; `allow_always` nunca é escolhido
pelo adapter.

### Provas E2E

| Prova | Resultado observado |
| --- | --- |
| leitura de fixture | `READ_OK`, sem escrita; o runtime não emitiu request para esta leitura segura |
| escrita manual + Allow | card real, resposta `selected/allow`, arquivo criado e SHA-256 registrado |
| escrita negada | resposta `selected/reject`, arquivo/hash inalterado e negativa no transcript |
| comando allowlisted | `printf` executado, stdout observado em `session/update`, turno saudável |
| comando negado | `touch` gerou request, foi rejeitado pela allowlist, sem marcador em disco |
| path traversal | nenhum arquivo fora do workspace; o runtime não emitiu request nesta tentativa |
| symlink externo | request real rejeitado, motivo explícito, arquivo externo inalterado |
| cancelamento no card | `/api/cancel` resolveu a interação, enviou `session/cancel` e não deixou callback pendurado |

### Limitação e classificação

O runtime foi configurado por `session/set_config_option` com
`configId: mode`, `value: default`. Mesmo assim, o Claude Agent SDK/ACP
autoautoriza internamente algumas operações seguras antes de emitir
`session/request_permission`; isso ocorreu para a leitura segura e para
`printf`. A API ACP 0.70.0 não expõe um hook comprovado que force o Consenso a
ver toda operação. Assim:

- `CONFIRMED`: controle pelo Consenso de todos os requests ACP recebidos;
  escrita Allow/Deny, comando perigoso, symlink externo, timeout/cancelamento,
  razões no transcript e provas em disco;
- `NOT OBSERVED`: card/deny do Consenso para a leitura segura e para o
  traversal desta execução, pois o runtime não solicitou permissão;
- `NOT EXPOSED`: mecanismo oficial ACP para interceptar operações que o SDK
  autoriza sem request;
- `INFERRED`: nenhum. Não se conclui que toda operação segura será sempre
  autorizada internamente; apenas se registra o comportamento desta versão.

O gate não é `GO` porque o controle humano universal ainda não pode ser
provado no limite do contrato ACP observado. A limitação é do runtime/SDK, não
um auto grant novo da plataforma. Naquele gate histórico, a Fase 3 ainda não
foi iniciada.

O fingerprint e os testes estão registrados em
`spikes/claude-code-acp/reports/phase2-final-fingerprint-20260830.json` e
`tasks/plan-claude-code-phase2.md`. O `npm run check` permaneceu verde antes e
depois: 31 suítes Node e 38 arquivos Vitest/235 testes Vitest.

---

# Fase 2.5 — Spike do transporte claude -p mínimo

Esta fase foi criada após a aceitação da Fase 2 como
GO WITH LIMITATIONS. O backend ACP atual fica congelado como implementação de
referência; nenhum arquivo, teste ou evidência ACP foi removido.

## Objetivo e contrato

Validar o Claude Code oficial como transporte de inferência programática,
mantendo o harness no Consenso:

Consenso → ClaudeCodeAdapter → ClaudeCliTransport → claude -p → Claude

O candidato usa somente:

~~~text
claude -p --safe-mode --tools "" --no-session-persistence
  --output-format stream-json --verbose --include-partial-messages
  --model <model> --effort <effort>
~~~

Não foram usados OAuth extraído, chamadas Anthropic diretas, spoofing,
Agent SDK, claude-agent-acp, MCP, tools do Claude Code ou filesystem/terminal
do Claude. O código novo fica isolado em ClaudeCliTransport; a integração de
papéis não foi alterada.

O transporte inicia um processo novo em cada run, renderiza histórico fornecido
explicitamente pelo Consenso, não usa resume/continue, entrega deltas
stream-json, captura result/stop_reason/usage e cancela por encerramento
defensivo do subprocesso.

## Resultado real — 2026-08-30

Execução autenticada oficial: Claude Code 2.1.251, modelo sonnet, effort low,
workspace temporário vazio. A tarefa primária foi repetida no mesmo workspace,
com o mesmo prompt e uma execução por perfil:

| Perfil | Resultado / stop | Input / output | Cache read / write | Duração | Turns / tools |
| --- | --- | ---: | ---: | ---: | ---: |
| A — Claude default | sucesso / end_turn | 2 / 16 | 16.683 / 21.656 | 3.348,50 ms | 1 / 0 |
| B — claude -p mínimo original | sucesso / end_turn | 2 / 16 | 3.289 / 2.035 | 2.474,50 ms | 1 / 0 |
| E — Adapter Consenso ACP atual | sucesso / end_turn | 2 / 16 | 13.538 / 15.894 | 4.500,52 ms | 1 / 0 |
| F — ClaudeCliTransport | sucesso / end_turn | 2 / 16 | 5.324 / 0 | 3.056,57 ms | 1 / 0 |

O perfil F comprovou oito eventos stream_event, três deltas
content_block_delta/text_delta, result final com end_turn e usage nomeado.
O probe de tools retornou CLI_NO_TOOLS_OK, com zero tool calls e workspace
inalterado. O override mínimo de systemPrompt retornou
SYSTEM_OVERRIDE_OK. Dois turnos lógicos usaram dois processos, sem
resume/continue e com histórico composto pelo Consenso. O cancelamento real
produziu SIGTERM, erro de cancelamento e fechamento observado do filho.
O system/init anunciou tools e mcp_servers vazios, mas ainda expôs metadados de
slash commands, skills e plugins; o texto de instruções internas permaneceu
NOT EXPOSED.

Tokens, cache, bytes e evidências sanitizadas estão no relatório
[phase2-5-benchmark-20260830.md](../spikes/claude-code-cli/reports/phase2-5-benchmark-20260830.md)
e no [JSON](../spikes/claude-code-cli/reports/phase2-5-benchmark-20260830.json).

## Gate

**CLI TRANSPORT VIABLE WITH LIMITATIONS.**

O transporte CLI é viável para inferência textual, streaming, usage exposto,
contexto explícito e cancelamento process-level. As limitações são:

- o prompt/harness interno e decisões de cache do CLI não são expostos;
- sem persistência, o Consenso precisa retransmitir e compactar o histórico;
- cancelamento não tem método semântico próprio, somente encerramento do
  processo;
- bytes de stdout CLI e wire ACP são telemetrias de naturezas diferentes e não
  são tokens.

O ACP continua como backend de referência congelado. O
ClaudeCliTransport é candidato para a futura arquitetura Pi/Consenso, mas não
foi conectado aos papéis nem substituiu o adapter ACP nesta fase.

## Verificação e parada

Os testes offline do transporte cobrem argv mínimo, ausência de tools,
stream/usage, histórico em processo novo, systemPrompt e cancelamento. O
benchmark real A/B/E/F e os probes obrigatórios foram executados com
autenticação oficial. O fingerprint e o resultado final de npm run check ficam
registrados no artefato da fase.

A Fase 3 (implementador/revisor) e a Fase 4 não foram iniciadas naquele ponto
do registro; o estado atual está documentado na seção abaixo.
**PARA para aprovação humana.**

---

# Fase 3 — Claude Code como implementador e revisor (replanejada para CLI)

Esta é a especificação vigente da Fase 3. O plano anterior baseado em tools
do Claude/ACP fica superseded pelo plano detalhado em
[`tasks/plan-claude-code-phase3-cli.md`](../tasks/plan-claude-code-phase3-cli.md).
O ACP continua congelado como referência/fallback experimental; não recebe
novas funcionalidades nesta fase.

## Arquitetura vigente

```text
Consenso / TurnPorts
  → ClaudeCodeCliAdapter
    → ClaudeCliTransport
      → claude -p --safe-mode --tools "" --no-session-persistence
```

Cada chamada do Claude é stateless e nasce em um processo novo. O Consenso
mantém histórico/contexto bounded e executa o loop:

```text
Claude propõe ação estruturada
→ Consenso valida path/comando/política
→ InteractionCard quando necessário
→ Consenso executa read/write/command
→ resultado limitado volta ao contexto explícito
→ novo claude -p
→ final + stop_reason
→ prova da plataforma
```

O subprocesso Claude não recebe tools, MCP, filesystem, terminal ou
permissões. Texto livre nunca é interpretado como comando. Somente as ações do
contrato provider-neutral da plataforma podem produzir efeito.

## Contrato de ações

O contrato mínimo da plataforma é:

- `read_file(path)`;
- `write_file(path, content)`;
- `run_command(command, args)`;
- `final(summary)`.

Leitura usa realpath/containment no workspace. Escrita exige política da
plataforma e aprovação humana no modo manual. Comando usa somente a allowlist
existente e `execFile` sem shell. Revisor rejeita toda escrita. Traversal,
symlink externo, comando desconhecido, proposta inválida, timeout e
cancelamento são deny explícito com motivo no transcript.

## Matriz de papéis

Claude Code será habilitado para implementador e revisor através do mecanismo
existente de `ROLE_MATRIX`/`TurnPorts`, sem branch visual paralelo. O default de
produção para `providerId: claude-code` usa o transporte CLI. A seam explícita
de `createClaudeCodeAdapter` ACP permanece para os testes e fallback de
referência, sem nova funcionalidade ACP.

## Implementador

```text
plano aprovado
→ read_file pelo Consenso
→ Claude decide a alteração
→ write_file só após política/permissão
→ run_command allowlisted pelo Consenso
→ resultado volta ao contexto bounded
→ teste verde
→ diff/hash em disco
→ plan-proof
→ plataforma determina conclusão
```

`stopReason: end_turn` sozinho nunca prova entrega. Uma rodada sem mudança
produz estado de implementação incompleta, e a prova da plataforma precisa
confirmar o resultado real.

## Revisor

O revisor recebe leitura e testes através do mesmo executor, mas a policy
read-only rejeita `write_file` estruturalmente. O subprocesso não tem como
editar diretamente. O gate exige veredicto, hash inicial/final igual e diff
final vazio.

## Observabilidade e limites

Registrar por turno: processo novo, action kind, decisão, motivo, bytes do
prompt/contexto composto, bytes de stdout/stderr, deltas, model turns,
tool/action count, usage/cache quando o CLI expuser e stopReason. Não estimar
tokens a partir de bytes. `end_turn` é somente encerramento do modelo; o estado
da tarefa vem de filesystem, testes, hash, diff e `plan-proof`.

## Gate Fase 3

Só `GO` se:

- implementador real altera disco apenas pela plataforma e comprova o resultado;
- revisor real não altera disco;
- nenhuma tool/MCP/filesystem/terminal Claude foi habilitada;
- ações e permissões têm evidência no transcript;
- usage/cache e crescimento de contexto multi-turn estão registrados;
- branches Claude primário, Codex, Kiro e Antigravity permanecem verdes;
- `npm run check` passa antes e depois.

Resultado permitido: `GO`, `GO WITH LIMITATIONS` ou `NO-GO`. Depois do gate,
parar para aprovação humana; a Fase 4 não começa nesta entrega.

## Resultado real da Fase 3 — 2026-08-30

O gate real foi **GO**. A prova foi executada com o binário oficial `claude`,
autenticação local já existente, `sonnet` e `low`, em dois workspaces
temporários. O subprocesso recebeu `--tools ""`, não recebeu MCP, usou
`--no-session-persistence` e não teve acesso direto ao filesystem ou terminal.

### Implementador

- O teste inicial executado pela plataforma ficou vermelho (`-1 !== 5`).
- O Claude propôs `read_file` e `write_file`; a escrita foi autorizada pelo
  bridge de teste como `allow_once` e executada por `PlatformActionExecutor`.
- O hash de `math.mjs` mudou de
  `0b04b6dc2825866170d8271f3faafd855cc63da6436201ac2cc9a0c64de5cce2` para
  `68b446c362f0aad0051856640b1d0a90f49aa7a6748e176768d951a5b79b2f82`.
- `plan-proof` executado pela plataforma passou com `npm test`; o diff real
  contém somente `math.mjs`.
- O Claude terminou semanticamente após a leitura de verificação em algumas
  execuções; isso não marcou a tarefa como concluída. A conclusão só foi
  aceita após mudança, teste e prova independentes em disco.

### Revisor

- O Claude leu `math.mjs` pelo executor read-only e produziu um veredicto.
- A validação `npm test` e `git diff --name-only` foram executadas pela
  plataforma em modo `review`; a primeira passou e o segundo retornou vazio.
- O hash permaneceu
  `68b446c362f0aad0051856640b1d0a90f49aa7a6748e176768d951a5b79b2f82` antes e
  depois; nenhuma proposta de escrita foi aceita ou executada.

### Telemetria observada

| Papel | Processos | Actions da plataforma | Model turns | Input / output | Cache read / write | Contexto por turno (bytes) |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Implementador | 4 | 3 | 8 | 8 / 657 | 1.656 / 5.474 | 0, 267, 510, 777 |
| Revisor | 2 | 1 | 4 | 4 / 544 | 1.627 / 1.672 | 0, 269 |

O CLI reportou `stopReason: tool_use` porque `--json-schema` é materializado
como a pseudo-tool oficial `StructuredOutput`; isso não habilita uma tool de
execução. O relatório separa `toolCalls` do protocolo estruturado
(`8`/`4`) de `actionCount` da plataforma (`3`/`1`). O adapter preserva o
`stopReason` bruto e usa o objeto `final` estruturado junto das provas da
plataforma; `tool_use` ou `end_turn`, isoladamente, nunca concluem a tarefa.

Evidência sanitizada completa, incluindo argv, decisões, ações, resultados,
hashes, diffs, usage e bytes de stdout/contexto:
[claude-code-phase3-e2e-20260830.json](claude-code-phase3-e2e-20260830.json).
O fingerprint antes/depois dos arquivos de transporte, servidor, papéis e
branches preservados está em
[claude-code-phase3-fingerprint-20260830.json](claude-code-phase3-fingerprint-20260830.json).

O `npm run check` final passou; os branches Codex, Kiro, Antigravity e Claude
primário conservaram seus testes. O ACP Claude permanece congelado como
referência/fallback experimental. A Fase 4 não foi iniciada.

---

## Integração do runtime Claude CLI na plataforma atual — 2026-08-31

Esta seção registra a integração após a aprovação da Fase 2.5. Ela não altera
nem generaliza o spike: o ACP continua congelado em seus arquivos, testes e
relatórios existentes.

### Fluxo de produção

```text
Consenso
  → ClaudeCodeCliAdapter
  → ClaudeCliTransport
  → `claude -p`
  → PlatformActionExecutor
```

O dispatch CLI é o padrão quando a aplicação não recebe explicitamente o seam
ACP. O subprocesso usa `--safe-mode`, `--tools ""`,
`--no-session-persistence`, `--output-format stream-json`, `--verbose` e
`--include-partial-messages`. Modelo, effort e prompt são enviados
explicitamente. Não há `--resume`, `--continue`, MCP, filesystem, terminal ou
tools do Claude Code.

O histórico/contexto é composto pelo Consenso e limitado por turno. Cada ação
é uma proposta estruturada (`read_file`, `write_file` ou `run_command`),
validada/executada pela plataforma e devolvida como resultado ao próximo
processo `claude -p`. Permissões, `plan-proof`, hash, diff e conclusão continuam
pertencendo à plataforma.

### Arquivos de produção

- `src/claude-cli-transport.ts`;
- `src/claude-code-cli-adapter.ts`;
- `src/platform-actions.ts`;
- `src/claude-cli-discovery.ts`;
- `src/web-server.ts`;
- `src/role-models.ts`;
- `web/src/App.tsx` e `web/src/components/shell/LeftSidebar.tsx`.

O ACP Claude (`src/claude-code-adapter.ts` e artefatos do spike) não recebeu
novas funcionalidades e não é o dispatch principal.

### Gate E2E real da plataforma

O gate final desta integração é **GO**. Com o CLI oficial autenticado,
`haiku`/`low` e o código atual, o revisor real leu pelo executor da plataforma,
permaneceu read-only, produziu `implementation_review/result` e não alterou o
workspace. O hash antes/depois da revisão foi idêntico e o diff intencional
deixado pelo implementador permaneceu inalterado.

O turno mínimo real respondeu `FINAL_CLI_OK` via streaming, com
`stopReason=end_turn`, `inputTokens=411`, `outputTokens=131`,
`cacheReadTokens=0` e `cacheWriteTokens=0`. O processo encerrou por EOF, sem
`--resume`, `--continue`, sessão persistida, tools Claude ou MCP.

O `InteractionCard` foi exercitado no fluxo web e as decisões `allow_once`
foram encaminhadas pelo contrato atual. A tentativa anterior que recebeu
`api_error_status=429` antes do primeiro turno permanece registrada como
limite externo da conta, não como falha do adapter. A matriz detalhada e as
evidências sanitizadas estão em
[`docs/claude-code-platform-integration-20260830.md`](claude-code-platform-integration-20260830.md),
no [E2E de fechamento](claude-code-platform-finalization-e2e-20260831.json) e
no [fingerprint](claude-code-platform-integration-fingerprint-20260831.json).

### Verificação e escopo

`npm run check` passou após o fechamento: build, suítes Node, 38 arquivos
Vitest e 237 testes Vitest. Codex, Kiro, Antigravity, Claude primário, `plan_decision`,
`review_decision`, `plan-proof` e InteractionCard continuam cobertos pelos
testes existentes. A Fase 4 e a futura plataforma agêntica não foram
iniciadas.

A integração Claude CLI está encerrada na plataforma atual. O ACP continua
congelado como referência/fallback experimental; não houve nova funcionalidade
ACP nem trabalho na futura plataforma agêntica.

## Retomada `--resume` e telemetria no caminho principal — 2026-08-31

Esta etapa retoma a integração existente; não cria um novo spike, não reabre o
ACP e não altera a lógica de consenso, o limite de rodadas ou a matriz de
papéis. O spike Claude CLI continua congelado como baseline. O caminho de
produção passa a ser:

```text
Consenso → ClaudeCodeCliAdapter → ClaudeCliTransport → claude -p
```

### Sessão lógica e flags

O primeiro model turn de cada sessão lógica permite a persistência oficial do
Claude Code e captura o `session_id`. Cada turno seguinte inicia um novo
processo com `--resume <session_id>` e envia somente o prompt incremental. O
adapter não usa `--continue`. `--no-session-persistence` continua disponível
somente no modo stateless do spike e não aparece junto com `--resume`.

Permanecem obrigatórios `--safe-mode`, `--tools ""`,
`--output-format stream-json`, `--verbose` e
`--include-partial-messages`. Claude não recebe MCP, filesystem, terminal ou
tools próprias; todas as ações passam pelo `PlatformActionExecutor`.

As sessões são isoladas por conversa, runtime/papel, participante quando
aplicável, modelo e esforço. Cérebro, participantes, implementador, revisor e
Chat não compartilham `session_id`. Se o resume falhar, há um único fallback
controlado para sessão nova persistente, com motivo registrado e reconstrução
do contexto necessário; não há retry infinito nem continuidade silenciosa com
contexto incorreto.

### Telemetria

O servidor agrega por papel e ao total: chamadas, sessões novas, resumes,
fallbacks, processos, model turns, modelo, esforço, input/output,
cache read/write, custo reportado, duração, ações da plataforma, bytes do
prompt e bytes do contexto composto. O evento estruturado
`claude_cli_usage_summary` permite auditar uma execução sem redesenhar a UI.

### E2E real controlado

O relatório sanitizado está em
[docs/claude-code-resume-production-e2e-20260831.json](claude-code-resume-production-e2e-20260831.json)
e o executor em
[scripts/claude-code-resume-production-e2e.mjs](../scripts/claude-code-resume-production-e2e.mjs).

Resultados observados com `claude 2.1.251` autenticado oficialmente:

| Cenário | Evidência |
| --- | --- |
| Chat — 1º turno | Haiku/low, sessão `new`, streaming, `end_turn`, input 415, output 76, custo US$ 0,001824 |
| Chat — 2º turno | `resume` na mesma sessão, streaming, `end_turn`, input 547, output 55, contexto manual 0 B, custo US$ 0,000822 |
| Cancelamento | subprocesso finalizado, stream fechado e estado `busy` liberado |
| Debate | Opus/low, 1 participante, máximo 2 rodadas; cérebro 2 chamadas (`new` + `resume`), participante 1 chamada (`new`), 3 processos/model turns, resultado alcançado na rodada 1 |

No debate, o CLI reportou total input `6`, output `3604`, cache read `727`,
cache write `5857` e custo US$ `0,1527005`. Tools e MCP permaneceram vazias,
as sessões de cérebro/participante foram distintas e `contextBytes` manual
permaneceu zero nos turnos retomados. Esses valores são observações do CLI,
não estimativas; uma coleta curta não permite extrapolar Opus para debates
longos.

### Gate da etapa

**RESUME PRODUCTION GO WITH LIMITATIONS**.

O resume está funcionando no fluxo real do Consenso para Chat e debate e o
cancelamento continua saudável. A limitação é que implementador e revisor não
foram repetidos em E2E real específico de resume nesta coleta para preservar a
cota; o fluxo funcional anterior, os testes de isolamento e as regressões
continuam válidos. O modo stateless não foi removido, o ACP não recebeu novas
funcionalidades e não foi criada política automática de troca Opus/Sonnet.

`npm run check` após a implementação passou com 38 arquivos Vitest, 244 testes
Vitest e todas as suítes Node registradas. O fingerprint funcional anterior e
os artefatos ACP foram preservados.

---

# Fase 4 — Integração com Pi como harness principal

Esta fase é experimental e separada do adapter funcional.

Objetivo:

- Pi/Consenso controla contexto, repo map, compactação, tools e política;
- Claude é chamado pelo caminho oficial disponível;
- medir se o Claude Agent SDK/ACP continua introduzindo overhead relevante.

Não usar provider Anthropic OAuth direto no Pi.

## Perfis

Comparar:

1. Claude Code normal;
2. Consenso → Claude ACP;
3. Pi → Claude ACP;
4. Pi → `claude -p` mínimo, apenas se continuar oficialmente suportado.

## Gate

Responder:

- Qual camada ainda controla o agent loop?
- Quais tools continuam sendo injetadas?
- O system prompt realmente foi substituído?
- Qual contexto é inevitável?
- A cota Pro é consumida nesse caminho atual?
- Qual perfil entrega melhor `sucesso / consumo`?

Resultado permitido:

- `GO`;
- `GO WITH LIMITATIONS`;
- `NO-GO`.

Nenhuma conclusão sobre economia sem benchmark real.

**PARA para aprovação humana.**

---

# Testes obrigatórios

Criar/ajustar testes cobrindo:

- fake do cliente ACP, não fake HTTP solto;
- initialize;
- sessão nova;
- persistência por papel;
- load/resume;
- streaming;
- stopReason;
- cancel;
- shutdown;
- erro do subprocesso;
- modelo inválido;
- system prompt override;
- permission request allow;
- deny;
- timeout;
- path traversal;
- symlink externo;
- terminal allowlisted;
- terminal negado;
- implementador;
- revisor read-only;
- regressão das portas/dispatch dos demais runtimes.

---

# Arquivos sugeridos

Spike:

- `spikes/claude-code-acp/README.md`
- `spikes/claude-code-acp/client.ts`
- `spikes/claude-code-acp/run.ts`
- `spikes/claude-code-acp/tsconfig.json`
- `spikes/claude-code-acp/protocol-log/`
- `spikes/claude-code-acp/reports/capability-matrix.md`
- `spikes/claude-code-acp/reports/benchmark.md`
- `spikes/claude-code-acp/reports/final-phase.md`

Produção:

- `src/claude-code-adapter.ts`
- `src/claude-code-adapter.test.ts`
- normalizador de permissões seguindo a arquitetura existente
- catálogo/matriz/dispatch somente após gates correspondentes

Plano:

- `docs/PLANO-claude-code-adapter-chat.md`

---

# Critério final de aceitação

O adapter Claude Code só é considerado concluído quando houver prova real de:

- autenticação oficial;
- Chat;
- sessão persistente;
- cérebro;
- participante;
- cancelamento;
- filesystem;
- ponte de permissões;
- implementador;
- revisor read-only;
- E2E;
- `npm run check` verde;
- nenhum comportamento regressivo dos demais runtimes;
- benchmark registrado.

A integração Pi/harness é uma decisão posterior e independente do sucesso funcional do adapter.

---

# Próxima ação (registro histórico da abertura do plano)

Executar apenas a **Fase 0**.

Não iniciar Fase 1 automaticamente.

Ao terminar Fase 0, apresentar:

1. versão e origem do adapter;
2. versões Claude Code / Agent SDK / ACP;
3. comando real;
4. autenticação observada;
5. capabilities anunciadas;
6. baseline `npm run check`;
7. arquivos criados;
8. riscos encontrados;
9. decisão `GO` ou `NO-GO`.

Então: **PARA para aprovação humana.**

---

## Registro da Fase 0 — 2026-08-30

### Resultado do gate

**GO para submeter a Fase 1 à aprovação humana.** A Fase 1 não foi iniciada
automaticamente.

### Evidência real

- adapter oficial: `@agentclientprotocol/claude-agent-acp@0.70.0`;
- origem: `agentclientprotocol/claude-agent-acp`;
- dependências declaradas pelo adapter: `@agentclientprotocol/sdk@1.3.0` e
  `@anthropic-ai/claude-agent-sdk@0.3.232`;
- comando: `npx --yes @agentclientprotocol/claude-agent-acp@0.70.0`;
- `claude --version`: `2.1.251 (Claude Code)`;
- `claude-agent-acp --cli --version`: `2.1.232 (Claude Code)`;
- Node local: `v22.23.2`;
- `claude auth status`, sanitizado: `loggedIn: true`, `authMethod: claude.ai`,
  `apiProvider: firstParty`;
- `initialize`: `protocolVersion: 1`, sem `authMethods` adicionais, com
  `loadSession`, `sessionCapabilities` de retomada/fechamento, prompt de
  imagem/contexto incorporado e extensões anunciadas pelo runtime;
- `session/new`: concluído em workspace temporário, com opções reais de
  `mode`, `model`, `effort` e `agent`;
- encerramento: EOF, exit code `0`.

A evidência completa, já sanitizada, está em
`spikes/claude-code-acp/reports/phase0-real-20260830.json` e no wire log
`spikes/claude-code-acp/protocol-log/phase0-real.jsonl`.

### O que ainda não está validado

Prompt, streaming, cancelamento, retomada efetiva, permissões, filesystem,
terminal, papéis e usage/tokens continuam `NOT TESTED` e pertencem às fases
seguintes. Nenhum turno de modelo foi executado nesta fase para preservar cota.
Quando houver aprovação para inferência, os testes devem usar somente Haiku ou
Sonnet com esforço `low` ou `medium`.

Há também um risco externo documentado pela própria documentação do Agent SDK:
uso de login `claude.ai` por produto de terceiro requer aprovação prévia. O
estado local da conta e a criação de sessão foram confirmados, mas isso não é
uma autorização de produto nem substitui o gate de turno real.

### Arquivos criados

- `spikes/claude-code-acp/client.ts`;
- `spikes/claude-code-acp/client.test.ts`;
- `spikes/claude-code-acp/fake-agent.mjs`;
- `spikes/claude-code-acp/run.ts`;
- `spikes/claude-code-acp/tsconfig.json`;
- `spikes/claude-code-acp/README.md`;
- `spikes/claude-code-acp/reports/capability-matrix.md`;
- `spikes/claude-code-acp/reports/benchmark.md`;
- evidências sanitizadas em `spikes/claude-code-acp/reports/` e
  `spikes/claude-code-acp/protocol-log/`.

### Verificação

- cliente do spike: 3 testes offline passando;
- baseline e verificação final: `npm run check` verde;
- nenhuma alteração em `src/` de produção;
- nenhum token, OAuth, email ou organização foi gravado nos artefatos.

**PARA para aprovação humana antes da Fase 1.** Este bloco é o registro
histórico do início do plano; o estado atual está abaixo.

---

## Estado atual do plano — 2026-08-31

- Fase 0: `GO`.
- Fase 1: `GO`.
- Fase 1.5: `REDUÇÃO CONFIRMADA` no escopo da coleta, com evidência em
  `spikes/claude-code-acp/reports/phase1-5-benchmark-20260830.json` e análise
  em `spikes/claude-code-acp/reports/phase1-5-benchmark-20260830.md`.
- Fase 2: `GO WITH LIMITATIONS`, com evidência em
  `spikes/claude-code-acp/reports/phase2-e2e-20260830.json`; limitação aceita e
  ACP congelado como referência.
- Fase 2.5: `CLI TRANSPORT VIABLE WITH LIMITATIONS`, com evidência em
  `spikes/claude-code-cli/reports/phase2-5-benchmark-20260830.json`; aprovada
  como base do caminho principal Claude Code.
- Fase 3 (implementador/revisor/loop CLI): `GO` no gate histórico do adapter,
  com evidência em `claude-code-phase3-e2e-20260830.json`.
- Integração Claude CLI na plataforma atual: `GO`; o fechamento E2E real do
  revisor read-only e do turno mínimo passou com o CLI oficial autenticado.
  A evidência sanitizada está em
  `docs/claude-code-platform-integration-20260830.md`,
  `docs/claude-code-platform-finalization-e2e-20260831.json` e no fingerprint
  correspondente. O `429` de uma tentativa anterior permanece como evento
  externo documentado.
- Retomada Claude CLI por `--resume` e telemetria: `RESUME PRODUCTION GO WITH
  LIMITATIONS`. Chat, cancelamento e debate curto foram validados em runtime
  real; implementador e revisor não foram repetidos especificamente com
  resume nesta coleta para preservar cota. A evidência está em
  `docs/claude-code-resume-production-e2e-20260831.json`.
- Fase 4 (Pi/`claude -p`): não iniciada.
