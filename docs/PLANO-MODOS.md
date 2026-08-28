# Consenso — replanejamento dos modos

Este documento define a arquitetura, o fluxo e a interface dos **dois modos** da
aplicação. Ele substitui o conceito de três modos (`chat`, `planning`,
`consensus`) que existia antes: o **Planejamento foi removido completamente**,
porque sua função — analisar, propor e submeter um plano ao humano — é a
primeira metade do Consenso.

## Os dois modos

### Chat

Conversa livre entre usuário e modelo. O modelo do seletor principal responde
direto, no fio técnico da conversa.

- **Agentes são opcionais.** Os assentos configurados no popover de
  participantes viram *agentes da conversa*: após a resposta principal, cada
  agente é consultado uma vez e entra com a perspectiva dele — correções,
  riscos que a resposta principal não viu, alternativas concretas.
- A consulta não é debate: não há rodadas, bloco de plano, marcador de
  consenso ou prova. Um agente que lê o código usa as ferramentas de leitura;
  um agente de opinião responde só do texto.
- Sem agentes configurados, o Chat é o que sempre foi: conversa direta com o
  modelo.

### Consenso

Substitui o antigo Planejamento e pode ser ativado **a qualquer momento durante
o Chat, mantendo todo o contexto da conversa**. O motor de debate analisa o
problema, debate, valida a direção e gera o plano:

1. **Preparação** — o cérebro investiga o repositório (somente leitura) e
   forma a posição de abertura.
2. **Debate** — cada participante confronta a posição; consenso é unanimidade,
   com bloco de plano e prova executável (`PROVA:`).
3. **Portão humano** (`plan_decision`) — o plano acordado para aqui. O humano
   **aprova** (libera a implementação), **corrige** ou **redireciona** (o texto
   do humano reabre o debate como direção explícita).
4. **Revisores do plano** (opcionais) — pareceres e a decisão
   `review_decision` (implementar / novo debate / só o plano).
5. **Implementador** (`implementer_choice`) — escolha do modelo **e do nível
   de esforço/thinking**, quando o modelo declara níveis.
6. **Implementação** e, se configurado, **revisão da implementação**.

O Consenso roda quando há mais de uma voz — com o Codex disponível ou com
participantes escolhidos à mão (o debate não depende de um runtime
específico).

## Alternância sem perda de contexto

Chat e Consenso são propriedades do **turno**, não da conversa:

- A conversa, o histórico, o ledger de contexto e as pernas técnicas são
  únicos e compartilhados pelos dois modos.
- Trocar o modo no seletor não zera nada: muda o motor do próximo turno. O
  turno em curso termina no modo em que começou.
- Voltar ao Chat no meio de um Consenso é o fluxo normal: o humano adiciona
  informação, corrige a direção ou discute uma decisão em conversa livre e
  depois retorna ao Consenso — a preparação seguinte lê todo o histórico
  acumulado (via handoff do `span` não sincronizado).
- O modo é persistido por conversa (`claudebr:mode`); o valor legado
  `planning` é normalizado para `consenso` na leitura e no servidor.

## Contrato de protocolo

- `mode: "chat" | "consensus"`. `normalizeMode` aceita o legado `planning` e o
  normaliza para `consensus`; o booleano `consensus` continua só como
  fallback antigo.
- Corpo do turno recebe `implementationReviewerEffort` (nível escolhido para
  o revisor da implementação, aceito apenas se o modelo o declarar).
- A interação `implementer_choice` agora carrega `efforts` por opção (os
  níveis que o modelo declara) e aceita `effort` na resposta, validado no
  servidor contra o vocabulário do modelo escolhido (`chosenImplementerEffort`).
- A interação `plan_decision` deixa de ser exclusiva do Planejamento: é o
  portão humano do Consenso, antes de revisores e implementação.
- Telemetria: `TASK_TELEMETRY_MODES = ['chat', 'consensus']`; entradas antigas
  com `planning` são lidas como `consenso`. O desfecho `planned` significa
  "plano guardado, nada implementado" (recusa do portão ou da implementação).

## Fluxo do orquestrador (`runTurn`)

- `chat`: resposta principal → `consult` de cada participante configurado
  (novo port `consult`; política de consulta efêmera, sem consenso).
- `consensus`: preparação → debate → portão `plan_decision` (loop de
  correção/redirecionamento com `planningFeedback` limitado) → revisores →
  `review_decision` → implementador com esforço → implementação → revisão.
- Recusa no portão ou na implementação emite `implementation_declined` e
  encerra o turno com o plano guardado no histórico.

## Interface

- **Seletor de modo**: dois itens (Chat, Consenso). Consenso desabilitado só
  quando não há Codex **nem** agentes configurados.
- **Popver de participantes**: visível nos dois modos. No Chat, título
  "Agentes da conversa"; no Consenso, "Quem debate o plano". Fallback e
  revisor da implementação são exclusivos do Consenso.
- **Revisor da implementação**: dropdown de esforço ao lado do modelo,
  oferecido somente quando o modelo declara níveis; persistido em
  `claudebr:implementation-reviewer-effort`.
- **Cartão do implementador**: rádio por modelo + botões de esforço sob o
  modelo marcado, só para quem declara níveis; o nível segue a escolha do
  modelo, nunca o contrário.
- **Painel direito**: no Chat com agentes, os cartões dos agentes aparecem
  (sem RODADA); sem agentes, a nota "Chat direto". No Consenso, circuito e
  rodada como antes.
- **Cartão de decisão do plano**: "Plano acordado · decisão sua"; aprovar
  libera a implementação (o texto antigo "a implementação ainda não começa"
  saiu junto com o modo Planejamento).
