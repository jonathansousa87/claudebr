# Spec: orçamento seguro do consenso

## Objetivo

Impedir que uma rodada visual do consenso Claude ↔ Codex abra um laço pago e
ilimitado sobre o histórico inteiro da sessão. O consenso produz um plano
compacto e explícito; quando há acordo, **para e pergunta** quem implementa —
Claude (assinatura), OmniRoute ou Codex — e nada executa sem escolha explícita
do usuário.

## Papéis

- **Cérebro principal** (quem abre o debate): Claude ou Codex, escolhido na UI.
  - Claude lidera como hoje: uma preparação efêmera e somente leitura produz a
    posição inicial e o bloco `<plano-acordado>`, e o Codex responde.
  - Codex lidera invertendo os papéis: a primeira rodada do Codex abre o debate
    com a posição inicial e o bloco, e o **Claude passa a ser o respondente**,
    fechando com `CONSENSO: SIM/NÃO`.
- **Revisores** (0, 1 ou 2, opcionais): escolhidos no catálogo combinado
  Claude/OmniRoute, rodam **somente após** o consenso, em sequência, cada um em
  sessão efêmera, uma rodada, sem ferramentas e com orçamento próprio
  (0,25 USD). O parecer, o custo, o provedor e o modelo de cada um são
  persistidos e exibidos. Só rodam se o usuário escolheu um modelo — a opção
  padrão é "Nenhum".
- **Implementador**: escolhido pelo usuário entre três grupos, discriminados por
  *runtime* para que um mesmo id de modelo nunca se confunda entre executors:
  Claude/OmniRoute executam pelo Agent SDK (pernas técnicas existentes); Codex
  executa pelo app-server, em **outra thread, criada só após o gate**, nunca na
  thread do debate.

## Contrato

- A preparação do Claude usa uma sessão técnica efêmera, somente leitura,
  limitada por turnos e orçamento, com o harness completo do projeto — é a
  única rodada Claude autorizada a olhar o repositório.
- Réplicas do Claude usam sessão efêmera, nenhuma ferramenta, um turno e
  orçamento próprio, **fora do harness do projeto**: um `systemPrompt` próprio
  no lugar do preset `claude_code` e `settingSources: []`. Sem CLAUDE.md, sem
  skills, sem plugins, sem servidores MCP.
- **Consenso estrutural, não inferido.** Toda posição substantiva do cérebro
  principal termina com um bloco delimitado `<plano-acordado>…</plano-acordado>`.
  `CONSENSO: SIM` aceita exatamente o bloco mais recente; aceite com emendas é
  inválido (`CONSENSO: NÃO`). Um `CONSENSO: SIM` sem bloco válido (ausente,
  malformado, vazio ou acima de 8.000 caracteres) **nunca fecha**: o ciclo
  prossegue dentro do teto de seis rodadas. O bloco nunca é truncado
  silenciosamente.
- O acordo vira um artefato canônico persistido como evento `consensus_plan`
  (texto simples), entregue a qualquer implementador como bloco reservado
  `PLANO ACORDADO:` **fora do orçamento do handoff** — o handoff segue levando
  tarefa, arquivos e contexto complementar, mas deixa de ser a fonte do plano.
- **Impasse nunca produz `consensus_plan` e nunca inicia implementação.** O
  último bloco sintaticamente válido sobrevive como `consensus_draft` com
  `state: not_agreed`, a rodada de origem e as posições posteriores; só uma
  escolha explícita e separada ("Implementar rascunho sem consenso") o entrega
  ao implementador, com o prefixo `RASCUNHO SEM CONSENSO — rodada N`,
  as divergências pendentes e a ordem de validar premissas antes de escrever.
- Toda rodada reporta o que consumiu. Uma sessão efêmera não deixa transcript
  em `~/.claude/projects`, então o `result` do SDK é o único registro do custo:
  ele vira evento `usage` por rodada e um total por mensagem do usuário,
  persistido no histórico da conversa.
- `maxTurns` e `maxBudgetUsd` são o teto da própria rodada, não uma condição de
  erro: quando uma rodada os atinge (`error_max_turns`,
  `error_max_budget_usd`), o texto já produzido é aproveitado e o fluxo
  continua — o dinheiro já gasto não é descartado. Um erro real de execução
  (`error_during_execution`) continua interrompendo o turno normalmente. Se a
  rodada não produziu texto algum antes de ser interrompida, o usuário recebe
  um aviso explícito em vez de silêncio.
- A tarefa original é enviada ao Codex apenas na primeira rodada; a thread
  retomada conserva o restante do debate.
- Posições inseridas em prompts são limitadas antes do envio.
- O debate dura no máximo seis rodadas, em qualquer papel de liderança.
- Com revisores selecionados, após o consenso há um **gate explícito**: implementar,
  abrir um **novo ciclo de debate** carregando os pareceres como contexto, ou
  manter só o plano. "Voltar ao debate" é um ciclo novo: o mapeamento da thread
  do Codex é limpo e a preparação roda de novo. Silêncio, recusa ou resposta
  inválida no gate **mantêm o plano sem implementar**.
- Alcançar consenso **para e pergunta** quem implementa. O usuário escolhe entre
  os modelos prontos oferecidos, ou recusa e fica só com o plano. Nada é
  executado sem escolha explícita: silêncio, recusa ou resposta inválida deixam
  o plano guardado no histórico.
- A assinatura Anthropic e o OmniRoute implementam pelo executor Claude; a
  assinatura é **sempre escolha explícita**, nunca padrão — gastar a cota da
  assinatura na execução é o que esgotou um ciclo de consenso antes.
- O Codex implementa numa **thread própria de implementação** criada após o gate,
  com `sandbox: workspace-write` e uma **tabela exaustiva** que mapeia o modo de
  permissão já escolhido pelo usuário: Manual e Aceitar edições pedem aprovação
  (o segundo aceita arquivos e ainda pergunta comandos), Automático aceita tudo;
  **Planejamento recusa a implementação antes de criar a thread**. A thread do
  debate permanece `approvalPolicy: 'never'` e somente leitura — nunca é
  promovida a gravável.
- A troca para OmniRoute mantém a conversa lógica, mas usa uma perna técnica
  separada e o handoff limitado existente. Nenhum `sessionId` ou credencial da
  assinatura é transferido. O seletor visual passa para o modelo escolhido e
  para **Somente Claude**; o executor do Codex não abre perna técnica.
- Perguntas e permissões do implementador continuam no fluxo interativo normal;
  nenhuma ferramenta é autorizada automaticamente.

## Medições

Medidas neste projeto com o Agent SDK, contexto por chamada (cache quente):

| rodada | antes | depois |
| --- | ---: | ---: |
| preparação | 31.922 | 31.922 |
| réplica | 12.381 | 539 |
| revisor | — | 539 (mesma política isolada da réplica, orçamento 0,25 USD) |

A preparação não mudou: dos seus ~31.900 tokens, ~17.000 são os schemas do
code-review-graph. Reduzi-la exige decidir se o grafo continua no debate —
é escolha de capacidade, não limpeza.

## Verificação

- Testes provam que `CONSENSO: SIM` sem bloco válido (ausente/malformado/excessivo)
  nunca fecha, que aceite com emendas é `CONSENSO: NÃO` e que o impasse na sexta
  rodada nunca cria `consensus_plan`.
- Testes provam que o acordo emite `consensus_plan` e entrega o artefato
  `agreed-plan` ao chamador; o impasse preserva o último bloco válido como
  `consensus_draft` (`round_of_origin`, `state: not_agreed`), e que sem bloco
  algum não há rascunho.
- Testes provam o papel de líder: com Codex liderando, ele abre o debate sem
  posição prévia do Claude, e o Claude é quem fecha com `CONSENSO`.
- Testes provam que revisores (0/1/2) rodam em sequência após o consenso, em
  rodadas efêmeras, sem ferramentas, com o provedor/modelo escolhido, e que o
  gate decide entre implementar, reabrir o debate com os pareceres ou manter o
  plano.
- Testes provam que o implementador é escolhido entre os três grupos
  (assinatura, OmniRoute, Codex), que a assinatura nunca é fallback automático
  e que o Codex implementa numa thread nova com o `PLANO ACORDADO:` explícito.
- Testes provam o mapeamento exaustivo de permissões e a recusa do modo
  Planejamento antes de criar a thread de implementação.
- Testes provam que a escolha abre exatamente um turno persistente no modelo
  escolhido e que recusa e impasse não abrem turno nenhum.
- Testes provam políticas efêmeras e sem ferramentas nas réplicas e revisores.
- Testes provam que a tarefa original não é repetida ao Codex.
- Testes provam limites de tamanho nas posições.
- Testes provam que a réplica não carrega o preset nem as fontes de
  configuração do projeto.
- Testes provam que cada rodada e o turno inteiro reportam custo, e que o total
  sobrevive no histórico.
- Testes provam que `error_max_turns`/`error_max_budget_usd` numa rodada com
  política degradam para o texto já produzido em vez de falhar o turno, que um
  erro real (`error_during_execution`) continua falhando, e que uma rodada sem
  texto algum avisa o usuário em vez de terminar em silêncio.
- `npm run check` e `git diff --check` passam.

## Limites

- Nenhuma permissão é concedida automaticamente além do que o modo escolhido já
  autoriza.
- Turnos normais com consenso desligado continuam usando o harness completo.
- O loop autônomo externo continua fora do escopo.
