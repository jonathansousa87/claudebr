---
name: Consenso
description: Mesa operacional para debates técnicos multiagente com prova executável.
colors:
  action: "#3b82f6"
  action-hover: "#60a5fa"
  consensus: "#10b981"
  claude: "#e07a5f"
  codex: "#818cf8"
  warning: "#f59e0b"
  danger: "#f43f5e"
  canvas: "#090a0d"
  surface-subtle: "#0f1117"
  surface: "#141720"
  surface-elevated: "#1a1e29"
  surface-active: "#222736"
  surface-hover: "#1c202b"
  ink-primary: "#f3f4f6"
  ink-secondary: "#9ca3af"
  ink-muted: "#6b7280"
  ink-subtle: "#4b5563"
  line: "rgba(255, 255, 255, 0.07)"
  line-strong: "rgba(255, 255, 255, 0.13)"
  line-focus: "#3b82f6"
  graph-grid: "rgba(148, 163, 184, 0.12)"
  graph-trace: "rgba(148, 163, 184, 0.24)"
  graph-trace-strong: "rgba(148, 163, 184, 0.28)"
  graph-node: "rgba(148, 163, 184, 0.5)"
typography:
  micro:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "9px"
    fontWeight: 600
    lineHeight: "1.3"
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "9.5px"
    fontWeight: 600
    lineHeight: "1.3"
  meta:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "10px"
    fontWeight: 600
    lineHeight: "1.4"
  meta-compact:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    fontSize: "10.5px"
    fontWeight: 500
    lineHeight: "1.5"
  label-compact:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: "1.4"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "14.5px"
    fontWeight: 400
    lineHeight: "1.6"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: "1.3"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "11.5px"
    fontWeight: 600
    lineHeight: "1.4"
    letterSpacing: "0.02em"
  control:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: "1.5"
  body-small:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "1.5"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: "1.5"
    fontFeature: "tabular-nums"
rounded:
  xs: "3px"
  sm: "5px"
  md: "7px"
  lg: "10px"
  full: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.xs}"
    padding: "6px 12px"
    height: "32px"
  button-ghost:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.xs}"
    padding: "5px 9px"
    height: "32px"
  input:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.body}"
    rounded: "{rounded.xs}"
    padding: "6px 8px"
  chip:
    backgroundColor: "{colors.consensus}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.xs}"
    padding: "2px 8px"
    height: "24px"
  surface-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.sm}"
    padding: "12px 16px"
---

# Design System: Consenso

## Overview

**Creative North Star: “A Mesa de Controle do Debate”**

O Consenso é uma ferramenta de operação, não uma página de apresentação. A
interface deve parecer uma mesa de decisão técnica observada durante minutos:
quem está falando, em que rodada, com que evidência e a que custo precisam
continuar legíveis enquanto o debate acontece.

O mundo visual é escuro, compacto e preciso. Profundidade vem de camadas de
superfície e bordas discretamente luminosas; cor é semântica — runtime, acordo,
aviso, falha — e não ornamento. Movimento só existe quando comunica mudança de
estado, e ações de risco sempre expõem sua consequência.

**Key Characteristics:**

- Estado operacional antes de decoração.
- Densidade de instrumento com leitura confortável.
- Acentos semânticos para runtime, acordo, limite e falha.
- Prova, custo e recuperação próximos da decisão.

## Colors

A paleta usa um canvas quase preto, superfícies em degraus curtos e acentos
reservados para estado. Os nomes e valores normativos estão no frontmatter.

### Primary

- **Azul de ação:** ação primária, foco e links de recuperação.
- **Verde de consenso:** acordo fechado, sucesso e estado confirmado.

### Secondary

- **Terracota Claude:** identidade do runtime Claude.
- **Índigo Codex:** identidade do runtime Codex.

### Tertiary

- **Âmbar de limite:** aviso, custo ou prova inconclusiva.
- **Rosa de falha:** recusa, erro e impasse.

### Neutral

- **Canvas:** fundo de trabalho.
- **Superfície sutil:** casca, barra superior e painéis de baixa elevação.
- **Superfície:** cartões e controles repousados.
- **Superfície elevada:** popovers, diálogos e conteúdo acima da mesa.
- **Superfície ativa/hover:** seleção e resposta de ponteiro.
- **Tinta primária:** conteúdo e títulos.
- **Tinta secundária:** texto operacional e explicações.
- **Tinta apagada/subtil:** metadados, separadores e estados sem ação.
- **Linha/linha forte/foco:** divisão, contorno e foco visível.
- **Linhas do mapa:** cinza translúcido reservado ao grid, traço e nó do grafo.

**The Semantic Accent Rule.** Use cor de runtime ou estado somente quando ela
responde “quem está ativo” ou “o que exige atenção”; não use uma cor de agente
como decoração genérica.

## Typography

**Display Font:** não há face de display; títulos usam a pilha de interface do
sistema.

**Body Font:** `-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica
Neue, Arial, sans-serif`.

**Label/Mono Font:** rótulos continuam sans-serif; números, custos, tokens,
identificadores e caminhos usam `ui-monospace` com numerais tabulares.

**Character:** a sans-serif mantém a conversa humana e a monoespaçada dá
precisão aos dados que o operador compara. A escala é pequena por intenção, mas
usa peso e contraste para separar estado de detalhe.

### Hierarchy

- **Title** (600, 15px, 1.3): cabeçalhos de card, modal e seção.
- **Body** (400, 14.5px, 1.6): mensagens e explicações; blocos longos podem
  ocupar a medida de conversa de 920px sem perder leitura.
- **Label** (600, 11.5px, 1.4, leve tracking): ações compactas, metadados e
  categorias.
- **Mono** (500, 11px, 1.5, numerais tabulares): custo, contexto, branch,
  caminho e identificador.

**The Data Face Rule.** Tudo que precisa ser comparado — custo, tokens, rodada e
identidade de modelo — recebe a face monoespaçada e não depende apenas de cor.

## Layout

Em desktop, a casca usa três colunas: lateral esquerda de aproximadamente
240px, conversa flexível e painel direito de 280px, com barra superior de 45px.
O conteúdo da conversa usa medida máxima de 920px e o composer permanece ancorado
na base da coluna central.

Até 820px, as laterais viram gavetas e a conversa ocupa a largura disponível. A
gaveta de orquestração parte da borda direita; overlays de configuração usam
Sheet inferior abaixo de 768px. O layout deve encolher com `min-w-0`, preservar
alvos de toque de 44px e manter custo/contexto disponíveis de forma compacta.

O ritmo usa incrementos curtos de 4/8/12/16px, com 24px como respiro de
contêiner. Espaço maior separa superfícies; dentro de cards, proximidade agrupa
estado, evidência e ação.

**The State-First Grid Rule.** Reserve o espaço mais persistente para estado,
conversa e decisão; qualquer detalhe secundário pode ir para uma gaveta, aba ou
tooltip sem remover a orientação do operador.

## Elevation & Depth

O sistema é híbrido, mas discreto: a maior parte da profundidade vem de tons de
superfície próximos e linhas de baixa opacidade. Sombras aparecem para separar
um painel que flutua da mesa ou um diálogo do contexto; não são halos constantes.

### Shadow Vocabulary

- **Subtle:** `0 1px 2px rgba(0, 0, 0, 0.3)` para controles e cartões próximos.
- **Panel:** `0 8px 32px -4px rgba(0, 0, 0, 0.5)` para painéis, diálogos e
  superfícies elevadas.

**The Stateful Motion Rule.** Transições curtas de 150–200ms podem revelar uma
mudança de painel ou estado; animação sem informação operacional não entra no
sistema. Quando `prefers-reduced-motion` está ativo, pulsos e glows infinitos
desaparecem, mas o estado e o traço estrutural permanecem visíveis.

## Shapes

A geometria é de ferramenta: cantos pequenos e consistentes (3px, 5px, 7px,
10px), borda fina e superfícies retangulares suaves. Inputs e botões de controle
usam cantos pequenos; o envio/interrupção é circular para marcar a ação primária.

Contornos de foco são sempre visíveis e usam a linha de foco azul. Cards de
interação podem usar uma borda semântica lateral quando ela identifica o tipo de
decisão; esse recurso não deve virar decoração repetida em toda a interface.

## Components

### Buttons

- **Shape:** controle compacto com canto de 3px; ação de envio é circular.
- **Primary:** azul de ação, texto claro, 6px × 12px de respiro; envio e parada
  têm área mínima de 44px.
- **Hover / Focus:** superfície ou azul de ação sobe um tom; foco recebe
  contorno de 2px e offset curto, sem depender de hover.
- **Secondary / Ghost:** superfície com linha discreta e tinta secundária; o
  verbo descreve o resultado, especialmente em decisões destrutivas ou caras.

### Chips

- **Style:** fundo suave do estado, linha do mesmo grupo e texto contrastante.
- **State:** chips de instrução e skill comunicam seleção e podem ser removidos
  por um controle nomeado; não substituem a mensagem principal.

### Cards / Containers

- **Corner Style:** 3px–5px para cards de conversa e 7px–10px para superfícies
  elevadas.
- **Background:** canvas para conteúdo técnico, superfície para agrupamento e
  superfície elevada para overlays.
- **Shadow Strategy:** aplicar a sombra de painel somente quando o contêiner
  estiver acima do fluxo.
- **Border:** linha de 1px por padrão; linha semântica apenas para estado que o
  operador precisa localizar.
- **Internal Padding:** 8px–16px, com 24px reservado ao contêiner de conversa.

### Inputs / Fields

- **Style:** canvas, borda de linha, canto de 3px, texto primário e altura
  confortável para toque.
- **Focus:** linha de foco azul e anel visível; nunca remover o outline nativo
  sem substituí-lo.
- **Error / Disabled:** erro usa rosa de falha com mensagem acionável; disabled
  reduz opacidade e bloqueia interação sem esconder a razão.

### Navigation

- **Style:** a barra superior e as laterais usam superfície sutil, separadores
  discretos e rótulos curtos.
- **Default / Hover / Active:** estado ativo usa superfície ativa e tinta
  primária; hover altera superfície, não a estrutura.
- **Mobile treatment:** laterais são gavetas com scrim, `inert` quando fechadas
  e controles iconográficos nomeados com área de 44px.

### Participant Status Card

O card de participante é a assinatura operacional: identidade do modelo, papel,
estado (`Na fila`, `Executando` ou concluído) e evidência ficam juntos. O ponto
de estado é redundante com texto; a cor sozinha nunca decide o significado.

## Do's and Don'ts

### Do:

- **Do** usar os tokens semânticos existentes para superfície, runtime e estado.
- **Do** manter custo, contexto, rodada e modelo próximos da conversa.
- **Do** usar controles reais shadcn/Radix quando o padrão já existir.
- **Do** nomear vazios, carregamento, erro, degradação e recuperação.
- **Do** testar teclado, foco, 390px e conteúdo longo antes de julgar a tela.

### Don't:

- **Don't** adicionar gradientes, glow ou animação sem mudança de estado.
- **Don't** ocultar o estado operacional importante em mobile.
- **Don't** usar `div` clicável, ícone sem nome ou foco invisível.
- **Don't** criar bordas laterais coloridas como ornamento genérico.
- **Don't** traduzir comandos, caminhos, URLs, código ou saída dos modelos.
