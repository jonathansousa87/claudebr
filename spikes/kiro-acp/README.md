# Spike Kiro ACP

Spike isolado para verificar se o `kiro-cli` pode ser consumido como um agente
ACP por um processo filho. O spike não integra o produto, não altera o registro
de providers e não acessa autenticação diretamente.

## Escopo e invariantes

- transporte JSON-RPC 2.0 delimitado por newline sobre `stdin`/`stdout`;
- `stderr` separado para logs;
- `shell: false` e nenhum `--trust-all-tools` ou `--trust-tools`;
- capacidades de filesystem e terminal anunciadas como `false`;
- requests de `session/request_permission` recebem `reject_once` quando essa
  opção existe; sem opção de rejeição, recebem `cancelled`;
- nenhum token, cookie, header ou conteúdo de `~/.kiro` é inspecionado ou
  incluído no relatório; o ambiente herdado é apenas repassado ao processo
  filho para que o próprio CLI mantenha sua autenticação normal;
- o agente falso é o caminho offline e nunca usa a autenticação do Kiro.

## Fluxo verificado pelo cliente

1. `spawn('kiro-cli', ['acp', ...])` com streams separados.
2. `initialize` com `protocolVersion: 1`, capacidades sem ferramentas e
   `clientInfo` do spike.
3. A primeira tentativa não envia `initialized`. Se `session/new` falhar, uma
   segunda execução nova repete o fluxo com a notificação `initialized` antes
   de `session/new`.
4. `session/new` usa `cwd` absoluto e `mcpServers: []`.
5. `session/prompt` tenta o campo ACP v1 `prompt` primeiro. Em erro JSON-RPC
   `-32602`, tenta a variante documentada pelo Kiro, `content`.
   Quando `initialize.agentCapabilities.promptCapabilities.image` é `true`,
   o mesmo campo aceita o bloco ACP v1 `{type: "image", data, mimeType}`;
   não é uma nova RPC nem uma tentativa de enviar o marcador textual da UI.
6. O leitor aceita as três formas JSON-RPC: response correlacionada por `id`,
   notification sem `id` e request do agente com `method` e `id`.
7. O streaming aceita `session/update` com
   `sessionUpdate: "agent_message_chunk"` e a variante Kiro
   `session/notification` com `type: "AgentMessageChunk"`.
8. O prompt termina somente com a response que contém `stopReason`.
9. `session/close` só é enviado quando `agentCapabilities.sessionCapabilities.close`
   é anunciado.
10. O encerramento fecha `stdin`, aguarda `close`, envia `SIGTERM` depois do
    timeout e só usa `SIGKILL` como último recurso.

## Mensagens mínimas

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocolVersion": 1,
    "clientCapabilities": {
      "fs": {"readTextFile": false, "writeTextFile": false},
      "terminal": false,
      "auth": {"terminal": false}
    },
    "clientInfo": {"name": "claudebr-kiro-acp-spike", "version": "0.1.0"}
  }
}
```

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "session/new",
  "params": {"cwd": "/absolute/project/path", "mcpServers": []}
}
```

```json
{
  "jsonrpc": "2.0",
  "id": 3,
  "method": "session/prompt",
  "params": {
    "sessionId": "<session-id>",
    "prompt": [{"type": "text", "text": "<prompt>"}]
  }
}
```

O request de permissão é respondido sem aprovação automática:

```json
{
  "jsonrpc": "2.0",
  "id": 900,
  "result": {"outcome": {"outcome": "selected", "optionId": "<reject-option>"}}
}
```

## Métricas

O relatório JSON impresso por `run.js` contém, por tentativa:

| Campo | Significado |
| --- | --- |
| `processStartMs` | tempo para criar o filho |
| `initializeMs` | duração de `initialize` |
| `sessionCreateMs` | duração de `session/new` |
| `ttfbMs` | prompt até o primeiro chunk de texto |
| `promptDurationMs` | prompt até a response final |
| `shutdownMs` | início do EOF até `close` |
| `streamChunkCount` | quantidade de chunks de mensagem do agente |
| `responseCharacters` | caracteres recebidos nos chunks, sem estimar tokens |
| `exitCode` / `exitSignal` | término do processo, separado do resultado lógico |
| `usage` | payload real de `usage_update` ou `unavailable` |

## Execução

```bash
npm exec tsc -- -p spikes/kiro-acp/tsconfig.json
node --test spikes/kiro-acp/.dist/client.test.js
node spikes/kiro-acp/.dist/run.js --cwd "$(pwd)"
npm run check
```

O último comando é manual e pode consumir a autenticação/cota do Kiro. O
script nunca aprova ferramentas e o prompt padrão não solicita ferramentas.
Para diagnóstico explícito, usar:

```bash
node spikes/kiro-acp/.dist/run.js --diagnostic
```

Isso configura somente as variáveis documentadas pelo Kiro para logs e captura
wire em `/tmp/kiro-acp-debug.log` e `/tmp/kiro-acp-wire.jsonl`, além de passar
`--verbose` ao CLI.

As variações do engine são execuções independentes:

```bash
node spikes/kiro-acp/.dist/run.js --agent-engine v1
node spikes/kiro-acp/.dist/run.js --agent-engine v2
node spikes/kiro-acp/.dist/run.js --agent-engine v3
node spikes/kiro-acp/.dist/run.js --model <id-real-listado-pelo-kiro>
```

O spike não inventa IDs de modelo. A seleção é uma flag de spawn; não é
tentada uma chamada de protocolo `session/set_model` ou
`session/set_config_option`.

## Testes offline

`fake-agent.mjs` cobre handshake, exigência opcional de `initialized`, sessão,
as duas variantes de prompt e streaming, fragmentação de stdout, response fora
de ordem, request de permissão, erro JSON-RPC, JSON inválido, timeout, saída
não zero e EOF limpo. `client.test.ts` verifica esses comportamentos sem
acessar o Kiro real.

## Resultado e limitações

As primeiras execuções dentro do sandbox falharam porque o Kiro não conseguia
criar o lock em `.kiro/sessions/cli`. Em um ambiente normal e gravável, a
validação real foi concluída em 2026-08-29 com `kiro-cli` 2.19.0:

| Execução | Resultado observado |
| --- | --- |
| `--agent-engine v2` | `session/new` OK, `prompt` OK, 4 chunks, `stopReason: end_turn`, EOF limpo, exit `0` |
| `--agent-engine v2 --model claude-haiku-4.5` | `session/new` OK, `prompt` OK, 10 chunks, `stopReason: end_turn`, EOF limpo, exit `0` |
| `--diagnostic --agent-engine v2` | repetiu o ciclo; o log registrou `TurnEnd` 7 vezes |

Nas três execuções bem-sucedidas, a variante real foi o campo `prompt` e o
streaming `session/update`. A notificação `initialized` não foi enviada e o
ciclo funcionou; em uma tentativa anterior, quando enviada, ela foi rejeitada
com `-32601` (método desconhecido). Portanto, ela não faz parte do contrato
obrigatório observado no Kiro 2.19.0. O modelo `claude-haiku-4.5` foi obtido
da lista emitida pelo próprio CLI e o relatório confirmou seleção por flag de
spawn (`--model`), sem chamada de protocolo.

O runtime anunciou `sessionClose: false`, então o cliente não enviou
`session/close`; o encerramento observado foi EOF, com `exitCode: 0`. A versão
real não emitiu `usage_update` nem usage no `PromptResponse`, portanto o
relatório mantém `usage: unavailable` sem estimar tokens. Não foram habilitados
trust flags, gateways, proxies ou leitura de credenciais.

O gate do transporte está encerrado. O adapter canônico foi extraído em
`src/kiro-acp.ts`, mantendo a versão do `kiro-cli` fixada e as variantes
observadas como contrato. A suíte raiz valida o adapter contra este mesmo
`fake-agent.mjs`.

O Kiro documenta atualmente `session/notification`, `AgentMessageChunk` e
`TurnEnd`, enquanto a especificação ACP v1 usa `session/update`,
`agent_message_chunk` e uma response final com `stopReason`. O relatório fixa a
variante observada no runtime instalado, em vez de escolher uma divergência por
suposição.

A integração definitiva deve usar o `KiroAcpClient` somente com o contrato
observado: `initialize`, `session/new`, `session/prompt` com `prompt`, updates
ACP/Kiro, `stopReason`, `--model` no spawn e EOF. Quando a capability real de
imagem estiver anunciada, `prompt` também carrega blocos ACP v1 de imagem. O
adapter não envia `initialized`, não chama `session/close` e não tenta
`session/set_model`.

## Adapter extraído

`src/kiro-acp.ts` exporta `KiroAcpClient` e mantém a camada de transporte
JSON-RPC reutilizável sem acoplar o Kiro ao registro de providers. O contrato
principal é:

```ts
const client = new KiroAcpClient({ model: '<id-real>', agentEngine: 'v2' })
const initialize = await client.initialize()
const session = await client.newSession('/absolute/project/path')

for await (const event of client.promptStream(session.sessionId, '...')) {
  // session_update chega durante o streaming; prompt_end traz stopReason.
}

await client.close() // stdin.end() → SIGTERM/SIGKILL somente como fallback
```

O campo `prompt` é sempre a primeira tentativa. A variante `content` só é
usada como fallback de compatibilidade quando o agente responde `-32602`. As
extensões do Kiro são preservadas como updates normalizados e requests
JSON-RPC genéricos, sem criar métodos de protocolo que não foram observados.

Depois da extração, uma execução real do módulo com `kiro-cli` 2.19.0 repetiu
os dois gates: v2 e v2 com `claude-haiku-4.5` criaram a sessão, entregaram
chunks por `session/update`, terminaram com `stopReason: end_turn` e fecharam
por EOF com exit code `0`.

Na mesma versão, `initialize` também retornou `promptCapabilities.image: true`,
`audio: false` e `embeddedContext: false`. Por isso a integração encaminha
imagens e texto inline no `session/prompt`, mas não afirma suporte a PDF ou a
outros blocos que não foram observados.

## Adapter de chat

O primeiro consumidor de domínio foi extraído em `src/kiro-adapter.ts`. Uma
instância representa um participante da conversa: `start()` cria o processo e
a sessão uma vez, `run()` reutiliza essa sessão e `close()` delega o EOF ao
`KiroAcpClient`. O modelo continua sendo selecionado somente por `--model` no
spawn, e o engine usado pelo adapter é o v2 validado.

O adapter converte os eventos para o vocabulário já consumido pelo chat:
`agent_message_chunk`/`AgentMessageChunk` vira `claude_delta`, chamadas de
ferramenta ACP/Kiro viram `activity` e o evento `done` só sai depois do
`prompt_end` com `stopReason`. `TurnEnd` é preservado como extensão do cliente,
mas não substitui a resposta final. O prompt recebe a mesma
`PORTUGUESE_RESPONSE_INSTRUCTIONS` dos outros runtimes.

Os quinze testes offline de `src/kiro-adapter.test.ts` passam. Uma execução real
do adapter com `kiro-cli` 2.19.0 e `claude-haiku-4.5` criou a sessão, entregou
10 deltas via `session/update`, terminou com `stopReason: end_turn`, reportou
`usage: unavailable` sem estimar tokens e encerrou por EOF com exit code `0`.

## Integração no Consenso

Depois da validação real do Chat, o produto passou a aceitar Kiro como
respondente de opinião no modo Consenso. O debate chama o mesmo `KiroAdapter`
usado pelo Chat, portanto mantém a sessão por conversa/assento/modelo, o
streaming de chunks e a seleção por `--model` no processo filho. A fase do
debate é publicada como `kiro` e a resposta participa do veredicto por
`CONSENSO: SIM/NÃO`.

Na Fase B4 do plano unificado, Kiro também passou a ser uma opção explícita de
cérebro do Consenso. O servidor encaminha a abertura, as objeções e a revisão
do plano pela mesma porta `runConsensusDebate` usada por Claude e Codex; o
harness interno do Kiro não substitui `plan_decision`, `review_decision` ou a
implementação. A seleção continua vindo do catálogo real e o modelo continua
chegando ao processo somente por `--model`.

A integração determinística offline cobre cérebro Kiro com respondente Claude
ou Kiro, síntese após objeção, `CONSENSO: SIM/NÃO`, portão humano e `done`.
O E2E real dessa fase ainda depende do workspace autenticado e gravável.

Em 2026-08-29, uma execução real do Consenso foi aceita na plataforma com
`claude-sonnet-5` como cérebro, um participante Claude/Haiku e o participante
Kiro usando `auto`, que era o modelo retornado pelo catálogo real do Kiro. O
Kiro foi exibido como opinião (`auto · auto`) e respondeu junto com os demais
participantes. `auto` representa a seleção automática do Kiro; não é um modelo
Claude escolhido diretamente pela plataforma.

## Integração no Chat

As Fases 2–3 consumem o adapter sem duplicar JSON-RPC. No Chat, cada par
conversa/assento/modelo mantém um `KiroAdapter` em memória: a primeira pergunta
faz `initialize` + `session/new`, as seguintes reutilizam a sessão, e o shutdown
fecha por EOF. `claude_delta`, atividades e `stopReason` entram no stream já
existente do produto; as atividades carregam `speakerRuntime: "kiro"` para não
serem confundidas com Claude.

No Chat, o Kiro pode entrar como cérebro direto ou como participante de opinião.
O cérebro usa `access: "repo-write"` sob allowlist e decisão humana por
operação; nenhuma permissão é concedida automaticamente. Participantes Kiro no
Chat continuam em `access: "opinion"`, `repo-read` permanece exclusivo do
Consenso e `access: "repo"` continua rejeitado nesse fluxo. Operações Kiro fora
da allowlist ou fora do workspace continuam negadas antes da interação. O
seletor mostra um grupo Kiro baseado exclusivamente em
`kiro-cli chat --list-models --format json`. Quando o CLI existe mas a listagem
exige autenticação ou falha, a sidebar ainda informa a versão e o grupo exibe
um erro nomeado, sem inventar ids de modelo.

O E2E real da Fase 4 foi aceito em ambiente autenticado e gravável: o
participante Kiro respondeu no Chat e a sessão foi consumida pelo fluxo real da
plataforma. A validação real posterior do Consenso também foi aceita com
Claude como cérebro e Kiro como respondente, sem alterar o contrato ACP. A
execução real do Kiro como cérebro direto no Chat é o próximo gate de ambiente;
o caminho offline já está coberto pelo orquestrador, endpoint e UI.

## Política posterior de `repo-read` e `repo-write`

O deny-all descrito neste spike continua sendo a política do transporte
isolado. As Fases B1, B2 e B3 de `docs/PLANO-kiro-papeis-catalogo-unificado.md`
adicionam a política de domínio em `src/kiro-adapter.ts`: participantes Kiro
`repo-read` no Consenso e o revisor de implementação Kiro podem pedir Read,
Glob, Grep, listagem de diretórios, `git diff` ou `git status`; o implementador
efêmero usa `repo-write` e acrescenta escrita no workspace e comandos explícitos
de teste/build e Git. Tudo passa por `cwd` canonicalizado e decisão humana
explícita; operações fora da allowlist são negadas com log. Essa evolução não
altera o contrato ACP validado acima. B1, B2 e B3 têm cobertura offline; os gates
E2E reais de leitura, revisão e implementação ainda precisam ser executados com
o Kiro autenticado e capturas registradas.

## Implementador posterior de `repo-write`

Na Fase B3 de `docs/PLANO-kiro-papeis-catalogo-unificado.md`, a escolha de
implementação pode apontar para um modelo Kiro descoberto pelo CLI. O servidor
cria um adapter efêmero com `access: "repo-write"`, encaminha escrita/comandos
ao mesmo cartão de permissão humana e publica as atividades com
`speakerRuntime: "kiro"`. A sessão é fechada por EOF após a implementação;
revisão e prova continuam sendo etapas do orquestrador, não responsabilidades
novas do transporte ACP.

## Fontes oficiais consultadas

- Kiro ACP: <https://kiro.dev/docs/cli/acp/>
- ACP v1 overview: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/overview.mdx>
- ACP v1 schema: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/v1/schema.json>
- JSON-RPC 2.0: <https://www.jsonrpc.org/specification>
- Node.js `child_process`: <https://nodejs.org/download/release/v22.23.2/docs/api/child_process.html>
