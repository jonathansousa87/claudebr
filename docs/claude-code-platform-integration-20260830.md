# Integração Claude CLI na plataforma atual — evidência sanitizada

Data da implementação: 2026-08-30/31  
Runtime: Claude Code CLI oficial `2.1.251`  
Modelo de teste: `haiku`  
Esforço: `low`  
Autenticação: login oficial local do Claude Code; nenhum token/OAuth foi lido,
copiado ou gravado.

## Decisão de arquitetura

O caminho padrão de produção ficou:

```text
Consenso
  → ClaudeCodeCliAdapter
  → ClaudeCliTransport
  → claude -p
  → PlatformActionExecutor
```

O ACP Claude existente não foi removido nem ampliado. Ele permanece como
referência/fallback experimental por seam explícito; não é o dispatch padrão.

> Nota de atualização: a descrição stateless e o gate `GO` abaixo registram a
> integração inicial de 2026-08-30/31. Em 2026-08-31, o transporte de produção
> recebeu retomada oficial por `--resume`; o fechamento dessa mudança está
> registrado na seção final deste documento.

O CLI é stateless por turno. Cada processo recebe:

```text
-p
--safe-mode
--tools ""
--no-session-persistence
--output-format stream-json
--verbose
--include-partial-messages
--model haiku
--effort low
<prompt explícito>
```

O Consenso recompõe somente o histórico necessário, controla o limite do
contexto e executa ações por `PlatformActionExecutor`. O Claude não recebe
tools, MCP, filesystem ou terminal.

## Componentes de produção

- `src/claude-cli-transport.ts`: spawn sem shell, parsing JSONL incremental,
  deltas, `stop_reason`, usage, bytes e cancelamento process-level;
- `src/claude-code-cli-adapter.ts`: loop bounded de propostas estruturadas e
  retorno de resultados das ações ao próximo processo CLI;
- `src/platform-actions.ts`: realpath/containment, allowlist, escrita atômica,
  execução sem shell, InteractionCard/deny/timeout/cancelamento;
- `src/web-server.ts`: dispatch CLI padrão nos fluxos existentes, catálogo,
  Chat, consenso, implementador, revisor e telemetria;
- `src/claude-cli-discovery.ts`: probe somente de `claude --version`, sem
  autenticação implícita e sem iniciar ACP;
- `src/role-models.ts`, `web/src/App.tsx` e
  `web/src/components/shell/LeftSidebar.tsx`: runtime, catálogo, papéis e
  status visual sem redesign.

## Evidência real observada antes do bloqueio final

Uma execução real anterior desta integração, em workspace descartável e com
o CLI oficial, observou:

| Cenário | Resultado observado |
| --- | --- |
| Chat inicial | `PASS`: streaming e resposta real |
| Segunda mensagem | `PASS`: nova invocação CLI, histórico explícito, sem `resume`/`continue` |
| Consenso | `PASS` parcial: cérebro/participante Claude chegaram ao consenso e à decisão de plano |
| Implementador | `PASS`: `read_file`/`write_file`/`run_command` executados pela plataforma; teste passou |
| `plan-proof` | `PASS`: prova executada pela plataforma; `end_turn` não foi usado como conclusão |
| Efeito em disco | `PASS`: `math.mjs` mudou de implementação de subtração para soma |
| Cancelamento | `PASS`: `/api/cancel` encerrou o turno e deixou `busy=false` |
| Revisor | `NOT CONFIRMED` após a última correção da allowlist; a repetição foi bloqueada antes do turno |

Os hashes e o conteúdo foram verificados durante essa execução anterior, mas o
snapshot JSON atual foi sobrescrito pela tentativa final bloqueada e não repete
esses valores. Caminhos de workspace, IDs de sessão e conteúdo sensível não
são publicados.

## Fechamento E2E real — 2026-08-31

Após a liberação da cota, o servidor local iniciou e o discovery confirmou
`claude 2.1.251`. O fechamento foi executado com o CLI oficial autenticado,
`haiku` e `low`, sem ler ou copiar credenciais.

O turno mínimo respondeu por streaming incremental e terminou normalmente:

```json
{
  "model": "haiku",
  "effort": "low",
  "streamingDeltas": 1,
  "stopReason": "end_turn",
  "usage": {
    "inputTokens": 411,
    "outputTokens": 131,
    "cacheReadTokens": 0,
    "cacheWriteTokens": 0
  },
  "sessionPersistence": "none",
  "resumeOrContinueUsed": false
}
```

O resultado foi `FINAL_CLI_OK`. O subprocesso encerrou por EOF, sem
`--resume`/`--continue`, sem sessão persistida e sem erro pendente. O processo
não recebeu tools Claude, MCP, filesystem ou terminal:

```json
{
  "claudeTools": [],
  "mcpServers": [],
  "claudeFilesystem": false,
  "claudeTerminal": false
}
```

### Revisor

O fluxo real de consenso/implementação foi executado com Claude Code como
implementador e revisor. O implementador recebeu o plano aprovado, usou o
InteractionCard para `allow_once`, alterou `math.mjs` de `a - b` para `a + b`,
executou `npm test` pela plataforma e passou pelo `plan-proof`.

No estágio de revisão, Claude recebeu somente a política read-only. A leitura
foi executada por `PlatformActionExecutor`; `run_command` permaneceu permitido
pela política de revisão, e nenhuma proposta ou operação de escrita foi
observada. O hash permaneceu:

```text
antes da revisão: 11be55bbd5a62ca82288b7dd2a0ddec43f3f4dfb60d2d67486987c0660310f1d
depois da revisão: 11be55bbd5a62ca82288b7dd2a0ddec43f3f4dfb60d2d67486987c0660310f1d
```

O `git diff` do fixture já continha somente a alteração intencional do
implementador (`math.mjs`) e permaneceu idêntico antes/depois da revisão; o
revisor não adicionou nem removeu alterações. O parecer chegou como
`implementation_review/result`, sem mutação do workspace. Essa distinção é
mantida no relatório sanitizado: o diff da implementação não é confundido com
um diff produzido pelo revisor.

O InteractionCard foi exercitado no mesmo contrato web
`/api/turn` → `POST /api/interactions/:id`; seis decisões `allow_once` foram
registradas no ciclo e a política de revisão não habilitou escrita.

### Histórico do bloqueio 429

Uma tentativa anterior, antes da liberação da cota, recebeu `429`
(`api_error_status=429`) antes do primeiro turno. Esse evento continua
registrado como limitação externa da conta, mas não invalida o fechamento
posterior bem-sucedido e não foi tratado como falha do adapter.

## Permissões e ações

O contrato real da aplicação permanece:

```text
proposta estruturada do Claude
  → PlatformActionExecutor
  → política de path/allowlist
  → InteractionCard quando necessário
  → allow/deny/timeout/cancel
  → efeito ou negativa no transcript
  → resultado no contexto do próximo `claude -p`
```

Escritas em modo manual exigem decisão humana. Leitura segura e comandos
explicitamente allowlisted podem ser automáticos conforme a política do modo;
negações continuam registradas com motivo. O revisor usa `allowedKinds` sem
`write_file` e modo read-only. Nenhum modo interno do Claude concede
autorização.

## Verificação

`npm run check`: **PASS**.

A verificação após o fechamento compilou TypeScript/Vite e passou por 38
arquivos Vitest, 237 testes Vitest e todas as suítes Node registradas pelo
projeto. O build mantém
somente o aviso existente de chunk web acima de 500 kB.

O fingerprint contextual antes/depois está em
[`claude-code-platform-integration-fingerprint-20260831.json`](claude-code-platform-integration-fingerprint-20260831.json);
ele não contém credenciais. O relatório E2E de fechamento está em
[`claude-code-platform-finalization-e2e-20260831.json`](claude-code-platform-finalization-e2e-20260831.json).

## Gate da integração inicial

**GO**

As duas confirmações finais passaram: revisor read-only sem mutação e turno
mínimo real com streaming, `end_turn`, usage/cache e encerramento correto do
subprocesso. A integração Claude CLI está encerrada na plataforma atual. O ACP
permanece congelado como referência/fallback experimental e a Fase 4/futura
plataforma agêntica não foi iniciada.

## Atualização — retomada `--resume` e telemetria — 2026-08-31

Esta atualização não reabre nem amplia o spike ACP. O caminho principal do
Claude Code continua sendo:

```text
Consenso
  → ClaudeCodeCliAdapter
  → ClaudeCliTransport
  → `claude -p`
  → PlatformActionExecutor
```

### Contrato efetivo

O primeiro turno de cada sessão lógica inicia o CLI oficial com persistência
oficial, `--safe-mode`, `--tools ""`, `--output-format stream-json`,
`--verbose`, `--include-partial-messages`, modelo, esforço e prompt explícitos.
O adapter captura o `session_id`. Os turnos seguintes criam novo processo com
`--resume <session_id>` e enviam somente a informação incremental necessária.
`--no-session-persistence` é usado apenas no modo stateless do spike; não é
combinado com `--resume`. `--continue` nunca é usado.

Tools, MCP, filesystem e terminal do Claude permanecem desabilitados. Toda
ação segue sendo proposta pelo modelo e validada/executada pelo
`PlatformActionExecutor`, incluindo permissões, leitura, escrita, terminal,
testes e prova de conclusão.

O cache de sessão é separado por conversa e papel, incluindo participante
quando aplicável e a combinação de modelo/esforço. O cérebro não compartilha
sessão com participantes; implementador, revisor e Chat também têm sessões
próprias. Se um resume falhar, o adapter registra a causa, faz somente um
fallback controlado para uma sessão nova persistente e reconstrói o contexto
necessário; não há retry infinito nem fallback silencioso para contexto errado.

### Telemetria

Cada execução registra por papel chamadas, sessões novas, resumes, fallbacks,
processos, model turns, modelo, esforço, input/output, cache read/write, custo
reportado, duração, ações da plataforma, bytes do prompt e contexto composto.
O resumo estruturado é emitido como `claude_cli_usage_summary` no fluxo web e
fica disponível para auditoria sem alterar a UI.

### E2E real controlado

O script [claude-code-resume-production-e2e.mjs](../scripts/claude-code-resume-production-e2e.mjs)
e o [relatório sanitizado](claude-code-resume-production-e2e-20260831.json)
registram a coleta real com `claude 2.1.251` autenticado oficialmente.

| Cenário | Resultado observado |
| --- | --- |
| Chat, primeiro turno | `new`, streaming, `end_turn`, Haiku/low, input 415, output 76, custo reportado US$ 0,001824 |
| Chat, segundo turno | `resume` na mesma sessão, streaming, `end_turn`, input 547, output 55, custo reportado US$ 0,000822, contexto manual 0 B |
| Cancelamento | processo encerrado, stream fechado e `busy=false`, sem operação pendente |
| Debate curto | Opus/low, 1 participante, limite de 2 rodadas; 3 processos/model turns, cérebro `new` + `resume`, participante em sessão própria, resultado `reached` na rodada 1 |

No debate, o cérebro fez 2 chamadas e o participante 1, totalizando 3
processos/model turns. O total reportado foi input `6`, output `3604`, cache
read `727`, cache write `5857` e custo US$ `0,1527005`; os números são os
expostos pelo CLI e não são estimativas. O uso observado não foi anormal nessa
execução curta, mas não permite generalizar o comportamento de Opus para
debates longos.

### Gate da retomada

**RESUME PRODUCTION GO WITH LIMITATIONS**.

O `--resume` funciona no fluxo real do Consenso para Chat e debate: há
continuidade, sessão própria por papel, streaming, `end_turn`, usage/cache,
tools/MCP vazias e cancelamento saudável. A coleta também mostrou que uma
rodada de debate real gerou 3 chamadas: 2 do cérebro e 1 do participante; um
debate de 2–3 rodadas pode gerar chamadas adicionais conforme reparos e
decisões, sem mudança da lógica de consenso.

A limitação é de evidência, não um bloqueio funcional observado: o
implementador e o revisor não foram repetidos em E2E real específico de
`--resume` nesta coleta para preservar a cota. O fluxo funcional anterior, os
testes de isolamento de sessão e as regressões permanecem mantidos. Portanto o
modo stateless continua disponível, o ACP continua congelado e não houve
alteração no limite de rodadas nem política automática de troca de modelo.

`npm run check` após esta etapa passou com 38 arquivos Vitest, 244 testes
Vitest e todas as suítes Node registradas pelo projeto. O build manteve apenas
o aviso já existente sobre o chunk web acima de 500 kB.
