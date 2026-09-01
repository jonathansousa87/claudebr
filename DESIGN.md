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

**Creative North Star: “Liquid Instrument · Consensus Lattice”**

O Consenso é uma mesa operacional agentic para decisões técnicas complexas. A
interface é escura, densa, precisa e viva: luz, profundidade e movimento
comunicam atividade real, evidência, objeção e convergência.

O mundo visual separa estritamente duas camadas materiais:
1. **Chrome Flutuante Translúcido (`backdrop-filter`):** restrito à barra
   superior, composer ancorado, command palette (⌘K), diálogos e popovers/sheets.
2. **Conteúdo Sólido de Alta Fidelidade:** conversa, timeline, Markdown, código,
   diffs e planos técnicos usam superfícies sólidas e estáveis, garantindo
   legibilidade máxima e contenção de renderização (`content-visibility: auto`).

**Key Characteristics:**

- Estado operacional derivado de eventos reais antes de qualquer decoração.
- Densidade de instrumento com leitura confortável.
- Acentos semânticos para runtime (Claude terracota, Codex índigo), consenso, aviso e falha.
- Custo numérico, contexto e prova próximos da decisão com alinhamento tabular.

## Rodada Apple-tier — Fase A

O polimento inicial mantém o tema escuro como padrão e torna a hierarquia mais
silenciosa: metadados de TopBar e inspetor usam a escala compacta, o primeiro
uso orienta sem cartões numerados e o canvas recebe uma gradação neutra de
baixa intensidade por `--canvas-depth`. Custo e contexto permanecem inteiros e
visíveis; conteúdo de leitura continua sólido, sem blur.

## Rodada Apple-tier — Fase B

O sistema de temas está implementado com três IDs fechados: `obsidian` (padrão),
`apple` (escuro mais claro e azulado) e `light` (luminância invertida). A troca
é aplicada no `<html>` por `data-theme` e `color-scheme`; o bootstrap inline e
`main.tsx` usam somente valores validados para evitar flash ou seletor inválido.

A preferência tem autoridade no `GET /api/preferences` e é persistida pelo
`SqliteUserPreferencesStore` em `~/.claudebr/preferences.sqlite`. O store usa
WAL e cai para `MemoryUserPreferencesStore` com `console.warn` explícito quando
o arquivo não pode ser aberto ou gravado. O `useTheme` mantém o cache local
como fallback, aplica escolhas otimistas e marca uma sincronização pendente
sem reverter a UI quando a rede falha.

Os tokens de superfície, tinta, linha, raio e sombra são escopados por tema;
`apple` consome raios maiores (10/14/18/20px) e sombras mais difusas, enquanto
`light` usa as mesmas famílias semânticas com contraste recalibrado. O
highlight.js importa as duas folhas oficiais e reaplica as variáveis em blocos
explícitos para roots escuros e claros. A conversa, Markdown, código e diff
seguem sólidos e sem blur; a translucidez fica limitada ao chrome flutuante.

O seletor acessível de tema está no rodapé do RightPanel, com `radiogroup`,
`radio`, `aria-label` textual, navegação por setas e indicação de pendência.
As capturas comparativas dos três temas e do conteúdo técnico estão em
[`docs/capturas/visual-identity/temas/README.md`](docs/capturas/visual-identity/temas/README.md).
As baselines Playwright continuam fixadas em `obsidian` e aguardam aprovação
humana antes de qualquer merge.

## Diálogo entre pares

O diálogo entre agentes é sequencial e explícito no prompt; nenhuma opinião é
inferida de memória compartilhada do runtime. No **Consenso**, cada seat recebe
a evidência comum, a posição mais recente do cérebro e as posições dos pares
que já falaram **na rodada corrente**. Os veredictos agregados continuam sendo
entregues somente ao cérebro. O acumulador é reiniciado a cada rodada, para que
uma posição antiga não seja confundida com uma resposta nova; o cérebro já
carrega a continuidade entre rodadas.

As posições são sanitizadas para manter `CONSENSO:`, `PROVA:`, `MELHORIA:`,
`BLOQUEIO:` e `EVIDÊNCIA_INSUFICIENTE:` como protocolo interno, nunca como
fala de um par. Cada posição ocupa no máximo 2.000 caracteres e o bloco
inteiro no máximo 6.000; quando o limite é atingido, as posições mais recentes
recebem prioridade e as antigas são encurtadas ou omitidas.

No **Chat**, a resposta do cérebro é seguida por uma consulta sequencial a
cada participante. O próximo participante recebe as perspectivas anteriores
com o rótulo do seat e pode concordar, complementar ou discordar sem repetir.
Uma falha de consulta não interrompe os seats seguintes. Consultas Claude
usam uma trilha persistente derivada da conversa, seat, provider e modelo, de
modo que participantes diferentes não compartilhem histórico nem sobrescrevam
a sessão uns dos outros; o mesmo participante mantém sua própria trilha entre
turnos.

O custo incremental é deliberado: a partir do segundo seat, o prompt pode
carregar até 2.000 caracteres por par já respondido, limitado a 6.000 no
total, além do cabeçalho e da instrução curta. A implementação permite medir
esse overhead diretamente pelo comprimento do bloco antes da chamada ao
runtime, sem executar um debate pago para produzir a medição.

## Colors & OKLCH

A paleta usa superfícies neutras escuras em degraus curtos e acentos semânticos
perceptualmente uniformes. Os valores são calibrados para contraste AA.

### Primary

- **Azul de ação (`--color-action`):** `oklch(0.62 0.21 255)` / `#3b82f6` — ação primária, links e foco.
- **Verde de consenso (`--color-consensus`):** `oklch(0.72 0.19 155)` / `#10b981` — acordo alcançado e estado confirmado.

### Secondary (Runtimes)

- **Terracota Claude (`--color-claude`):** `oklch(0.68 0.16 48)` / `#e07a5f` — identidade do runtime Claude.
- **Índigo Codex (`--color-codex`):** `oklch(0.66 0.18 275)` / `#818cf8` — identidade do runtime Codex.

### Tertiary (Alertas e Erros)

- **Âmbar de limite/aviso (`--color-warning`):** `oklch(0.75 0.17 75)` / `#f59e0b` — aviso, custo alto ou prova inconclusiva.
- **Rosa/Rubi de falha (`--color-danger`):** `oklch(0.63 0.24 25)` / `#f43f5e` — recusa, erro e impasse.

### Neutros e Superfícies

- **Canvas (`--color-canvas`):** `oklch(0.12 0.01 260)` / `#090a0d` — fundo de trabalho.
- **Superfície sutil (`--color-surface-subtle`):** `oklch(0.15 0.01 260)` / `#0f1117` — barra superior, painéis laterais.
- **Superfície (`--color-surface`):** `oklch(0.18 0.01 260)` / `#141720` — cartões e blocos de conteúdo.
- **Superfície elevada (`--color-surface-elevated`):** `oklch(0.22 0.02 260)` / `#1a1e29` — popovers, menus flutuantes e diálogos.
- **Superfície ativa (`--color-surface-active`):** `oklch(0.25 0.02 260)` / `#222736` — seleção e active states.
- **Superfície hover (`--color-surface-hover`):** `oklch(0.20 0.02 260)` / `#1c202b` — resposta de ponteiro.
- **Tinta primária (`--color-ink-primary`):** `oklch(0.96 0.005 260)` / `#f3f4f6` — títulos e corpo principal.
- **Tinta secundária (`--color-ink-secondary`):** `oklch(0.72 0.01 260)` / `#9ca3af` — metadados e explicações.
- **Tinta atenuada (`--color-ink-muted`):** `oklch(0.55 0.01 260)` / `#6b7280` — legendas e rótulos inativos.
- **Linha sutil (`--color-line`):** `rgba(255, 255, 255, 0.07)` — bordas de separação.
- **Linha forte (`--color-line-strong`):** `rgba(255, 255, 255, 0.13)` — contornos de controles e campos.
- **Linha de foco (`--color-line-focus`):** `oklch(0.62 0.21 255)` — anel de foco visível.

**The Semantic Accent Rule.** Use cor de runtime ou estado somente quando ela
responde “quem está ativo” ou “o que exige atenção”; não use uma cor de agente
como decoração genérica.

## Typography

**Primary Sans (Interface):** `Geist Sans`, `Inter Variable`, `-apple-system`, `BlinkMacSystemFont`, `Segoe UI`, `Roboto`, `sans-serif`.
**Technical Mono (Dados/Código):** `Geist Mono`, `JetBrains Mono`, `ui-monospace`, `SFMono-Regular`, `Consolas`, `monospace` com `font-feature-settings: "tnum"`.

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

O canvas usa `--canvas-depth`: uma gradação radial neutra de baixa intensidade
(aproximadamente 2–4% de contraste no centro) sobre `--color-canvas`. Ela é uma
camada de fundo, não um efeito de chrome; a translucidez continua restrita às
superfícies flutuantes autorizadas.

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

- **Don't** criar bordas laterais coloridas como ornamento genérico.
- **Don't** traduzir comandos, caminhos, URLs, código ou saída dos modelos.

## Cenas Canônicas e Baselines Playwright

A galeria `/galeria` compõe as três cenas canônicas de produção exclusivamente com a árvore real de componentes (`TopBar`, `LeftSidebar`, `RightPanel`, `Composer`, `FirstRunWelcome`, `ConversationItemRenderer`, etc.):
- `desktop-idle-chromium-linux.png` / `mobile-idle-chromium-linux.png`
- `desktop-active-chromium-linux.png` / `mobile-active-chromium-linux.png`
- `desktop-resolved-chromium-linux.png` / `mobile-resolved-chromium-linux.png`

As 6 capturas são validadas por `expect().toHaveScreenshot()` no gate normativo `web/e2e/visual-identity.spec.ts` e exigem aprovação explícita do responsável pelo produto antes do merge.
