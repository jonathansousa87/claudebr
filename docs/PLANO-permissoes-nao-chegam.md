# PLANO — Diagnóstico e correção: pedidos de permissão nunca chegam / nada escreve em pastas (Chat e Consenso)

## 1. Sintoma relatado

Em Chat e Consenso, nenhum runtime consegue escrever em pastas — nos modos Manual, "Aceitar edições" e Automático — e o pedido de permissão nunca chega à UI (nem para aceitar, nem para negar).

## 2. Investigação feita (evidência, camada por camada)

Verificado no código atual — cada elo do fluxo EXISTE e está conectado:

1. **Claude (cérebro/implementador)**: `canUseTool` existe e está ligado à query principal (`web-server.ts:2333`), dentro do mesmo caminho usado por `runClaudeRound` e pela implementação Claude (`executeWithClaude` → fluxo principal). Emite interação `kind: 'permission'` via `waitForInteraction` (`web-server.ts:965`: `emit({...event, id})` + `pending.set(id, ...)`).
2. **Codex (implementador)**: aprovação via `onRequest` do app-server com `waitForInteraction` (`web-server.ts:3296–3315`); `acceptEdits` auto-aprova `fileChange`/`applyPatch`; sandbox `workspace-write`.
3. **Kiro (implementador/participante)**: `resolveKiroPermission` (`web-server.ts:2749`) → `onPermissionRequest` do adapter → `assessPermission` (`kiro-adapter.ts:598`) com allowlist + confinamento de workspace via `realpath`.
4. **Rota de resposta**: `POST /api/interactions/:id` existe e resolve o `pending` (`web-server.ts:1455–1464`).
5. **UI**: evento SSE `interaction` → `App.tsx:519` (dispatch) → `state/conversation.ts:619` (item com `interactionId`) → `ConversationItemRenderer:84` → `InteractionCard` com corpos para `permission` e `implementer_choice`. POST de volta para `/api/interactions/{id}` (`App.tsx:585`).
6. **Modo de permissão**: `buildTurnRequest` envia `permissionMode` (`lib/turn-request.ts:14`); servidor aceita `default/acceptEdits/plan/auto` (`web-protocol.ts:40`); `'auto'` É um `PermissionMode` válido do SDK atual (confirmado em `sdk.d.ts:2092`).
7. **Dif**: as mudanças não commitadas NÃO tocaram em `canUseTool`, `waitForInteraction`, rota de interações nem no reducer de interações (grep no `git diff` — zero alterações nesses pontos, exceto a adição do caminho Kiro).

**Conclusão da auditoria**: o fluxo está conectado ponta a ponta no código. Portanto a falha é de COMPORTAMENTO em execução, e as hipóteses abaixo são ranqueadas — a correção só deve ser escrita depois da reprodução da seção 3.

## 3. PROVA de reprodução (obrigatória antes de qualquer correção)

1. Rodar `npm run dev`, abrir o app, e no Chat pedir: "crie o arquivo /tmp-spike.txt com o texto teste" com modo Manual.
2. Durante a espera, capturar:
   a. **Servidor**: logar toda emissão de evento `interaction` (adicionar temporariamente `console.error('[interaction]', event.kind, event.id)` em `waitForInteraction`) e todo acesso a `POST /api/interactions/`.
   b. **Browser**: DevTools → Network (SSE: o evento `interaction` aparece no stream? POST de resposta sai?) e Console (erros de render?).
   c. **DOM**: com o turno travado esperando decisão, procurar no DOM por `InteractionCard`/`interactionId` (o card existe mas está INVISÍVEL?).
3. Repetir no Consenso até a fase de implementação (escolher implementador Claude, Codex e Kiro uma vez cada).
4. Registrar em qual elo o fluxo morre: (A) servidor nunca emite, (B) emite e a UI não renderiza, (C) renderiza invisível, (D) POST volta 404.


## 4. Hipóteses ranqueadas (com o elo que cada uma ataca)

- **H1 — Card renderiza mas está invisível (elo C)**: a rodada de polimento visual alterou pesadamente `app.css`/`theme.css` (+430 linhas) e o `ConversationItemRenderer`. Regras como `content-visibility`, overflow e alturas máximas no fluxo de conversa podem esconder/colapsar o card de interação — o servidor fica esperando para sempre. Explica TODOS os runtimes e modos falharem juntos, e "nunca chega o pedido" percebido pelo usuário. Teste: seção 3.2c.
- **H2 — Kiro: allowlist nega antes de perguntar (elo A, só Kiro)**: em `assessPermission` (`kiro-adapter.ts`), `realpath(cwd)` falho ⇒ rejeição silenciosa; paths fora do workspace canônico (symlink, case-sensitivity, `~` no cwd configurado) ⇒ rejeição silenciosa; comandos fora da allowlist ⇒ negado sem interação. Toda rejeição vira `reject_once` SEM chegar à UI — por design. Se o projeto estiver em path com symlink (`/home/kadabra/Documentos` → outro destino), TODA escrita do Kiro é negada sem pedir. Teste: logar os `reason` das negativas (a linha `this.log(...)` existe — onde vão esses logs?).
- **H3 — Interpretação do modo pelo runtime (elo A, parcial)**: no Codex, `acceptEdits` auto-aprova apenas `fileChange/applyPatch`; outras escritas (comandos) seguem `on-request` — se o agente tenta escrever via comando, o pedido deveria chegar. No SDK Claude, modos não-`default` com `canUseTool` têm semântica própria (`acceptEdits` auto-aprova edições SEM interação — comportamento correto, mas o usuário pode interpretar "não chegou pedido" como defeito). Distinguir o que é comportamento esperado de defeito.
- **H4 — Interações órfãs por reconnect (elo D)**: `_expire-interactions` roda no `finally` do turno (`App.tsx:669`) e no cancel. Se a conexão SSE reconectar durante uma espera longa (timeouts de proxy/stream), itens podem ser marcados expirados enquanto o servidor ainda espera — card some da UI e nunca resolve. Teste: recarregar a página durante um pedido de permissão e reabrir a conversa (snapshot restaura o card como ativo? `preferSnapshot: false` em `App.tsx` pode descartá-lo).

## 5. Correções prescritas (executar conforme a causa provada)

1. **Se H1**: restaurar visibilidade do card (auditar CSS novo contra `.interaction`/`InteractionCard`; teste Playwright que, dado um evento `interaction` sintético, afirma visibilidade real do card com `toBeVisible()` — fecha o buraco para sempre).
2. **Se H2**: no `assessPermission`, canonicalizar o root com `realpath` TAMBÉM do lado dos paths pedidos antes de comparar (hoje `pathsWithinWorkspace` compara path do agente contra root canônico — divergência de symlink nega tudo). Registrar TODAS as negativas com `reason` em log visível no servidor, e expor as negativas como atividade no transcript (o usuário precisa SABER que foi negado e por quê — hoje é silencioso).
3. **Se H4**: restaurar interações ativas ao reconectar (snapshot deve incluir interações pendentes; o servidor deve reemitir interações não resolvidas no resume da sessão, com o mesmo `id`).
4. Em todos os casos: telemetria mínima — contador de interações emitidas/resolvidas/expiradas por turno, para o próximo diagnóstico não depender de grep.

## 6. Testes obrigatórios

- Playwright: interação sintética → card visível → clique "Permitir" → POST 200 → turno segue (cobre H1 e o elo completo).
- Node: `assessPermission` com path dentro de symlink do workspace → DEVE gerar `context` (permitir pergunta), não negar; path fora → nega com reason; realpath do root falho → negar com reason (nunca crash).
- UI: reducer mantém interação ativa após reconexão se o servidor reemitir.
- `npm run check` verde; PROVA da seção 3 repetida ao fim com a escrita ocorrendo nos 3 runtimes em `Manual` e, para operações allowlisted, sem cartão humano em `Automático`.

## 7. Fora de escopo / regras


## 8. CAUSA RAIZ PROVADA (log de execução de 2026, Kiro escrevendo index.html)

O log real do servidor mostra o pedido de permissão do Kiro sendo NEGADO com
"a ferramenta de escrita não informou um path" — mas o payload DIZ:
`{"__tool_use_purpose":"...","command":"create","path":"/home/kadabra/Documentos/projetos/back/teste/index.html","content":"..."}`.

Mecanismo exato (rastreado em `src/kiro-adapter.ts`):

1. `permissionParts` (linha 346) localiza o input em `params.toolCall.rawInput|input|arguments` — mas SOMENTE se for um **objeto** (`objectValue` → `jsonObjectValue`, linha 320).
2. O Kiro 2.19.0 envia o `rawInput` como **string JSON serializada**, não como objeto. `jsonObjectValue` retorna `undefined`, `collectPathValues` pula (`isJsonObject` falso) e `commandValue` também não acha `command`/`path`.
3. O único nome que sobra é o `title` humano do toolCall (ex.: "Creating index.html.") — `naturalLanguageOperation` (linha 404) classifica como `'write'`.
4. `assessPermission` então cai em `operation === 'write' && requestedPaths.length === 0` ⇒ **"a ferramenta de escrita não informou um path"** ⇒ `reject_once` SILNT, sem nunca chamar `resolveKiroPermission` ⇒ o pedido de permissão nunca chega à UI.
5. Como o Kiro implementador não consegue passar pela allowlist para NADA (leitura funciona porque os pedidos de leitura incluem path em campo reconhecido — mas qualquer pedido cujo input venha serializado falha igual), a implementação Kiro fica totalmente bloqueada.

Isto confirma a H2 (negação silenciosa antes de perguntar) com causa mais precisa que symlink: **input JSON serializado como string não é parseado pelo extrator de permissões**.

## 9. Correção prescrita (substitui a item 5.2 para esta causa)

1. Em `permissionParts`/`collectPathValues`: quando um valor em `NESTED_INPUT_KEYS` (ou `rawInput` especificamente) for uma **string**, tentar `JSON.parse` (com guard: começa com `{` ou `[`, try/catch, limite de tamanho) e tratar o objeto resultante como input. Fazer o mesmo em `commandValue`.
2. Manter TODAS as verificações de segurança existentes depois do parse: allowlist, `pathsWithinWorkspace` via realpath, rejeição de comandos fora da lista. O parse apenas deixa o extrator ENXERGAR o input que hoje é cego — nenhuma permissão passa a ser auto-concedida.
3. `permissionContext` deve mostrar ao usuário os dados agora parseados (path, comando) — era isto que o card de permissão deveria exibir.
4. Testes obrigatórios (`kiro-adapter.test.ts`):
   - request_permission com `rawInput` como STRING JSON contendo `path` dentro do workspace ⇒ DEVE gerar `context` e chamar `onPermissionRequest` (hoje falha — PROVA do bug).
   - idem com `path` fora do workspace ⇒ nega com reason (sem chamar o resolver).
   - `rawInput` string com JSON inválido ⇒ nega com reason, nunca crash.
   - `rawInput` objeto (formato atual testado) ⇒ continua funcionando (regressão).
5. Cosmético/segurança: o log de diagnóstico do executor despeja o conteúdo INTEIRO do arquivo no terminal — truncar (ex.: 400 chars) ao logar inputs de permissão.
6. PROVA final: pedido de escrita Kiro no modo Manual ⇒ o card de permissão APARECE na UI ⇒ "Permitir" ⇒ arquivo criado; "Negar" ⇒ o Kiro recebe reject e segue.

- Nenhuma mudança em `src/kiro-acp.ts` (transporte congelado).
- Proibido "resolver" com auto-approve global, auto-approve fora da allowlist ou `--trust-all-tools`. O modo `Automático` é a exceção explícita para operações allowlisted; o fluxo continua sendo política do Consenso.
- Entrega com PROVA antes/depois (vídeo ou capturas do pedido aparecendo) e `npm run check`; sem merge.

## 8. Resultado da reprodução e correção aplicada

A reprodução real com `kiro-cli 2.19.0` confirmou a hipótese H2. O runtime
chegou ao servidor, mas o título humano `Creating index.html.` não era um nome
canônico da allowlist; por isso o adapter respondia `reject_once` antes de
abrir a interação no frontend.

O adapter agora reconhece somente verbos de escrita não ambíguos nesses títulos
humanos. Em `Manual`, a decisão continua manual; em `Automático`, a operação
allowlisted segue sem cartão depois das mesmas validações. Em ambos os casos,
a operação ainda precisa passar por:

- `repo-write` para escrita;
- `realpath` do root e do path pedido dentro do workspace;
- allowlist de comandos e operações;
- `session/request_permission` com as opções oferecidas pelo runtime.

Uma recusa automática de política também chega ao transcript como atividade com
o motivo, e o stream publica `emitted`, `resolved` e `expired` por turno. Os
casos de `realpath` do workspace por symlink, path externo e root inexistente
estão cobertos nos testes do adapter.

Na reprodução seguinte, o update `session/update` trouxe `rawInput` como objeto;
o adapter o serializa ao publicar a atividade, por isso o log mostra um JSON
com `command: "create"`, `path` e `content`. O pedido separado de
`session/request_permission`, porém, trouxe apenas `toolCall.title` e os paths
em `params._meta.trustOptions[].patterns`. O adapter agora entende as duas
representações: materializa um `rawInput` serializado quando presente e também
usa os patterns de confiança para validar o workspace e compor o contexto
mostrado ao usuário. `command: "create"` permanece parte da ação de escrita e
não é confundido com um comando de shell. Os casos válido, externo e inválido
estão cobertos por testes com esses payloads.

O harness real também foi executado em workspace temporário com
`kiro-cli 2.19.0`: a interação HTTP foi emitida, respondida com “permitir uma
vez”, e o arquivo foi criado com o conteúdo esperado. A prova visual no
frontend do usuário ainda exige reiniciar o servidor que estava em execução.

## 9. Regra de modo de permissão do Kiro

O contrato de produto é dependente do modo selecionado no compositor:

- `Manual`: uma operação Kiro allowlisted abre o cartão e aguarda decisão humana;
- `Automático`: uma operação Kiro allowlisted não abre cartão e segue sem
  decisão humana;
- em qualquer modo: path fora do workspace, ferramenta desconhecida, comando
  fora da allowlist ou operação destrutiva são negados automaticamente.

O teste real executado nesta investigação comprovou o caminho `Manual`/HTTP. O
callback agora usa o modo solicitado: em `Manual`, encaminha a permissão para
`resolveKiroPermission`/interação; em `Automático`, retorna `allow` somente
depois que o adapter já validou a operação allowlisted. O teste de regressão
prova a ausência de `interaction`; a política continua negando paths externos,
ferramentas desconhecidas e comandos fora da allowlist.
