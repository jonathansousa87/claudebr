# Plano de melhorias da interface — sobre o layout atual

Este plano **não** joga fora a tela que existe. A casca de três colunas, o
painel de orquestração à direita e a lista de conversas à esquerda estão
certos e ficam. O que muda é **de que material a tela é feita**.

> Correção pós-M4.2: o modo (Chat/Planejamento/Consenso) **não** ficou no
> topo. A revisão visual em produção pediu um seletor único, igual ao de
> modelo, morando no composer — é escolha por turno, não config do produto.
> Ver [Situação atual](#situação-atual--consolidado-em-2026-08-26).

Destinatário: o implementador da interface. Escopo: `web/src/**` e
`web/package.json`. Não toca em `src/**` (backend) nem depende de nenhuma
tarefa do `PLANO-BACKEND.md`.

## Índice

- [Parte 1 — Diagnóstico com prova](#parte-1--diagnóstico-com-prova)
- [Parte 2 — A regra que faltou: instalar, não reimplementar](#parte-2--a-regra-que-faltou-instalar-não-reimplementar)
- [Parte 3 — Inventário de componentes pesquisados](#parte-3--inventário-de-componentes-pesquisados)
- [Parte 4 — Redesenho do composer](#parte-4--redesenho-do-composer)
- [Parte 5 — Redesenho do painel de skills](#parte-5--redesenho-do-painel-de-skills)
- [Parte 6 — Casca, densidade e tipografia](#parte-6--casca-densidade-e-tipografia)
- [Parte 7 — Tarefas M0–M8](#parte-7--tarefas-m0m8)
- [Situação atual — consolidado em 2026-08-26](#situação-atual--consolidado-em-2026-08-26)
- [Parte 8 — Portões de qualidade corrigidos](#parte-8--portões-de-qualidade-corrigidos)
- [Parte 9 — O que não fazer](#parte-9--o-que-não-fazer)

---

## Parte 1 — Diagnóstico com prova

Cada item abaixo foi medido no repositório, no commit `2691e151`. Não é
opinião sobre gosto.

### D1 — As bibliotecas nunca entraram no produto

Os componentes shadcn existem em `web/src/components/ui/` e são usados **só na
galeria**:

```
$ for c in button command dialog scroll-area select sonner tabs tooltip; do
    printf "%-12s " "$c"; grep -rl "ui/$c" src | grep -v test | tr '\n' ' '; echo
  done
button       src/components/Gallery.tsx
command      src/components/Gallery.tsx src/components/shell/CommandPalette.tsx
dialog       src/components/Gallery.tsx
scroll-area
select       src/components/Gallery.tsx
sonner       src/App.tsx src/components/Gallery.tsx
tabs         src/components/shell/RightPanel.tsx src/components/Gallery.tsx
tooltip
```

`scroll-area` e `tooltip` não são usados em lugar nenhum. `select` só na
galeria — e a tela real usa `<select>` nativo: **8 em `Composer.tsx`**, **2 em
`InteractionCard.tsx`**. A galeria virou vitrine, não referência viva.

Isto explica a impressão de tela morta. O `<select>` nativo do Chrome no
Linux abre um menu do sistema, cinza, fora do tema. Ele aparece **catorze
vezes** na primeira dobra.

### D2 — A tela é CSS artesanal, não Tailwind

```
$ wc -l src/styles/app.css src/styles/components.css src/styles/shell.css
2672 src/styles/app.css
 640 src/styles/components.css
 528 src/styles/shell.css
3840 total
```

E dentro dos componentes de produto (`App.tsx`, `Composer.tsx`, `cards.tsx`,
`shell/*.tsx`): **176 atributos `className`, zero utilitários do Tailwind**.
Todos apontam para classes escritas à mão em `app.css`.

Ou seja: o Tailwind 4 está instalado e não está sendo usado. O redesenho foi
feito com a mesma técnica de antes da migração, só que em React. Era
exatamente o que a Parte 7 do plano anterior proibia, e passou.

### D3 — Os efeitos foram reimplementados à mão, e por isso parecem pobres

`src/components/product/effects.tsx` tem três funções chamadas `AnimatedBeam`,
`AnimatedBorder` e `DotMatrixLoader`. Nenhuma delas vem das bibliotecas:

| No repositório | O que a biblioteca real faz |
| --- | --- |
| `AnimatedBeam` — uma `<div>` com `--beam-target-index` e duas `<span>` animadas por CSS | MagicUI: SVG com `path` calculado entre `fromRef` e `toRef` dentro de `containerRef`, com `curvature`, `duration`, `reverse` e gradiente animado por `motion` |
| `AnimatedBorder` — `.animated-border` no CSS | MagicUI `BorderBeam`: feixe que percorre a borda, com `size`, `duration`, `delay`, `colorFrom`, `colorTo`, `borderWidth`, `initialOffset` |
| `DotMatrixLoader` — cinco `<span>` com `animationDelay` progressivo | dotmatrix: 55+ loaders desenhados (Neon Drift, Pulse Ladder, Core Spiral, Twin Orbit, Sound Bars, Binary Bloom, Hourglass Flip…), instalados por registry |

Nenhuma das seis bibliotecas está em `package.json`. O que existe é uma
imitação em CSS do nome delas.

### D4 — O composer ocupa quase a tela inteira, sempre

`Composer.tsx` tem 797 linhas e renderiza, permanentemente expandidos:

- linha de texto;
- quatro campos (`Modelo`, `Permissão`, `Esforço`, `Prova do plano`);
- `fieldset` "Quem debate o plano" com **quatro assentos fixos**, cada um com
  três `<select>` e um botão de remover;
- linha "Revisa o que foi implementado";
- barra de ações.

São ~430px de altura antes de o usuário digitar qualquer coisa, numa tela onde
a conversa é o produto. E os quatro assentos aparecem preenchidos com
`Nenhum` — quatro linhas de nada, repetidas.

### D5 — Skills aparecem em dois lugares e ocupam meia tela

Duas portas para o mesmo painel:

- `shell/LeftSidebar.tsx:84` — item `✦ Skills` → `onOpenSkills()`
- `Composer.tsx:510` — botão `✦ Ações` → mesmo `setLibraryOpen(true)`
  (`App.tsx:927`)

E o destino é um `<aside class="prompt-library">` **em fluxo, largura cheia**,
com cinco cartões de ação mais cinco de skill em grade — mais de 350px de
altura empurrando a conversa para fora da tela. Um catálogo de escolha
ocasional está ocupando espaço permanente.

### D6 — O portão 2 da Parte 6 está fora de ordem

`PLANO-UI.md:506` exige "um turno de consenso completo, do início ao fim" em
cada commit. Isso depende do backend, que por decisão sua só começa depois que
a interface estiver pronta. O portão é inexequível hoje e precisa ser trocado
(Parte 8 deste documento).

### D7 — Defeitos visíveis na captura

1. Os cinco cartões do painel de orquestração mostram todos o título
   **"Padrão do settings.json"** — é o rótulo de fallback de `App.tsx:281` e
   `:832` vazando como nome de participante. Cartão de participante sem modelo
   escolhido não deveria existir.
2. A faixa cinza *"Custo por tarefa disponível a partir da próxima versão do
   servidor"* é o elemento mais largo e mais alto da área de conversa. É um
   estado de degradação ocupando o lugar de honra.
3. `CUSTO —` e `CONTEXTO —` no topo mostram travessão. Métrica ausente
   desenhada como métrica quebrada.

---

## Parte 2 — A regra que faltou: instalar, não reimplementar

**Nenhum componente de biblioteca é escrito à mão. Todos entram pelo registry
do shadcn, e o commit registra o comando usado.**

As cinco fontes falam o mesmo protocolo:

```bash
# shadcn/ui
npx shadcn@latest add popover dropdown-menu field item empty button-group \
  input-group spinner badge separator sheet sidebar combobox skeleton hover-card

# MagicUI
npx shadcn@latest add @magicui/animated-beam @magicui/border-beam \
  @magicui/number-ticker @magicui/animated-list @magicui/dot-pattern

# dotmatrix
npx shadcn@latest add @dotmatrix/dotm-square-3

# componentry
npx shadcn@latest add @componentry/circuit-board

# Watermelon UI
npx shadcn@latest add "https://registry.watermelon.sh/<componente>.json"
```

Depois de instalado, **adapte por tokens, nunca por reescrita**: troque
`colorFrom`/`colorTo` pelas variáveis de `theme.css`, ajuste `duration`, e
pare. Se um componente precisa ser reescrito para caber, ele era o componente
errado.

Consequência direta: `src/components/product/effects.tsx` é **apagado** na M6.

---

## Parte 3 — Inventário de componentes pesquisados

Pesquisado nas fontes, agosto de 2026. Só o que tem uso no Consenso.

### shadcn/ui — os que faltam e resolvem os problemas medidos

| Componente | Resolve | Onde |
| --- | --- | --- |
| **Popover** | tira campos de configuração do fluxo permanente | composer (M1, M2) |
| **DropdownMenu** | substitui `<select>` nativo por menu no tema | 10 ocorrências (M1) |
| **Field** (`FieldSet`, `FieldLegend`, `FieldGroup`, `FieldLabel`, `FieldDescription`, `FieldSeparator`, `FieldError`; `orientation="horizontal" \| "responsive"`) | rótulo + controle + ajuda com alinhamento e a11y prontos | todo formulário (M1, M2) |
| **Item** (`ItemMedia`, `ItemContent`, `ItemTitle`, `ItemDescription`, `ItemActions`, `ItemGroup`, `ItemSeparator`; variantes `default \| outline \| muted`) | linha de participante, linha de conversa, cartão de skill | M2, M3, M4 |
| **Empty** (`EmptyHeader`, `EmptyMedia`, `EmptyTitle`, `EmptyDescription`, `EmptyContent`) | os estados vazios nomeados que o contrato exige | M7 |
| **ButtonGroup** (`ButtonGroupSeparator`, `ButtonGroupText`) | seletor de modo no topo; botão de envio com opções | M1, M4 |
| **InputGroup** | caixa de texto com ações acopladas dentro da borda | M1 |
| **Sidebar** (`SidebarProvider`, `SidebarTrigger`, `SidebarRail`, `SidebarMenu*`; `collapsible="offcanvas" \| "icon" \| "none"`, atalho `⌘B`, estado persistido) | substitui a coluna esquerda artesanal | M4 |
| **Sheet** | painel lateral em telas estreitas | M4, M8 |
| **Combobox** | busca de modelo dentro de um catálogo grande | M1 |
| **Badge**, **Separator**, **Skeleton**, **Spinner**, **HoverCard** | densidade, carregamento e detalhe sob demanda | M5, M7 |
| **ScrollArea**, **Tooltip** | já instalados, nunca usados — passam a ser usados | M4, M6 |

### MagicUI

| Componente | Uso no Consenso |
| --- | --- |
| **AnimatedBeam** | cérebro → participante em execução, ligando os `ref` reais dos cartões |
| **BorderBeam** | borda do cartão `running`, um por vez |
| **NumberTicker** | custo e tokens na barra superior (já existe; passa a ser o oficial) |
| **AnimatedList** | fila de atividade do painel direito, item entrando por cima |
| **DotPattern** / **GridPattern** | fundo do canvas vazio, baixíssimo contraste |

### dotmatrix

Um loader por estado, **na cor do runtime**, sempre o mesmo desenho para o
mesmo significado. Escolha três na M6, na galeria, olhando: um para
`running` (participante pensando), um para `queued`, um para carregamento de
painel.

### componentry — circuit-board

Props reais: `nodes` (`id`, `x`, `y`, `label`, `size`, `icon`), `connections`
(`from`, `to`, `animated`, `bidirectional`), `width`, `height`, `showGrid`,
`pulseSpeed`, `traceWidth`. Não é enfeite: é **o diagrama do turno**. Cada
participante é um nó, cada `participant_status` acende uma conexão. Ele mora
na aba `Orquestração` do painel direito, no topo, acima dos cartões.

### Eldora UI

Real: `Animated Badge`, `Animated List`, `Terminal`, `Grid`, `Live Button`,
`Animated Shiny Button`, `Photon Beam`, texto animado. Uso no Consenso:
**`Animated Badge`** no selo de estado do participante e **`Live Button`** no
botão de parar turno. O resto é para página de marketing — fica de fora.

### Watermelon UI

Registry compatível com shadcn (`https://registry.watermelon.sh/<nome>.json`),
React 19 + Tailwind 4 + Radix + Motion. Use como **fonte de variantes
animadas** de componentes que você já vai instalar (`animated-accordion`,
`split panels`), não como sistema paralelo. Regra: se o shadcn tem, vem do
shadcn; Watermelon só quando a animação é o ponto.

---

## Parte 4 — Redesenho do composer

Objetivo numérico: **≤ 180px de altura em repouso**, contra ~430px hoje.

O princípio: *o que muda a cada mensagem fica visível; o que muda uma vez por
sessão fica atrás de um gatilho rotulado com o valor atual.*

```
┌───────────────────────────────────────────────────────────────────┐
│  Instrua o Consenso ou digite / para ver comandos…                │
│                                                                   │
│  ┌─────────────────────────────────────────────────────────────┐  │
│  │ ◈ Sonnet 4.5 ▾ │ ⏵⏵ Automático ▾ │ ◆ 3 participantes ▾      │  │
│  │ ✦ Skills · 2   │ 📎              │  Enter envia  [ Enviar ↑ ]│  │
│  └─────────────────────────────────────────────────────────────┘  │
└───────────────────────────────────────────────────────────────────┘
```

Cada gatilho **mostra o valor atual no rótulo** e abre um `Popover`:

| Gatilho | Conteúdo do popover | Componentes |
| --- | --- | --- |
| `◈ <modelo>` | busca + lista agrupada por provedor; esforço logo abaixo, só se o modelo aceitar | `Combobox`, `Field orientation="horizontal"` |
| `⏵⏵ <permissão>` | quatro opções com uma linha de descrição cada; `Prova do plano` como último campo | `DropdownMenu` com `DropdownMenuRadioGroup`, `FieldDescription` |
| `◆ N participantes` | a lista de assentos — ver Parte 4.1 | `Popover`, `ItemGroup` |
| `✦ Skills · N` | catálogo de skills — ver Parte 5 | `Command` |

Regras que não podem se perder na conversão:

1. O contador no rótulo (`3 participantes`, `Skills · 2`) é o que permite tirar
   o painel da tela sem esconder estado. Sem contador, não tire.
2. `Enter` envia, `Shift+Enter` quebra linha — comportamento portado.
3. A identidade composta de modelo (`IDENTITY_SEPARATOR`) e o esforço por
   modelo em `localStorage` continuam iguais. O `Combobox` só troca a casca.
4. `mode: 'consensus'` revela o gatilho `◆ participantes`; nos outros dois
   modos ele some. O gatilho é o lugar da diferença entre modos, não uma
   seção que aparece e some empurrando a página.

### 4.1 — O popover de participantes

Zero assentos ao abrir uma conversa nova. Nada de quatro linhas `Nenhum`.

```
┌ Quem debate ─────────────────────────────────── 3 de 4 ─┐
│                                                          │
│  ⬢  Sonnet 4.5              Lê o código   ▾   médio ▾  ✕ │
│  ⬢  GPT-5.6-Sol             Opina         ▾   —      ✕ │
│  ⬢  GLM 5.1                 Opina         ▾   baixo  ▾ ✕ │
│                                                          │
│  ＋ Adicionar participante                               │
│  ─────────────────────────────────────────────────────── │
│  Quem opina julga pelo texto. Quem lê o código abre o    │
│  projeto: evidência melhor, custo maior.                 │
└──────────────────────────────────────────────────────────┘
```

- Cada linha é um `Item variant="outline"`: `ItemMedia` com o ponto na cor do
  runtime, `ItemContent` com nome do modelo, `ItemActions` com papel, esforço e
  remover.
- Papel e esforço são `DropdownMenu`, não `<select>`.
- Com zero assentos, `Empty` no lugar da lista: *"Só o cérebro conduz este
  turno. Adicione quem deve debater."* + botão.
- O revisor (`Revisa o que foi implementado`) mora no rodapé deste popover,
  separado por `ItemSeparator`. Ele não merece linha própria na tela.

---

## Parte 5 — Redesenho do painel de skills

**Uma porta só.** Remova `✦ Skills` de `LeftSidebar.tsx:84`. O acesso passa a
ser o gatilho `✦ Skills · N` do composer e o `⌘K` (que ganha o comando
`Skills`). Duas portas para o mesmo painel é como o usuário deixa de saber o
que o painel é.

**Um `Command` no lugar do `<aside>`.** O catálogo é escolha por busca, não
mural:

```
┌ ✦ Skills e ações ────────────────────────────────────────┐
│  🔍 Filtrar…                                             │
│  ─────────────────────────────────────────────────────── │
│  AÇÕES PREPARADAS                                        │
│    ✓ Planejar com consenso                               │
│      Implementar com economia                            │
│      Revisar alterações                                  │
│  PESQUISA                                                │
│      Context Engineering                                 │
│  PLANEJAMENTO                                            │
│    ✓ Spec-Driven Planning                                │
│  IMPLEMENTAÇÃO · REVISÃO · INVESTIGAÇÃO …                │
│  ─────────────────────────────────────────────────────── │
│  2 selecionadas · Enter alterna · Esc fecha              │
└──────────────────────────────────────────────────────────┘
```

- `CommandGroup` por etapa, `CommandItem` com marca de seleção, descrição em
  `HoverCard` (a descrição some da linha; ela só aparece para quem parou ali).
  Isso corta a altura do catálogo em dois terços.
- Selecionadas continuam virando chip removível acima da caixa de texto — esse
  é o feedback permanente e ele fica.
- `MOCK_SKILLS` continua mock até `GET /api/skills` (B8). O carregamento já
  passa a ser `Skeleton`, para que trocar a fonte não mude a tela.

---

## Parte 6 — Casca, densidade e tipografia

### Barra superior

- Métrica ausente **não usa travessão**. Antes do primeiro turno: `US$ 0,00` e
  `0%`, em `--color-ink-muted`, com `Tooltip` explicando que ainda não há
  medida. Depois do primeiro turno, `NumberTicker`.
- A faixa *"Custo por tarefa disponível a partir da próxima versão do
  servidor"* sai da conversa e vira o texto do `Tooltip` do chip `CUSTO`.
- Modo (`Chat` / `Planejamento` / `Consenso`) vira `ButtonGroup` com
  `aria-pressed`, não três `<button>` soltos.

### Coluna esquerda

`SidebarProvider` + `Sidebar collapsible="icon"`. Ganha de graça: `⌘B`,
persistência do estado recolhido, `SidebarRail` para arrastar, e o
comportamento móvel. `web/src/styles/shell.css` (528 linhas) some quase inteiro
aqui.

Cada conversa é um `SidebarMenuButton` com ponto de estado à esquerda e data à
direita em `ItemDescription`.

### Painel direito

Ordem nova da aba `Orquestração`:

1. `circuit-board` — o turno como diagrama, ~140px de altura.
2. Cartões de participante — `BorderBeam` só no que está `running`.
3. `RODADA`, `CONTEXTO`, `CUSTO` como `ItemGroup`, valores alinhados à direita.

Aba `Atividade`: `AnimatedList` do MagicUI, item novo entra por cima.

### Tipografia e densidade

- Uma face para número: `ui-monospace` com `font-variant-numeric:
  tabular-nums` em **todo** valor (custo, tokens, rodada, porcentagem, data).
  Sem isso, os números tremem quando o ticker roda.
- Escala: 11px maiúsculas espaçadas para rótulo de seção, 13px para corpo de
  painel, 14px para conversa, 15px para o texto do composer. Hoje há sete
  tamanhos em `app.css`; devem sobrar quatro.
- Densidade da conversa é o inverso da densidade dos painéis. Painel apertado,
  conversa larga.

---

## Parte 7 — Tarefas M0–M8

Ordem obrigatória. Cada tarefa é um commit.

### M0 — Instalar as bibliotecas de verdade · meio dia

Rodar os comandos da Parte 2. Registrar no corpo do commit a lista exata do que
entrou. Configurar os registries em `web/components.json` (chave `registries`)
para que `@magicui/…`, `@dotmatrix/…` e `@componentry/…` resolvam.

**Prova:** `git diff --stat` mostra arquivos novos em `src/components/ui/` e
`src/components/magicui/`; `npm run check` verde; nenhuma tela mudou.

### M1 — Composer compacto · 1,5 dia

Parte 4. Os quatro campos viram três gatilhos com popover. Os oito `<select>`
de `Composer.tsx` viram `DropdownMenu` e `Combobox`. `Composer.tsx` sai de 797
linhas para no máximo 400, com o restante em `composer/ModelPicker.tsx`,
`composer/PermissionPicker.tsx`, `composer/ParticipantsPopover.tsx`.

**Prova:** captura do composer em repouso com régua; altura ≤ 180px. Zero
`<select>` em `src/components/` fora de `ui/`.

### M2 — Participantes: popover e cartão ao vivo · 1 dia

Parte 4.1. Zero assentos por padrão; `Empty` no vazio; `Item` por assento.
Corrigir D7.1: cartão de participante **só existe** quando há modelo escolhido;
`label` nunca cai para `"Padrão do settings.json"` no painel direito.

**Prova:** conversa nova não mostra nenhum cartão no painel direito.

### M3 — Skills: uma porta só · meio dia

Parte 5. Remover a entrada da barra esquerda, trocar o `<aside>` por `Command`,
adicionar o comando `Skills` ao `⌘K`.

**Prova:** `grep -rn "onOpenSkills" src` devolve uma origem só. A área de
conversa não perde altura para o catálogo.

### M4 — Casca: Sidebar, ButtonGroup e métricas vivas · 1 dia

Parte 6, barra superior e coluna esquerda. `shell.css` cai abaixo de 120 linhas.

**Prova:** `⌘B` recolhe e o estado sobrevive a um reload.

### M5 — Trocar CSS artesanal por Tailwind · 2 dias

A maior e a mais chata. Converter os 176 `className` de produto para
utilitários mais tokens de `theme.css`. `app.css` fica **abaixo de 400 linhas**
e guarda só o que utilitário não expressa: keyframes, `::selection`, ajustes de
markdown renderizado e reset de impressão.

Faça arquivo a arquivo, com `npm run check` entre cada um. Não misture com
mudança de layout.

**Prova:** `wc -l src/styles/*.css` soma < 500 (pré-M5: 3.465; após M5:
370 linhas).

### M6 — Efeitos reais · 1 dia

Apagar `product/effects.tsx`. `AnimatedBeam` do MagicUI ligado aos `ref` de
verdade dos cartões; `BorderBeam` no cartão `running`; loader do dotmatrix
escolhido na galeria; `circuit-board` no topo da aba `Orquestração`;
`DotPattern` no fundo do canvas vazio.

Regra mantida do plano anterior: **um efeito só existe se estiver preso a um
evento do contrato.** Enquanto o backend não emite `participant_status`, o
beam e a borda ficam apagados — e isso é o comportamento correto, não uma
pendência.

**Prova:** GIF de 3s de um turno simulado (`mock` no modo dev) com beam,
borda e loader nos estados certos.

### M7 — Estados vazios e detalhe · 1 dia

Todo estado vazio vira `Empty` com título e frase próprios: conversa nova,
sem participantes, sem contexto registrado, sem atividade, sem skills, painel
degradado. `Skeleton` em todo carregamento. `Tooltip` e `HoverCard` onde hoje
há texto de ajuda ocupando linha.

**Prova:** a galeria ganha uma seção com os seis vazios lado a lado.

### M8 — Galeria em dia e telas estreitas · meio dia

A galeria passa a mostrar **o componente que o produto usa**, não uma cópia.
Todo componente instalado na M0 aparece nela, com os estados reais. Revisar
390px: composer, popovers (viram `Sheet` abaixo de 768px) e painel direito.

**Prova:** capturas desktop e 390px no corpo do commit.

**Total: 8,5 dias.**

---

## Situação atual — consolidado em 2026-08-26

M0–M5 estão implementados e commitados, com `npm run check` verde em cada
commit. M4 levou duas rodadas extras de correção que a revisão visual em
produção pediu — registradas abaixo como M4.1 e M4.2, mesma disciplina de
"cada tarefa é um commit" da Parte 7.

- **M0 — feito.** shadcn v4 (base Radix) + registries do MagicUI/dotmatrix/
  componentry em `web/components.json`.
- **M1 — feito, com uma exceção conhecida.** O composer caiu para popovers;
  `ModelPicker`/`PermissionPicker`/`ParticipantsPopover` existem. **Mas** a
  prova "zero `<select>` fora de `ui/`" não fecha 100%: os dois `<select>`
  nativos do formulário de elicitação dinâmica em `InteractionCard.tsx`
  ficaram de fora, registrados desde o commit de M1 como tarefa própria —
  ainda não feita.
- **M2 — feito.** Cartão de participante só existe com `hasModel !== false`;
  coberto por teste (`RightPanel.test.tsx`).
- **M3 — feito.** `grep -rn "onOpenSkills" src` devolve uma origem só
  (`CommandPalette.tsx`); `LeftSidebar.tsx` não tem mais a entrada.
- **M4 — feito, com débito de linha e duas correções pós-revisão:**
  - `Sidebar`/`SidebarProvider` de verdade, `collapsible="icon"`, `⌘B` e
    persistência via cookie são do componente, não de estado próprio.
  - **Débito:** `shell.css` ficou em 155 linhas, não abaixo de 120 — o resto
    é CSS do painel direito, fora do escopo do M4 (registrado no commit).
  - **Não reprovado nesta sessão:** a prova formal do M4 (“⌘B recolhe e o
    estado sobrevive a um reload”) não foi repetida manualmente com reload
    de página depois das correções de M4.1/M4.2.
  - Dois bugs de cascade layers achados e corrigidos no caminho: `.hidden
    { !important }` não-layered vencendo `hidden md:block` do Tailwind em
    `app.css`, e ordem de `.mobile-only` em `shell.css`.
- **M4.1 — feito (fora do escopo original, achado em revisão visual).**
  `theme.css` nunca importava `tailwindcss/preflight.css` — todo `<button>`
  shadcn renderizava com o chrome nativo do navegador. Ativado; compensado
  em `.message-card` (listas e links do HTML de markdown injetado via
  `dangerouslySetInnerHTML` dependiam do default do navegador que o
  preflight zera).
- **M4.2 — feito (mesma origem: revisão visual em produção).** O seletor de
  modo virou `ModeDropdown` (gatilho único, igual ao de modelo, Chat como
  padrão — não mais um `ButtonGroup` de três botões no topo, o que
  contradiz a frase original da Parte 6/introdução deste plano; a correção
  está registrada no topo do arquivo). Todos os gatilhos do composer
  (modo, modelo, permissão, participantes) passaram a compartilhar
  `COMPOSER_TRIGGER_CLASS` — sem borda, sem glifo unicode decorativo. Os
  popovers de permissão e participantes foram compactados. A barra de
  ações virou uma linha só; Enviar/Parar viram ícone redondo; o texto de
  dica (`Enter envia · Shift+Enter...`) virou tooltip.
  - **Não verificado nesta sessão:** o popover de Participantes compactado
    não foi visto renderizado com assentos reais — o ambiente de dev
    isolado (sem backend) deixa o Codex indisponível, então o gatilho de
    participantes não abre. O comportamento de item desabilitado do
    `ModeDropdown` nesse mesmo cenário foi confirmado correto.

- **M5 — feito.** Os componentes de produto passaram a vestir utilitários
  Tailwind e tokens sem mudança de layout. `app.css` ficou com 201 linhas,
  `components.css` com 164 e `shell.css` com 5; juntas, as três folhas somam
  370 linhas. O CSS restante é global, markdown renderizado, impressão,
  keyframes e os efeitos imperativos que serão substituídos na M6. Os dois
  `<select>` dinâmicos de `InteractionCard.tsx` continuam como dívida isolada
  do M1, sem entrar nesta migração.

- **M6 — feito.** `product/effects.tsx` e a folha `styles/components.css`
  foram removidos. `AnimatedBeam` agora usa o `containerRef` e os refs reais
  dos cartões; `BorderBeam` e `DotmSquare3` só aparecem no estado
  `participant_status=running`. O diagrama do turno usa `CircuitBoard` quando
  há estado ao vivo, e o vazio do contexto usa `DotPattern`. A galeria aponta
  para os mesmos componentes reais. Sem `participant_status`, beam, borda,
  circuito animado e loader ficam apagados. A prova visual em GIF não foi
  capturada nesta sessão porque o navegador integrado estava indisponível;
  build e testes automatizados ficaram verdes.

- **M7 — feito.** `EmptyState` centraliza a composição oficial `Empty` para
  conversa nova, participantes, contexto, atividade, skills e estado ao vivo
  degradado; o painel de arquivos e o histórico de sessões também ganharam
  vazios nomeados. Os carregamentos visíveis de conversas recentes, mapa do
  código e sessões usam `Skeleton` com estado acessível. A explicação do modo
  Chat passou para `Tooltip`, e a busca de skills passou a alcançar seu vazio
  real após a correção do wrapper `CommandInput`. A galeria agora prova os
  seis vazios canônicos lado a lado. A prova visual em navegador não foi
  capturada nesta sessão porque o navegador integrado continua indisponível;
  testes focados e `npm run check` ficaram verdes.

- **M8 — feito.** A galeria passou a importar os controles reais do composer
  (`ModelPicker`, `ModeDropdown`, `PermissionPicker` e
  `ParticipantsPopover`) e ganhou uma prova renderizada de todo o inventário
  instalado na M0, incluindo estados de loading, detalhe, vazio, erro e
  conteúdo secundário. `ModelPicker` e `ParticipantsPopover` compartilham o
  conteúdo entre desktop e mobile: abaixo de 768px o overlay é `Sheet` de
  baixo, preservando estado, teclado e acessibilidade; em desktop continua
  `Popover`. A galeria também usa contenção específica até 480px e o teste de
  viewport confirma o seletor real aberto em 390px. Capturas visuais não foram
  geradas nesta sessão porque nenhum navegador foi exposto pelo ambiente;
  `npm run check` ficou verde.

### Débito pós-M8 — prova visual quando houver navegador disponível

O débito de reprova manual do `⌘B` + reload continua independente das fases de
efeitos. A única pendência de M8 é repetir as capturas desktop e 390px do
portão visual quando a sessão tiver navegador disponível; o contrato
automatizado e a adaptação responsiva já estão implementados.

---

## Parte 8 — Portões de qualidade corrigidos

**Estado em 2026-08-26: passe executado.** O contexto durável está em
`PRODUCT.md`; o hook do Impeccable está habilitado em `.codex/hooks.json` e
`.impeccable/config.json`; a crítica foi arquivada em
`.impeccable/critique/`; e o sistema visual atual foi registrado em
`DESIGN.md` e `.impeccable/design.json`.

O passe também corrigiu foco preso/restaurado nos modais manuais, assentos de
participante sem modelo, clareza da aprovação do plano, controles iconográficos
de 44px, valores operacionais compactos em mobile, overflow do mapa do código e
o reabrir semântico do painel. O detector ficou sem achados aplicáveis depois
da exceção estreita documentada para o marcador `HUMAN / INTENT`.

As capturas desktop/390px e o turno completo continuam pendentes porque nenhum
runtime de navegador foi exposto nesta sessão; isso é débito de verificação, não
uma afirmação de que a prova visual foi concluída.

Substituem os quatro da Parte 6 do `PLANO-UI.md`. O portão 2 antigo — turno de
consenso ponta a ponta — **é removido**: ele depende do backend, que ainda não
começou. Fica registrado como portão de entrada do `PLANO-BACKEND.md`, na B1.

Nenhum commit passa sem os quatro:

1. **`npm run check` verde.** Build mais a suíte inteira.
2. **A tela abre e responde.** `npm run web:dev`, carregar `/`, enviar uma
   mensagem em modo Chat e ver a resposta chegar por SSE. É o que dá para
   exercitar hoje, e é suficiente para pegar tela quebrada.
3. **Estado vazio nomeado e testado** em todo painel que depende de evento que
   o backend ainda não emite. É o que se vê por semanas.
4. **Uma captura desktop e uma em 390px** no corpo do commit, abertas e
   conferidas antes de julgar por elas.

Verificação em passes limitados, como antes: construa por completo, inspecione
uma vez, corrija tudo num lote, confirme com no máximo mais uma rodada, e pare.

---

## Parte 9 — O que não fazer

- **Não escreva à mão um componente que existe em registry.** Foi assim que
  `effects.tsx` nasceu e é o motivo de a tela parecer barata.
- **Não escreva CSS novo em `app.css`.** A partir da M5, arquivo em regime de
  redução. Estilo novo é utilitário ou token.
- **Não deixe `<select>` nativo entrar de volta.** Nem "só nesse caso".
- **Não empilhe configuração no fluxo permanente.** Se muda uma vez por
  sessão, mora atrás de gatilho com o valor no rótulo.
- **Não anime nada que não reporte estado.** O critério não mudou: efeito
  preso a evento do contrato, ou não existe.
