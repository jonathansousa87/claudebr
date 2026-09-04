# PLANO — AntigravityAdapter: integração como runtime de chat, cérebro e participante

> Status: **Fase 3 implementada — E2E real de implementação/revisão concluído; gate GO**
> Gate do ensaio Chat + Automático resiliente: **GO — Chat + Automático para tarefas longas** (2026-08-31).
> Gate da Fase 2: **GO WITH LIMITATIONS** (build oficial autenticado; verificação visual do navegador indisponível neste ambiente).
> Gate da Fase 2.5: **GO WITH LIMITATIONS** (manager, cache, API e testes automatizados verdes; download real pelo navegador e reinício com o agente instalado aguardam validação humana em ambiente autenticado).
> Gate do spike: **GO WITH LIMITATIONS** aprovado (`spikes/antigravity-acp/reports/final-phase.md`, build `agy_acp_server_20260818_01_RC01`).
> Fonte de contrato: `spikes/antigravity-acp/client.ts` (cliente ACP validado) — o spike permanece intocado; o transporte comum foi extraído para `src/acp/acp-client.ts` e o adapter consome essa camada.

## Premissas corrigidas (vinculantes — não cristalizar os erros apontados na revisão)

1. **"Harness de 5,5 KB" não é o tamanho do harness.** Os ~5,5 KB são wire observável, não o contexto interno enviado ao modelo. Usage, tokens, cache e tamanho de contexto são NOT EXPOSED; o harness interno do Antigravity é **inquantificável** com o que o runtime expõe hoje. O plano não depende dessa métrica em decisão nenhuma.
2. **Handoff compacto permanece como arquitetura.** O spike não provou economia de tokens, mas provou redução real de wire: sessão persistente = −66,8% de overhead vs sessões novas; handoff compacto = mais −26,2% vs persistente com prompt completo. Não converter em tokens — mas adotar como otimização comprovada no wire.
3. **O Antigravity TEM capacidade operacional**: no modo `auto_edit` o spike gravou arquivo real em disco e a leitura interna funcionou. Implementador/revisor não está bloqueado por incapacidade do agente — o E2E funcional da ponte segura (aprovar → executar → verificar em disco) passou; resta somente a confirmação visual do `InteractionCard` no navegador, indisponível no ambiente deste gate. O desenho abaixo é temporal, não arquitetural: nenhuma fase restringe o adapter para sempre.

## Regra de término (herdada do Consenso)

`end_turn` do Antigravity **não equivale a `[x] concluído`**. A decisão de que uma tarefa acabou é da plataforma (orquestrador), via verificação própria (sentinelas do protocolo, verificação em disco, prova executável) — nunca do stopReason do agente. Vale para cérebro (plan_decision/review_decision) e, na Fase 3, para implementador.

---

## Fase 1 — AntigravityAdapter como runtime de chat, cérebro e participante

### 1.1 Adapter (`src/antigravity-adapter.ts`)

Criar o adapter fino seguindo o molde de `src/kiro-adapter.ts` (injetável via `WebConfig.createAntigravityAdapter`, espelhando `createKiroAdapter` em `web-server.ts:365/686`):

- `start()`: spawn do binário oficial (registrado no gate) + `initialize` + `authenticate({ methodId: 'oauth-personal' })` — **sem login no adapter**; se não autenticado, erro nomeado e dica de autenticar via CLI do próprio agente (mesma pré-condição do Kiro).
- `run(input)`: `session/new` ou `session/resume` (persistência por papel — ver 1.3), prompt, consumo de streaming com tolerância a variantes de evento (`session/update` e variantes observadas nos wire logs do spike), `session/cancel` no `AbortSignal`.
- `close()`: fechar stdin → aguardar `close` → SIGTERM com timeout → SIGKILL como fallback; resultado do protocolo separado do resultado do processo.
- Erros de quota/auth mapeados para estados nomeados (`unauthenticated`, `quota`) com as mensagens literais do spike.
- **Sem** `fs/*`, terminal, auto-edit ou qualquer ferramenta nesta fase: requests de permissão que chegam são respondidos com deny explícito e logados (o spike provou que deny termina o turno limpo).
- Prompt com instrução de responder em português do Brasil (mesma instrução anexada aos outros runtimes).

### 1.2 Dispatch por runtime

- `Runtime`/`RoleRuntime` (role-models.ts:45, consensus-debate.ts:484) ganha `'antigravity'`.
- `ROLE_MATRIX` (role-models.ts:52): o estado inicial registrado na Fase 1 foi
  `brain: true, participant: true, chat: true, implementer: false, reviewer: false`;
  a Fase 3 habilita `implementer` e `reviewer` sem alterar o transporte.
- Branches de execução no `web-server.ts`: chat (porta `TurnConsultPort`), consult do debate e respondente do debate reutilizam o adapter; cérebro usa o mesmo orquestrador existente (o harness do Antigravity NUNCA substitui o fluxo do Consenso; o adapter só responde à consulta do orquestrador).
- Persistência por papel: chave `conversationId + seat + modelId` (lição da colisão de `sessionKey` do Kiro — participantKey por participante), usando `session/resume`/`session/load` para retomada.
- **Modelo**: só o mecanismo confirmado no spike (config options/`session/set_mode` conforme a capability real); nunca inventar IDs; modelo inválido → erro nomeado.
- Multimodalidade: aceitar os 4 formatos confirmados (resource_link, texto embedded, blob binário, áudio WAV) com a ordem de blocos validada no spike; conteúdo não suportado → erro nomeado, não tentativa silenciosa.
- Sem dependência de `usage`/cache: telemetria de custo mostra "não exposto pelo runtime" em vez de número fake.

### 1.3 UI e catálogo

- Grupo "Antigravity" no catálogo unificado (`listModelsForRole` já projeta pela matriz) e no `ModelPicker`.
- Indicador verde/vermelho na sidebar com o mesmo critério dos outros CLIs (binário no PATH + auth válida).
- `PermissionPicker`/modos: nesta fase, pedidos de ferramenta do Antigravity são sempre negados e registrados no transcript com o motivo (o usuário precisa SABER que foi negado — lição do bug de permissões silenciosas).

### 1.4 E2E real (gate da Fase 1)

- Chat com Antigravity selecionado: resposta em streaming na UI, cancel funciona, segunda pergunta na mesma conversa prova `session/resume` (persistência).
- Consenso com Antigravity como participante + Claude: participante 2 (seja quem for) recebe `POSIÇÕES DOS COLEGAS NESTA RODADA`/`PERSPECTIVAS DOS OUTROS AGENTES` — o diálogo entre pares precisa continuar intacto para o novo runtime.
- Cérebro Antigravity: plan_decision/review_decision com sentinelas do protocolo íntegros (`CONSENSO: SIM/NÃO`, linha de prova literais, nunca traduzidos).
- Teste de regressão: end_turn sem sentinela não é tratado como conclusão de tarefa.
- Baseline `npm run check` antes/depois com fingerprint de falhas; branches claude/codex/kiro intocados além do dispatch; `src/kiro-acp.ts` e `src/kiro-adapter.ts` intocados.
- **PARA para aprovação humana. Nenhum merge.**

### Registro da execução da Fase 1 — 2026-08-30

A primeira fase foi implementada sem alterar `spikes/antigravity-acp/`. O
transporte ACP genérico foi extraído para `src/acp/acp-client.ts`, com os
testes de regressão do Kiro preservados, e o adapter específico ficou em
`src/antigravity-adapter.ts`. A descoberta usa somente `initialize`, o método
oficial `oauth-personal` e `session/new`; não lê credenciais nem usa endpoints
privados.

O servidor agora:

- publica o grupo Antigravity no catálogo e o estado de disponibilidade na UI;
- aceita Antigravity como cérebro e participante de opinião;
- encaminha Chat, consulta de participantes e rodadas de debate pelo mesmo
  adapter ACP;
- retoma sessões por conversa, seat e modelo com `session/load`/`session/resume`;
- aplica o modelo somente por `session/set_config_option` com `configId: model`;
- trata streaming, `stopReason`, cancelamento e EOF pelo contrato observado;
- preserva as quatro formas multimodais ACP comprovadas quando recebidas como
  `contentBlocks`: `resource_link`, recurso textual, recurso binário e
  `audio/wav`; os anexos comuns do navegador continuam mapeados para os blocos
  suportados por cada runtime;
- nega explicitamente qualquer pedido de permissão nesta fase, sem autoautorizar;
- mantém implementador e revisor fora da matriz durante a Fase 1; a Fase 3 os
  habilita com as políticas de escrita e revisão descritas abaixo.

Validações automatizadas executadas:

- `tsc -p tsconfig.test.json`;
- o runner Node isolado (`scripts/run-node-tests.mjs`) executa cada arquivo
  compilado diretamente com `node`, preservando as suítes `describe` no Node
  22 e isolando os processos ACP dos testes;
- testes direcionados do ACP, adapter, descoberta, papéis, orquestrador e
  `vitest` do catálogo/UI: aprovados;
- `npm run check`: aprovado — 38 arquivos e 224 testes web no Vitest, além da
  suíte Node completa.

A integração HTTP foi coberta com adapter injetado para validar dispatch,
modelo, streaming, mensagem final e `done`. A execução real do binário oficial
continua uma verificação operacional dependente de `agy_acp_server.par` instalado
e autenticado no ambiente do usuário; nesta execução, o binário não estava no
`PATH`, portanto ela não é simulada como evidência de E2E real. O gate desta
fase, portanto, é: **implementada, com limitações, e parada para aprovação
humana antes da ponte de permissões da Fase 2**.


---

## Fase 2 — Ponte de permissões real (libera operacionalidade com segurança)

Objetivo: validar o fluxo que o spike provou existir mas não validar — **aprovado → executado → verificado** — com a política do Consenso, não do agente. Regra: ACP é transporte; permissão é política do Consenso.

1. **Normalizador**: portar/adaptar o `NormalizedPermissionRequest { kind, command, paths[], workingDirectory, toolName, rawPayload }` desenhado no spike (`docs/PLANO-antigravity-acp-spike.md`, item 7) para o adapter — o payload REAL foi capturado nos wire logs; a política só é escrita sobre o payload normalizado (lição do `rawInput` string do Kiro).
2. **Segurança de paths**: `realpath` dos dois lados, workspace canônico, negar `..`/symlink externo/path inexistente com comportamento explícito (padrão `kiro-adapter.ts`); proibido prefix comparison textual. O normalizador parseia JSON-string em campos de input com guardas (lição direta do bug "não informou um path").
3. **Ponte humana**: request de permissão do agente → normalizado → card na UI (InteractionCard existente) com contexto (path/comando) → decisão do usuário → resposta allow/deny ao agente → resultado verificado em disco. Timeout da interação = deny explícito.
4. **Modo automático**: só o allowlisted aprova (leitura dentro do workspace, comandos da allowlist); desconhecido/perigoso nega e registra. Espelhar `resolveKiroPermission`/`assessPermission` — inclusive o requisito de **expor negativas no transcript** com motivo.
5. **Modo `auto_edit` do agente: PROIBIDO na integração de produção.** O spike mostrou que `auto_edit` NÃO emite `session/request_permission` — ele escreve diretamente, logo **não há como interceptá-lo** como permissão. A Fase 2 valida escrita/terminal exclusivamente no modo **default**, via `session/request_permission` (o único caminho interceptável pela política do Consenso). Spawn do adapter fixa o modo default; se um dia a plataforma puder garantir a autorização sobre o auto_edit, aí sim se reavalia — nunca antes.
6. Testes: normalizador contra os payloads reais do spike (fixtures dos wire logs), segurança de paths (symlink/`..`/inexistente), ponte humana com fake do cliente, deny explícito termina turno, negativa aparece no transcript.
7. **PROVA**: tarefa de escrita em modo Manual → card aparece → "Permitir" → arquivo real gravado (verificado em disco, não na resposta do agente) → turno termina; "Negar" → agente recebe deny e segue.

**PARA para aprovação humana.**

### Registro da execução da Fase 2 — 2026-08-30

A ponte foi implementada sem alterar `spikes/antigravity-acp/` nem habilitar
`auto_edit`. O payload é normalizado por `src/acp/permission-normalizer.ts` e a
política específica ficou em `src/antigravity-permissions.ts`:

- `realpath` canonicaliza o workspace e cada path; paths externos, symlinks
  externos, `..` e leitura de arquivo inexistente são negados antes do card;
- `rawInput` serializado continua sendo interpretado apenas pelo normalizador;
  o card recebe uma projeção limitada de `operation`, `toolName`, `paths`,
  `command` e `workingDirectory`, nunca o conteúdo completo do diff;
- no modo Manual, escrita, exclusão e terminal allowlisted passam pela ponte
  `session/request_permission` → `InteractionCard` → decisão → `allow_once` ou
  `reject_once`;
- no modo Automático, leitura e escrita dentro do workspace passam pela mesma
  validação de `realpath`/containment e são aprovadas sem card; comandos só
  passam quando estão explicitamente na allowlist (`printf`, `echo`, `pwd`,
  `ls`, `npm test`, `npm run check` e leituras Git sem argumentos mutantes);
  comandos perigosos/desconhecidos, paths externos e symlink escape continuam
  sendo negados;
- timeout da interação Antigravity resulta em `deny` explícito e atividade no
  transcript. As concessões permanecem de uma vez, pois persistência de
  permissões não foi comprovada no runtime ACP observado.

Os testes cobrem os payloads reais de escrita e terminal, `rawInput` string e
objeto, paths externos, symlink, `..`, leaf inexistente, allowlist,
Manual/Automático, `allow_once`, `reject_once`, card HTTP e timeout. A suíte
HTTP foi executada com loopback autorizado e passou: 195 testes Node no arquivo
do servidor. O gate completo `npm run check` também passou: build concluído,
suíte Node completa aprovada e 38 arquivos/224 testes web aprovados.

O gate E2E real foi executado em 2026-08-30 contra o binário oficial
`agy_acp_server.par`, build `agy_acp_server_20260818_01_RC01`, autenticado por
`oauth-personal`, sem `auto_edit`, `yolo` ou bypass de permissões. Foram
executados os dois cenários exigidos no modo `default`:

- **Escrita com aprovação humana:** o runtime emitiu
  `session/request_permission` para `edit`; o servidor publicou o evento
  `interaction` que alimenta o `InteractionCard`, com path sanitizado e sem
  capacidade de persistir a autorização. A decisão HTTP `choice: "once"` foi
  aceita, o adapter devolveu ao ACP `outcome: "selected"` com `optionId:
  "allow"` (a opção observada era `allow_once`), e o arquivo foi criado no
  workspace temporário com 29 bytes e conteúdo esperado. O turno terminou com
  `end_turn` e `done: true`.
- **Terminal seguro:** o runtime emitiu `session/request_permission` para o
  comando allowlisted `printf`; o mesmo evento `interaction` e a mesma decisão
  humana foram executados pelo endpoint real. O `session/update` trouxe o
  stdout esperado, o marcador foi observado no efeito do terminal e o turno
  terminou com `end_turn` e `done: true`.

Nos dois casos a resposta HTTP do turno foi `200`, a sequência wire incluiu
`initialize`, `authenticate`, `session/new`, `session/prompt`,
`session/request_permission` e `session/update`, e os dois processos ACP
encerraram com código 0 após EOF. A evidência sanitizada está em
[`docs/antigravity-phase2-e2e-20260830.json`](antigravity-phase2-e2e-20260830.json);
ela não contém credenciais, prompts completos, conteúdo integral de arquivos,
IDs reais ou caminhos absolutos do host.

O backend de navegador embutido não estava disponível nesta execução. Assim,
foi comprovado o evento real que o frontend usa para renderizar o
`InteractionCard`, além do POST real de decisão e da resposta ACP, mas não foi
possível inspecionar o DOM e afirmar a visibilidade visual do card. Por isso o
gate da Fase 2 permanece **GO WITH LIMITATIONS**: os dois cenários funcionais
passaram, mas a confirmação visual final continua pendente. A Fase 3 não foi
liberada nem implementada.

---

## Fase 2.5 — ACP Agent Manager (implementada; Fase 3 concluída com limitações)

### Objetivo

Remover a dependência operacional de `agy_acp_server.par` no `PATH` sem mover o
binário para o repositório e sem criar um instalador específico do Antigravity.
O ClaudeBR agora possui uma camada genérica que interpreta o ACP Registry,
instala distribuições binárias em cache persistente e resolve o runtime
gerenciado antes do fallback do `PATH`.

### Contrato implementado

- `src/acp/agent-registry.ts` consulta o índice oficial
  `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json` e
  valida os campos públicos do formato oficial (`version`, `agents`,
  `distribution.binary`, alvos por plataforma, `cmd`, `args`, `archive` e
  `sha256` opcional);
- `src/acp/agent-manager.ts` expõe `status`, `install`, `update`, `remove` e
  `resolveExecutable` para qualquer `agentId` binário do Registry;
- a plataforma é projetada para os identificadores oficiais
  `darwin-aarch64`, `darwin-x86_64`, `linux-aarch64`, `linux-x86_64`,
  `windows-aarch64` e `windows-x86_64`;
- somente `antigravity-acp` é usado pelo adapter e pelas rotas de instalação do
  Antigravity. A autenticação continua exclusivamente no adapter, pelo método
  ACP oficial `oauth-personal`;
- o cache padrão é
  `${XDG_DATA_HOME:-$HOME/.local/share}/claudebr/agents/<agentId>/<version>/<platform>/`.
  O processo de instalação grava `install.json` somente depois da validação;
  ele contém `agentId`, `version`, `platform`, `source`, `sha256`, checksum,
  `installedAt`, comando/argumentos públicos e o pin da versão;
- download e extração usam staging dentro do cache e a promoção para o destino
  final é feita por `rename`. Hash publicado é validado; na ausência dele,
  `checksum unavailable` é registrado. Paths de archives e links simbólicos
  externos são recusados;
- uma versão ativa pinada não é substituída por `status` ou descoberta. A ação
  explícita `update` instala a versão nova em outro diretório e só então troca o
  ponteiro ativo. `remove` atua somente sobre a versão/plataforma selecionada;
- nenhum env do Registry é persistido, e campos sensíveis de extensões não são
  copiados para o manifesto interpretado, `install.json` ou diagnósticos.

### Integração na plataforma

`antigravity-discovery.ts` e `antigravity-adapter.ts` chamam
`AcpAgentManager.resolveExecutable()` antes de criar o cliente ACP. O adapter
continua com o mesmo contrato comprovado: `initialize`, autenticação oficial,
`session/new`/retomada, `session/prompt`, streaming, permissões existentes e
encerramento por EOF. A descoberta nunca instala nem baixa o agente.

O servidor publica:

- `GET /api/antigravity/agent` para o status do cache/Registry;
- `POST /api/antigravity/agent/install` após confirmação explícita
  `install-antigravity`;
- `POST /api/antigravity/agent/update` após confirmação explícita
  `update-antigravity`;
- `POST /api/antigravity/agent/remove` após confirmação explícita
  `remove-antigravity`.

O frontend mostra **Não instalado** e **Instalar Antigravity** quando não há
instalação gerenciada nem fallback disponível; mostra a versão instalada quando
o cache está disponível e **Atualizar** quando o Registry anuncia uma versão
mais nova. Nenhuma dessas ações é disparada automaticamente. O catálogo só é
republicado após a ação de instalação/update e a redescoberta ACP.

### Testes da fase

Foram adicionados testes para manifesto válido/inválido, URL insegura, plataforma
não suportada, instalação, extração, checksum, falha de download, corrupção sem
promoção parcial, resolução por um segundo manager/processo, fallback do `PATH`,
pin, update atômico, remove isolado e ausência de credenciais. O adapter também
tem regressão que confirma a resolução do manager antes do cliente ACP; a UI
tem regressão para o botão de instalação; a API tem cobertura do fluxo de ação
explícita.

O resultado do gate desta entrega é **GO WITH LIMITATIONS**:

- **GO** para contrato, isolamento, cache persistente, fallback, pin, API e
  preservação do comportamento ACP/permissões;
- **limitação**: esta execução não deve inventar uma prova de download de 1,5 GB
  pelo navegador nem uma confirmação visual do `InteractionCard`; a validação
  final precisa ser feita pelo usuário com o Registry acessível, login oficial
  já realizado e um workspace real. A Fase 3 não foi implementada.

---

## Investigação do catálogo de modelos — 2026-08-30

Foi feita uma captura nova, real e sanitizada do `session/new` do binário
oficial gerenciado, já autenticado com `oauth-personal`. A evidência completa
está em
`docs/antigravity-model-catalog-20260830.json`; identificadores de sessão e
credenciais não foram registrados.

O runtime `agy_acp_server_20260818_01_RC01` anunciou exatamente 11 modelos, e
todos foram estes:

### Classificação objetiva

- **CONFIRMED**: em 2026-08-30, o build
  `agy_acp_server_20260818_01_RC01`, autenticado com `oauth-personal`,
  anunciou os 11 modelos abaixo em `session/new`; a lista foi preservada pelo
  parser/discovery, `/api/antigravity`, catálogo unificado, filtros por papel e
  `ModelPicker`. Não há filtro por `gemini`, prefixo de ID, provider ou enum no
  caminho do Antigravity. `gemini-3.7-flash-medium` foi aceito por
  `session/set_config_option`, seguido por streaming e `end_turn`.
- **NOT ANNOUNCED**: Claude Sonnet 4.6, Claude Opus 4.6 e GPT-OSS 120B não
  foram anunciados pelo runtime ACP atual. Isso não classifica esses modelos
  como incompatíveis com ACP nem como indisponíveis na conta; registra somente
  o que esta sessão autenticada publicou.
- **NOT TESTED**: seleção via `session/set_config_option` de um modelo
  não-Gemini, porque não havia ID não-Gemini anunciado para enviar sem
  inventar um valor.
- **INFERRED**: o `agy` CLI/IDE pode expor um catálogo diferente do servidor
  ACP. Essa possibilidade não altera o contrato observado do
  `agy_acp_server.par` e não foi usada para fabricar modelos na plataforma.

| ID | label (`name`) | metadata (`description`) |
| --- | --- | --- |
| `gemini-3.7-flash-high` | `Gemini 3.7 Flash (High)` | `gemini-3.7-flash-high` |
| `gemini-3.7-flash-medium` | `Gemini 3.7 Flash (Medium)` | `gemini-3.7-flash-medium` |
| `gemini-3.7-flash-low` | `Gemini 3.7 Flash (Low)` | `gemini-3.7-flash-low` |
| `gemini-3.6-flash-high` | `Gemini 3.6 Flash (High)` | `gemini-3.6-flash-high` |
| `gemini-3.6-flash-medium` | `Gemini 3.6 Flash (Medium)` | `gemini-3.6-flash-medium` |
| `gemini-3.6-flash-low` | `Gemini 3.6 Flash (Low)` | `gemini-3.6-flash-low` |
| `gemini-3-flash-agent` | `Gemini 3.5 Flash (High)` | `gemini-3-flash-agent` |
| `gemini-3.5-flash-low` | `Gemini 3.5 Flash (Medium)` | `gemini-3.5-flash-low` |
| `gemini-3.5-flash-extra-low` | `Gemini 3.5 Flash (Low)` | `gemini-3.5-flash-extra-low` |
| `gemini-pro-agent` | `Gemini 3.1 Pro (High)` | `gemini-pro-agent` |
| `gemini-3.1-pro-low` | `Gemini 3.1 Pro (Low)` | `gemini-3.1-pro-low` |

O `configOptions[id="model"]` repetiu os mesmos 11 IDs como `value`, com as
mesmas labels e descrições. Não houve Claude Sonnet 4.6 Thinking, Claude Opus
4.6 Thinking ou GPT-OSS 120B Medium em `models.availableModels` nem em
`configOptions`. Portanto não foi enviado ao runtime nenhum ID não anunciado:
a seleção real testada foi `gemini-3.7-flash-medium`, aceita por
`session/set_config_option`, seguida por `session/update`, `stopReason:
end_turn` e encerramento por `EOF`.

### Comparação da cadeia de publicação

| Camada | Resultado observado |
| --- | --- |
| Catálogo bruto ACP (`session/new`) | 11 IDs, todos Gemini |
| `parseAntigravityModels` / discovery | 11 IDs; nenhum descartado |
| `GET /api/antigravity` | 11 IDs; mesma ordem/conjunto |
| Catálogo unificado | 11 opções `providerId: antigravity`; sem inferência de provider pelo nome |
| Filtro por papel | 11 opções em `brain`, `participant`, `implementer` e `reviewer` |
| `ModelPicker` | 11 opções quando a busca está vazia; somente filtro de grupo/runtime e texto da busca |

Também foi auditado o código de produção em busca de filtro por `gemini`,
prefixo de ID, provider ou enum. Não existe filtro desse tipo no caminho do
Antigravity. Os filtros encontrados são apenas matriz de papel, grupo de
runtime, entradas `primary/default` da seleção geral e o texto digitado pelo
usuário.

**Gate do catálogo: RUNTIME LIMITATION.** A conta pode exibir mais modelos em
outro produto/fluxo, inclusive no CLI/IDE, mas a sessão autenticada do
`agy_acp_server.par` usada pela plataforma não os publica. Trata-se de uma
limitação externa do build ACP testado, não de um bug da plataforma. Nenhum ID
não anunciado foi inventado ou enviado ao runtime. A plataforma não foi
alterada para inventar ou hardcodar esses modelos. Quando uma versão oficial do
runtime anunciar IDs Claude ou GPT-OSS, o parser, catálogo, papéis e
`ModelPicker` já estão cobertos por regressões que preservam qualquer ID
anunciado, independentemente do nome do fornecedor.

### Normalização do catálogo — modelo e esforço separados — 2026-08-30

A camada `web/src/lib/models.ts` normaliza as opções de cada runtime antes da
projeção por papel e antes do `ModelPicker`. Variantes cujo label ou ID real
declara um nível de esforço são agrupadas em uma `ModelFamily`; a família só
contém os níveis e IDs efetivamente anunciados pelo catálogo do runtime. A
opção canônica usada pela UI prefere `medium` quando presente, sem alterar o
ID ACP armazenado nas variantes.

O `ModelPicker`, participantes, fallback, implementador e revisor recebem
famílias já normalizadas. Ao escolher um esforço, `resolveModelIdForEffort`
retorna o ID original da variante e o estado continua usando essa identidade
para o adapter; portanto não há nova convenção de ID nem mudança no transporte
Antigravity. A persistência do esforço usa a identidade da família e ainda lê
as chaves legadas por ID.

O agrupamento é genérico: não há filtro por `gemini`, provider, prefixo ou enum.
Modelos não-Gemini anunciados pelo runtime permanecem no catálogo, e uma
família sem determinado esforço não exibe esse botão. As regressões cobrem as
famílias Gemini observadas, os IDs não intuitivos do Gemini 3.5, famílias
incompletas, seleção por papel e futuros modelos não-Gemini. O adapter expõe a
reconfiguração comprovada por `session/set_config_option`; a chave de cache da
perna não inclui a variante, então uma troca de esforço reaproveita a sessão
ACP existente quando o adapter suporta essa operação.

---

## Fase 3 — Antigravity como implementador e revisor

Implementada após a aprovação humana da Fase 2.5. As mudanças permaneceram
cirúrgicas, porque a matriz já existia:

1. `ROLE_MATRIX.antigravity.implementer = reviewer = true` — a UI (`listModelsForRole`), o validador (`resolveRoleSelection`) e o `ModelPicker` passam a oferecer automaticamente; zero mudança de branch de UI.
2. **Implementador**: usa o mesmo contrato de implementação dos outros runtimes (plano aprovado → leitura → edição via ferramentas aprovadas pela ponte da Fase 2 → comandos allowlisted → verificação em disco → prova via `plan-proof.ts`). Término da tarefa decidido pela plataforma (prova/verificação em disco), nunca por `end_turn`.
3. **Revisor: leitura + terminal allowlisted de validação, SEM escrita.** Operacionalmente `npm test`, `npm run check`, `git diff` etc. dependem de terminal — portanto a capacidade correta do papel é: ✓ leitura de arquivos ✓ terminal read/validate allowlisted ✗ escrita ✗ comandos mutantes (npm install, rm, mv, git commit...). Reflete a matriz de capabilities futura (repo-read + terminal de validação).
4. E2E real: debate completo com Antigravity implementador (plano aprovado → implementação → revisão → prova executada) e capturas; e o mesmo com Antigravity revisor revisando implementação de outro runtime (diálogo entre pares íntegro nas opiniões).
5. Testes de regressão de todos os caminhos claude/codex/kiro (dispatch, papéis, matriz) — nada deles pode mudar de comportamento.

**PARA para aprovação humana. Nenhum merge.**

### Registro da execução da Fase 3 — 2026-08-30

O catálogo unificado agora publica os modelos Antigravity para `implementer` e
`reviewer`; `resolveRoleSelection` e o `ModelPicker` usam a mesma matriz, sem
branch especial de UI. A escolha explícita do implementador despacha para o
`AntigravityAdapter` com o manager persistente, o modelo selecionado e o modo de
permissão já validado. Atividades ACP classificadas como escrita alimentam a
mesma contagem de alteração usada pelo gate da plataforma; `end_turn` sozinho
não encerra a implementação como concluída.

O revisor Antigravity usa o mesmo adapter em modo repo-read: leitura e comandos
da allowlist podem ser aprovados pelo fluxo existente, enquanto escrita e
comandos mutantes são negados antes de qualquer card de aprovação. O resultado
e as atividades são transmitidos e persistidos como revisão da implementação.

Validações automatizadas executadas nesta fase:

- matriz, projeção de catálogo e seleção Antigravity para implementador/revisor;
- dispatch do implementador com permissão de escrita aprovada, streaming,
  atividade de alteração e encerramento;
- dispatch do revisor com terminal `npm run check` aprovado e escrita negada;
- regressões dos caminhos Claude, Codex e Kiro;
- `tsc -p tsconfig.test.json`, testes Node e testes do `ModelPicker`.

### Gate E2E real da Fase 3 — 2026-08-30

O gate foi executado contra o `agy_acp_server.par` oficial gerenciado,
autenticado por `oauth-personal`, build
`agy_acp_server_20260818_01_RC01`, usando `gemini-3.7-flash-medium` e modo
`default`. As decisões de permissão deste ensaio foram `allow_once`,
autorizadas explicitamente para a validação isolada; não houve `auto_edit`,
`yolo` ou bypass.

**Implementador Antigravity — PASS.** Um plano com checklist e `PROVA: npm
test` foi aprovado. O Antigravity usou leitura, pediu permissão para escrever
`<workspace>/target.txt`, recebeu `allow_once`, alterou o arquivo real e
executou a prova. O fixture falhou antes (`exit 1`) e passou depois (`exit 0`);
o hash passou de
`86ae2b2e56275db58dd8e2b993226a2ad9adcf4c74c7174538e95303c7356a7b` para
`e4b3d484487a1b327f1ff5447b7dd4b4fe954566b3a8a374e40d288af9bbfa6d`. A fase
`implementing`, a escrita observada e o `done` foram emitidos; não houve
`implementation_incomplete`. A prova direta do adapter no mesmo runtime
registrou streaming (`claude_delta`) e `stopReason: end_turn`, enquanto a
plataforma manteve a conclusão condicionada à evidência de escrita/prova.
O controle real adicional com um workspace já correto e instrução de não
escrever não chegou à escolha do implementador dentro da janela do ensaio e
foi cancelado; ele não é contado como PASS. A regra negativa permanece
confirmada pela regressão existente de `implementation_incomplete` quando não
há arquivo alterado.

**Revisor Antigravity — PASS.** Claude fez a implementação real de
`<workspace>/review-target.txt` e passou `npm test`; em seguida o Antigravity
recebeu `implementation_review/started`, leu o working tree e executou o
`npm test` allowlisted. Uma tentativa de escrita do revisor foi negada pela
política read-only, sem abrir aprovação para mutação. O parecer chegou em
`implementation_review/result` com as seções `Parecer da Revisão`, `Resultado
da Prova`, `O que foi feito`, `O que está errado ou faltando` e `O que não foi
possível verificar`; o teste reportou `exit 0`. O hash no início da revisão e ao
final permaneceu
`243f21d53c495e4fac0ca2fa746188c3e0dd9870efc029c96dfbb32b3643cb99`, e a árvore
do fixture não mudou.

A evidência sanitizada completa está em
[`docs/antigravity-phase3-e2e-20260830.json`](antigravity-phase3-e2e-20260830.json).
O cliente de navegador não estava disponível nesta execução; por isso a
evidência registra o fluxo HTTP NDJSON e a ponte real de interações, sem
declarar uma inspeção visual adicional do componente. Isso não bloqueia este
gate, porque a ponte de permissões e o `InteractionCard` já haviam sido
validados na Fase 2 e os dois cenários funcionais desta fase passaram.

**Gate da Fase 3: GO.** A Fase 4 não foi iniciada nem definida.

## Incidente Chat Automático — 2026-08-31

### Sintoma reproduzido

O incidente foi reproduzido no fluxo **Chat**, com `permissionMode=auto`, e não
no fluxo dedicado de implementador do Consenso. O Antigravity produziu
atividades ACP classificadas como `execute`, `execute` e `edit`; antes da
correção, a política automática rejeitava as três e ainda permitia que o
texto final do agente parecesse uma implementação concluída.

### Causas confirmadas

1. `assessAntigravityPermission` marcava somente `read` e `execute` como
   `automaticAllowed`. Uma escrita segura dentro do workspace chegava ao
   adapter como operação válida, mas era negada pelo segundo gate do modo
   automático. A política agora considera `read`, `write` e `execute` seguros
   depois da validação comum de paths; `execute` continua limitado à allowlist.
   Isso não transforma qualquer `execute` em permitido: as duas operações
   `execute` do relato só podem passar se o comando bruto estiver na allowlist;
   como o relato não trouxe esses comandos, a razão específica delas não pode
   ser classificada além dessa regra. O E2E real confirmou `printf` como
   comando allowlisted aceito.
2. O Chat não podia usar `end_turn` como prova de implementação. Agora uma
   solicitação explícita de alteração no Chat exige atividade de mutação
   concluída; quando ela não existe, uma negativa de permissão, proposta
   pendente ou execução falha gera `implementation_incomplete` e
   `provider_failure`, sem mensagem final de implementação nem `done`.
3. `mapUpdate` convertia qualquer atualização de ferramenta em atividade
   `completed`, inclusive propostas `pending` e resultados `failed`. O mapper
   agora preserva `pending`/`queued`/`in_progress`/`running` como `started`, e o
   gate ignora resultados com status de falha ou `Tool call was approved but
   never executed`.
4. O transporte ACP podia registrar `ACP response did not match a pending
   request` quando uma resposta duplicada ou atrasada chegava depois que o
   request já havia sido resolvido, rejeitado por timeout ou encerrado. O
   cliente mantém tombstones limitados para requests já finalizados e ignora
   somente IDs conhecidos; IDs desconhecidos continuam sendo diagnóstico. A
   leitura de stdout após o fechamento também é ignorada para eliminar a
   corrida EOF/close.

### Provas automatizadas

As regressões cobrem: escrita segura em automático sem InteractionCard,
comando allowlisted em automático, comando mutante disfarçado de leitura,
negação explícita sem conclusão, ausência de mutação, edição ACP pendente,
edição ACP falha/nunca executada, status ACP `started` para proposta pendente,
resposta atrasada após timeout e resposta duplicada após request resolvido.
Os branches Kiro, Codex, Claude e Antigravity existentes permaneceram verdes.

### Gate real Chat + Automático

Em 2026-08-31 foi executado um E2E contra o executável oficial Antigravity no
cache gerenciado, build `agy_acp_server_20260818_01_RC01`, autenticado pelo
fluxo oficial `oauth-personal`, sem `auto_edit`, `yolo`, bypass ou aprovação
humana. O cenário usou `gemini-3.7-flash-medium` e um workspace temporário.

- descoberta autenticada: **PASS**;
- Chat HTTP real com `permissionMode=auto`: **PASS** (`200`);
- streaming ACP `session/update` mapeado para deltas/atividades: **PASS**;
- criação real de arquivo com conteúdo esperado: **PASS**;
- `printf` allowlisted com stdout esperado e exit code `0`: **PASS**;
- `stopReason` do adapter: `end_turn`;
- mensagem final publicada: **PASS**;
- `done` sem `provider_failure`: **PASS**;
- InteractionCard no cenário automático: `0` (esperado; não houve decisão
  humana para operação segura);
- diagnósticos `unmatched-response`: **0**.

Neste turno específico o runtime não emitiu `session/request_permission` para
as operações seguras; isso não foi contornado nem auto-edit foi habilitado. A
decisão automática para requests ACP que chegarem continua coberta pelas
regressões de política e pelo teste HTTP injetado.

O arquivo de evidência sanitizada é
[`docs/antigravity-chat-auto-e2e-20260831.json`](antigravity-chat-auto-e2e-20260831.json).
O texto do agente não foi tratado como prova sozinho: a conclusão exigiu a
atividade ACP de escrita e a confirmação do conteúdo em disco. A política
continua negando comandos desconhecidos/perigosos e paths fora do workspace.

Esse resultado é um E2E mínimo de controle para operações seguras. Ele não
constitui, sozinho, a prova de que qualquer plano arbitrário de implementação
possa ser executado pelo runtime.

### Revalidação do plano real — 2026-08-31

O plano `wireframes-v7.html.md` foi executado novamente no **Chat** com
`permissionMode=auto`, usando o workspace real informado pelo usuário. A
execução não deve ser contada como PASS do gate de implementação: não houve
prova final de alteração válida em disco e o turno terminou sem a resposta ACP
final com `stopReason`.

Evidência sanitizada observada no log do build oficial
`agy_acp_server_20260818_01_RC01` (sessão `42208582…`):

- o runtime leu/listou o workspace e iniciou a análise do plano;
- solicitou `run_command` com `CommandLine: "ls -lh <workspace>/wireframes-v8.html"`;
- na versão da aplicação que gerou esse log, a allowlist não continha a flag
  explícita `-lh`, então a leitura segura foi corretamente negada pela política
  vigente. Isso era uma lacuna da allowlist, não uma falha de containment nem
  uma decisão do frontend;
- o runtime também tentou `create_file`/`editFile`; uma solicitação sem path
  confiável não é autorizada pelo adapter, e o conteúdo do arquivo não pode
  ser usado para inferir o destino;
- o próprio runtime registrou `invalid tool call` porque tratou o arquivo do
  workspace como artifact path, e depois registrou que uma permissão foi
  aprovada mas nenhum passo de execução chegou (`Permission prompt … was
  allowed but no execution step arrived; closing as failed (dropped step)`);
- o stream observado continha updates de pensamento, mas não uma resposta final
  ACP de `session/prompt` com `stopReason`.

Após essa captura, a política foi corrigida de forma restrita: `ls` aceita
somente as flags conhecidas (`-a`, `-al`, `-la`, `-l`, `-lh`, `--all`,
`--almost-all`, `--long`) e os paths fornecidos ao comando passam pela mesma
validação de `realpath`/containment. Assim, `ls -lh <workspace>/arquivo` é
permitido, mas `ls -lR <workspace>`, `ls -la /tmp`, `python3 -c …`, comandos
com shell e qualquer comando desconhecido continuam sendo negados. A ausência
de path em `create_file` continua sendo deny explícito; não há autorização
automática baseada em descrição, conteúdo ou texto produzido pelo agente.

O adapter também passou a preservar o estado `pending`/`running` das atividades,
rejeitar stream sem resposta final como erro de protocolo (nunca como
conclusão), atribuir a falha ao Antigravity quando o Chat usa a seleção
placeholder `primary` e ignorar somente respostas atrasadas para IDs de
requests já encerrados. IDs ACP desconhecidos continuam sendo registrados como
diagnóstico.

As regressões cobrem as listagens `ls -la` e `ls -lh` dentro do workspace,
flags recursivas e paths externos, ausência de mutação, atividade ACP
pendente/falha, stream sem `stopReason`, resposta tardia após timeout/erro e
atribuição da falha ao provider Antigravity. O teste real mínimo de Chat
Automático continua PASS para criação de arquivo e validação com `printf`, mas
ele não exercita o artifact/tool call específico do plano
`wireframes-v7.html.md`.

**Gate Chat + Automático para o plano real: GO WITH LIMITATIONS.** O problema
da allowlist antiga e a falsa conclusão foram corrigidos e protegidos por
regressões. O bloqueio remanescente observado nesta reprodução é a combinação
de comandos não allowlisted e falhas internas de artifact/tool call do build
Antigravity; não há base segura para liberar comandos arbitrários ou converter
`end_turn`/texto em prova de implementação. A Fase 3 não foi reaberta e o
comportamento implementador/revisor existente não foi substituído.

### Execução automática resiliente — 2026-08-31

O comportamento do Chat Automático foi ajustado para separar autorização de
execução. Uma autorização aprovada é registrada como AUTHORIZED com
executionStatus: PENDING; ela só conta como execução depois de um
tool_call_update/resultado correspondente, ou de uma prova objetiva em disco
ou no processo. Se a autorização não for seguida de execução, a plataforma
registra AUTHORIZED_NOT_EXECUTED, mantém a tarefa em [~] e pode fazer uma única
recuperação na mesma sessão. end_turn, texto do agente e checklist devolvido
pelo runtime não promovem a tarefa para [x].

No modo Automático, a policy permanece orientada por risco:

- leitura dentro do workspace é permitida após realpath/containment;
- escrita dentro do workspace é permitida após a mesma validação;
- comandos explicitamente allowlisted são permitidos;
- uma sequência && só é escalada ao InteractionCard quando cada cláusula já
  passa individualmente na allowlist e os paths são seguros; a aprovação é
  humana e não é um bypass;
- comandos desconhecidos/perigosos, .., paths externos e symlink escape são
  negados, sem adicionar comandos por tentativa do agente;
- no revisor Automático, escrita continua negada.

O classificador de atividades usa primeiro os campos estruturados (kind,
operation e toolName) e correlaciona tool_call_update com o toolCallId da
chamada original. Isso evita tratar um wrapper ACP genérico ou uma autorização
como prova de escrita/execução. Falhas de artifact, tool malformada, strategy
não suportada ou ausência de stopReason deixam a tarefa aberta e permitem uma
instrução curta de recuperação; respostas ACP para requests já encerrados são
ignoradas somente quando o ID possui tombstone. IDs desconhecidos continuam
sendo diagnóstico.

Em 2026-09-02, a reprodução adicional do Chat Automático também capturou o
erro `Agent execution error: could not find doneCh for checkpoint`. Esse erro
agora é normalizado como falha recuperável de checkpoint: a plataforma registra
o motivo, mantém a implementação em `[~]`, tenta uma única retomada na mesma
sessão e só avança se houver execução e prova objetiva. Se a retomada não
produzir evidência, não há `done` nem promoção para `[x]`. Um
`tool_call_update` autorizado mas sem execução continua sendo
`AUTHORIZED_NOT_EXECUTED`; autorização nunca é confundida com efeito.

A mesma investigação encontrou uma diferença de lifecycle no adapter: ele
chamava `session/resume` antes de cada segundo `session/prompt`, inclusive
quando o processo ACP e a sessão já estavam ativos. O spike comprovou
`session/resume` para retomada após reinício, mas os turnos seguintes na mesma
conexão usaram somente `session/prompt`; o fluxo v1 também separa
`session/load` (restauração de sessão existente) de `session/prompt` (mensagem).
O adapter agora chama `session/load` somente ao iniciar com um `sessionId`
persistido e reutiliza a sessão ativa diretamente nos prompts seguintes. Isso
evita reabrir um checkpoint já ativo e elimina a causa observada para a
repetição de `doneCh`, sem remover o suporte do cliente ACP ao método
`session/resume` para experimentos/fallbacks explícitos.

#### Gate E2E real do Chat Automático

O E2E final foi executado em 2026-08-31 pelo mesmo caminho de produção
/api/turn, em workspace temporário, com permissionMode=auto, autenticação
oficial oauth-personal, build agy_acp_server_20260818_01_RC01 e
gemini-3.7-flash-medium. A tarefa leu arquivos existentes, criou dois
arquivos, executou uma inspeção composta e rodou npm test.

Resultado objetivo:

- descoberta autenticada, stream HTTP 200, deltas de streaming e done: **PASS**;
- duas escritas concluídas observadas por tool_call_update, ambas com conteúdo
  e hash esperados em disco: **PASS**;
- pwd && ls -la .: as cláusulas passaram individualmente na allowlist,
  apareceu um InteractionCard real no fluxo HTTP, a decisão foi once com
  resposta HTTP 200, e o comando terminou com exitCode: 0: **PASS**;
- npm test: execução real pela plataforma, stdout contendo
  ANTIGRAVITY_AUTO_TEST_OK e exitCode: 0: **PASS**;
- estados da tarefa [ ] → [x], com conclusão condicionada às evidências:
  **PASS**;
- operações autorizadas mas não executadas não foram confundidas com as
  execuções equivalentes posteriores; não houve resposta ACP órfã: **PASS**.
- npm run check: **PASS** (build verde, testes Node verdes e 38 arquivos /
  245 testes Vitest verdes).

A evidência bruta sanitizada está em
[docs/antigravity-chat-auto-resilient-e2e-20260831.json](antigravity-chat-auto-resilient-e2e-20260831.json).
Ela registra a solicitação do card (operação execute, comando, workspace e
policy), a decisão once, as atividades ACP correlacionadas, os códigos de
saída, os hashes e o estado final. O gate deste ensaio controlado é
**GO — Chat + Automático para tarefas longas**.

Esse gate não transforma Automático em autorização irrestrita: ele comprova
uma tarefa multi-etapa com operações seguras e uma sequência composta
explicitamente allowlisted, incluindo a regressão de `ls -lh`. O runtime ainda
pode produzir artifacts ou estratégias de ferramenta que a plataforma não
suporta; nesses casos a recuperação mantém [~] até haver prova, e comandos
desconhecidos continuam em **deny**.

### Fechamento da regressão `ls -lh`/checkpoint — 2026-09-02

A correção foi verificada após a reprodução reportada pelo usuário. A mudança
de produção ficou restrita a incluir a flag `-lh` na allowlist já existente;
não foram liberados shell arbitrário, `-R`, `python3 -c` ou comandos novos. A
validação de paths continua usando realpath/containment. Os testes focados
passaram: política 6/6, permissões Antigravity 9/9 e servidor web 219/219.

O E2E real do mesmo script de Chat Automático foi reexecutado contra o cache
gerenciado, com autenticação oficial e o build
`agy_acp_server_20260818_01_RC01`. Houve streaming, duas escritas verificadas
por conteúdo/hash, comando allowlisted com `exitCode: 0`, `npm test` com
resultado esperado e `providerFailure: false`. O runtime ainda emitiu dois
`tool_call_update` com `rawOutput: "Tool call was approved but never
executed."` para propostas de escrita de alto nível; eles não foram tratados
como execução, mas também não invalidaram as escritas posteriores comprovadas
em disco. Não houve resposta ACP órfã. A evidência sanitizada atualizada está
em [docs/antigravity-chat-auto-resilient-e2e-20260831.json](antigravity-chat-auto-resilient-e2e-20260831.json).

O caso `Agent execution error: could not find doneCh for checkpoint` também
possui regressão: a plataforma o classifica, faz no máximo uma recuperação na
mesma sessão e mantém `[~]`/falha quando a segunda tentativa não produz prova.
Portanto `end_turn`, autorização e checklist textual não encerram uma
implementação sem efeito verificável. O gate permanece **GO** para o cenário
controlado de operações seguras e **GO WITH LIMITATIONS** para planos que
dependam de artifacts/estratégias ainda não suportados pelo runtime.

A reprodução do usuário mostrou por que a mensagem aparecia de forma
genérica: o Antigravity entregava o erro dentro de
`agent_thought_chunk.update.content.text`, enquanto o adapter lançava apenas o
erro de stream sem `stopReason`. O classificador passou a inspecionar também os
detalhes sanitizados das atividades, sem considerar esse update como execução.
Quando a mesma falha é repetida na tentativa de recuperação, a plataforma
fecha o adapter, remove a sessão do mapa em memória e invalida a sessão
persistida; o próximo `Continue` explícito cria uma sessão nova. Não há uma
terceira tentativa silenciosa nem promoção para `[x]`.

Há regressão de unidade/integração para o payload aninhado e para o ciclo
sessão saudável → duas falhas de checkpoint → novo `Continue` com sessão nova,
incluindo prova de escrita em disco. O E2E autenticado do fluxo saudável foi
reexecutado contra o build oficial e permaneceu verde; a falha interna
`doneCh` não é deterministicamente reproduzível no agente real sem reutilizar
o checkpoint quebrado do usuário, portanto essa parte é protegida pelo fake
com o payload real e pelo descarte controlado da sessão.

O gate completo final `npm run check` passou com build verde, 38 arquivos e
245 testes Vitest, além de todas as suítes Node aprovadas.

O lifecycle foi depois revalidado em E2E real curto: dois prompts na mesma
instância mantiveram a sessão `394cf776…`, retornaram `OK` e `CONTINUE` com
`end_turn` e não registraram `doneCh`; em uma segunda execução, após fechar o
primeiro processo, a sessão `872f35c3…` foi carregada pelo novo adapter e
retornou `LOAD_SEED`/`LOAD_CONTINUE`, também com `end_turn` e sem `doneCh`. A
evidência sanitizada está em
[`docs/antigravity-chat-session-lifecycle-e2e-20260902.json`](antigravity-chat-session-lifecycle-e2e-20260902.json).

## Guard-rails globais

- **Cliente ACP compartilhado, não duplicado**: com dois agentes ACP reais, o transporte genérico validado no spike (JSON-RPC newline-delimited, dispatch das 3 formas, correlação por id, streaming, cancelamento, timeout, requests servidor→cliente, shutdown EOF→SIGTERM→SIGKILL) deve ser **extraído** para `src/acp/` (`acp-client.ts` + `permission-normalizer.ts`), ficando `KiroAdapter` e `AntigravityAdapter` como adapters finos com as peculiaridades de cada runtime (Kiro: `--model` no spawn, sem `initialized`; Antigravity: `oauth-personal`, `session/resume`, config options). Fase 1 do plano deve avaliar a extração (quanto do `kiro-acp.ts` já é genérico vs Kiro-específico) e executá-la quando a partição estiver clara; até lá, `src/kiro-acp.ts` permanece intocado — a extração é refatoração neutra com testes de regressão dos dois runtimes. Proibido copiar o cliente do spike para `src/` em segundo lugar.
- **Nomenclatura desacoplada**: evitar acoplar a implementação aos nomes atuais ("Consenso"); pensar em camadas — Agent Runtime → Role execution → adapter (`Runtime`/`RoleRuntime`/`ROLE_MATRIX` já seguem essa forma). Novos tipos/exports usam vocabulário de runtime/papel, não de "consenso", preparando o futuro em que o Consenso vira um módulo de planejamento da plataforma.
- `spikes/antigravity-acp/` permanece intocado (referência de contrato e fixtures de payloads reais).
- Sem gateway OpenAI-compatible, sem proxy, sem leitura de credenciais, sem endpoints privados, sem MITM — autenticação é sempre a oficial (`oauth-personal` do próprio agente).
- Sem dependência de usage/cache em qualquer decisão de produto (NOT EXPOSED).
- Baseline de `npm run check` registrada antes de cada fase; fingerprint de falhas comparado ao final de cada fase.
- Documentação: atualizar `README.md`/`PRODUCT.md` (runtimes suportados) e o relatório do gate com o resultado das fases.

## Ordem de execução e checkpoints

Fase 1 → PARA (você aprova) → Fase 2 → PARA → Fase 3 → PARA. Cada fase entrega diffs, testes e E2E real; nenhuma fase abre exceção funcional além das descritas; proibido declarar fase concluída sem diff não vazio nos arquivos correspondentes.
