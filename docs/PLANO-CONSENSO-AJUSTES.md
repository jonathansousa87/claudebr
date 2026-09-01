# Plano — Ajustes do Consenso e do Chat: tradução opcional, fechamento imediato do debate, catálogo de modelos unificado

Status: proposto
Escopo: tradução do input do usuário, ciclo de encerramento do debate, resolução de
modelos por papel (participantes, fallback, revisor da implementação) e listas do
composer.

## 1. Contexto

Quatro problemas reportados pelo usuário:

1. Tudo que ele escreve no chat é traduzido para inglês antes de chegar ao modelo,
   sem opção de desligar.
2. No modo Consenso, mesmo com todos os participantes marcando consenso positivo
   (check verde), o debate continua rodando até o teto de rodadas.
3. Modelos da assinatura Anthropic não podem ser usados no Consenso: o frontend
   mostra `Modelo desconhecido para Assinatura Anthropic: opus.`
4. O revisor da implementação e o fallback do cérebro só oferecem modelos Codex;
   deveriam oferecer a mesma lista unificada do seletor do cérebro
   (Assinatura Anthropic + OmniRoute + Codex).

## 2. Diagnóstico (confirmado no código)

### 2.1 Tradução obrigatória do input

- `translateUserInput` (`src/translator.ts:31-38`) traduz `pt → en` tudo que não
  começa com `/`.
- Chamado em dois pontos do servidor, sem condição de desligar:
  - `src/web-server.ts:1210` — endpoint de mensagem continuada do chat.
  - `src/web-server.ts:1587` — endpoint `/api/turn` (Consenso).
- Não existe preferência de usuário: nem no body do request, nem no frontend.

### 2.2 Debate continua após unanimidade

O encerramento imediato **existe** (`src/consensus-debate.ts:1000-1063`): quando
`verdicts.every(verdict => verdict.agreed === true)` e o plano valida, fecha com
`closeAgreement` + `break`. O que continua gastando rodadas são **caminhos de fuga
que reabrem rodadas completas mesmo com todos os checks verdes**:

1. **Plano inválido** (`consensus-debate.ts:1057-1078`): os participantes aceitaram,
   mas a posição do cérebro não contém bloco `<plano-acordado>` válido ou não nomeia
   a linha `PROVA:`. Hoje isso devolve o plano ao **ciclo completo** (cérebro revisa +
   todos os participantes re-respondem na rodada seguinte) só para corrigir
   formatação do bloco — o custo de uma rodada inteira para um problema do cérebro.
2. **Marcador não reconhecido**: `CONSENSUS_PATTERN`
   (`src/codex-app-server.ts:96`) é
   `/(?:^|\n)\s*CONSENSO:\s*(SIM|NÃO|NAO)(?:\s*$|\s*\n)/i`. Um participante que
   escreve `**CONSENSO: SIM**` (negrito) ou prefixa o marcador com `>`/lista não é
   reconhecido: `agreed` fica `undefined`, o veredito não entra na unanimidade e o
   debate segue sem motivo — o usuário vê checks verdes e rodadas extras.

## 3. Desenho da solução

### 3.1 Tradução opcional (padrão desligado)

- **Preferência**: `translateInput?: boolean`, padrão **`false`** (tradução
  desligada). Frontend guarda em `localStorage` (`claudebr:translate-input`) e envia
  `translate: boolean` no body de `/api/message` e `/api/turn`.
- **Servidor**: `translateUserInput` passa a receber a flag; quando `false`, devolve
  o texto original sem chamar o `Translator` (sem custo de rede, sem warning de
  tradução). Os dois pontos de chamada (`web-server.ts:1210` e `:1587`) leem o body.
  Ausência da flag = `false` (novo padrão).
- **Botão no frontend**: toggle no composer (junto dos seletores de modo/modelo,
  mesmo padrão visual do `PermissionPicker`), ícone de idiomas com rótulo curto
  ("Traduzir PT→EN"), estado visual claro ligado/desligado, `aria-pressed` +
  `title` explicando o comportamento.
- **Traduções internas do debate** (`web-server.ts:1878` e `:1910`, respostas de
  participantes `pt → en`): **mantidas** — são entre modelos, não input do usuário.
  Registrado aqui como decisão deliberada.
- **Testes**: (a) flag ausente/false → texto chega íntegro ao modelo em pt; (b) flag
  true → traduz como hoje; (c) toggle renderiza e persiste em localStorage; (d)
  slash commands continuam sem tradução em ambos os modos.

### 3.2 Consenso fecha na unanimidade — sem rodadas de cortesia

Regra do usuário: recebido o check positivo de todos os participantes, **não existem
mais rodadas**; o cérebro imprime o plano. Os caminhos de fuga passam a ter
tratamento barato e limitado:

1. **Plano inválido com unanimidade** (`consensus-debate.ts:1057-1078`): em vez de
   reabrir o ciclo completo, entra um **ciclo de reparo do plano**: um prompt direto
   ao cérebro (sem participantes, sem ferramentas de repositório) pedindo apenas a
   reemissão do bloco `<plano-acordado>` válido com a linha `PROVA:` — o conteúdo já
   foi aprovado por todos. Teto de **2 tentativas de reparo**; esgotadas, vale o
   comportamento atual (revisão completa/escalonamento). O reparo reusa
   `speak(activeBrain, …)` com política efêmera e label próprio (`repair`),
   emitindo `participant_status` para o cérebro.
2. **Prova refutada** (`:1008-1027`): mantém o comportamento (aí há divergência
   real de premissa — não é formatação); nada muda nesta fase.
3. **Marcadores tolerantes**: `CONSENSUS_PATTERN` passa a aceitar formatação comum
   ao redor do marcador — negrito/itálico/código inline (`*`, `_`, `` ` ``), aspas de
   bloco (`>`), itens de lista (`-`, `*`, `+`, dígito `.`) — mantendo o valor
   restrito a SIM/NÃO/NAO com `\b`. A extração do texto continua cortando no índice
   do match, então nada do marcador vaza para a posição visível.
- **Critério de aceitação**: com todos os participantes emitindo `CONSENSO: SIM`
  (mesmo em negrito) e um plano reparável, o debate encerra na mesma rodada da
  unanimidade; nenhuma rodada nova de participantes é iniciada depois de uma
  unanimidade registrada, salvo escalonamento por prova refutada.

### 3.3 Resolução de modelos: uma única fonte, mensagem diagnosticável

1. **Fonte única**: `refreshModelCatalog` (`web-server.ts:632-635`) já reconstrói o
   catálogo na hora do turn a partir do mesmo `models` que alimenta o frontend. A
   correção garante que **nenhum caminho de validação use snapshot antigo**: os
   quatro pontos de resolução (`web-server.ts:1356, 1412, 1455, 1482`) recebem
   sempre o catálogo recém-construído.
2. **Tolerância a alias resolvido**: se `modelId` não estiver em `group.options`
   mas casar (case-insensitive, match único) com o `displayName` de alguma opção do
   grupo, ou com um `resolvedModel` declarado, a opção correspondente é aceita. Isso
   cobre o caso "alias exibido ≠ `value` do catálogo" sem abrir mão da lista como
   fonte da verdade.
3. **Erro diagnosticável**: `resolveProviderModelSelection` passa a listar as opções
   disponíveis do grupo na mensagem
   (`Modelo desconhecido para Assinatura Anthropic: opus. Disponíveis: …`) e, se o
   grupo chegar vazio, diz isso explicitamente ("catálogo ainda não carregado"),
   transformando o sintoma em diagnóstico.
4. **Testes**: (a) seleção por alias de `displayName` resolve; (b) grupo vazio
   produz a mensagem nova; (c) regressão do erro reportado com `opus`.

### 3.4 Revisor da implementação e fallback com a lista unificada do cérebro

- **Servidor — revisor da implementação** (`web-server.ts:1499-1516`): generalizar
  para o mesmo formato de `parseParticipants`: aceita `{ providerId, modelId,
  effort }` com qualquer provedor; `codex` resolve via `requestedCodexModel`, os
  demais via `resolveProviderModelSelection`. A execução do parecer já roda em perna
  Claude efêmera isolada (`web-server.ts:1749-1751`) ou Codex; a seleção é que
  estava travada.
- **Servidor — fallback**: manter a exigência de runtime igual ao do cérebro
  (`web-server.ts:1393-1395`, proteção real), mas a lista ofertada passa a ser
  filtrada no frontend para o runtime do cérebro escolhido, em vez de mostrar tudo
  e falhar depois.
- **Frontend — Composer**: o seletor de revisor da implementação e o de fallback
  passam a usar `selectorOptions(catalog, models, codexModels)` (`web/src/lib/
  models.ts:78-101`) — a **mesma lista ordenada do seletor do cérebro** (Assinatura
  Anthropic, OmniRoute, Codex por último). O fallback filtra os grupos ao runtime do
  cérebro; o revisor mostra todos.
- **Testes**: (a) revisor Claude/OmniRoute selecionado executa o parecer pela perna
  Claude com `modelId` correto; (b) revisor Codex segue funcionando (regressão); (c)
  fallback Claude com cérebro Claude aceito; (d) fallback Claude com cérebro Codex
  continua recusado com a mensagem atual; (e) listas do frontend contêm os três
  grupos.

## 4. Mudanças por arquivo

| Arquivo | Mudança |
|---|---|
| `src/translator.ts` | `translateUserInput` recebe `translate: boolean`; atalho sem rede quando falso. |
| `src/web-server.ts` | Ler `translate` do body nos dois endpoints (`:1210`, `:1587`); reparo de plano passado ao debate; validação de revisor generalizada (`:1499`); catálogo fresco garantido nos 4 pontos de resolução. |
| `src/role-models.ts` | `resolveProviderModelSelection`: alias por `displayName`/`resolvedModel` + mensagem com opções disponíveis. |
| `src/codex-app-server.ts` | `CONSENSUS_PATTERN` tolerante a formatação. |
| `src/consensus-debate.ts` | Ciclo de reparo do plano (máx. 2) no lugar da revisão completa após unanimidade inválida; evento `plan_repair` no stream/histórico. |
| `web/src/components/Composer.tsx` | Toggle de tradução (estado + localStorage + envio no body); seletor de revisor da implementação com lista unificada; fallback filtrado por runtime do cérebro. |

## 5. Fases

- **Fase 1 — Tradução opcional** (3.1): menor risco, visível de imediato.
- **Fase 2 — Fechamento do debate** (3.2): parser tolerante + reparo de plano.
- **Fase 3 — Catálogo e seleção unificada** (3.3 + 3.4): o log diagnosticável do 3.3
  confirma a causa exata do `opus`; as generalizações de revisor/fallback podem
  seguir em paralelo.

## 6. Riscos e mitigações

| Risco | Mitigação |
|---|---|
| Usuários que dependiam da tradução serem surpreendidos | Padrão novo é decisão do dono do produto; toggle visível no composer com `title` explicando o estado. |
| Parser tolerante engolir falsos positivos (`CONSENSO: SIMULAÇÃO`) | `\b` após o valor + testes de regressão; valor continua restrito a SIM/NÃO/NAO. |
| Reparo de plano mascarar plano ruim | Teto de 2 tentativas; sem bloco válido, volta o fluxo atual (revisão/escalonamento). |
| Alias por `displayName` aceitar seleção ambígua | Match case-insensitive **único**; duplicatas recusam e caem na mensagem com opções. |
| Revisor OmniRoute sem ferramentas de repositório | O caminho de execução de parecer já é read-only/isolado; nenhum poder novo é dado à seleção. |

## 7. Critérios de aceitação

1. Com o toggle desligado (padrão), o texto do usuário chega ao modelo exatamente
   como escrito; ligado, traduz como hoje. Slash commands nunca traduzidos.
2. Unanimidade de checks verdes encerra o debate na própria rodada; depois de uma
   unanimidade, nenhuma rodada de participantes é iniciada fora do reparo limitado.
3. `**CONSENSO: SIM**`, `> CONSENSO: SIM` e `- CONSENSO: SIM` são reconhecidos.
4. Seleção de modelo por alias resolve; falhas de catálogo explicam o que havia
   disponível em vez de só recusar.
5. Revisor da implementação e fallback ofertam exatamente a lista unificada do
   cérebro (com fallback filtrado por runtime), e a seleção Claude/OmniRoute executa.
6. `npm run check` verde, com os testes novos das seções 3.1–3.4.

