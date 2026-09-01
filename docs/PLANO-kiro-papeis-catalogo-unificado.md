# PLANO — Catálogo unificado de modelos por papel + Kiro com acesso a repositório, revisor, implementador e cérebro

Status: Partes A, B1, B2, B3 e B4 implementadas e validadas offline; os gates E2E reais de acesso ao repositório, revisão, implementação e cérebro Kiro ainda aguardam execução em um workspace com o `kiro-cli` autenticado e gravável. A política de modo do Kiro está implementada: `Manual` abre decisão humana e `Automático` aprova somente operações já permitidas pela allowlist, sem abrir card.

## 0. Verificação da lógica de diálogo entre pares (FEITA — íntegra)

Confirmado no código atual, incluindo o runtime Kiro:

- **Consenso** (`consensus-debate.ts`): `peerPositions` acumula as respostas da rodada (linha 1027), cada respondente seguinte recebe `POSIÇÕES DOS COLEGAS NESTA RODADA:` + posição do cérebro (1052–1054) e a própria resposta é adicionada ao acumulador (1086). Participante 2 vê cérebro + participante 1. ✔
- **Chat** (`turn-orchestrator.ts:418–423` + `web-server.ts:3371–3375`): `previousAnswers` acumula as respostas e `peerPositionsBlock(..., 'PERSPECTIVAS DOS OUTROS AGENTES NESTA CONVERSA:')` é injetado no `participantText` ANTES do dispatch por runtime — ou seja, os branches Claude, Kiro e Codex recebem o mesmo contexto de pares. ✔
- Nenhuma alteração neste plano pode quebrar esses fluxos; os testes de diálogo entre pares existentes devem permanecer verdes.

## Estado anterior do código (contexto da mudança)

- O catálogo de modelos já era único e já continha Kiro: `role-models.ts` montava grupos `providerId` incluindo `'kiro'` a partir de `KiroModelCatalogInput`.
- Antes da Parte A, o que diferia por papel NÃO era a fonte, mas os **filtros e validações espalhados**:
  - Cérebro: `web-server.ts:1561` rejeita Kiro explicitamente.
  - Revisor de implementação: `web-server.ts:1768` rejeita Kiro explicitamente.
  - Implementador: catálogo separado em `buildImplementerChoices` (`role-models.ts:434`) — claude + codex, sem kiro.
  - Fallback do cérebro: `parseFallback` (verificar se rejeita kiro — investigar no executor).
  - Participantes: aceitam kiro (linhas 1601/1668/1714).
  - UI: `ModelPicker.tsx:67` filtra por runtime (`codex` vs não-codex) — Kiro aparece ou não conforme o filtro de cada seleção.
- O gate de execução Kiro começou exigindo `access === 'opinion'`; B1 adicionou `repo-read` para Consenso e B2 reutiliza esse acesso no revisor de implementação.

## Regra central (inviolável)

**ACP é transporte. Permissão é política do Consenso. Papel é política do orquestrador.**
`src/kiro-acp.ts` permanece congelado (só correção de bug comprovada, registrada no README do spike). Toda política de ferramentas/filesystem fica no `KiroAdapter` e na orquestração.


## Parte A — Catálogo unificado por papel (Fase 1 deste plano, CONCLUÍDA)

Objetivo: cérebro, participantes, fallback do cérebro, implementador e revisor passam a oferecer **a mesma lista** (catálogo único em `role-models.ts`), diferindo apenas pela **matriz de papéis habilitados por runtime** — não por filtros ad-hoc espalhados.

1. Criar em `role-models.ts` a matriz única:
   ```ts
   type RoleId = 'brain' | 'participant' | 'brain-fallback' | 'implementer' | 'reviewer'
   // runtime × role → habilitado? (+ restrição de access quando aplicável)
   ROLE_MATRIX: Record<'claude' | 'codex' | 'kiro', Record<RoleId, boolean>>
   ```
   Estado-alvo inicial: claude = tudo true; codex = tudo true (comportamento atual preservado); kiro = `{ brain: false, participant: true, 'brain-fallback': false, implementer: false, reviewer: false }` — evoluindo pelas fases seguintes SEM tocar nos branches de execução.
2. Toda seleção (cérebro, participantes, fallback, implementador, revisor) passa por um único validador `resolveRoleSelection(roleId, { runtime, modelId })` que: resolve no catálogo único, consulta a matriz, e lança erro nomeado em pt-BR quando o papel não está habilitado para o runtime. Os erros hoje hard-coded ("O Kiro está disponível como participante…", "O Kiro não pode ser revisor…") passam a sair da matriz.
3. As listas para a UI passam a ser derivadas do catálogo + matriz (`listModelsForRole(roleId)`), incluindo o `buildImplementerChoices` — o catálogo do implementador deixa de ser montagem paralela e vira projeção do catálogo único.
4. `ModelPicker.tsx` e os pickers de participantes/revisor/implementador consomem `listModelsForRole` — mesmo conjunto, agrupamento por `providerLabel`/runtime; a diferença visível entre papéis passa a ser EXATAMENTE a matriz.
5. Testes: mesma lista completa para os 5 papéis onde a matriz permite; erros nomeados quando desabilitado; branches de execução claude/codex/kiro intocados (só seleção/validação mudam).

### Entrega da Parte A

- `ROLE_MATRIX` é a fonte única para Claude, Codex e Kiro; na entrega da Parte A, Kiro permanecia somente em `participant` — B2 evolui a matriz para `reviewer` sem alterar as demais restrições.
- `listModelsForRole` projeta o catálogo único para a UI e `buildImplementerChoices` passou a ser sua projeção, sem catálogo paralelo.
- `resolveRoleSelection` valida cérebro, participantes, fallback, implementador e revisor antes da execução e produz erros nomeados em pt-BR.
- `ModelPicker`, participantes, fallback, revisor e fluxos de implementação consomem a projeção por papel.
- A seleção inválida do Codex mantém a mensagem pública existente (`Modelo do Codex inválido.`).
- Validação final: `npm run check` verde; os testes cobrem as 15 combinações runtime×papel.

Nenhuma capacidade de filesystem, permissão ACP ou papel adicional do Kiro foi habilitada nesta fase. O próximo passo é B1, somente após aprovação humana.

## Parte B — Evolução incremental do Kiro (ordem por risco)

`opinion → repo-read → reviewer → repo-write/implementer → brain`

### Fase B1 — Acesso ao repositório (repo-read) — NOVO GATE

1. Estender `KiroAccess = 'opinion' | 'repo-read' | 'repo-write'` (substituindo o par `access: 'opinion' | 'repo'` no runtime Kiro; claude/codex intocados).
2. Política de permissões no `KiroAdapter` (nada no `kiro-acp.ts`): o handler de `session/request_permission` deixa de ser deny-all e passa a decidir por allowlist — `repo-read` = Read/Glob/Grep/listar diretórios/`git diff`/`git status`; todo o resto negado com log. `repo-write` ainda fora desta fase.
3. Restrição de filesystem: paths fora do `cwd` do projeto são negados (checagem canônica via realpath, coerente com o critério de `projectRoot` já adotado nas sessões).
4. Gate de aceitação: participante Kiro `repo-read` no Consenso recebe a tarefa → solicita leitura → Consenso autoriza → lê arquivo REAL do repositório → responde ancorado no repositório (capturas em `docs/capturas/kiro-integration/`).
5. Nunca `--trust-all-tools`/`--trust-tools` (proibição já vigente no spike).

### Resultado da Fase B1 — implementação

- `KiroAccess` agora distingue `opinion`, `repo-read` e o valor futuro `repo-write`. O adapter mantém `opinion` como padrão e, na B1, o servidor só aceitava `repo-read` no Consenso; Chat, cérebro, implementador e o revisor daquele gate permaneciam fora do escopo da B1.
- `KiroAdapter` instala a política no limite de domínio, sem alterar `src/kiro-acp.ts`: Read, Glob, Grep, listagem de diretórios, `git diff` e `git status` podem seguir para a decisão do usuário; escrita, comandos não permitidos, opções Git inseguras e métodos ACP desconhecidos são negados e registrados.
- Os paths são canonicalizados com `realpath` e comparados ao `cwd` do projeto, incluindo a rejeição de symlinks que apontem para fora do workspace. Em `Manual`, uma permissão allowlisted chega à decisão humana; em `Automático`, ela segue sem interação. Sem política válida, com path externo ou com decisão negativa, o adapter responde `reject_once`.
- O servidor converte a permissão permitida em uma interação explícita da plataforma somente no modo `Manual`; no modo `Automático`, operações allowlisted não criam cartão. O acesso continua no contrato de participante, na seleção da UI e no status. A diferenciação por modo é aplicada no callback compartilhado do Kiro.
- Testes offline cobrem a allowlist, decisão humana, ausência de interação no modo `Automático`, logs, paths externos/symlinks, Git, reuso do adapter, streaming, cancelamento e regressão do Consenso/UI. O teste HTTP do servidor também foi executado fora do sandbox porque precisa abrir listener local.

### Gate E2E real da Fase B1

Ainda falta executar com o Kiro real um participante `repo-read` no Consenso: `session/new` → pedido de leitura → autorização humana → leitura de um arquivo real → resposta ancorada → `stopReason`. A validação real anterior comprovou o transporte ACP, mas não substitui essa evidência específica de política e filesystem; nenhuma captura é declarada antes desse teste.

### Fase B2 — Kiro como revisor de implementação

1. Matriz: `reviewer: true` para kiro. O revisor só precisa de leitura ⇒ reusa `repo-read` da B1, sem novo acesso.
2. Fluxo: diff/implementação → Kiro reviewer (repo-read) → bugs/regressões/inconsistências → veredicto no formato de veredicto existente (sentinelas de revisão preservados literalmente).
3. Removida a validação que hoje bloqueia (`web-server.ts:1768`), substituída pela consulta à matriz.
4. E2E real: implementação executada por Claude/Codex, revisada por Kiro, veredicto registrado na UI e no transcript.

### Resultado da Fase B2 — implementação offline

- A matriz agora habilita `reviewer` para o runtime Kiro; a seleção do catálogo, a validação HTTP e o picker do revisor usam a mesma projeção por papel.
- A revisão de implementação Kiro é criada como adapter read-only efêmero, com `access: 'repo-read'`, seleção por `model`/`--model` e política dependente do modo: decisão humana em `Manual` e nenhuma interação para leitura allowlisted em `Automático`.
- O fluxo continua consultivo: implementação → revisão do diff/prova → `implementation_review` `started`/`result`; o parecer e as atividades de leitura são persistidos, e falhas de revisão não desfazem a implementação.
- O transcript identifica o runtime Kiro no status e no cartão do parecer. Nenhum método ACP novo foi introduzido e `src/kiro-acp.ts` permaneceu congelado.
- O contrato offline cobre a seleção Kiro, pedido explícito de leitura, preservação da sentinela `BUG_REVIEW`, persistência do parecer e encerramento do adapter.

### Gate E2E real da Fase B2

Ainda falta executar com Kiro real uma implementação feita por Claude/Codex e observar a revisão no working tree: `session/new` → leitura autorizada → parecer com `stopReason` → `implementation_review` visível e persistido. Nenhuma captura E2E é declarada antes desse teste.

### Fase B3 — Kiro como implementador (repo-write)

1. Matriz: `implementer: true`. Política `repo-write` = tudo de `repo-read` + editar/criar arquivos + executar comandos com **allowlist explícita** (testes/build do projeto; git add/commit/diff/status) — operações destrutivas negadas por padrão.
2. Filesystem restrito ao workspace (mesma checagem da B1); comando fora da allowlist → negado com log e sem abortar o processo.
3. Fluxo completo: plano aprovado → Kiro implementador → read/edit/test/build → diff → revisão (pode ser pelo revisor da B2) → PROVA do plano (`plan-proof.ts`) executada pelo mecanismo existente.
4. Mapear eventos de ferramenta do ACP para o stream de telemetria existente (arquivos tocados, comandos executados), como os outros runtimes fazem.
5. E2E real: plano aprovado implementado por Kiro, PROVA executada, diff revisado.

### Resultado da Fase B3 — implementação offline

- A matriz habilita `implementer` para Kiro e `buildImplementerChoices` passa a projetar os modelos Kiro descobertos pelo CLI, junto dos catálogos Claude/Codex. A escolha continua explícita; Kiro não vira fallback nem cérebro.
- O implementador é criado em uma sessão ACP efêmera com `access: 'repo-write'`, `agentEngine: 'v2'` e `model` encaminhado à flag `--model` pelo adapter existente. O transporte não ganhou método novo.
- `repo-write` reutiliza a leitura de `repo-read` e acrescenta somente escrita em paths canonicalizados dentro do workspace e comandos de uma allowlist explícita: `npm test`, `npm run test`, `npm run build`, `npm run build:web`, `npm run check`, `git add`, `git commit -m`, `git diff` e `git status`. Comandos com shell control, opções Git inseguras, cwd/path externo ou ferramenta desconhecida são negados antes da decisão humana e registrados.
- Em `Manual`, mesmo quando a operação está na allowlist, o servidor abre uma
  interação de permissão para o usuário. Em `Automático`, uma operação
  allowlisted segue sem card; fora da allowlist, o servidor nega antes da
  interação em qualquer modo. Atividades do Kiro chegam ao stream/histórico
  como `activity` com `speakerRuntime: 'kiro'`, paths tocados e comando quando
  presentes. A diferenciação por modo já é aplicada antes de criar a interação.
- O caminho completo offline foi coberto: plano aprovado → escolha do Kiro → `repo-write` → atividade de escrita/comando → mensagem e `stopReason` do adapter fake → revisão Kiro `repo-read` → parecer persistido. O prompt de implementação carrega a linha `PROVA:` e o mecanismo existente de `plan-proof.ts` permanece responsável pela execução da prova quando `groundPlanProof` é solicitado.

### Gate E2E real da Fase B3

Ainda falta executar com o Kiro real a implementação em um workspace gravável: plano aprovado → escrita autorizada → teste/build real → diff → revisão read-only → prova do plano observada no transcript. A validação offline não é declarada como captura E2E.

### Fase B4 — Kiro como cérebro (por último)

1. Matriz: `brain: true`. O cérebro controla ORQUESTRAÇÃO, não só resposta: preparação → seleção/consulta dos participantes → síntese → `plan_decision` → `review_decision` → implementação. O contrato é do orquestrador existente (`consensus-debate.ts`/`turn-orchestrator.ts`) — PROIBIDO o harness interno do Kiro substituir o fluxo do Consenso.
2. O cérebro Kiro roda como consulta dirigida por prompt do orquestrador (mesma interface dos cérebros Claude/Codex), incluindo a síntese das posições dos participantes e a emissão de `CONSENSO: SIM/NÃO` literal.
3. Fallback do cérebro continua aceitando Kiro somente se a matriz permitir; como `brain-fallback` permanece `false`, nenhuma seleção implícita foi criada nesta fase.
4. O gate E2E real cobre consenso completo com cérebro Kiro, participantes Claude e/ou Kiro, convergência e implementação.

### Resultado da Fase B4 — implementação offline

- A matriz habilita `brain` para Kiro e o catálogo unificado publica os modelos descobertos pelo CLI no seletor principal. O fallback continua desabilitado pela matriz.
- No Consenso, o endpoint aceita Kiro como cérebro, resolve o modelo pelo catálogo real e o executa pelo `runKiroParticipant`/`KiroAdapter` existente, com `access: 'repo-read'` e política dependente do modo para leituras. O leg técnico Claude continua sendo a projeção persistida; Kiro não substitui o schema de sessões nem a orquestração.
- `runTurn` identifica `leader: 'kiro'`, não chama a preparação Claude e entrega o texto inicial, as objeções e a síntese de volta ao `runConsensusDebate`. O fluxo segue emitindo `plan_decision`, `review_decision`, implementação e encerramento existentes.
- A cobertura offline comprova abertura Kiro, revisão após objeção, contexto `ANALYSIS FROM`, `CONSENSO: SIM` literal, seleção de modelo, portão humano e `done`. Claude/Codex mantêm seus branches e o transporte `src/kiro-acp.ts` não foi alterado.

### Extensão posterior de B4 — Kiro como cérebro no Chat

O Chat também aceita Kiro como cérebro direto. A seleção do modelo principal é
validada pelo papel `brain` do catálogo unificado e chega ao orquestrador como
uma seleção efêmera `kiroBrain`, sem substituir a seleção Claude persistida no
schema técnico de sessões.

- O cérebro Kiro do Chat usa `access: 'repo-write'` sob uma política dependente
  do modo: em `Manual`, operações allowlisted chegam à decisão humana; em
  `Automático`, operações allowlisted não abrem card e seguem sem decisão
  humana. A mesma porta ACP validada permanece responsável por:
  `initialize` → `session/new` → `session/prompt` → streaming `session/update`
  → `stopReason` → EOF.
- Leituras, escritas e comandos fora da allowlist do adapter continuam sendo
  negados antes de qualquer interação, inclusive no modo `Automático`. No modo
  `Manual`, o frontend recebe um card de permissão e só `Permitir uma vez`
  libera o pedido. Participantes Kiro do Chat continuam `opinion` e `repo-read`
  continua exclusivo do Consenso.
- `resolveKiroPermission` diferencia o modo solicitado antes de criar a
  interação: `Manual` aguarda a decisão humana e `Automático` retorna `allow`
  somente depois que o `KiroAdapter` validou a allowlist, o workspace e a
  operação. O modo automático não altera a política do adapter nem equivale a
  `--trust-all-tools`.
- Depois da resposta direta, os participantes extras configurados no Chat
  continuam sendo consultados na ordem da mesa; o Kiro não abre um debate nem
  assume o fluxo de `plan_decision`/`review_decision` do Consenso.
- A mensagem é publicada como `origin: 'brain'` com `speakerRuntime: 'kiro'`;
  a UI mantém o selo `Cérebro` e a identidade visual Kiro. Participantes Kiro
  continuam publicados como `origin: 'participant'`.
- `repo-read` permanece exclusivo do Consenso. Comandos `/` do Chat continuam
  exigindo um cérebro Claude, porque são comandos da sessão Claude e não devem
  ser executados silenciosamente em outro runtime.
- A cobertura offline inclui o orquestrador, o endpoint HTTP, o modelo/seleção
  por `--model`, o encaminhamento da permissão ao stream e o cartão visual do
  cérebro Kiro. O E2E real desta extensão ainda depende do workspace autenticado
  e gravável descrito no spike.

### Gate E2E real da Fase B4

Ainda falta executar na plataforma com o Kiro real e capturar: seleção de um modelo listado pelo CLI → `session/new` → prompt dirigido → streaming da posição → objeção/síntese → `CONSENSO: SIM/NÃO` → `plan_decision` → `review_decision` → implementação. A validação offline não é declarada como captura E2E; o gate depende do workspace autenticado e gravável já identificado no spike.

Para a extensão de Chat, o gate independente é menor: modelo Kiro selecionado
→ `session/new` → resposta de `session/prompt` → chunk `session/update` →
`stopReason` → encerramento por EOF, com o cérebro identificado como Kiro na
interface. Esse teste real ainda não foi executado nesta etapa.

## Testes (obrigatórios)

- Parte A: matriz como fonte única — cada combinação runtime×role testada; lista idêntica entre papéis onde habilitado; erros nomeados pt-BR vindos da matriz; `buildImplementerChoices` validado como projeção do catálogo único.
- B1: política de allowlist com fake do `KiroAcpClient` — leitura autorizada, escrita negada, path fora do workspace negado, deny com log sem abortar processo.
- B2/B3/B4: um teste de contrato por papel (veredicto de revisão com sentinelas; fluxo de implementação com PROVA; cérebro emitindo `CONSENSO: SIM/NÃO`).
- Diálogo entre pares (regressão): os testes existentes de `peerPositionsBlock`/`previousAnswers` continuam verdes após cada fase; novo teste afirmando que participante Kiro recebe contexto de pares no prompt.
- Baseline antes de começar: `npm run check` com fingerprint atual; ao final, verde sem falha nova.

## Fora de escopo (explícito)

- Alterações em `src/kiro-acp.ts` além de bug comprovado.
- `--trust-all-tools`, auto-approve fora da allowlist, operações destrutivas por padrão.
- Tornar Kiro provider padrão / substituto — decisão do usuário, pós-E2E.

## Validação e encerramento

- `npm run check` verde; gate Playwright intocado.
- Capturas E2E reais por fase em `docs/capturas/kiro-integration/` (repo-read, revisão, implementação com PROVA, consenso com cérebro Kiro).
- Atualizar `spikes/kiro-acp/README.md` e este plano com status por fase.
- Aprovação humana por gate: Parte A para; B1 para; B2 para; B3 para; B4 para. Nenhum merge sem aprovação.
