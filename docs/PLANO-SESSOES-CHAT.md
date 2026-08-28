# Plano — Sessões persistentes e identidade no modo Chat (cérebro e participantes)

> Problemas relatados: (1) no modo Chat, a segunda mensagem é respondida como se uma
> nova sessão tivesse começado; (2) "CONSENSO: NÃO" aparece no Chat, mas esse
> marcador é do modo Consenso; (3) as falas dos participantes aparecem em colunas
> estáticas, com o mesmo avatar e nenhum destaque de cor/rótulo para cérebro ×
> participantes. Exigência: cérebro **e** participantes (Claude Code e Codex)
> respondem dentro das próprias sessões abertas, mantidas por conversa; sessão nova
> somente quando o usuário começa uma conversa nova; e o Chat tem voz identificável
> para cada emissor.

## 1. Diagnóstico (confirmado no código)

O fluxo de Chat tem **quatro falhas de persistência de sessão**, três delas
estruturais:

| # | Onde | Falha | Efeito |
|---|------|-------|--------|
| A | `src/turn-orchestrator.ts:438` (cérebro Codex no chat) | `ports.codex.startOrResumeThread(undefined, ...)` — sempre `undefined` | Cada mensagem abre uma **thread nova** no Codex. Os ports de cache `readCodexThread`/`writeCodexThread` (`turn-orchestrator.ts:264-266`) existem e estão wired (`web-server.ts:3023-3024`), mas **nunca são chamados**. |
| B | `src/web-server.ts:2926` (participante Codex no chat, porta `consult`) | Mesmo padrão: `startOrResumeThread(undefined, ...)` por mensagem, sem mapeamento por participante | Cada consulta de participante Codex recomeça do zero, sem memória das consultas anteriores. |
| C | `src/consensus-debate.ts:366-380` (`CHAT_CONSULTATION_REPO_POLICY` e `CHAT_CONSULTATION_OPINION_POLICY`) + `web-server.ts:1774` | Políticas de consulta com `ephemeral: true` → `persistSession: false` no SDK | Nenhuma sessão é persistida para participantes Claude: cada mensagem é um atendimento isolado, sem histórico. |
| D | `src/codex-app-server.ts:234-240` | `startOrResumeThread` injeta `developerInstructions` do **debate** ("End every position with CONSENSO: SIM…") em qualquer fio que abrir | No Chat, o cérebro/participante Codex recebe instruções de debate+consenso que não pertencem ao modo. |
| E | `src/turn-orchestrator.ts:444` (cérebro Codex do chat, emissão) | O texto do Codex vai cru para o evento `message`, sem passar por `extractConsensus` (a porta `consult` até filtra em `web-server.ts:2964`, mas o cérebro não) | O "CONSENSO: NÃO" que o usuário vê no Chat é o marcador do protocolo vazando para a conversa — efeito direto de D + ausência de filtro. |
| F | `web/src/state/conversation.ts:739-772` (`groupDebateItems`) + `web/src/App.tsx:975-981` + `web/src/components/cards.tsx:449-459` (`DebateRoundRow`) | No Chat, resposta do cérebro + mensagens dos participantes são itens consecutivos `assistant`/`codex-message` e o agrupador de debate os encaixa numa "fila de rodada" (`grid-cols-[repeat(auto-fit,minmax(300px,1fr))]`) — layout de colunas pensado para o debate do Consenso | No Chat as mensagens aparecem em colunas lado a lado, estáticas; todos os cartões usam o mesmo avatar "C"/"X" e nenhum evento de chat carrega quem falou (`origin`/rótulo do participante), então não há como destacar cérebro × participantes. |

O **cérebro Claude no chat está correto**: `runClaudeRound` usa `resume: legSessionId`
(`web-server.ts:1774`) quando a rodada não é efêmera, grava a perna via `saveLeg`
(`web-server.ts:1944-1956`) e `sessionId` só é resetado em conversa nova/troca
(`web-server.ts:1071,1094,1130`). O sintoma relatado é explicado por A (cérebro Codex)
ou por B/C (participantes). **Armadilha que motivou C:** não basta trocar
`ephemeral` para `false` nas políticas de consulta — o registro de sessão em
`runClaudeRound` é global do turno e gravaria o `session_id` do **participante**
em cima da perna do **cérebro** (`web-server.ts:1944-1956`), corrompendo o resume
do cérebro. A correção precisa de identidade de sessão por rodada.

## 2. O que a documentação dos SDKs garante

### Claude Agent SDK (`node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`)

- `resume?: string` (linha 1801): *"Session ID to resume. Loads the conversation
  history from the specified session."* — é o mecanismo correto para continuar.
- `persistSession?: boolean` (linha 1586, default `true`): quando `false`, a sessão
  não é gravada em `~/.claude/projects/` e **não pode ser retomada**. É exatamente o
  que as políticas de consulta hoje desligam.
- `forkSession?: boolean` (linha 1500): ao retomar, cria um novo session ID em vez
  de continuar o anterior. Não usaremos: queremos continuar a mesma sessão.
- `resume` é independente de `settingSources`/`systemPrompt`: as opções da nova
  query são aplicadas ao turno retomado, então o harness `isolated` das consultas
  (sem CLAUDE.md, sem skills, systemPrompt próprio) continua válido com `resume`.

### Codex app-server (`thread/resume`)

- `thread/start` cria o fio; `thread/resume` recebe `{ threadId, ... }` e continua a
  mesma conversa; `turn/run` recebe `{ threadId, input, ... }` e mantém o contexto do
  fio. Protocolo documentado em `codex-rs/app-server/README.md` (JSON-RPC 2.0,
  métodos `thread/*` e `turn/*`).
- `startOrResumeThread` (`src/codex-app-server.ts:230-261`) **já** implementa o
  caminho seguro: `thread/resume` quando há ID e fallback para `thread/start` quando
  o fio expirou/desapareceu (erro de protocolo, não de transporte). O plano só
  precisa passar o ID certo — a recuperação já existe.

## 3. Desenho da correção

Regra única de chaveamento: **toda sessão técnica é endereçada por
`conversationId` + identidade do papel** (cérebro ou participante). Conversa nova →
`conversationId` novo → sessões novas, automaticamente, sem limpeza extra.

### 3.1 Cérebro Codex no chat (corrige A)

- `src/turn-orchestrator.ts` (bloco `codexChat`): antes de abrir o fio,
  `const savedThread = await ports.cache.readCodexThread(conversationId)`; abrir com
  `startOrResumeThread(savedThread, ...)`; depois de resolvido o ID,
  `await ports.cache.writeCodexThread(conversationId, threadId)` (também quando o
  fallback trocar o ID — `startOrResumeThread` já devolve o ID real).
- Não mexer nos `clearCodexThread` existentes (`turn-orchestrator.ts:523,561,594`):
  eles pertencem ao ciclo de revisão do Consenso, que é intencionalmente novo ciclo.


### 3.2 Participante Codex no chat (corrige B)

- `src/web-protocol.ts`: nova chave de cache
  `codexConsultThreadCacheKey(conversationId, participantKey)` com versão própria
  (`CODEX_CONSULT_THREAD_VERSION = 1`), mais `readCodexConsultThread` /
  `writeCodexConsultThread` (mesmo padrão de `readCodexThreadMapping` em
  `web-protocol.ts:420-434`, inclusive o tratamento de valor vazio como `undefined`).
- `participantKey` estável por configuração:
  `${participant.seat ?? participant.label}|${participant.providerId ?? ''}|${participant.modelId ?? ''}`.
  Trocar o modelo do participante abre fio novo (mudança de configuração, não de
  conversa) — mesmo critério das pernas técnicas.
- `src/web-server.ts` (porta `consult`, ramo Codex): ler o ID salvo, abrir com
  `startOrResumeThread(saved, ...)`, gravar o ID resolvido. O comentário
  "o Codex ganha um fio próprio e efêmero" (`web-server.ts:2884-2887`) é atualizado:
  fio próprio e **persistente por conversa**.

### 3.3 Participantes Claude no chat (corrige C)

- `src/consensus-debate.ts`: `ClaudeConsensusPolicy` ganha
  `sessionKey?: string` — "identidade de sessão persistente desta rodada, fora da
  perna do cérebro". `CHAT_CONSULTATION_REPO_POLICY` e
  `CHAT_CONSULTATION_OPINION_POLICY` passam a `ephemeral: false` com
  `sessionKey: 'consulta'` e perdem o comentário de efemeridade; o harness
  `isolated`, o systemPrompt e as ferramentas ficam **inalterados**.
- `src/web-server.ts` (`runClaudeRound`): quando `roundPolicy?.sessionKey` está
  definido, a rodada usa **trilha de sessão própria**:
  - resolve `readClaudeConsultSession(active.record.conversationId, sessionKey)`
    e passa `resume: savedSession` (em vez de `persistSession: false`);
  - captura `message.session_id` e grava com `writeClaudeConsultSession(...)`;
  - **não** toca em `legSessionId`, `saveLeg`, `sessionId` nem no cursor de
    transferência — o fluxo da perna do cérebro fica intocado.
- `src/web-protocol.ts`: par de helpers de cache
  `claudeConsultSessionCacheKey(conversationId, sessionKey)` +
  `readClaudeConsultSession` / `writeClaudeConsultSession`
  (`CLAUDE_CONSULT_SESSION_VERSION = 1`), sobre o mesmo `translationCache`.
- Nos usos que **não** definem `sessionKey` (preparação do consenso, réplica,
  revisor, debate) nada muda: `ephemeral: true` continua significando
  `persistSession: false`, como hoje.

### 3.4 Instruções por modo no Codex (corrige D)

- `src/codex-app-server.ts`: `startOrResumeThread` passa a aceitar
  `instructions?: string` (opcional). Sem o parâmetro, usa as instruções de debate
  atuais (compatibilidade com o debate). Os chamadores do **chat** (cérebro em
  `turn-orchestrator.ts:438` e participante em `web-server.ts:2926`) passam um texto
  de consulta em chat: análise independente, resposta direta, sem marcadores `CONSENSO:`.
- `TurnCodexPort.startOrResumeThread` (`turn-orchestrator.ts:149`) e o tipo do debate
  (`consensus-debate.ts:446`) recebem o parâmetro opcional; o debate continua
  chamando sem o argumento.

### 3.5 Marcadores de consenso fora do Chat (corrige E)

A correção D ataca a causa (as instruções), mas o Chat também precisa de uma
garantia de saída: marcadores do protocolo de consenso nunca aparecem no chat.

- `src/turn-orchestrator.ts` (cérebro Codex do chat, linha 444): antes de emitir,
  `const shown = extractConsensus(event.text).text` e emitir `shown` (mesmo padrão
  já usado na porta `consult`, `web-server.ts:2964`). Streaming: se um delta
  estiver sendo montado, aplicar o filtro no texto consolidado do evento
  `message` (o marcador só existe na resposta completa; deltas que antecedem o
  marcador permanecem válidos).
- Defesa em profundidade no frontend: `web/src/state/conversation.ts` — ao criar o
  item a partir de `message`/`codex_message` **em modo chat**, remover linhas
  isoladas `CONSENSO: SIM/NÃO/NAO`, `MELHORIA:` e `BLOQUEIO:` do texto exibido
  (regex de linha isolada, ancorada). O modo consenso não aplica o filtro: lá os
  marcadores são protocolo, não ruído.
- Os prompts do chat já não ensinam consenso ao cérebro Claude
  (`turn-orchestrator.ts:466-477` usa `promptForClaude` sem política de consenso);
  nenhuma mudança necessária nesse lado além do filtro defensivo.

### 3.6 Identidade visual do Chat: cérebro × participantes (corrige F)

Princípio: o layout de colunas é do **debate do Consenso** (posições da mesma
rodada lado a lado). No Chat, cada fala é uma mensagem da conversa e precisa de
linha própria, com identidade visual do emissor.

**Backend — quem falou precisa atravessar o protocolo:**

- `src/web-protocol.ts`: eventos `message` e `codex_message` ganham
  `origin?: 'brain' | 'participant'`, `speakerLabel?: string` (rótulo do assento,
  ex. "Lê o código") e `speakerRuntime?: 'claude' | 'codex'`. O debate do Consenso
  marca as emissões dele com `origin: 'debate'` (posições de rodada) — é isso que
  autoriza o agrupamento em colunas.
- `src/turn-orchestrator.ts`: emissão do cérebro no chat (linha 444) e Claude chat
  (`runClaudeRound` via `web-server.ts:2033,2051,2116`) levam `origin: 'brain'`
  com `speakerLabel` do modelo ativo.
- `src/web-server.ts` (porta `consult`): mensagens de participantes levam
  `origin: 'participant'` + `speakerLabel: participant.label` +
  `speakerRuntime` (o comentário e os eventos já carregam `label` em
  `participant_status`; agora o texto emitido também identifica o autor).

**Estado e histórico:**

- `web/src/state/conversation.ts`: itens `assistant`/`codex-message` armazenam
  `origin`, `speakerLabel`, `speakerRuntime` a partir dos eventos; o histórico
  persistido carrega os campos, então a identidade sobrevive ao reload.

**Frontend:**

- `groupDebateItems` (`conversation.ts`): só agrupa em fila de rodada itens com
  `origin: 'debate'` (ou, como transição mínima, quando há `round` de
  `codex-message`). Mensagens de chat (`brain`/`participant`) ficam fora do
  `DebateRoundRow` e renderizam uma por linha, largura cheia — sem colunas.
- `cards.tsx`: novo `SpeakerBadge`/avatares com identidade:
  - Cérebro: avatar "C" (Claude) ou "X" (Codex) atual + selo "Cérebro" em tom de
    destaque (token `text-action`/borda `border-action` na lateral do cartão).
  - Participante: avatar com a(s) iniciais do `speakerLabel` e cor própria,
    atribuída por posição do assento numa paleta fixa (ex. 6 tons acessíveis no
    tema atual, definidos como tokens CSS em `markdown.css`/`app.css`:
    `--speaker-1 … --speaker-6`), selo com `speakerLabel` + modelo.
  - `codex-message` de debate mantém o visual atual (badge "Codex · modelo ·
    rodada N") — o Consenso não muda.
- `App.tsx`: passagem dos novos campos do item para os cartões; nada do layout do
  Consenso muda.




## 4. Mudanças por arquivo

| Arquivo | Mudança |
|---|---|
| `src/turn-orchestrator.ts` | Cérebro Codex do chat: resume via `readCodexThread(conversationId)` + grava ID resolvido; `startOrResumeThread` ganha `instructions?` no tipo. |
| `src/web-protocol.ts` | Novas chaves/helpers: `codexConsultThreadCacheKey`, `readCodexConsultThread`, `writeCodexConsultThread`, `claudeConsultSessionCacheKey`, `readClaudeConsultSession`, `writeClaudeConsultSession` (com versões `1` e tratamento de vazio). |
| `src/consensus-debate.ts` | `ClaudeConsensusPolicy.sessionKey?`; políticas `CHAT_CONSULTATION_*` viram `ephemeral: false` + `sessionKey: 'consulta'`; tipo do port `startOrResumeThread` atualizado. |
| `src/codex-app-server.ts` | `startOrResumeThread(threadId?, signal?, instructions?)` com instruções configuráveis. |
| `src/web-server.ts` | Porta `consult` (Codex): resume + gravação por participante. `runClaudeRound`: trilha de sessão por `sessionKey` sem tocar na perna do cérebro. Cérebro Codex do chat: passa instruções de chat. Emissões do chat ganham `origin`/`speakerLabel`/`speakerRuntime`. |
| `web/src/state/conversation.ts` | Itens armazenam `origin`/`speakerLabel`/`speakerRuntime`; filtro defensivo de marcadores de consenso no chat; `groupDebateItems` só agrupa posições de debate. |
| `web/src/App.tsx` | Mensagens de chat fora do `DebateRoundRow` (linha própria, largura cheia); campos de identidade repassados aos cartões. |
| `web/src/components/cards.tsx` | Identidade visual: selo "Cérebro" com destaque; avatar por iniciais + cor do assento para participantes; badge de autor nas mensagens de participante. |
| `web/src/styles/*.css` | Tokens `--speaker-1 … --speaker-6` e estilos do selo de cérebro/participante. |

## 5. Testes obrigatórios (por AGENTS.md, toda mudança testada)

1. **`turn-orchestrator.test.ts` — cérebro Codex do chat**: 2º turno chama
   `startOrResumeThread` com o threadId gravado no 1º; ID resolvido diferente do
   salvo (fallback) é regravado.
2. **`web-server.test.ts` — participante Codex**: 2ª mensagem no mesmo
   `conversationId` retoma o fio do participante; conversa diferente não vê o fio
   alheio; troca de `modelId` do participante abre fio novo.
3. **`web-server.test.ts` — participante Claude (`sessionKey`)**: 2ª consulta passa
   `resume` com o `session_id` da 1ª; a perna do cérebro (`saveLeg`, `legSessionId`)
   **não** é alterada pelas consultas.
4. **`codex-app-server.test.ts` — instruções por modo**: `thread/start` do chat não
   contém `CONSENSO` nas `developerInstructions`; o debate mantém as instruções
   atuais.
5. **Chaves de cache**: distintas por `conversationId` e por
   `participantKey`/`sessionKey`; valor vazio lido como `undefined`.
6. **Marcadores no chat (`turn-orchestrator.test.ts`)**: resposta do cérebro Codex
   do chat com `CONSENSO: NÃO` no fim chega ao evento `message` sem a linha do
   marcador; debate de Consenso **mantém** os marcadores (regressão).
7. **`conversation.test.ts` — agrupamento**: itens com `origin: 'brain'` /
   `'participant'` nunca formam fila de debate; sequência com `origin: 'debate'`
   continua agrupando como hoje.
8. **`cards.test.tsx` — identidade visual**: mensagem de participante mostra avatar
   com iniciais, cor do assento e selo com `speakerLabel`; mensagem do cérebro
   mostra o selo "Cérebro" com destaque; mensagens antigas sem `origin` (histórico
   legado) caem no visual neutro de hoje.


## 6. Fases

1. **Fase 1 — cérebro Codex do chat (A + D + E)**: maior ganho imediato, menor risco
   (o mecanismo de resume/fallback já existe e é testado). Inclui instruções por
   modo e o filtro de marcadores na emissão do chat.
2. **Fase 2 — participantes Codex (B)**: chaves novas, nenhum comportamento legado
   afetado.
3. **Fase 3 — participantes Claude (C)**: exige a trilha `sessionKey` para não
   corromper a perna do cérebro; é a fase com mais cuidado e a mais coberta por
   testes.
4. **Fase 4 — identidade visual do Chat (F)**: protocolo `origin`/`speakerLabel`,
   fim das colunas no chat, selos e cores por participante. Depende das emissões
   corrigidas nas fases 1–3, mas o filtro do frontend e o agrupamento podem ser
   desenvolvidos em paralelo com testes próprios.


`npm run check` deve passar verde ao fim de cada fase.

## 7. Riscos e mitigação

| Risco | Mitigação |
|---|---|
| Fio/thread expirado entre mensagens | `startOrResumeThread` já faz fallback para `thread/start` e o novo ID é regravado no cache. |
| Sessão Claude do participante muito grande | As políticas já limitam `maxTurns` (12) e `maxBudgetUsd` (0.8); o custo do contexto retomado é o esperado de um chat contínuo. |
| Corrupção da perna do cérebro pelas consultas | Trilha `sessionKey` isolada coberta por teste específico (5.3). |
| Consulta retomada herda opções antigas do modelo | O SDK aplica as opções da query atual ao turno retomado; troca de modelo do participante abre trilha nova pela `participantKey`. |
| Chaves órfãs de conversas apagadas | Chaves incluem o `conversationId`; conversa nova nunca colide. Órfãs são inofensivas (cache, não fonte de verdade). |
| Filtro de marcadores apagar conteúdo legítimo do Consenso | O filtro só atua em itens de Chat (`origin`/modo), nunca em itens de debate; teste 6 cobre as duas direções. |
| Histórico legado sem `origin` | Campos opcionais: itens antigos renderizam no visual neutro atual, sem quebra (teste 8). |
| Paleta de cores conflitar com temas | Cores apenas como tokens CSS com contraste verificado; participação limitada a 6 assentos já é o teto atual do Composer. |


## 8. Critérios de aceitação

- No modo Chat, a 2ª+ mensagem do cérebro (Claude **ou** Codex) continua na mesma
  sessão/fio abertos na 1ª, dentro da mesma conversa.
- Cada participante responde dentro da própria sessão persistente, mantida entre
  mensagens da mesma conversa.
- Sessões novas somente em conversa nova (ou troca de configuração do modelo,
  critério já existente das pernas).
- O debate de Consenso continua se comportando exatamente como hoje.
- Nenhum marcador de consenso (`CONSENSO:`, `MELHORIA:`, `BLOQUEIO:`) aparece no
  texto das mensagens do modo Chat.
- No Chat, cada fala ocupa sua própria linha (sem colunas) e é visualmente
  identificável: cérebro destacado com selo próprio; cada participante com avatar,
  cor e rótulo consistentes entre mensagens e recarregamentos.
- `npm run check` verde.
