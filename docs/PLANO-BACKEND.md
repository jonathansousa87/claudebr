# Plano do servidor

Para o implementador do servidor. Leia `docs/PLANO-CONSENSO.md` antes — o contrato
entre interface e servidor está lá, e ele manda.

**Não comece antes de `docs/PLANO-UI.md` estar concluído.** A interface é quem
define o que chega no corpo do turno; começar aqui é implementar contra um
formulário que ainda pode mudar.

## Alcance

Você altera **apenas** arquivos em `src/`, exceto `src/web-assets.test.ts`, que é
o teste da interface e pertence ao outro implementador. Você não altera nada em
`web/`.

Quando uma tarefa sua tornar um campo de compatibilidade desnecessário (o par
`consensus` da tarefa B4), você **não** remove o envio na interface — abre a
pendência e o outro implementador remove.

## Como verificar

`npm run check` — build mais a suíte inteira. A base começa verde: 366 testes,
0 falhas. Cada tarefa é um commit com a suíte verde.

Este projeto escreve o teste antes da implementação. Cada tarefa abaixo nomeia a
prova; ela é o primeiro arquivo que você toca.

## Ordem

B1 → B2 → B3 → B4 → B5 → B6 → B7 → B8.

B1 bloqueia B4, B7 e B8. B2 bloqueia B3. B6 bloqueia B7.

---

### B1 — Extrair a orquestração do handler HTTP

**Resolve:** D1. **Bloqueia:** B4, B7, B8.

`/api/turn` (`src/web-server.ts:1141` até o fim do handler) tem cerca de 1.560
linhas e concentra preparação, debate, revisores, implementação, revisão da
implementação e re-debate, tudo sobre variáveis mutáveis compartilhadas.

Criar `src/turn-orchestrator.ts`:

```ts
export type TurnRequest = {
  prompt: string
  instructions: string[]
  attachments: FileAttachment[]
  mode: 'chat' | 'planning' | 'consensus'
  brain: DebateParticipant
  participants: DebateParticipant[]
  permissionMode: PermissionMode
  groundPlanProof: boolean
  implementationReviewer?: DebateParticipant
  skills: string[]
}

export type TurnPorts = {
  emit: (event: StreamEvent) => void
  appendHistory: (event: Record<string, unknown>, text?: string) => Promise<void>
  requestElicitation: (event: StreamEvent) => Promise<InteractionResponse>
  runClaudeRound: ClaudeRoundRunner
  codex: ConsensusCodexClient
  cache: TranslationCache
  signal?: AbortSignal
}

export async function runTurn(request: TurnRequest, ports: TurnPorts): Promise<TurnOutcome>
```

O handler fica com quatro passos: validar o corpo, montar `TurnRequest`, montar
`TurnPorts`, transmitir o SSE.

Nesta tarefa `mode` é derivado das flags atuais (`body.consensus`); ninguém ainda
lê o campo `mode` que a interface manda. Isso é B4.

**Regra dura:** refactor sem mudança de comportamento. **Nenhum teste de
`src/web-server.test.ts` pode ser editado.** Se um teste precisar mudar, o
comportamento mudou e o refactor está errado — desfaça e refaça menor.

**Prova:** `npm run check` verde com `src/web-server.test.ts` byte a byte igual, e
`wc -l src/web-server.ts` abaixo de 1.400.

**Tamanho:** 1 dia. É a tarefa mais arriscada do plano. Commit sozinho, sem carona.

---

### B2 — Honrar o papel do participante

**Resolve:** D5. **Bloqueia:** B3.

A interface já manda `access: 'opinion' | 'repo'` em cada participante. Hoje o
servidor descarta a chave e todo respondente recebe
`CONSENSUS_REBUTTAL_POLICY`, com Read/Grep/Glob e US$ 0,80 de teto
(`src/consensus-debate.ts:261`).

1. Acrescentar a `DebateParticipant` (`src/consensus-debate.ts:326`):

   ```ts
   /**
    * O que este assento pode fazer para formar sua opinião.
    * `opinion` julga pelo texto que recebeu; `repo` abre o projeto.
    */
   access: 'opinion' | 'repo'
   ```

   Ausente no corpo lê como `'repo'`, que é o comportamento de hoje. Uma
   omissão nunca pode virar um assento mais fraco sem que ninguém tenha pedido.

2. Em `speak()` (`src/consensus-debate.ts:471`), escolher a policy pelo campo.
   `'opinion'` roda sem ferramentas — `CONSENSUS_REVIEWER_POLICY`
   (`src/consensus-debate.ts:280`) já tem essa forma: `tools: []`,
   `disallowedTools: ['mcp__*']`, teto de US$ 0,25.

3. Na instrução do respondente (`src/consensus-debate.ts:591`), a rodada 1 só pede
   `inspect the project read-only` quando `access === 'repo'`. Um assento sem
   ferramentas instruído a inspecionar o projeto queima uma rodada tentando.

4. Emitir `participant_status` conforme o contrato, em cada transição:
   `queued` quando a rodada começa, `running` quando o assento entra em
   `speak()` (`src/consensus-debate.ts:471`), `done` quando ele responde — com
   o veredito de `extractConsensus` e a contagem de leituras que ele fez.

   Isto não é enfeite: o painel de orquestração inteiro da interface é desenhado
   em cima deste evento. Sem ele, os cartões ficam parados durante os minutos em
   que o debate roda, que é exatamente o defeito que o redesenho existe para
   corrigir.

**Prova:** teste em `src/web-server.test.ts` afirmando que um participante
`access: 'opinion'` chega ao `runClaudeRound` com `tools: []`, que sua instrução
de rodada 1 não contém `read-only`, que um participante sem o campo continua
recebendo as ferramentas, e que um debate de dois participantes emite a sequência
`queued`/`running`/`done` para cada um deles.

**Tamanho:** 1 dia.

---

### B3 — Poço de evidência compartilhado

**Resolve:** D3. **Depende de:** B2.

O maior ganho de custo do plano. Hoje N assentos investigam o mesmo repositório em
paralelo e jogam fora o que leram (`src/consensus-debate.ts:593`).

1. Por rodada, no máximo um assento investiga: o cérebro na abertura, e depois no
   máximo um participante `access: 'repo'` — o primeiro da ordem.
2. O que esse assento leu vira um bloco `EVIDÊNCIA JÁ LEVANTADA` de tamanho fixo,
   montado a partir dos eventos de ferramenta já emitidos. Proponho
   `EVIDENCE_CHARS = 3_000`, no padrão das demais constantes
   (`src/consensus-debate.ts:48-56`).
3. Todo assento seguinte recebe esse bloco no prompt e roda sem ferramentas.
4. Um assento que julgar a evidência insuficiente diz isso no texto; a rodada
   seguinte concede a leitura a ele. Só aí se paga por uma segunda investigação.

**Prova:** um debate de dois participantes registra no máximo uma sequência de
`Read`/`Grep`/`Glob` por rodada. Além do teste: rode o mesmo cenário real antes e
depois, e escreva os dois custos estimados no corpo do commit. Uma economia
afirmada sem os dois números não é uma economia, é uma esperança.

**Tamanho:** 1 a 2 dias.

---

### B4 — Modo Planejamento

**Resolve:** D2 no servidor. **Depende de:** B1.

Passar a ler `body.mode` e ignorar `body.consensus`. `chat` e `consensus` são o
comportamento que já existe, sob nome novo. O que é novo é `planning`:

1. O cérebro estrutura o problema (a preparação de hoje,
   `CONSENSUS_PREPARATION_POLICY`).
2. Os participantes, se houver, analisam — uma rodada só, sem debate iterativo e
   sem exigência de `CONSENSO: SIM`.
3. O cérebro sintetiza as análises numa proposta.
4. Emite `interaction` com `kind: 'plan_decision'` e a proposta.
5. `approve` encerra o turno com a proposta como artefato, **sem implementar**.
   `revise` e `redirect` reabrem uma rodada com o texto do humano.

`planning` nunca chama a implementação. Esse é o ponto inteiro do modo: separar
decidir de fazer.

Ao terminar, abra a pendência para o implementador da interface retirar o campo
`consensus` do corpo do envio. Você não mexe em `web/`.

**Prova:** teste em `src/web-server.test.ts` afirmando que `mode: 'planning'` emite
`plan_decision`, que `approve` encerra sem nenhum evento de implementação, e que
`revise` com texto reabre uma rodada carregando esse texto.

**Tamanho:** 1 dia.

---

### B5 — Registro de contexto curado

**Resolve:** D4.

Tabela nova, separada do log de eventos, em `src/workflow-sessions.ts`:

```ts
export type ContextEntry = {
  conversationId: string
  kind: 'invariant' | 'decision' | 'refuted' | 'next-step' | 'frozen'
  text: string          // clampado curto, na casa de 300 caracteres
  createdAt: number
  supersededBy?: string // decisão nova aposenta a antiga, nunca a apaga
}
```

O que impede isto de virar backup do histórico — que é o defeito que a tabela
existe para não repetir:

- teto rígido de entradas vivas por conversa (proponho 40). Ao estourar, a entrada
  viva **mais antiga** é aposentada, nunca a mais recente;
- só o cérebro escreve, e só em dois momentos: ao fechar consenso, e ao ser
  refutado por uma prova;
- `buildHandoff` (`src/workflow-sessions.ts:307`) passa a mandar as entradas vivas
  em vez do delta cru de eventos quando as entradas cobrem o período.

Emitir `context_ledger` conforme o contrato: ao abrir a conversa e a cada escrita.

A entrada `refuted` é a de maior valor do conjunto: impede o turno seguinte de
repropor o que já foi derrubado, que é a duplicação de raciocínio mais cara que
existe aqui. Grave uma sempre que `phase: 'proof_refuted'`
(`src/consensus-debate.ts:617`) disparar.

**Prova:** testes em `src/workflow-sessions.test.ts` afirmando que a 41ª entrada
aposenta a mais antiga, que uma aposentada não entra no handoff, e que um
`proof_refuted` grava uma entrada `refuted`.

**Tamanho:** 1 a 2 dias.

---

### B6 — Telemetria por tarefa

**Resolve:** D7. **Bloqueia:** B7.

Persistir, ao encerrar cada turno, uma linha com `conversationId`, modo, custo
estimado, `unpricedRounds`, tokens de entrada/saída/cache, tempo de parede,
rodadas de debate e desfecho. Emitir `task_cost` conforme o contrato.

Isso responde "quanto custa uma tarefa concluída com qualidade neste projeto", que
é a métrica que o produto quer e a única base honesta para B7.

Mantenha a distinção que `src/turn-usage.ts` já faz entre rodada com preço e
rodada servida por gateway: um custo estimado com o modelo errado na tabela de
preços não é impreciso, é errado, e agregá-lo em silêncio propaga o erro para a
única métrica que o produto vai olhar.

**Prova:** teste afirmando que um turno de consenso que fecha grava exatamente uma
linha, com `estimatedCostUsd` igual ao do evento `usage` do mesmo turno.

**Tamanho:** meio dia.

---

### B7 — Escalonamento condicional de modelo

**Resolve:** D6. **Depende de:** B1, B6.

Só depois de B6. Sem medida, isto é palpite caro.

O usuário escolhe um modelo barato como padrão e um forte como reserva. A reserva
só entra quando um gatilho objetivo dispara:

| Gatilho | Condição |
| --- | --- |
| `divergence` | passou da rodada 3 sem unanimidade |
| `proof_refuted` | a prova do plano voltou `passed` (`src/consensus-debate.ts:614`) |
| `invalid_plan` | `validatePlanBlock` falhou duas rodadas seguidas |

Cada escalonamento emite o evento `escalation` do contrato, dizendo qual gatilho
disparou e de qual modelo para qual. Sem esse evento não há como avaliar se a
regra vale o que custa, e uma regra de custo que ninguém consegue avaliar é uma
regra que ninguém deveria ligar.

**Tamanho:** 1 dia.

---

### B8 — Skills como capacidade da plataforma

**Resolve:** D8. **Depende de:** B1.

A interface já manda `skills` com ids e já tem a lista agrupada por etapa, servida
de um arquivo provisório. Você entrega o catálogo real e o efeito.

```ts
export type PlatformSkill = {
  id: string
  label: string
  stage: 'research' | 'planning' | 'implementation' | 'review' | 'investigation'
  instruction: string   // clampado; entra antes da tarefa
}
```

Expor `GET /api/skills`. O encanamento do efeito já existe: `instructionsBlock`
(`src/consensus-debate.ts:64`) já injeta cartões antes da tarefa em todo prompt
que carrega tarefa, clampado como bloco próprio. Uma skill é um cartão com etapa
declarada, e a etapa decide em qual prompt ele entra.

Última tarefa de propósito. É a peça com mais espaço para inventar abstração e a
que menos sofre por esperar.

**Tamanho:** 1 a 2 dias.

---

## O que não fazer

- **Não incorpore padrões do Maestro ainda.** B1 a B3 mudam a forma do
  orquestrador; importar padrões antes disso é importar contra uma estrutura que
  vai deixar de existir.
- **Não mexa no `MAX_CONSENSUS_ROUNDS`.** O comentário em
  `src/consensus-debate.ts:34` traz a medição que justifica os 10 atuais. B3 e B7
  mudam o que uma rodada custa; reavalie depois deles, com número novo.
- **Não adicione mais um participante fixo.** O produto pede menos agentes
  repetindo trabalho. Cada assento novo precisa provar que traz informação que
  nenhum outro traria.
- **Não altere `web/`.** Nem para "só ajustar um rótulo".
