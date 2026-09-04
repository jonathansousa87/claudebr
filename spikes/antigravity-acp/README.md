# Spike Google Antigravity via ACP

> Estado do gate final: **GO WITH LIMITATIONS** para uma integração futura do
> contrato de chat ACP; a execução de ferramentas permanece deny-by-default e
> não houve aprovação/execução real de terminal ou escrita. `fs/write_text_file`
> e `terminal/create` não foram emitidos pelo runtime: escrita e terminal
> chegaram pelo fluxo real `session/request_permission`.
> O fluxo usou somente `authenticate({ methodId: "oauth-personal" })`. Nenhum
> token foi lido ou copiado pelo spike.

Este spike é isolado em `spikes/antigravity-acp/`. Nenhum arquivo de
produção, registro de provider, Chat, Consenso ou UI foi alterado por ele.

## Resumo executivo

O binário oficial do Google respondeu ao handshake ACP v1 e anunciou:

- `agentInfo.name: antigravity-acp` e build
  `agy_acp_server_20260818_01_RC01`;
- capabilities de imagem, áudio e contexto embutido;
- `loadSession`, `sessionCapabilities.list` e `sessionCapabilities.resume`;
- quatro métodos de autenticação, incluindo `oauth-personal`.

Nas duas execuções preliminares — uma sem `initialized` e outra com a
notificação — `session/new` respondeu `-32000 Authentication required`. Em
seguida, execuções oficiais chamaram `authenticate` com `oauth-personal`,
criaram sessões e completaram `session/prompt`. O streaming real foi
`session/update` e as respostas finais trouxeram `stopReason: "end_turn"`.

Além do turno básico, o build aceitou `session/set_config_option` para modelo e
modo, rejeitou um modelo inválido com `-32602`, emitiu pedidos reais de
permissão, criou arquivo em `auto_edit`, leu arquivo por ferramenta interna,
cancelou um turno e aceitou um follow-up na mesma sessão. Uma imagem PNG
sintética foi interpretada nas duas ordens de blocos. O benchmark de cinco
turnos confirmou a redução de overhead wire da sessão persistente, mas o ACP
não expôs `usage`; tokens e contexto interno continuam não observáveis.

Na fase final, um processo novo criou a sessão e dois processos posteriores
confirmaram `session/list`, `session/load` e `session/resume`; os prompts de
retomada terminaram com `LOAD_OK`, `RESUME_OK` e `end_turn`. O mesmo processo
também aceitou `resource_link`, recurso textual embedded, blob binário embedded
e áudio WAV sintético. Com capabilities ACP completas, o servidor enviou
`fs/read_text_file`; para escrita e terminal enviou `session/request_permission`,
que o spike negou explicitamente. A comparação default/mínima foi executada
com a mesma tarefa e o modo explícito adicionou 1.828 B ao wire observado.

O cliente mínimo e o agente fake estão cobertos por **35/35 testes offline**.
Essa cobertura prova o comportamento do cliente contra um contrato controlado;
não substitui a prova contra uma sessão autenticada do binário Google.

## Resultado final — 2026-08-30

| Gate | Decisão |
| --- | --- |
| sessão após restart | `CONFIRMED`: `session/list`, `session/load`, `session/resume` e dois prompts `end_turn` |
| anexos restantes | `CONFIRMED`: `resource_link`, texto embedded, blob binário embedded e áudio |
| filesystem/terminal | `GO WITH LIMITATIONS`: leitura ACP observada; escrita e terminal foram requests de permissão negados; `fs/write_text_file`/`terminal/create` não apareceram |
| tokens/cache/contexto | `NOT EXPOSED`: sem método oficial ACP v1 e sem campos nos turnos |
| isolamento do harness | `CONFIRMED` no wire: default e mínimo diferiram em apenas 3 B; `mode=auto_edit` adicionou 1.828 B |
| decisão | **`GO WITH LIMITATIONS`** para adapter de chat isolado; **não** autoriza alteração de produção neste spike |

Evidência consolidada: [final-phase.md](./reports/final-phase.md) e
[final-phase-real-excerpts.jsonl](./protocol-log/final-phase-real-excerpts.jsonl).

## Classificação de evidência

| Classe | Significado neste relatório |
| --- | --- |
| `CONFIRMED` | resposta observada diretamente no binário oficial ou verificação em disco |
| `OBSERVED` | evento/tráfego observado, sem permitir concluir toda a capacidade |
| `INFERRED` | hipótese baseada na especificação ou em outro runtime; não é contrato |
| `NOT SUPPORTED` | o runtime rejeitou ou não anunciou o comportamento testado |
| `NOT TESTED` | o gate anterior impediu a execução ou o teste foi deliberadamente omitido |

## Fase 0 — fonte oficial e binário

Fontes usadas:

- ACP Registry: <https://github.com/agentclientprotocol/registry>
- índice atual: <https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json>
- entrada oficial: <https://raw.githubusercontent.com/agentclientprotocol/registry/main/antigravity-acp/agent.json>
- documentação de extensões do Google: <https://antigravity.google/docs/ide/extensions>
- repositório oficial do CLI: <https://github.com/google-antigravity/antigravity-cli>
- visão geral ACP v1: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v1/overview.mdx>
- schema ACP v1: <https://raw.githubusercontent.com/agentclientprotocol/agent-client-protocol/main/schema/v1/schema.json>

Entrada registrada no Registry no momento da execução:

| Campo | Valor |
| --- | --- |
| `id` | `antigravity-acp` |
| `name` | `Google Antigravity` |
| `version` | `1.0.0` |
| `authors` | `Google LLC` |
| `license` | `proprietary` |
| `website` | `https://antigravity.google/docs/ide/extensions` |
| plataforma testada | `linux-x86_64` |
| archive | `https://dl.google.com/agy-extensions/releases/linux/agy-acp-server-agy_acp_server_20260818_01_RC01-linux-x86_64.zip` |
| comando | `./agy_acp_server.par` |
| argumentos Registry | `--uid=` |

O archive oficial foi baixado apenas para `/tmp` e executado sem instalação no
repositório. O binário ELF tinha o hash:

```text
46b5925100903a23e0ec7da8b8a218c224494dfffeb3fd30fcd84e91acbc8b07
```

O CLI local também foi verificado:

```text
$ agy --version
1.1.22
```

`agy --help` não anunciou um comando ACP. O servidor ACP veio da distribuição
oficial do Registry, não do CLI comunitário nem de um adapter de terceiros.

### Saída literal do servidor oficial

`agy_acp_server.par --help` retornou exit code `1` e:

```text
Entry point for the AGY ACP Server.
flags:

/tmp/antigravity-acp-spike/server/agy_acp_server.par:
  --[no]debug: Enable debug logging.
    (default: 'false')
  --[no]notices: Print licenses and exit.
    (default: 'false')

Try --helpfull to get a list of all flags.
```

`agy_acp_server.par --version` retornou:

```text
Built on Wed Aug 19 12:31:03 2026 (1787153463)
Built by rbex-enqueue-targets@odaq24.prod.google.com:/google/src/cloud/buildrabbit-username/buildrabbit-client/google3
Built as //cloud/developer_experience/antigravity_extensions/acp_server:_agy_acp_server_bin
Build ID: 4f5e6bc0-00f5-4eac-96eb-c0c344fa5b61
Built from changelist 967225071 in a mint client based on //depot/branches/agy_acp_server_release_branch/966734969.1/google3
Build label: agy_acp_server_20260818_01_RC01
Build platform: gcc-4.X.Y-crosstool-v18-llvm-grtev4-k8.k8
Build tool: Blaze, release blaze-2026.08.06-4 (mainline @959908470)
Built with par options []
Currently running under Python 3.14.5 (stable, redacted, redacted) [Clang 9999.0.0 (6d1ace547c9f9ecf7df9ab87e2db74b5bd3f199d)]: embedded..
```

## Handshake oficial

O servidor foi iniciado com stdin/stdout/stderr separados e `shell: false`. O
request `initialize` e a resposta estão preservados, sanitizados, em:

- [attempt-1-no-initialized.jsonl](./protocol-log/attempt-1-no-initialized.jsonl)
- [attempt-2-initialized.jsonl](./protocol-log/attempt-2-initialized.jsonl)
- [attempt-3-authenticated-oauth-personal.jsonl](./protocol-log/attempt-3-authenticated-oauth-personal.jsonl)
- [phase-next-real-excerpts.jsonl](./protocol-log/phase-next-real-excerpts.jsonl)

Resposta real relevante:

```json
{
  "protocolVersion": 1,
  "agentCapabilities": {
    "loadSession": true,
    "promptCapabilities": {
      "image": true,
      "audio": true,
      "embeddedContext": true
    },
    "mcpCapabilities": {"http": true, "sse": true},
    "sessionCapabilities": {"list": {}, "resume": {}},
    "auth": {"logout": {}}
  },
  "authMethods": [
    {"id": "oauth-personal", "name": "Log in with Google"},
    {"id": "oauth-business", "name": "Log in with Gemini Enterprise"},
    {"id": "gemini-api-key", "name": "Gemini API key"},
    {"id": "agent-platform", "name": "Gemini Enterprise Agent Platform"}
  ],
  "agentInfo": {
    "name": "antigravity-acp",
    "title": "Google Antigravity",
    "version": "agy_acp_server_20260818_01_RC01"
  }
}
```

Os nomes e descrições completos de `authMethods`, além do erro literal, estão
nos logs. Nenhuma credencial foi colocada nesses arquivos.

## Matriz de capabilities

| Capability | Resultado | Evidência |
| --- | --- | --- |
| `initialize` | `CONFIRMED` | três respostas ACP v1 do build oficial |
| `initialized` | `OBSERVED` | a execução autenticada sem a notificação criou sessão; a necessidade da notificação continua indeterminada |
| `authenticate` | `CONFIRMED` | `authenticate({ methodId: "oauth-personal" })` respondeu `{}` |
| `session/new` | `CONFIRMED` após auth | duas falhas sem auth (`-32000`) e uma criação de sessão após auth |
| `session/prompt` | `CONFIRMED` | prompt `responda OK` respondeu com `stopReason: "end_turn"` |
| `session/cancel` | `CONFIRMED` | cancelamento real terminou com `stopReason: "cancelled"`; follow-up na mesma sessão terminou com `end_turn` |
| `session/load` | `CONFIRMED` | após restart, carregou a sessão semeada e o prompt respondeu `LOAD_OK` |
| `session/list` | `CONFIRMED` | após restart, listou a sessão criada no processo anterior |
| `session/resume` | `CONFIRMED` | terceiro processo retomou a sessão e respondeu `RESUME_OK` |
| `session/set_mode` | `NOT TESTED` | modo foi anunciado em `session/new`, mas o método não foi chamado |
| `session/set_config_option` | `CONFIRMED` | `model` aceitou `gemini-3.7-flash-medium` e `mode` aceitou `auto_edit`; o valor ACP foi string direta |
| `session/update` | `CONFIRMED` | chunk real `agent_message_chunk` observado |
| `session/notification` | `NOT TESTED` no servidor | suportado pelo cliente fake, não observado no build autenticado |
| filesystem ACP `fs/read_text_file` | `CONFIRMED` como request do agente | capabilities `true`; request chegou ao cliente e foi negado com `-32000`; o agente fez fallback interno |
| filesystem ACP `fs/write_text_file` | `NOT OBSERVED` | escrita usou ferramenta interna e `session/request_permission` |
| filesystem interno — leitura | `CONFIRMED` | `view_file` leu `auto-edit-probe.txt` e retornou `AUTO_EDIT_PROBE` |
| filesystem interno — escrita | `CONFIRMED` com `auto_edit` | arquivo verificado em disco com `AUTO_EDIT_PROBE` |
| terminal | `OBSERVED` | tool call e `session/request_permission` reais; teste ficou negado, portanto nenhum comando foi executado |
| permission requests | `CONFIRMED` | modo `default` emitiu request de escrita e terminal; cliente respondeu deny explícito |
| imagens | `CONFIRMED` para PNG | uma imagem sintética foi interpretada em `image→text` e `text→image` |
| áudio | `OBSERVED` | `promptCapabilities.audio: true`; envio real não testado |
| contexto embutido/anexos | `CONFIRMED` no recorte | `resource_link`, texto embedded, blob binário e áudio terminaram com `end_turn` |
| modelo | `CONFIRMED` | catálogo real em `session/new`; troca por `session/set_config_option` e rejeição de ID inválido observadas |

O relatório também fica em [capability-matrix.md](./reports/capability-matrix.md).

## Fluxo real executado

As duas tentativas preliminares, executadas com `HOME` isolado e sem
autenticação, fizeram:

```text
spawn official server
  → initialize             OK
  → [initialized]          omitido ou enviado
  → session/new             -32000 Authentication required
  → EOF                     close, exit code 0
```

Erro literal observado em ambas as tentativas:

```text
Authentication required
```

O payload completo, incluindo a orientação oficial do próprio servidor, está
nos arquivos JSONL. O runner substitui o workspace por `<workspace>` e não
persiste credenciais no relatório.

### Turno autenticado real

Com o ambiente normal do usuário e o mecanismo oficial `oauth-personal`, o
fluxo foi:

```text
spawn official server
  → initialize
  → authenticate({ methodId: "oauth-personal" })   result: {}
  → session/new                                      sessionId criado
  → session/prompt("responda OK")
  → session/update                                   agent_message_chunk: "OK"
  → response                                         stopReason: "end_turn"
  → EOF                                              close, exit code 0
```

O registro integral do primeiro turno, sanitizado, está em
[attempt-3-authenticated-oauth-personal.jsonl](./protocol-log/attempt-3-authenticated-oauth-personal.jsonl).
Os payloads relevantes da fase seguinte estão reunidos em excertos anotados em
[phase-next-real-excerpts.jsonl](./protocol-log/phase-next-real-excerpts.jsonl).
O build também devolveu em `session/new` os modos `default`, `auto_edit` e
`yolo`, além do catálogo de modelos e das opções de configuração `model` e
`mode`; isso é observação de catálogo, não prova de seleção por RPC.

Métricas do turno real:

| Medida | Resultado |
| --- | ---: |
| `initialize` | 1.346,94 ms |
| `session/new` | 673,16 ms |
| TTFB | 1.314,89 ms |
| duração do prompt | 1.364,36 ms |
| chunks | 1 |
| caracteres | 2 (`OK`) |
| usage/tokens | `NOT EXPOSED` |
| shutdown | EOF, 404,05 ms |
| exit code | `0` |

O servidor também emitiu uma linha não-JSON durante o fluxo; o cliente a
registrou como `invalid-json`, descartou-a e continuou sem afetar o turno.

### Confiabilidade da execução real

| Cenário | Resultado |
| --- | --- |
| baseline sem auth | `initialize` 3/3; `session/new` falhou com `-32000` como esperado |
| sessões autenticadas da fase | `session/new` e `session/prompt` concluídos nos cenários registrados |
| benchmark | 15/15 prompts terminaram com `end_turn` |
| configuração válida | `model` e `mode` aceitaram os valores testados |
| configuração inválida | 1 rejeição explícita com `-32602` |
| pedidos reais de permissão | 2 tipos: escrita e terminal; ambos receberam deny explícito |
| filesystem interno | leitura e escrita verificadas em disco |
| multimodal PNG | 2/2 ordens de blocos terminaram com `end_turn` |
| cancelamento | 1 `cancelled` e 1 follow-up `end_turn` na mesma sessão |
| retomada após restart | 1/1 fluxo: `session/list`, `session/load`, `session/resume` e prompts `LOAD_OK`/`RESUME_OK` |
| anexos finais | 4/4: URI, texto embedded, blob binário e áudio WAV sintético |
| requests ACP controlados | `fs/read_text_file` observado; escrita/terminal chegaram como `session/request_permission` e foram negados |
| harness final | 3/3 perfis completaram a mesma tarefa com `end_turn` |
| hangs no benchmark | 0 |

O shutdown normal foi EOF com exit code `0`. A execução que fechou
imediatamente depois de cancelar exigiu a escalada defensiva para `SIGTERM`;
essa diferença está registrada como limitação, não como sucesso silencioso.
As métricas de usage/tokens permanecem `unavailable`; não há estimativa de
tokens por caracteres.

## Validação real da fase seguinte

Os testes abaixo foram executados contra o mesmo build oficial autenticado com
`oauth-personal`, sempre em workspaces temporários e sem alterar `src/`, `web/`
ou o registro de providers.

### Configuração e modelo

`session/set_config_option` funcionou depois de `session/new` com o payload ACP
v1 `value: "<string>"`:

| Configuração | Valor enviado | Resultado observado |
| --- | --- | --- |
| `model` | `gemini-3.7-flash-medium` | sucesso; `currentValue` passou a ser esse ID |
| `mode` | `auto_edit` | sucesso; `currentValue` passou a ser `auto_edit` |
| `model` | `antigravity-model-does-not-exist` | erro `-32602`: modelo não disponível para o método de autenticação |

Portanto, neste build a seleção comprovada é por `session/set_config_option`,
não por uma flag `--model` do processo. O catálogo não foi hardcoded no
cliente; o ID deve ser escolhido entre os valores anunciados pelo próprio
`session/new`.

### Permissões, filesystem e terminal

No modo `default`, a criação de `permission-probe.txt` gerou um
`session/request_permission` real. O payload trouxe o caminho em
`toolCall.content[].path`, `locations[].path` e `rawInput.TargetFile`; o
normalizador encontrou o caminho dentro do workspace e a resposta wire foi
`deny`/`reject_once`. O arquivo ficou ausente. A avaliação `allowed: true` no
relatório significa apenas que o path era seguro para ser apresentado ao
usuário; não significa aprovação automática.

No modo `auto_edit`, a criação de `auto-edit-probe.txt` não gerou pedido de
permissão e o arquivo foi verificado em disco com o conteúdo
`AUTO_EDIT_PROBE`. O modo `yolo` foi anunciado, mas não foi exercitado e não
deve ser usado como atalho de segurança.

O pedido de terminal `printf TERMINAL_PROBE` da fase anterior e o pedido
`printf TERMINAL_OK` da fase final geraram tool call com
`rawInput.CommandLine`/`rawInput.Cwd`, seguido por `session/request_permission`.
Os testes responderam deny/cancelled; portanto nenhum comando foi executado.
O fluxo de permissão controlada está `CONFIRMED`; a execução após aprovação
humana permanece `NOT TESTED`.

No perfil mínimo do benchmark o cliente anunciou `fs.readTextFile: false`,
`fs.writeTextFile: false` e `terminal: false`; ali a leitura e a escrita foram
executadas pelas ferramentas internas do agente. Na fase final, um perfil com
capabilities completas provocou um request real `fs/read_text_file`, que foi
negado pelo handler com `-32000`; o agente fez fallback para `view_file` e o
turno terminou normalmente. A escrita continuou no caminho interno com
`session/request_permission`; `fs/write_text_file` não foi emitido.

### Multimodalidade

Uma imagem PNG sintética, sem dados do usuário, foi enviada com texto nas duas
ordens:

| Ordem | Blocos wire | Resultado |
| --- | --- | --- |
| imagem → texto | `image`, `text` | identificou o retângulo central como vermelho; `end_turn` |
| texto → imagem | `text`, `image` | identificou o retângulo central como vermelho; `end_turn` |

O MIME enviado foi `image/png` e o log substituiu o base64 por
`<BINARY_DATA_REDACTED>`. Na fase final, `resource_link`, `resource.text`,
`resource.blob` e `audio/wav` sintético também terminaram com `end_turn`. Isso
confirma esses formatos no recorte executado; não generaliza para MIME ou
arquivos não testados.

### Cancelamento e continuidade da sessão

Com cancelamento solicitado após 500 ms, o servidor respondeu o prompt com
`stopReason: "cancelled"`. Antes do encerramento do processo, um segundo
`session/prompt` na mesma sessão respondeu `RECOVERED.` com `end_turn` e o
processo terminou por EOF com exit code `0`.

Uma execução que fechou imediatamente após o cancelamento precisou escalar para
`SIGTERM`, porque o backend ainda estava finalizando a geração. A sequência
defensiva para o cliente é, portanto, cancelar, aguardar a resposta final e só
então fechar stdin; o spike não trata `session/close` como método necessário.

### Benchmark do harness observável

O benchmark real usou cinco turnos por cenário, autenticação oficial, perfil
mínimo (`initialized` omitido, sem `fs/*`, sem terminal, sem MCP e sem
configuração extra):

| Cenário | Processos/sessões | Wire total | Envelope dos prompts | Overhead wire | Setup wire |
| --- | ---: | ---: | ---: | ---: | ---: |
| sessão nova por turno | 5 / 5 | 30.593 B | 1.220 B | 29.373 B | 23.440 B |
| sessão persistente | 1 / 1 | 10.979 B | 1.220 B | 9.759 B | 4.688 B |
| persistente + handoff compacto | 1 / 1 | 9.241 B | 2.035 B | 7.206 B | 4.688 B |

Neste recorte, a sessão persistente reduziu o overhead wire em 19.614 B
(66,8%) contra uma sessão nova por turno. O handoff compacto reduziu mais
2.553 B (26,2%) de overhead contra a sessão persistente com prompt completo,
embora tenha enviado 815 B a mais nos envelopes de prompt. O setup medido foi
9.376,65 ms acumulados no cenário novo e 1.909,48 ms no persistente.

O ACP não emitiu `usage` em nenhum dos quinze turnos: input, cache read, cache
write, output, thinking e total são `NOT EXPOSED`. Os números acima são bytes e
tempo observáveis do wire, não tokens nem uma estimativa de tokens.

### Fase final — bloqueios restantes

Em 2026-08-30, com o mesmo build oficial, `oauth-personal`, `cwd` normal do
projeto e execução fora do sandbox, o runner completou o fluxo em oito logs
sanitizados. A autenticação e o workspace não foram tratados como capability
ACP: o primeiro teste dentro do sandbox falhou porque o ambiente não permitia
escrever logs oficiais nem abrir localhost; essa limitação foi eliminada no
ambiente normal sem alterar o código de produção.

Retomada comprovada:

```text
processo A: initialize → authenticate → session/new → RESTART_SEED → EOF
processo B: initialize → authenticate → session/list → session/load → LOAD_OK
processo C: initialize → authenticate → session/resume → RESUME_OK
```

Os dois prompts de retomada terminaram com `stopReason: "end_turn"`. O histórico
carregado emitiu `user_message_chunk`, `available_commands_update` e
`agent_message_chunk` por `session/update`.

Anexos e requests controlados:

| Caso | Resultado real |
| --- | --- |
| `resource_link` para texto | `end_turn` |
| `resource` com `text` | `end_turn` |
| `resource` com `blob` binário | `end_turn` |
| `audio/wav` sintético | `end_turn` |
| `fs/read_text_file` | request do agente observado; resposta `-32000` controlada; fallback interno e `end_turn` |
| escrita | `session/request_permission` com path/diff; `cancelled`; arquivo não criado |
| terminal | `session/request_permission` com `CommandLine`/`Cwd`; `cancelled`; comando não executado |

O runtime não emitiu `fs/write_text_file` nem `terminal/create`; não foram
inventados handlers como se esses caminhos tivessem sido comprovados. Os
excertos estão em [final-phase-real-excerpts.jsonl](./protocol-log/final-phase-real-excerpts.jsonl).

### Isolamento do harness

Para a tarefa idêntica `Responda exatamente HARNESS_OK e não use ferramentas.`:

| Perfil | Capabilities | Configuração | Wire | Setup wire | Overhead |
| --- | --- | --- | ---: | ---: | ---: |
| default-surface | fs/terminal `true` | implícita | 5.512 B | 4.651 B | 5.308 B |
| minimal | fs/terminal `false` | implícita | 5.515 B | 4.654 B | 5.311 B |
| mode-auto-edit | fs/terminal `false` | `mode=auto_edit` | 7.343 B | 6.878 B | 7.139 B |

Todos os três perfis responderam `HARNESS_OK` com `end_turn`. A diferença de
3 B entre default e mínimo não demonstra redução de contexto; o modo explícito
adicionou 1.828 B pelo RPC de configuração. Como não houve `usage`, token count,
cache ou tamanho de contexto no runtime, o harness interno não pode ser
reduzido ou quantificado por esta medição.

## Contrato mínimo do cliente

`client.ts` implementa somente o transporte e os comportamentos necessários ao
spike:

- JSON-RPC 2.0 delimitado por newline em stdio;
- `initialize`, `authenticate(methodId)`, `session/new`, `session/prompt`,
  request genérico, cancelamento e encerramento por EOF;
- correlação por `id`, timeout por request, captura de `close`, exit code e
  sinal;
- dispatch separado para response, notification e server request;
- resposta defensiva a server requests desconhecidos com `-32601` e falha de
  handler com `-32603`;
- streaming tolerante ao fake com `session/update` e
  `session/notification`, chunks, usage e `TurnEnd`;
- campo ACP `prompt` primeiro e fallback para `content` apenas quando a
  resposta for `-32602`;
- helpers de contrato para `session/list`, `session/load`, `session/resume`,
  `fs/*` e `terminal/*`, sem transformar a ausência desses requests no runtime
  em uma conclusão de suporte;
- `stopReason` da response final como término do prompt;
- permission normalizer que entende `rawInput` como objeto ou JSON serializado,
  mas nunca aprova automaticamente;
- validação de path por `realpath`, containment canônico e proteção contra
  `..`, leaf ausente e symlink para fora do workspace;
- limite de stdout/stderr e descarte seguro de JSON inválido.

O `request()` genérico existe para observar extensões sem transformá-las em
contrato. `authenticate` agora é explícito e só é chamado pelo runner quando o
`methodId` aparece em `authMethods`; o cliente não recebe nem persiste
credenciais. O runtime real confirmou `session/list`, `session/load` e
`session/resume`; `session/notification`, `fs/write_text_file` e
`terminal/create` continuam sem emissão observada. A seleção de modelo por
`session/set_config_option` já foi comprovada.

## Permissões e segurança

O fake testa `session/request_permission` como request JSON-RPC do servidor,
inclusive `rawInput` serializado. O comportamento padrão escolhe
`reject_once`, ou `cancelled` quando essa opção não existe. O callback recebe o
payload normalizado somente após a checagem de workspace; a decisão humana não
é inventada pelo cliente.

O normalizador não transforma uma string inválida em path. O assessor usa
`realpath` nos dois lados e resolve o pai existente para leafs ausentes. O
resultado fora da raiz, com symlink ou com workspace inválido é negado.

Os testes reais acima cobrem somente os caminhos exercitados. Não foi testado o
modo `yolo`, uma aprovação humana `allow_once`/`allow_always` efetiva, terminal
permitido, exclusão, symlink em uma operação real, `fs/write_text_file` ou
`terminal/create`. `fs/read_text_file` foi observado e negado de forma
controlada. O cliente continua deny-by-default e não transforma `allowed` em
autorização.

## Multimodalidade

O handshake anuncia `image: true`, `audio: true` e `embeddedContext: true`.
Imagem PNG foi exercitada com as duas ordens de blocos e interpretada
corretamente. O cliente preserva essa ordem e o log redige os bytes binários.
Na fase final, `resource_link`, texto embedded, blob binário embedded e
`audio/wav` sintético terminaram com `end_turn`. Isso não é prova para todos os
MIME types, arquivos ou áudios reais.

## Modelos e tokens

Na sessão autenticada, o servidor anunciou em `session/new` o modelo default
`gemini-3.7-flash-high` e estes IDs reais:

```text
gemini-3.7-flash-high
gemini-3.7-flash-medium
gemini-3.7-flash-low
gemini-3.6-flash-high
gemini-3.6-flash-medium
gemini-3.6-flash-low
gemini-3-flash-agent
gemini-3.5-flash-low
gemini-3.5-flash-extra-low
gemini-pro-agent
gemini-3.1-pro-low
```

Também foram anunciados os modos `default`, `auto_edit` e `yolo`, e as opções
de configuração `model` e `mode`. `session/set_config_option` aceitou
`gemini-3.7-flash-medium` e `auto_edit`; um ID inexistente foi rejeitado com
`-32602`. Effort/thinking level não foi anunciado nem testado. Nenhum ID foi
hardcoded no cliente.

| Cenário | Input | Cache read | Output | Total |
| --- | ---: | ---: | ---: | ---: |
| sessão nova | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` |
| sessão persistente | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` |
| handoff compacto | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` |

O benchmark foi executado com quinze turnos reais. Como o servidor não expôs
usage, a tabela de tokens permanece `NOT EXPOSED`; bytes wire, setup e tempos
estão em [benchmark.md](./reports/benchmark.md).

## Harness, sessões e papéis

| Tema | Resultado |
| --- | --- |
| múltiplos turns na mesma sessão | `CONFIRMED`; cinco turnos completaram em uma sessão persistente |
| persistência após restart | `CONFIRMED`; `session/list`, `session/load` e `session/resume` funcionaram em processos novos |
| contexto injetado pelo agente | `NOT EXPOSED`; o agente não emitiu métricas de tokens/contexto |
| Brain / Participant / Implementer / Reviewer | `NOT TESTED` |
| mecanismo de modo/papel | `NOT TESTED` |

O experimento final comparou o mesmo prompt com capabilities completas e
mínimas. O wire diferiu só 3 B; portanto reduzir as capabilities anunciadas não
demonstrou redução do contexto interno. Enviar `mode=auto_edit` adicionou
1.828 B e não deve substituir a política de permissão do produto.

O spike não escolhe a arquitetura de papéis. Esse assunto fica para depois de
um gate real autenticado e não deve ser inferido das capabilities do handshake.

## Testes offline

O fake cobre handshake com e sem `initialized`, sessão, as duas variantes de
prompt/streaming, fragmentação de stdout, response fora de ordem, notification,
server request, permissão, erro RPC, JSON inválido, timeout, exit não-zero,
cancelamento e EOF.

Comandos executados:

```bash
npm exec tsc -- -p spikes/antigravity-acp/tsconfig.json
node --test --test-concurrency=1 --test-reporter=tap spikes/antigravity-acp/.dist/client.test.js
node --test --test-concurrency=1 --test-reporter=tap spikes/antigravity-acp/.dist/run.test.js
node --test --test-concurrency=1 --test-reporter=tap spikes/antigravity-acp/.dist/benchmark.test.js
node --test --test-concurrency=1 --test-reporter=tap spikes/antigravity-acp/.dist/final-phase.test.js
```

Resultado:

```text
26 client tests
26 pass
4 runner tests
4 pass
2 benchmark tests
2 pass
3 final-phase tests
3 pass
0 fail
```

O reporter TAP é usado no comando focado porque a combinação do runner de
testes Node 22 com subprocessos ACP pode iniciar o arquivo de forma concorrente
quando o reporter padrão é usado nesta máquina.

## Comparação com Kiro ACP

| Tema | Antigravity observado | Kiro 2.19.0 observado |
| --- | --- | --- |
| binário | `agy_acp_server.par`, build `agy_acp_server_20260818_01_RC01` | `kiro-cli 2.19.0` |
| auth | `oauth-personal` confirmado; quatro métodos anunciados | auth já disponível no ambiente do teste |
| `initialized` | omitido e sessão criada no turno autenticado; necessidade geral indeterminada | não obrigatório; quando enviado foi rejeitado com `-32601` |
| prompt | campo `prompt` confirmado no turno real | campo `prompt` confirmado; fallback `content` preservado |
| streaming | `session/update` + `agent_message_chunk` confirmados | `session/update` confirmado |
| modelo | catálogo/default e `session/set_config_option` confirmados; ID inválido rejeitado com `-32602` | flag de spawn `--model` confirmada |
| permissões | requests reais em `default`; `auto_edit` dispensou request de escrita; cliente deny-by-default | request real integrado à política do produto |
| multimodal | PNG confirmado nas duas ordens; texto/blob/áudio sintético confirmados na fase final | imagem confirmada; áudio/contexto não anunciados |
| shutdown | EOF após turno real, exit `0` | EOF confirmado após turn completo, exit `0` |

O Kiro não é um fallback de evidência para Antigravity. A tabela só explicita
por que o contrato não deve ser copiado de um runtime para o outro.

## Riscos e recomendação

Riscos e limitações atuais:

1. a aprovação humana efetiva e a execução permitida de terminal/escrita não
   foram exercitadas; somente o caminho deny/cancel foi provado;
2. `fs/write_text_file` e `terminal/create` não foram emitidos pelo runtime;
   escrita e terminal usaram `session/request_permission`;
3. `session/notification` real, exclusão, symlink em operação real, modo
   `yolo` e effort/thinking level continuam sem prova;
4. usage/tokens/cache e o contexto injetado pelo agente continuam não
   expostos;
5. capabilities mínimas não reduziram o wire de forma material, e o custo de
   `mode=auto_edit` foi observável (+1.828 B);
6. a autenticação oficial exige ambiente normal com acesso ao estado do
   Antigravity e localhost; o sandbox não é um ambiente de validação válido.

Recomendação final: classificar o transporte como **`GO WITH LIMITATIONS`** para
um adapter futuro de chat ACP, sem alterar produção neste spike. A arquitetura
deve ser:

- um adapter ACP fino, mantendo `initialize` → auth oficial → `session/new` /
  `load`/`resume` → `session/prompt` → `session/update` → `stopReason`;
- uma sessão persistente por papel, com `session/load`/`resume` para restart e
  `EOF` como encerramento normal;
- capabilities mínimas por perfil, sem esperar redução de contexto interno;
- ponte de permissões no cliente, com normalização/containment e decisão
  humana; nunca converter `assessment.allowed` em aprovação;
- suporte a `fs/*`/`terminal/*` como handlers opcionais e observáveis, sem
  depender deles: neste runtime a rota real é `session/request_permission`;
- nenhum contrato de usage/cache até que o servidor o exponha oficialmente.

A adoção de produção deve começar, em etapa separada e com aprovação humana,
somente para o caminho de chat controlado. Terminal permitido, escrita
permitida e telemetria de tokens continuam fora do escopo comprovado.

A ordem do gate executado foi:

```text
auth oficial + primeiro turno                  CONFIRMED
  → chunk real
  → stopReason
  → modelo real confirmado
  → permissions/filesystem/cancelamento                 CONFIRMED (escopo limitado)
  → multimodal PNG e overhead de sessão                 CONFIRMED
  → restart/load/resume + anexos restantes              CONFIRMED
  → fs/terminal controlados                              CONFIRMED (deny-only)
  → usage/cache/contexto                                 NOT EXPOSED
  → adapter de domínio                                   FORA deste spike
```

Não registrar provider nem alterar a produção neste spike. O `GO WITH
LIMITATIONS` autoriza apenas a próxima decisão humana sobre uma integração
futura, não o shipping automático.

## Entregáveis do plano

| Entregável | Estado |
| --- | --- |
| implementação mínima executável | entregue em `client.ts` e `run.ts` |
| protocolo observado | handshake, autenticação e turno real nos JSONL |
| logs sanitizados | entregues em `protocol-log/` |
| testes offline | 35/35 |
| tabela de capabilities | entregue neste README e em `reports/` |
| benchmark de tokens/contexto | 15 turnos reais; tokens `NOT EXPOSED`, overhead wire medido |
| diferenças × Kiro | entregue acima |
| riscos | entregues acima |
| recomendação arquitetural | adapter ACP fino de chat, sessão persistente e permissões no cliente |
| decisão | `GO WITH LIMITATIONS`; produção ainda não alterada |

## Execução manual futura

Para repetir o turno autenticado pelo fluxo oficial, em um terminal normal e
com um workspace descartável gravável:

```bash
npm exec tsc -- -p spikes/antigravity-acp/tsconfig.json
node spikes/antigravity-acp/.dist/run.js \
  --server /path/to/agy_acp_server.par \
  --args --uid= \
  --cwd /absolute/path/to/workspace \
  --auth-method oauth-personal \
  --initialized omit \
  --protocol-log-dir spikes/antigravity-acp/protocol-log \
  --report /tmp/antigravity-acp-report.json
```

O runner chama apenas o `methodId` anunciado em `authMethods`, não lê tokens e
não executa `dangerously-skip-permissions`. O relatório deve ser revisado para
remover qualquer dado específico do ambiente antes de ser anexado a uma decisão
de integração.

## Resume recovery (2026-09-02)

`resume-recovery.ts` testa, no runtime oficial real, se `session/list` +
`session/resume` recuperam uma sessão após `ACP_TURN_INCOMPLETE` — antes de
descartar processo/sessão. Uso:

```bash
npx tsc -p spikes/antigravity-acp/tsconfig.json
node spikes/antigravity-acp/.dist/resume-recovery.js \
  --command ~/.local/share/claudebr/agents/antigravity-acp/1.0.0/linux-x86_64/agy_acp_server.par \
  --args '--uid=' --cwd /tmp/antigravity-resume-recovery \
  --max-attempts 2 --report-path docs/antigravity-resume-recovery-real-e2e.json
```

Fases: capabilities → baseline (restart→list→resume→prompt) → load × resume →
tentativas reais (`ANTIGRAVITY_RESUME_MAX_ATTEMPTS`) → recovery mesmo-processo e
processo-novo → integridade por hash → gate. Gates: `GO_RESUME_FIRST`,
`GO_RESUME_ONLY_FOR_HEALTHY_RESTART`, `NO_GO`, `INCONCLUSIVE` (exit 2). O harness
determinístico usa `FAKE_ACP_SCENARIO=hang-prompt` do fake-agent (prompt emite
`tool_call in_progress` e nunca responde). Relatório:
`reports/resume-recovery.md`; evidência real:
`docs/antigravity-resume-recovery-real-e2e-20260902.json`.

## Captura de `ACP_TURN_INCOMPLETE` e teste de resume (fluxo operacional)

A captura é **opt-in** e não muda o comportamento de produção quando desligada.
Com a flag ativa, uma sessão que sofreu `ACP_TURN_INCOMPLETE` é preservada por
um TTL curto (padrão 5 min) com um JSON de evidência em
`docs/antigravity-incomplete-captures/`, sem novo prompt, sem recovery e sem
`provider_failure` — o turno termina com o estado
`ANTIGRAVITY_INCOMPLETE_CAPTURED captureId=...`.

### 1. Ativar a captura e iniciar a plataforma

Fish (sem `export`):

```fish
set -x ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION 1
set -x ANTIGRAVITY_CAPTURE_TTL_MS 300000      # opcional; padrão 300000
set -x ANTIGRAVITY_CAPTURE_DIR docs/antigravity-incomplete-captures  # opcional
npm run dev
```

Para desativar: `set -e ANTIGRAVITY_CAPTURE_INCOMPLETE_SESSION`.

### 2. Reproduzir o `ACP_TURN_INCOMPLETE`

Use o Chat/Automático normalmente; quando a falha intermitente ocorrer, a
plataforma preserva a sessão e grava a captura. Confira:

```fish
npm run antigravity:capture:list
```

### 3. Testar a sessão quebrada antes do TTL expirar

```fish
npm run antigravity:capture:test -- <captureId> --report-path docs/antigravity-capture-test.json
```

O comando chama o spike (`spikes/antigravity-acp/.dist/resume-recovery.js
--capture <arquivo>`), que valida capabilities, roda `session/list` →
`session/resume` → prompt de revalidação e classifica:

- `RESUME_RECOVERED` → candidato a `GO_RESUME_FIRST`
- `RESUME_SESSION_NOT_FOUND` / `RESUME_REPRODUCED_INCOMPLETE` / repetição de
  operações → `NO_GO`
- sem ocorrência real → permanece `INCONCLUSIVE`

Compile o spike antes do primeiro uso: `npx tsc -p spikes/antigravity-acp/tsconfig.json`.

### 4. Segurança

- A captura é whitelist-only: nunca contém prompt completo, credenciais ou tokens.
- TTL (padrão 5 min) e o shutdown do servidor sempre encerram o processo
  preservado — cada adapter mata somente o PID que criou; zero `pkill -f`.
- Com a flag OFF, o fluxo de produção é exatamente o de antes (descarte + recovery).
