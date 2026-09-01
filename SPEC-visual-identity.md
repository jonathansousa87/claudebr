# Spec: Identidade Visual — Liquid Instrument · Consensus Lattice

Módulo: `visual-identity`  
Status: Fases A e B implementadas; aguardando aprovação humana  
Data: 2026-08-28

## 1. Objetivo e Visão

Consolidar a identidade visual normativa do Consenso: **Liquid Instrument · Consensus Lattice**.
A interface é uma mesa de controle agentic escura, precisa, densa e viva, onde material, luz, profundidade e movimento comunicam atividade real, evidência, objeção e convergência.

A entrega é estritamente frontend e preserva:
- Contratos SSE e API existentes;
- Reducers e tipos de eventos;
- Sessões, rascunhos e persistência;
- Permissões escolhidas pelo usuário (nunca concedidas automaticamente);
- Comandos, caminhos, URLs, código e saída dos modelos sem tradução;
- Teclado, foco visível, responsividade (1440×1000 a 390×844) e redução de movimento;
- Estados vazios, degradados, de erro, limite e impasse como estados de primeira classe.

## 2. Decisões Normativas e Princípios

1. **Estado antes de decoração:** Todo beam, glow, dot-matrix, pulso e conexão deriva exclusivamente de estados e eventos reais (queued, running, done, agreed, objected, impasse, limit, error). Animação e loops decorativos sem correspondência com estado são expressamente proibidos.
2. **Evidência e Custo Visíveis:** Decisões críticas, telemetria (custo USD, tokens, tempo) e prova do plano ficam próximas do ponto de ação com numerais tabulares (`tabular-nums`).
3. **Fronteira Material: Sólido vs Chrome Flutuante:**
   - **Chrome Flutuante Translúcido (`backdrop-filter` / glass contido):** Permitido *apenas* em TopBar, Composer ancorado, Command Palette (⌘K), Dialogs, Popovers, Sheets e Drawers laterais delimitados.
   - **Conteúdo Sólido:** Proibido qualquer blur/glass na conversa, mensagens, Markdown, blocos de código, diffs, planos técnicos e listas longas. `content-visibility: auto` é preservado nas mensagens históricas.
4. **Tipografia de Instrumento:**
   - Pilha primária sans para interface: Geist Sans Variable (fallback Inter Variable / system sans).
   - Pilha mono para dados técnicos e telemetria: Geist Mono Variable (fallback JetBrains Mono / ui-monospace).
   - Todas as fontes locais/auto-hospedadas sem requests externos de CDN.
5. **Paleta em Espaço OKLCH:** Superfícies neutras em degraus curtos e acentos semânticos preservados (Claude terracota, Codex índigo, Consenso esmeralda, Aviso âmbar, Falha rubi). Aliases do shadcn e compatibilidade Sonner preservados.
6. **Acessibilidade e Reduced-Motion:**
   - Em `prefers-reduced-motion: reduce`, beams e loops contínuos cessam imediatamente, preservando a topologia estática, cores e texto.
   - Alvos de toque mantêm mínimo de 44px em viewport estreito (390px).

## 3. Estados Operacionais do Sistema

- **`idle` (Ocioso):** Nova sessão, prompt/composer pronto, contexto inicial e histórico vazio ou inativo.
- **`active` (Ativo):** Rodada em andamento, participante executando com beam ativo e borda sutil, métricas incrementando.
- **`resolved` (Resolvido/Consenso):** Consenso unânime alcançado, caminhos assentados de forma estável, prova e plano acionáveis.
- **`objected` (Objetado):** Participante levantou objeção técnica, rota interrompida em tom warning e contagem/motivo expostos.
- **`degraded` (Degradado/Indisponível):** OmniRoute, Codex ou Live Events ausentes; sistema opera com fallback claro e nomeado.
- **`reduced-motion`:** Estado acessível sem animações infinitas.

## 4. Proibições Expressas

- Proibido neon decorativo ou halos genéricos sem estado associado.
- Proibido glass/blur generalizado no fluxo de leitura e rolagem da conversa.
- Proibido 3D em texto ou controles.
- Proibido partículas ou atividades aleatórias descoladas dos eventos do servidor.
- Proibido comunicar estado exclusivamente por cor (deve haver texto ou ícone redundante).
- Proibido conceder permissões ou ferramentas automaticamente sem ação explícita do usuário.

## 5. Estrutura de Arquivos e Componentes

- `web/src/theme.css`: Variáveis OKLCH, tokens semânticos, materiais, raios e aliases shadcn.
- `web/src/components/Gallery.tsx`: Superfície canônica de aprovação contendo cenas `idle`, `active`, `resolved` e estados auxiliares compostas 100% com componentes reais de produção (`TopBar`, `LeftSidebar`, `RightPanel`, `Composer`, `FirstRunWelcome`, `ConversationItemRenderer`, etc.).
- `web/src/components/shell/`: `TopBar.tsx`, `LeftSidebar.tsx`, `RightPanel.tsx`.
- `playwright.config.ts` e `web/e2e/visual-identity.spec.ts`: Gate normativo de regressão visual com `toHaveScreenshot()`.

## 6. Baselines Catalogadas (Aguardando Aprovação Humana)

1. `desktop-idle-chromium-linux.png`: Vista desktop da plataforma em repouso (idêntica à tela inicial de produção).
2. `desktop-active-chromium-linux.png`: Vista desktop durante rodada de debate ativo com evidências e telemetria ao vivo.
3. `desktop-resolved-chromium-linux.png`: Vista desktop de consenso alcançado com plano técnico e prova executável.
4. `mobile-idle-chromium-linux.png`: Vista mobile 390×844 em repouso.
5. `mobile-active-chromium-linux.png`: Vista mobile 390×844 em debate ativo sem transbordamento horizontal.
6. `mobile-resolved-chromium-linux.png`: Vista mobile 390×844 com resolução e plano acordado.

## 7. Rodada Apple-tier — Fase A concluída

A Fase A do plano `docs/PLANO-Apple-tier-sistema-de-temas.md` foi aplicada
somente no frontend, sem mudança de funcionalidade:

- `TopBar` usa metadados compactos, remove o rótulo redundante da sessão,
  mantém separadores consistentes e não trunca custo ou contexto.
- `FirstRunWelcome` apresenta orientação sem cartões numerados, com ícones
  Lucide discretos, e usa o título de 28px definido no plano.
- O `RightPanel` mantém `RODADA`, `CONTEXTO` e `CUSTO` legíveis em escala
  compacta.
- O canvas recebeu `--canvas-depth`, uma gradação neutra de baixa intensidade;
  conversa, Markdown, código e diffs continuam sólidos e sem blur.

## 8. Rodada Apple-tier — Fase B implementada

A Fase B mantém `obsidian` como padrão e publica três IDs fechados:
`obsidian`, `apple` e `light`. O servidor persiste a preferência em
`~/.claudebr/preferences.sqlite`, na tabela `user_preferences`, usando WAL;
falhas de disco degradam para memória com aviso explícito. O `WebConfig` recebe
o store por injeção para os testes usarem um arquivo temporário.

- `GET /api/preferences` é a fonte autoritativa quando disponível; `PUT` aceita
  somente os três IDs e responde 400 para qualquer outro valor.
- O bootstrap inline e `main.tsx` aplicam o cache local validado antes do
  bundle. `useTheme` sincroniza a preferência de forma otimista, preserva a
  escolha local quando a gravação falha, marca a pendência e escuta `storage`.
- `apple` usa superfícies mais claras e azuladas, raios 10/14/18/20px e
  sombras difusas; `light` inverte a luminância e recalibra acentos para AA.
  `color-scheme` acompanha o tema no `<html>`, no meta e no CSS global.
- `markdown.css` importa as paletas `github-dark` e `github-light` e reaplica
  suas regras com escopos explícitos para dark/light. Conversa, Markdown,
  código e diff continuam sólidos; somente chrome delimitado usa blur.
- O seletor acessível fica no rodapé do Evidence Inspector, com três radios
  nomeados, texto descritivo, swatches não semânticos e estado de sincronização.

A prova visual dos três temas está em
[`docs/capturas/visual-identity/temas/README.md`](docs/capturas/visual-identity/temas/README.md).
As seis baselines do gate permanecem explicitamente em `obsidian` e aguardam
aprovação humana; não houve merge.
