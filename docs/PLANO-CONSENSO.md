# Consenso — auditoria e contrato

Este arquivo tem o diagnóstico e o **contrato entre interface e servidor**.
As tarefas estão separadas em dois planos, executados nesta ordem:

1. `docs/PLANO-UI.md` — implementador da interface. Começa agora.
2. `docs/PLANO-BACKEND.md` — implementador do servidor. Começa quando a interface
   estiver pronta.

Os dois implementadores leem **este** arquivo. Nenhum dos dois altera o contrato
sozinho: mudança aqui é decisão do dono do produto.

Estado da base na data da auditoria: `npm run check` verde, 366 testes, 0 falhas.
O motor de debate já suporta N participantes (`DebateParticipant`), prova do plano
(`PROVA:`), log durável de eventos e artefato de plano acordado. A base é sólida;
falta papel, memória e economia.

---

## Diagnóstico

### D1 — `/api/turn` é um monólito de ~1.560 linhas

`src/web-server.ts:1141` até o fim do handler concentra preparação, debate,
revisores, implementação, revisão da implementação e re-debate, compartilhando
dezenas de variáveis mutáveis (`busy`, `conversation`, `sessionId`, `emit`,
`appendHistory`). Toda função nova nasce acoplada ao handler HTTP e não pode ser
testada sem subir servidor.

### D2 — Não existe o conceito de "modo"

A interface tem `#consensus-select` on/off (`web/index.html:193`) e
`#permission-mode-select` (`web/index.html:180`). Dois eixos que já colidem: `plan`
no seletor de modo é o plan mode do Agent SDK, não o Planejamento do produto. O
usuário escolhe duas flags cujo cruzamento ninguém nomeou.

### D3 — Duplicação de pesquisa é estrutural, não acidental

`src/consensus-debate.ts:593` — na rodada 1 cada respondente recebe
"inspect the project read-only". Cérebro mais dois participantes investigam o
mesmo repositório três vezes, do zero, sem que nenhuma leitura de um chegue ao
outro. `CONSENSUS_REBUTTAL_POLICY` dá Read/Grep/Glob e US$ 0,80 de teto a cada
assento (`src/consensus-debate.ts:261`). Nada guarda "este arquivo já foi lido".

### D4 — Não há memória curada, só log bruto

`WorkflowSessionStore` (`src/workflow-sessions.ts:78`) guarda eventos e legs.
`buildHandoff` (`src/workflow-sessions.ts:307`) reconstrói contexto do delta de
eventos. Isso resolve troca de modelo, não memória de projeto. Não existe lugar
para invariantes, decisões vigentes, hipóteses refutadas, partes congeladas e
próximos passos. O log cresce sem teto e o handoff cresce junto.

### D5 — Participante não tem papel nem permissão

`DebateParticipant` (`src/consensus-debate.ts:326`) é `runtime + providerId +
modelId + effort + label`. Todo respondente recebe a mesma
`CONSENSUS_REBUTTAL_POLICY`, com as mesmas ferramentas. Falta a distinção entre
quem só opina e quem pode abrir código.

### D6 — Escolha de modelo é fixa por turno, nunca condicional

Não existe regra que escale para modelo forte só diante de ambiguidade, risco ou
divergência. Um debate que fecha na rodada 1 paga o mesmo preço de um que vai à
rodada 10.

### D7 — Métrica é por chamada, não por tarefa

`src/turn-usage.ts` agrega rodadas dentro de um turno e emite o evento `usage`.
Nada persiste custo, tokens e tempo por tarefa concluída.

### D8 — Skills não existem como capacidade da plataforma

Só existiam como skills de CLI em `.claude/skills`, removidas da árvore de
trabalho. Não há procedimento selecionável que mude como a plataforma pesquisa,
planeja, implementa, revisa ou investiga.

---

## Contrato entre interface e servidor

A interface é construída **antes** do servidor. Ela envia os campos novos desde o
primeiro dia e desenha os painéis novos desde o primeiro dia. O servidor de hoje
ignora campo desconhecido em silêncio, e o painel que ainda não recebeu evento
mostra estado vazio nomeado — nunca erro, nunca painel invisível.

### Corpo de `POST /api/turn`

Campos que já existem e continuam iguais:
`prompt`, `instructions`, `attachments`, `permissionMode`, `providerId`,
`modelId`, `effort`, `groundPlanProof`, `implementationReviewer`.

Campos novos:

```jsonc
{
  // Substitui o par consensus on/off. Obrigatório a partir da interface nova.
  // Dois modos: o Planejamento foi removido e absorvido pelo Consenso —
  // `planning` continua aceito e normalizado para `consensus` (ver
  // docs/PLANO-MODOS.md).
  "mode": "chat" | "consensus",

  // Substitui "participants"/"reviewers" de hoje. Lista, não dois campos fixos.
  // Ordem é a ordem de fala. Vazia é válida: cérebro sozinho.
  "participants": [
    {
      "providerId": "primary" | "codex" | "<id do OmniRoute>",
      "modelId": "string",
      "effort": "string",               // vocabulário do runtime do modelo
      "access": "opinion" | "repo"      // opina pelo texto, ou abre o projeto
    }
  ],

  // Ids das skills ligadas neste envio. Vazio é válido.
  "skills": ["string"],

  // Reserva opcional para o cérebro. Só entra após um gatilho objetivo e deve
  // permanecer no mesmo runtime do cérebro escolhido para este turno.
  "fallback": {
    "providerId": "primary" | "implementer" | "codex",
    "modelId": "string",
    "effort": "string"
  },

  // Nível de esforço/thinking do revisor da implementação. Aceito somente
  // quando o modelo escolhido em implementationReviewer o declara.
  "implementationReviewerEffort": "string"
}
```

`GET /api/skills` retorna `{ "skills": [...] }` com os metadados públicos
`id`, `label`, `title`, `stage`, `stageLabel` e `description`. A instrução que
cada skill entrega ao modelo permanece no catálogo confiável do servidor e não
é aceita no corpo do turno. O envio pode selecionar no máximo oito IDs distintos;
IDs desconhecidos ou itens que não sejam strings são rejeitados. Cada instrução
é aplicada somente à etapa declarada (`research`, `planning`,
`implementation`, `review` ou `investigation`).

Regra de compatibilidade: `mode: "chat"` equivale ao `consensus: false` de hoje;
`mode: "consensus"` equivale ao `consensus: true`. O valor legado `planning`
equivale a `consensus` — o modo foi removido e sua função vive no portão humano
do Consenso (`docs/PLANO-MODOS.md`).

### Eventos do fluxo (SSE)

Já emitidos hoje e renderizados hoje: `consensus`, `consensus_plan`,
`consensus_draft`, `codex_message`, `codex_reasoning`, `codex_reasoning_delta`,
`codex_reasoning_complete`, `codex_activity`, `codex_warning`, `usage`,
`round_limit`, `implementation_review`, `interaction`, `compaction`.

Novos, definidos aqui e implementados no plano do backend:

```jsonc
// B5 — registro de contexto curado. Emitido ao abrir a conversa e a cada escrita.
{ "type": "context_ledger",
  "entries": [
    { "kind": "invariant" | "decision" | "refuted" | "next-step" | "frozen",
      "text": "string",
      "createdAt": 0,
      "superseded": false }
  ] }

// B6 — custo da tarefa inteira. Emitido uma vez, ao encerrar o turno.
{ "type": "task_cost",
  "mode": "chat" | "consensus",
  "estimatedCostUsd": 0,
  "unpricedRounds": 0,
  "inputTokens": 0, "outputTokens": 0, "cacheReadTokens": 0,
  "wallMs": 0,
  "rounds": 0,
  "outcome": "reached" | "impasse" | "chat" | "planned" }

// B2 — estado ao vivo de cada assento. Uma emissão por transição.
// O painel de orquestração da interface é desenhado inteiro em cima disto:
// sem ele, os cartões de participante ficam parados durante todo o debate.
{ "type": "participant_status",
  "label": "string",
  "runtime": "claude" | "codex",
  "access": "opinion" | "repo",
  "round": 0,
  "state": "queued" | "running" | "done",
  "verdict": "agreed" | "objected",   // só em done, e só num respondente
  "evidence": 0,                       // leituras feitas; 0 para quem só opina
  "tokens": null }                    // desconhecido quando o runtime não expõe uso por assento

// B7 — troca de modelo por gatilho objetivo. Uma por escalonamento.
{ "type": "escalation",
  "trigger": "divergence" | "proof_refuted" | "invalid_plan",
  "round": 0,
  "from": "string", "to": "string" }

// Portão humano do Consenso (ex-modo Planejamento). O humano decide o destino
// do plano acordado: approve libera revisores/implementação; revise e redirect
// reabrem o debate com a direção do humano.
{ "type": "interaction",
  "kind": "plan_decision",
  "plan": "string",
  "message": "string" }
```

Resposta esperada de `plan_decision`, pelo mesmo caminho das interações de hoje:
`{ "choice": "approve" | "revise" | "redirect", "text": "string" }`.
`revise` e `redirect` carregam o texto do humano; `approve` não carrega nada.

A interação `implementer_choice` carrega agora `efforts` por opção — os níveis
de esforço/thinking que cada modelo declara — e aceita `effort` na resposta:
`{ "option": 0, "effort": "high" }`. O nível é validado no servidor contra o
vocabulário do modelo escolhido; um nível que o modelo não declara é
descartado, nunca adivinhado.

### Regra de degradação

Para cada evento novo, a interface tem um estado vazio nomeado:

| Evento ausente | O que a interface mostra |
| --- | --- |
| `context_ledger` | "Nenhum contexto registrado nesta conversa ainda." |
| `task_cost` | "Custo por tarefa disponível a partir da próxima versão do servidor." |
| `participant_status` | Cartão do participante fica em `queued` a conversa inteira, com o rótulo "Estado ao vivo indisponível". |
| `escalation` | Nada. Ausência é o caso normal. |
| `plan_decision` | O turno fecha mostrando a proposta, sem botões de decisão. |

Nenhum desses estados é um erro no console, um spinner infinito ou um painel que
some. Um painel que some é um painel que ninguém testa.
