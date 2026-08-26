# Plano da interface — redesenho completo

> **Estado:** as tarefas U0–U8 e a Parte 8 de acabamento foram implementadas.
> A continuação deste trabalho está em
> [`PLANO-UI-MELHORIAS.md`](PLANO-UI-MELHORIAS.md), que audita o resultado e
> corrige o rumo. Leia aquele documento antes deste.

Para o implementador da interface. Leia `docs/PLANO-CONSENSO.md` antes — o
contrato entre interface e servidor está lá, e ele manda.

**Sobre o impeccable:** a skill foi aplicada depois da estabilização de U0–U8,
como previsto nesta Parte 8. O registro do passe, os artefatos duráveis e os
débitos que dependem de navegador continuam abaixo.

---

## Sumário

- [Parte 0 — A decisão de stack](#parte-0--a-decisão-de-stack)
- [Parte 1 — Direção visual](#parte-1--direção-visual)
- [Parte 2 — Superfícies](#parte-2--superfícies)
- [Parte 3 — Layout](#parte-3--layout)
- [Parte 4 — Tarefas](#parte-4--tarefas)
- [Parte 5 — Bibliotecas de componente](#parte-5--bibliotecas-de-componente)
- [Parte 6 — Portões de qualidade](#parte-6--portões-de-qualidade)
- [Parte 7 — O que não fazer](#parte-7--o-que-não-fazer)
- [Parte 8 — Depois: o passe do impeccable](#parte-8--depois-o-passe-do-impeccable)

---

## Parte 0 — A decisão de stack

As bibliotecas escolhidas — shadcn/ui, MagicUI, Eldora UI, Watermelon UI,
componentry — são todas **React + Tailwind**. O front do Consenso hoje é ES
modules servido cru: `web/index.html` mais nove módulos `.js`, sem build, sem
dependência, sem framework. Nenhuma delas instala nele.

Maestro, a referência, é React 18 + Vite 8 + Tailwind 3 + zustand + lucide-react,
com 176 componentes no renderer. A tela que você gostou é consequência direta
dessa escolha, não de talento com CSS.

**Portanto: o front migra para Vite + React + TypeScript + Tailwind + shadcn/ui.**

O que isso custa, honestamente:

| Arquivo | Linhas | Destino |
| --- | --- | --- |
| `web/app.js` | 1.984 | reescrito como componentes |
| `web/interactions.js` | 550 | componente de interação/elicitação |
| `web/code-graph-panel.js` | 230 | painel do mapa do código |
| `web/prompt-library.js` | 121 | cartões de ação |
| `web/provider-model-manager.js` | — | modal de modelos do OmniRoute |
| `web/impeccable-controller.js` | — | botão de instalação |
| `web/conversation-scroll.js` | — | hook de rolagem |
| `web/skills-catalog.js` | — | catálogo provisório de skills |
| `web/app.css` | 708 | tokens viram tema Tailwind |
| `src/web-assets.test.ts` | 515 | aposentado; vira teste de componente |

A **lógica de protocolo** é copiada, nunca reinventada: parsing de evento SSE,
identidade composta de modelo (`IDENTITY_SEPARATOR`), esforço por modelo no
`localStorage`, agrupamento triplo do seletor, rolagem que não puxa o usuário para
baixo no meio de uma leitura. Essa lógica levou meses de correção; a migração não é
hora de redescobri-la.

O que isso **não** custa: nada em `src/`, fora de trocar o diretório estático
servido e aposentar `src/web-assets.test.ts`. O servidor não sabe que o front
mudou.

Se a resposta for não migrar, pare e avise: as bibliotecas saem da conversa e
metade deste plano deixa de ser executável.

---

## Parte 1 — Direção visual

Não existe `DESIGN.md` neste projeto, e o desenho atual foi descartado pelo dono do
produto. Então isto é **substituição de mundo visual**, não refinamento — e a regra
que segue daí vale mesmo sem skill nenhuma: o desenho velho é evidência do que o
produto é, não autoridade sobre o que ele vira. Nada de meio-termo entre polir o
antigo e construir o novo.

### O que o produto é, em uma frase

Modelos diferentes debatem um plano técnico até a unanimidade, com prova
executável, antes de qualquer código ser escrito.

### A cena real de uso

Uma pessoa só, no navegador, gastando o próprio dinheiro, com a sessão aberta por
**minutos** enquanto o debate roda. Ela não está navegando: está esperando e
vigiando. Essa cena decide mais sobre o desenho do que qualquer referência.

Três consequências diretas:

1. **Estado visível o tempo todo.** Quem fala agora, quem está na fila, em que
   rodada, quanto já custou. Uma tela onde nada se mexe durante três minutos de
   debate é uma tela morta, por melhor que seja a tipografia. Esse é o defeito que
   o redesenho existe para matar.
2. **Densidade.** Monoespaçado nos números e identificadores, grade justa, sem
   respiro decorativo. As duas capturas de referência — Orchestra e Maestro — são
   densas, e é isso que as faz parecer instrumento em vez de site.
3. **Expressão nunca na frente do estado.** O produto é uma ferramenta de
   operação. Movimento que não reporta estado, num painel cuja função é reportar
   estado, compete com a própria função.

### O que já existe e fica

`web/app.css` tem tokens bons e **semânticos**, e eles não são gosto: são
significado. Migre-os para tema Tailwind com os nomes preservados.

| Token | Cor | Significado |
| --- | --- | --- |
| `claude` | `#e07a5f` | runtime Claude |
| `codex` | `#818cf8` | runtime Codex |
| `consensus` | `#10b981` | acordo fechado |
| `warning` | `#f59e0b` | limite atingido, prova inconclusiva |
| `danger` | `#f43f5e` | falha, recusa, impasse |

O canvas quase preto (`#090a0d`) e a escala de superfícies elevadas também ficam.
O que está morto não é a cor — é a ausência de profundidade, de movimento e de
hierarquia.

### O que "futurista" quer dizer aqui

Vocabulário de componente moderno — o que as bibliotecas escolhidas entregam:
superfície com camada e borda de 1px luminosa, movimento curto e preciso, loader
que informa, número que sobe animado, foco e teclado corretos, densidade de
ferramenta. **As bibliotecas são a direção.** Não há escola gráfica a escolher, e
não há mundo visual a inventar: o desenho vem de aplicar aquele vocabulário sobre
os tokens que já existem.

Isso simplifica U0 para uma coisa só: montar a **galeria de componentes** antes de
montar telas. Um arquivo, uma rota, mostrando os componentes reais das bibliotecas
já vestidos com os tokens do produto — botão, select, diálogo, aba, cartão,
loader, ticker, borda animada, separador, faixa de estado. É onde as decisões que
sobraram se resolvem olhando, e não discutindo:

- **quanta luminosidade** a borda de superfície carrega antes de virar neon;
- **quão curto** é o movimento padrão, e onde ele simplesmente não existe;
- **qual face carrega número**, já que metade da tela é número — custo, token,
  rodada, contexto. Essa é a decisão tipográfica que mais importa neste produto, e
  ela se decide vendo `US$ 0,42` e `18.4k` lado a lado, não no abstrato.

A galeria não é entregável descartável: ela vira a referência viva do front, e
toda tarefa seguinte compõe a partir dela em vez de reinventar o mesmo botão.

---

## Parte 2 — Superfícies

Sete superfícies. Todas são de operação: a pessoa chega para completar uma tarefa,
não para ser convencida de nada.

| # | Superfície | Onde vive hoje | O que a pessoa faz nela |
| --- | --- | --- | --- |
| S1 | **Casca** — três colunas, barra superior | `index.html` shell/topbar | Se orienta: onde estou, o que roda, quanto custou |
| S2 | **Conversa** — mensagens, rodadas, planos | `app.js`, `conversation-scroll.js` | Lê o debate e entende como se chegou ao plano |
| S3 | **Composer** — envio, modo, modelo, participantes, skills | `index.html` composer, `prompt-library.js` | Configura e dispara um turno |
| S4 | **Orquestração** — painel direito, cartões ao vivo | não existe ainda | Acompanha quem fala, em que rodada, a que custo |
| S5 | **Contexto** — invariantes, decisões, refutados, skills | não existe ainda | Consulta o que já foi decidido e o que já foi derrubado |
| S6 | **Interações** — elicitação, permissão, decisão de plano | `interactions.js` | Decide, aprova, corrige, redireciona |
| S7 | **Modais** — sessões, modelos do OmniRoute, mapa do código | `provider-model-manager.js`, `code-graph-panel.js` | Administra o ambiente |

S4 e S5 são novas e carregam o produto novo. S6 é a mais subestimada: é onde a
pessoa toma as decisões que custam dinheiro, e hoje é a menos desenhada das sete.

---

## Parte 3 — Layout

Três colunas: 240px · flexível · 280px. As duas laterais colapsam e lembram o
estado; a do meio nunca colapsa.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ CONSENSO   projeto / sessão    [Chat][Planejamento][Consenso]   Opus 5 ⌘K │
├─────────────┬────────────────────────────────────────┬───────────────────┤
│ CONVERSAS   │  S2 — conversa                         │ S4 — orquestração │
│ + Nova      │                                        │                   │
│ Recentes    │  ── RODADA 01 ──────────────────       │ ● OPUS 5          │
│  ● atual    │                                        │   Cérebro         │
│  ○ outra    │  ┌──────────┐ ┌──────────┐            │   Sintetizando    │
│             │  │ GLM 5.3  │ │ SOL      │            │                   │
│ PROJETO     │  │ Lê código│ │ Opina    │            │ ● GLM 5.3         │
│  Contexto   │  │ ✓ 3 evid.│ │ △ 1 obj. │            │   Lê o código     │
│  Skills     │  └──────────┘ └──────────┘            │   Executando      │
│  Modelos    │                                        │                   │
│  Mapa       │  ┌ CONSENSO ─────────────────┐        │ RODADA   2 / 10   │
│             │  │ ✓ Opus  ✓ GLM  △ Sol      │        │ CONTEXTO  18.4k   │
│             │  └───────────────────────────┘        │ CUSTO  US$ 0,42   │
│             │                                        │ ATIVIDADE         │
├─────────────┴────────────────────────────────────────┴───────────────────┤
│ S3 — Pergunte, redirecione ou continue…                                   │
│ Consenso ▾  Opus 5 ▾  Médio ▾  + Participante  Skills  Anexar    Enviar ↑ │
└──────────────────────────────────────────────────────────────────────────┘
```

### O que vem do Maestro, com propósito

- **Custo e janela de contexto na barra de cima**, sempre visíveis. No Maestro são
  `$0.77` e a barra de contexto ao lado do branch. É o dado mais caro do produto;
  ele não mora num modal.
- **Painel direito com abas.** Maestro: Files / History / Scratchpad. Aqui:
  Orquestração / Atividade / Arquivos.
- **Ponto de estado colorido** em cada linha da lista de conversas.
- **Laterais colapsáveis dos dois lados**, com atalho de teclado.

### O que não vem

Terminal embutido, worktrees, abas de sessão paralela. Maestro gerencia agentes em
paralelo num desktop; Consenso é uma mesa de decisão. Copiar a densidade de
recursos dele é copiar o problema errado.

---

## Parte 4 — Tarefas

Ordem: U0 → U8. Cada uma é um commit, com a suíte verde e um turno de consenso
rodando do início ao fim.

---

### U0 — Migrar a stack, sem redesenhar

Projeto Vite dentro de `web/`: React 18, TypeScript, Tailwind, shadcn/ui
inicializado, Vitest com Testing Library. Os tokens de `web/app.css` viram tema
Tailwind com os nomes semânticos preservados.

Portar a tela **exatamente como está hoje**. Mesmas telas, mesmos campos, mesmo
comportamento, mesma feiura. Migrar e redesenhar no mesmo commit torna impossível
saber qual dos dois quebrou o quê — e num front de 3.500 linhas, esse é o commit
que ninguém consegue reverter.

Ajustar em `src/web-server.ts` só o diretório estático servido, para `web/dist`.
Aposentar `src/web-assets.test.ts`.

**Prova:** `npm run check` verde. Um turno de consenso completo na tela nova,
idêntico ao de antes. Grave a comparação lado a lado no corpo do commit.

**Tamanho:** 2 a 3 dias. Não divide bem; faça sozinha.

---

### U1 — Galeria de componentes

Uma rota só de desenvolvimento (`/galeria`), mostrando cada componente que o
produto vai usar, já vestido com os tokens do projeto e em todos os seus estados.

O que a galeria tem que mostrar, no mínimo:

| Família | Estados a mostrar |
| --- | --- |
| Botão | padrão, primário, perigo, desabilitado, carregando |
| Select e Command (⌘K) | fechado, aberto, com grupos, vazio, filtrando |
| Diálogo e faixa de decisão | com uma ação, com três ações, com texto obrigatório |
| Abas | duas e quatro abas, com aba desabilitada |
| Cartão de participante | `queued`, `running`, `done ✓`, `done △` |
| Loader dotmatrix | nas cinco cores semânticas |
| Number Ticker | `US$ 0,42` subindo, `18.4k` subindo |
| Borda animada | ligada e desligada, lado a lado |
| Separador de rodada | `RODADA 01` e `RODADA 10` |
| Faixa de estado do sistema | aviso, limite atingido, erro, impasse |

As três decisões que sobraram se fecham aqui, olhando: **quanta luminosidade** a
borda carrega antes de virar neon, **quão curto** é o movimento padrão e onde ele
não existe, **qual face carrega número**.

A galeria fica no repositório. Ela é a referência viva do front: toda tarefa
seguinte compõe a partir dela, em vez de reinventar o mesmo botão em cada tela.

**Prova:** a rota abre. O dono do produto aprovou, e a aprovação está registrada no
corpo do commit. Nenhum componente das tarefas U2 em diante é criado fora dela.

**Tamanho:** 2 dias.

---

### U2 — S1: casca e barra superior

Montar as três colunas da [Parte 3](#parte-3--layout). Barra superior com
projeto/sessão, o modo como grupo de três botões (não `<select>`), o modelo ativo e
o ⌘K com shadcn Command.

**Custo ao vivo e janela de contexto na barra superior**, alimentados pelo evento
`usage`, com Number Ticker no valor.

As duas laterais colapsam e lembram o estado no `localStorage`.

**Prova:** teste de componente afirmando os três modos como botões, que colapsar
persiste entre recargas, e que um evento `usage` move o custo.

**Tamanho:** 1 dia.

---

### U3 — S3: modos no composer

**Resolve:** D2.

| Modo | Participantes | Prova do plano | Implementação |
| --- | --- | --- | --- |
| Chat | ocultos | oculta | não se aplica |
| Planejamento | visíveis, opcionais | visível | não se aplica |
| Consenso | visíveis | visível | se aplica |

Trocar de modo é transição animada, não troca abrupta de campo. O painel direito
muda junto: em Chat mostra só contexto e custo.

O corpo do turno leva `mode` **e** `consensus` equivalente
(`mode === 'chat' ? false : true`), pela regra de compatibilidade do contrato. Os
dois convivem até a tarefa B4 do backend.

`#permission-mode-select` mantém `value="plan"` intacto — o servidor lê o value.
Só o rótulo muda para **"⏸ Só planejar (SDK)"**, desfazendo a colisão de nome com
o modo Planejamento.

**Prova:** teste afirmando os três modos, que Chat esconde o bloco de
participantes, e que o corpo enviado carrega `mode` e `consensus` coerentes.

**Tamanho:** 1 dia.

---

### U4 — S3 + S4: participantes, papel e cartão ao vivo

**Resolve:** D5 na interface. É o coração do redesenho.

**No composer:** lista de zero a quatro participantes, com adicionar e remover.
Cada linha tem modelo (mesmo agrupamento triplo do seletor principal), esforço
(níveis declarados pelo modelo, lembrados por modelo) e **papel**: **Opina**
(`opinion`) ou **Lê o código** (`repo`). O primeiro nasce `repo`, os demais
`opinion`.

Sob a lista, uma linha fixa, porque o custo da escolha não é óbvio:

> Quem **opina** julga pelo texto que recebeu. Quem **lê o código** abre o
> projeto — traz evidência melhor e custa mais.

**No painel direito:** um cartão por participante, alimentado por
`participant_status`.

| Estado | Tratamento |
| --- | --- |
| `queued` | cartão apagado, ponto oco |
| `running` | borda com gradiente animado + loader dotmatrix na cor do runtime |
| `done` | ponto cheio, contagem de evidências ou objeções |

**Na conversa:** os participantes de uma rodada aparecem **lado a lado**, não
empilhados como mensagens. Cada cartão traz o veredito (`✓` concorda, `△` objeta) e
o resumo. Acima deles, o separador `RODADA 01`.

O `#implementation-reviewer-select` **permanece separado da lista**. Ele não
debate; revisa o que foi implementado, depois. Misturá-lo aqui refaz a confusão que
o produto acabou de desfazer.

**Prova:** teste afirmando que o quinto botão de adicionar fica desabilitado, que o
primeiro nasce `repo` e o segundo `opinion`, que um cartão `running` renderiza o
loader e um `queued` não, e que dois participantes na mesma rodada renderizam lado
a lado.

**Tamanho:** 2 dias.

---

### U5 — S5: contexto da conversa

**Resolve:** D4 na interface. Alimentado por `context_ledger`.

| `kind` | Rótulo |
| --- | --- |
| `invariant` | Invariantes |
| `decision` | Decisões vigentes |
| `frozen` | Partes congeladas |
| `refuted` | Já refutado |
| `next-step` | Próximos passos |

Entrada com `superseded: true` aparece riscada, no fim do grupo. O grupo começa
colapsado se só tiver aposentadas. Aposentado não é apagado: é o registro de que a
decisão mudou, e é o que impede o próximo turno de repropor o que já foi derrubado.

Somente leitura. Editar à mão é decisão de produto ainda não tomada; não invente o
botão.

Estado vazio, e é o que aparece até o backend chegar:
**"Nenhum contexto registrado nesta conversa ainda."**

**Prova:** teste afirmando o estado vazio sem nenhum evento, e os cinco grupos na
ordem acima com uma entrada de cada tipo.

**Tamanho:** 1 dia.

---

### U6 — S6: interações e decisão de plano

A superfície mais subestimada do produto. `web/interactions.js` (550 linhas) já
trata elicitação de MCP, escolha de implementador e permissão. É onde a pessoa
decide o que vai custar dinheiro, e hoje é a menos desenhada das sete.

Além de portar o que existe, entra o `plan_decision` do contrato: fim do modo
Planejamento, com **Aprovar** · **Corrigir** · **Redirecionar**, os dois últimos
carregando texto do humano.

Uma decisão que gasta dinheiro precisa dizer quanto, ali mesmo: a faixa de decisão
mostra o custo acumulado do turno até aquele ponto, ao lado dos botões.

Reescreva os textos desta superfície com cuidado desproporcional. Rótulo, mensagem
de erro e texto de confirmação **são** o produto aqui — a pessoa está decidindo com
base neles, sob incerteza, gastando dinheiro.

**Prova:** teste afirmando que `plan_decision` renderiza as três ações, que
`revise` e `redirect` exigem texto e `approve` não, e que a faixa mostra o custo
acumulado.

**Tamanho:** 1 a 2 dias.

---

### U7 — S5: skills

**Resolve:** D8 na interface.

`web/skills-catalog.js` já traz o catálogo provisório com etapa por skill. Porte-o
e agrupe por etapa: Pesquisa · Planejamento · Implementação · Revisão ·
Investigação. Cartões que se ligam, no padrão que "Ações preparadas" já
estabeleceu.

O corpo do turno passa a levar `skills` com os ids ligados. O comentário que já
nomeia `GET /api/skills` (tarefa B8) sobrevive à migração — é o que faz a próxima
pessoa saber que aquilo é provisório de propósito.

**Prova:** teste afirmando o agrupamento por etapa e que ligar uma skill inclui seu
id no corpo do envio.

**Tamanho:** meio dia.

---

### U8 — Primeiro uso, robustez e telas estreitas

Três frentes, e nenhuma delas é opcional para chamar o front de pronto.

**Estados vazios e primeira execução.** O produto tem muitos, e hoje cada um é um
vazio mudo: sem conversa, sem participante, sem contexto, sem custo, Codex
indisponível, OmniRoute sem modelo registrado, servidor de grafo desatualizado.
Cada um ganha texto que diz o que aconteceu e qual é a próxima ação.

**Casos de borda e sobrecarga.** Debate de dez rodadas. Plano de oito mil
caracteres. Quatro participantes falando em sequência. Conexão SSE caindo no meio
de uma rodada. Turno cancelado pelo botão Stop. Cada um destes já acontece hoje em
uso real.

**Telas estreitas.** Decida o que colapsa primeiro e o que nunca colapsa. O painel
de orquestração em celular é uma decisão de produto, não de CSS: ou ele vira uma
faixa condensada acima da conversa, ou vira uma aba, e as duas escolhas têm
consequência.

**Prova:** teste por estado vazio nomeado. Um teste de debate com quatro
participantes e dez rodadas que não estoura o layout. Uma captura em 390px de
largura no corpo do commit.

**Tamanho:** 2 dias.

---

## Parte 5 — Bibliotecas de componente

Não instale as seis. Cada uma entra num lugar nomeado, ou não entra.

| Biblioteca | Onde, exatamente | Tarefa |
| --- | --- | --- |
| **shadcn/ui** | Dialog, Select, Tabs, Tooltip, ScrollArea, Command (⌘K), Sonner | U1 |
| **MagicUI** | *Animated Beam* do cérebro ao participante que fala; *Number Ticker* no custo | U2, U4 |
| **Eldora UI** | Borda com gradiente animado no cartão **em execução**, e só nele | U4 |
| **dotmatrix** | Loader por participante enquanto pensa, na cor do runtime | U4 |
| **componentry — circuit board** | Separador de rodada e fundo do contexto vazio | U4, U5 |
| **Watermelon UI** | Transição entre modos; entrada dos cartões de participante | U3, U4 |

### A regra que impede isto de virar carnaval

**Um efeito só existe se estiver preso a um evento do contrato.** Beam desenha
quando `participant_status` vira `running`. Borda animada acende no mesmo evento.
Ticker sobe quando `usage` chega. Loader some quando o estado vira `done`.

Se você não sabe qual evento liga o efeito, o efeito não entra.

Isto não é preferência de gosto. Num painel cuja função é reportar estado,
movimento que não reporta estado compete com a própria função — e o produto inteiro
depende de a pessoa conseguir ler o estado durante os minutos em que o debate roda.

### Sobre adotar componente de estoque

shadcn/ui não é folha de estilo: é comportamento sobre Radix. Foco preso em
diálogo, navegação por teclado, portal, `aria` correto, composição controlada. É
exatamente o que você quer de estoque, porque acessibilidade reescrita à mão é como
acessibilidade se perde.

**Fique com o comportamento, jogue fora a aparência.** Todo componente adotado é
reestilizado no mundo travado em U0 — borda, raio, tipografia, densidade, cor,
movimento. Um `<Dialog>` que parece o exemplo da documentação do shadcn é um
componente que não foi desenhado; o mesmo `<Dialog>` com o comportamento do Radix e
a gramática da direção é exatamente o certo.

---

## Parte 6 — Portões de qualidade

Nenhum commit passa sem os quatro:

1. **`npm run check` verde.** Build mais a suíte inteira.
2. ~~**Um turno de consenso completo, do início ao fim.**~~ **Revogado.** Este
   portão depende do backend, que só começa depois da interface. Substituído
   pelo portão 2 da Parte 8 de `PLANO-UI-MELHORIAS.md`, e transferido para a
   tarefa B1 do `PLANO-BACKEND.md`.
3. **Estado vazio testado.** Todo painel que depende de evento que o backend ainda
   não emite tem seu estado vazio nomeado e coberto por teste. É o que o usuário vai
   ver por semanas.
4. **Uma captura desktop e uma em 390px** no corpo do commit, a partir de U2. Sem
   isso não há como saber quando a tela estreita quebrou, e ela quebra em silêncio.

### Verificação em passes limitados

Construa por completo, inspecione uma vez, corrija tudo num lote, confirme com no
máximo mais uma rodada, e pare. Caça-defeito aberta depois da segunda rodada é como
uma tarefa de um dia vira uma de quatro sem a tela ficar melhor.

Valide cada captura abrindo o arquivo antes de julgar por ela: sem região preta,
sem estado meio carregado, sem seção errada atrás do nome certo. Uma captura
malformada custa a rodada inteira.

---

## Parte 7 — O que não fazer

- **Não redesenhe e migre no mesmo commit.** U0 porta a tela idêntica. Todo o
  redesenho vem depois, sobre chão conhecido.
- **Não crie componente fora da galeria.** A partir de U2, toda tela compõe a
  partir de U1. Um botão novo inventado dentro de uma tela é como o front volta a
  ficar inconsistente.
- **Não deixe a luminosidade virar neon por inércia.** Escuro com borda brilhando
  é onde o pedido aterrissa sozinho, e não é o que Maestro nem Orchestra mostram —
  os dois são densos e instrumentais. A galeria é onde esse limite se decide.
- **Não instale as seis bibliotecas de uma vez.** Cada uma entra na tarefa que
  precisa dela.
- **Não anime nada que não responda a um evento do contrato.**
- **Não remova o `#implementation-reviewer-select`.** Ele sobrevive.
- **Não invente evento novo.** Se um painel precisa de dado que o contrato não tem,
  o contrato é que muda — e isso é decisão do dono do produto.
- **Não altere `src/`**, fora do diretório estático servido e da aposentadoria de
  `src/web-assets.test.ts`.
- **Não chame o impeccable antes de U0–U8.** Ele entra somente no passe da Parte
  8, depois que o front estabilizar, para não misturar acabamento com migração.

---

## Parte 8 — Depois: o passe do impeccable

U0 a U8 estão entregues e o front recebeu o passe da skill
`.agents/skills/impeccable/` em 2026-08-26. O registro abaixo conserva a ordem
executada e os artefatos que ficaram no repositório; os débitos de navegador
continuam explícitos na seção seguinte.

O que ela acrescenta sobre um front pronto, na ordem em que vale rodar:

| Comando | Resultado nesta fase |
| --- | --- |
| `/impeccable init` | `PRODUCT.md` criado com mecanismo, público, cena de uso e compromissos de marca |
| `/impeccable hooks on` | Detector de anti-padrões ligado após edições de UI |
| `/impeccable critique <superfície>` | Crítica arquivada em `.impeccable/critique/`, com pontuação e prioridades |
| `/impeccable audit <superfície>` | Auditoria aplicada a foco, teclado, responsividade, estados e alvos de toque |
| `/impeccable clarify` | Rótulos de aprovação, erro e configuração tornados explícitos |
| `/impeccable polish` | Correções de foco, mobile, overflow, semântica e movimento reduzido aplicadas |
| `/impeccable document` | `DESIGN.md` e `.impeccable/design.json` registrados como sistema visual |

Duas decisões ficam registradas para futuras execuções:

- `.impeccable/config.json` já existe com uma regra de detector ignorada e
  justificativa escrita. Esse é o padrão a seguir: achado ignorado leva razão junto.
- A skill foi restaurada do HEAD antes do passe nesta auditoria. Confira que ela
  continua lá antes de contar com ela.

---

## Estado e débitos técnicos após a Parte 8

U7, U8 e o passe da Parte 8 foram implementados; os testes focados e o
`npm run check` precisam permanecer verdes. O passe registrou `PRODUCT.md`,
habilitou o hook do Impeccable, arquivou a crítica em
`.impeccable/critique/` e documentou o sistema em `DESIGN.md` e
`.impeccable/design.json`. Estes itens, porém, não foram comprovados neste
ambiente e permanecem como débito técnico explícito:

- **Capturas de evidência:** falta anexar uma captura desktop e outra em 390px ao
  commit da U8. O navegador embutido não expôs nenhuma aba disponível para a
  inspeção visual.
- **Turno completo em runtime:** falta executar e registrar um turno de consenso
  do início ao fim, incluindo a queda/interrupção observável no produto. A suíte
  cobre os estados e o transporte, mas isso não substitui a prova manual do
  fluxo completo.

Esses débitos não devem ser tratados como resolvidos apenas porque o build e os
testes passaram. Quando houver navegador disponível, executar as duas provas e
anexar os arquivos de captura ao commit de verificação correspondente.

## Situação da Parte 5 — Bibliotecas de componente

A Parte 5 não é uma fase posterior à U8: é uma matriz transversal, aplicada nas
tarefas U1–U5. A maior parte já está representada na galeria e nos wrappers
locais vestidos com os tokens do produto, sem instalar seis bibliotecas inteiras.
Ela está fechada no código e nos testes:

- **Concluído:** primitivas shadcn/Radix, galeria, Number Ticker, borda animada,
  loader dotmatrix, separador de rodada, transição entre modos e Animated Beam
  do cérebro ao primeiro participante em execução.
- **Concluído:** wrapper Sonner vestido com os tokens do produto, montado na
  casca e usado pelos fluxos de erro, aviso, interrupção e transferência de
  provedor.
- **Verificado:** galeria atualizada para expor Beam e Sonner; testes focados
  cobrem a ligação do Beam, os estados do painel e os três tons de notificação.

Não foi possível executar aqui o turno completo nem produzir as capturas de
runtime; isso continua registrado como débito técnico na seção acima e pertence
à Parte 6, não à implementação da Parte 5.

## Próxima fase corrigida

A ordem correta agora é:

1. **Cumprir a Parte 6:** executar o turno completo, produzir as capturas desktop
   e 390px e quitar os débitos técnicos registrados.
2. **Entrar no backend:** usar o portão B1 do `PLANO-BACKEND.md` para conectar
   os estados vivos e a prova ponta a ponta sem inventar dados no front.
