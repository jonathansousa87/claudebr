# Plano — veto crítico e melhorias não bloqueantes no Consenso

## Objetivo

Reduzir drasticamente o número de rodadas do debate Claude ↔ participantes,
mantendo a unanimidade como salvaguarda. Hoje qualquer divergência vira
`CONSENSO: NÃO` e devolve o plano ao cérebro por mais uma rodada completa
(revisão do cérebro + nova resposta de todos os respondentes). O participante
passa a ter **duas** saídas:

1. **Melhoria não bloqueante** (`MELHORIA:`) — ideia, ajuste, preferência ou
   alternativa que **não** impede a execução do plano. O participante responde
   `CONSENSO: SIM` e anexa as melhorias. O debate **fecha** e as melhorias
   acompanham o plano até o portão humano, que decide incorporá-las ou não.
2. **Veto crítico** (`CONSENSO: NÃO`) — reservado exclusivamente a problemas
   **extremamente críticos** para o plano e sua execução, definidos por um
   checklist fechado (abaixo). Só o veto reabre o debate.

## Diagnóstico (estado atual, com referências)

- `src/consensus-debate.ts:124-132` — `RESPONDENTE_INSTRUCTION` manda recusar
  consenso em condições amplas ("Refuse consensus if it is not executable…,
  if you cannot assert that it fails today, or if it could pass without the
  problem having been solved") e fecha com "não concorde apenas para fechar".
  O prompt treina o respondente para objetar.
- `src/consensus-debate.ts:890,938` — consenso é **unanimidade**: um único
  `CONSENSO: NÃO` entre todos os respondentes devolve a posição ao cérebro
  (`round < maxRounds` → revisão + nova rodada de todos). Não existe canal
  para "concordo, mas sugiro X": hoje isso só pode ser expresso como NÃO.
- `src/consensus-debate.ts:37-50` — o comentário de `MAX_CONSENSUS_ROUNDS`
  documenta o sintoma: objeções descendo de arquitetura (rodada 2) até um
  `tsconfig` (rodada 5–6), cada uma pagando uma revisão do cérebro
  (US$ 0,05–0,06) mais uma resposta de cada respondente.
- `src/consensus-debate.ts:1006-1008` — o escalonamento por divergência na
  rodada 3 dispara com **qualquer** não-unanimidade, inclusive divergência de
  baixa criticalidade.
- `src/codex-app-server.ts:89,110-117` — `extractConsensus` só entende
  `CONSENSO: SIM|NÃO`; não há representação para sugestões anexadas.

## Decisões de desenho

### D1 — Veredito em duas camadas

O protocolo textual do respondente passa a ter três formas:

```
CONSENSO: SIM
MELHORIA: <sugestão concreta e opcional>
MELHORIA: <outra sugestão>
```

```
CONSENSO: SIM
```

```
CONSENSO: NÃO
BLOQUEIO: <qual item do checklist abaixo>
<objeção com evidência e solução proposta>
```

`CONSENSO: SIM` com ou sem `MELHORIA:` encerra o debate naquela rodada.
`CONSENSO: NÃO` exige a linha `BLOQUEIO:` nomeando o critério do checklist.

### D2 — Checklist fechado de veto crítico

`CONSENSO: NÃO` só é permitido quando a objeção se encaixa em **um** destes
critérios, e a resposta precisa nomear qual:

1. **Não executável** — o plano, como escrito, não pode ser executado
   (passos impossíveis, arquivos/contratos que não existem, ordem inviável).
2. **Premissa falsa comprovada** — evidência do repositório (ou a prova
   executada) mostra que o problema descrito não existe ou é outro.
3. **Risco real** — perda de dados, segurança, segredos, quebra de
   compatibilidade grave ou custo desproporcional não autorizado.
4. **Restrição violada** — contraria restrição explícita do usuário, das
   instruções selecionadas ou do repositório (AGENTS/CLAUDE.md).
5. **Fora do escopo** — o plano resolve outro problema que não a tarefa.

Tudo que **não** se encaixa — estilo, preferência, "ficaria melhor",
refactor desejável, alternativa interessante, hypothetical — é `MELHORIA:`.
As exigências atuais de prova (`PROVA:` que falha hoje, executabilidade)
permanecem: estão nos itens 1 e 2 do checklist.


### D3 — Melhorias não reabrem rodada

O fechamento por unanimidade (`verdicts.every(verdict => verdict.agreed ===
true)`) permanece intacto: `SIM` com `MELHORIA:` já conta como concordância.
A lista de melhorias é clampada (máx. 4 × 500 caracteres, mesma disciplina dos
demais blocos) e viaja com o plano:

- no evento de encerramento do debate (`consensus` / `ready`), como campo
  `improvements: string[]` com o rótulo de quem sugeriu;
- no artefato entregue ao orquestrador (`onArtifact`), anexada ao plano
  acordado;
- no cartão `plan_decision`, como bloco "Melhorias dos participantes" — o
  humano aprova o plano e decide, melhoria por melhoria, o que incorporar.

Nenhuma melhoria gera rodada. Nenhuma melhoria é incorporada
automaticamente pelo cérebro sem passar pelo portão humano (evita uma
revisão paga pós-unanimidade e evita que o plano mude depois de votado).

### D4 — Reescrita do equilíbrio do prompt

O antimedidor de aprovação barata ("Do not agree merely to close") vira um
antimedidor de **objeção barata**. `RESPONDENTE_INSTRUCTION` é reescrita para:

- exigir o teste do checklist antes de qualquer `NÃO` (nomear o critério);
- proibir `NÃO` por preferência, estilo ou melhoria desejável;
- orientar: "Se a sua preocupação não impede a execução, responda `CONSENSO:
  SIM` e registre-a como `MELHORIA:`";
- preservar integralmente as regras de prova (`PROVA:` que falha hoje,
  recusa de prova que passa de graça, `EVIDÊNCIA_INSUFICIENTE:`).

As instruções por rodada (`src/consensus-debate.ts:894-912`) trocam
"name divergences and propose a common solution" por "name only critical
blockers from the checklist; record everything else as MELHORIA:".

### D5 — Escalonamento conta só veto

O disparo de divergência da rodada 3 (`src/consensus-debate.ts:1006`) passa a
contar apenas vereditos `agreed === false`. `SIM` com melhoria não escala.

### D6 — Reclassificação defensiva de `NÃO` sem critério (opcional, fase 2)

Se um respondente emitir `CONSENSO: NÃO` sem linha `BLOQUEIO:` válida, o
debate pode tratá-lo como `SIM` com a objeção convertida em `MELHORIA:`,
emitindo um evento `objection_downgraded` visível no histórico. Isso é a
rede final contra veto barato, mas muda a semântica da unanimidade — fica
atrás de flag, desligada por padrão, decidida na revisão da fase 1.

### D7 — Teto de rodadas inalterado

`MAX_CONSENSUS_ROUNDS = 10` permanece como salvaguarda. A economia de rodadas
vem da reclassificação das divergências, não do teto. Um debate com veto real
continua tendo espaço para convergir.

## Mudanças por arquivo

| Arquivo | Mudança |
|---|---|
| `src/codex-app-server.ts` | `extractConsensus` passa a extrair também `improvements: string[]` (linhas `MELHORIA:` antes do marcador) e, no `NÃO`, a linha `BLOQUEIO:`. Compatível: texto sem marcadores continua funcionando como hoje. |
| `src/consensus-debate.ts` | Reescrita de `RESPONDENTE_INSTRUCTION` e das quatro instruções por rodada; `verdicts` ganha `improvements`; fechamento anexa melhorias clampadas ao evento `ready` e ao `onArtifact`; escalonamento da rodada 3 conta só `agreed === false`; `participant_status` emite `verdict: 'agreed_with_improvements'` quando há melhorias. |
| `src/web-protocol.ts` | Tipo do artefato/interação `plan_decision` ganha `improvements?: string[]` (com autoria). |
| `src/turn-orchestrator.ts` / `src/web-server.ts` | Propagação das melhorias do resultado do debate até a interação `plan_decision` e ao histórico da sessão. |
| `web/src/components/product/ParticipantCard.tsx` | Novo veredito `agreed_with_improvements`: "✓ concorda · N melhorias". |
| `web/src/components/InteractionCard.tsx` | Cartão de decisão do plano lista o bloco "Melhorias dos participantes" antes de aprovar/corrigir. |
| `web/src/components/cards.tsx` / protocolo web | Histórico exibe as melhorias anexadas ao plano acordado. |

## Testes (obrigatórios por AGENTS.md)

1. `codex-app-server.test.ts` — `extractConsensus`: `SIM` com 0/1/N
   `MELHORIA:`; `NÃO` com `BLOQUEIO:`; `NAO` sem acento; texto sem marcador;
   melhoria depois do marcador é ignorada.
2. `consensus-debate.test.ts` —
   - unanimidade com melhorias **fecha na rodada 1**, sem rodada de revisão
     do cérebro; melhorias chegam ao evento `ready` e ao `onArtifact`;
   - um `NÃO` com `BLOQUEIO:` válido reabre o debate (unanimidade preservada);
   - `participant_status` carrega `agreed_with_improvements`;
   - escalonamento da rodada 3 ignora `SIM` com melhoria e dispara só com veto;
   - regressão: prova que passa hoje (`proof_refuted`) continua quebrando o
     consenso mesmo com unanimidade `SIM`.
3. `web-server.test.ts` — melhorias propagam até o payload de `plan_decision`.
4. Web — `ParticipantCard` e `InteractionCard` com o novo veredito e o bloco
   de melhorias.

## Critérios de aceitação

- Debate cujas divergências são preferências/melhorias fecha em 1–2 rodadas
  (antes: 3–6), com as sugestões visíveis no portão humano.
- Bloqueio crítico real (não executável, premissa falsa, risco, restrição,
  escopo) ainda reabre o debate e consome rodadas — a salvaguarda não afrouxa.
- Prova refutada e plano inválido mantêm o comportamento atual (testes
  existentes continuam verdes).
- Respostas antigas sem `MELHORIA:`/`BLOQUEIO:` se comportam exatamente como
  hoje (compatibilidade de protocolo).

## Fases de implementação

1. **Fase 1 — protocolo e extração (backend puro).** Reescrita das instruções
   + `extractConsensus` + lógica de vereditos no debate + testes 1 e 2.
   É a fase de maior ganho: só o prompt novo já reduz rodadas mesmo sem UI.
2. **Fase 2 — propagação.** Melhorias do debate até `plan_decision` e
   histórico; testes 3; decisão sobre D6 (reclassificação defensiva).
3. **Fase 3 — interface.** Cartões do participante e do plano; testes 4.

Cada fase termina com `npm run check` verde antes da seguinte.

## Riscos e mitigação

- **Falso SIM** (bloqueio crítico marcado como melhoria): o checklist exige
  evidência e a prova executável (`PROVA:`) continua como rede independente;
  o humano vê as melhorias no portão e pode reabrir corrigindo/redirecionando.
- **Veto barato persistente**: a linha `BLOQUEIO:` obrigatória torna o veto
  auditável no histórico; se persistir, D6 reclassifica automaticamente.
- **Plano muda após aprovado**: não acontece — melhorias nunca são
  incorporadas automaticamente; decisão é sempre do portão humano.
