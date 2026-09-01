Decisões:

- Manter “Liquid Instrument · Consensus Lattice” e a arquitetura existente.
- Incorporar prova Playwright real, projeto Chromium fixo e seis screenshots.
- Definir fallback tipográfico: Inter Variable + JetBrains Mono; se também não puderem ser incorporadas, manter a stack de sistema sem bloquear as demais fases.
- Tornar a aprovação do responsável pelo produto um gate explícito antes do merge.
- Verificar automações sobre `tasks/` antes de criar arquivos nomeados, preservando os planos ativos.

Divergências restantes:

- Nenhuma bloqueante.
- A escolha Geist versus fallback depende da verificação oficial de licença e origem.
- WebKit e WebGPU permanecem extensões futuras; Chromium é o gate normativo desta entrega.

Evidência disponível:

- `npm run check` passou com build TypeScript, testes Node e Vitest.
- `npx playwright test web/e2e/visual-identity.spec.ts --project=chromium` passou nos dois testes, incluindo as seis comparações `toHaveScreenshot` e reduced motion.
- As cenas canônicas usam os componentes reais de produção; o diff de produção inclui TopBar, LeftSidebar, RightPanel, ParticipantCard, cards, CircuitBoard e ConversationItemMotion.
- As capturas comparativas estão em `docs/capturas/visual-identity/README.md`; a aprovação humana continua pendente.
- Os planos padrão em `tasks/` pertencem a outra iniciativa.

<plano-acordado>
# Plano de implementação: Identidade Visual Consenso 2026

## Objetivo

Implementar **Liquid Instrument · Consensus Lattice**, uma mesa operacional agentic escura, precisa e viva, em que material, luz, profundidade e movimento comuniquem atividade, evidência, objeção e convergência.

A entrega é frontend-only e preserva:

- contratos SSE e API;
- reducers e tipos de eventos;
- sessões, rascunhos e persistência;
- permissões escolhidas pelo usuário;
- comandos, paths, URLs, código e saída dos modelos sem tradução;
- teclado, foco, responsividade e redução de movimento;
- estados vazios, degradados, de erro, limite e impasse.

## Arquivos de planejamento

Antes de criar arquivos, verificar se alguma automação assume exclusivamente `tasks/plan.md` ou varre todos os arquivos de `tasks/`.

Criar sem sobrescrever a iniciativa ativa:

- `SPEC-visual-identity.md`
- `tasks/plan-visual-identity.md`
- `tasks/todo-visual-identity.md`

Atualizar:

- `PRODUCT.md`
- `DESIGN.md`

Se alguma automação depender do plano padrão, registrar os arquivos nomeados como iniciativa paralela sem substituir `tasks/plan.md` ou `tasks/todo.md`.

## Módulos e dependências

| Módulo | Responsabilidade | Depende de |
|---|---|---|
| `visual-contract` | Fonte de verdade e critérios verificáveis | — |
| `material-foundation` | Cor, tipografia, materiais, luz e geometria | `visual-contract` |
| `state-gallery` | Cenas ociosa, ativa e resolvida | `material-foundation` |
| `instrument-shell` | Top bar, session rail e evidence inspector | `state-gallery` |
| `debate-stage` | Conversa, rodadas, evidência e composer | `state-gallery` |
| `consensus-lattice` | Topologia e movimento semântico | `instrument-shell`, `debate-stage` |
| `quality-rollout` | Browser, screenshots, acessibilidade, performance e documentação | todos |

Ordem:

`visual-contract` → `material-foundation` → `state-gallery` → (`instrument-shell` + `debate-stage`) → `consensus-lattice` → `quality-rollout`

## Decisões normativas

1. Preservar nomes semânticos dos tokens; alterar valores e adicionar tokens de material.
2. Usar OKLCH e cores relativas para derivações perceptualmente consistentes.
3. Preferir Geist Sans Variable e Geist Mono Variable auto-hospedadas.
4. Se Geist não puder ser incorporada com origem e licença verificadas, usar Inter Variable e JetBrains Mono auto-hospedadas.
5. Se nenhum asset tipográfico puder ser incorporado com segurança, manter temporariamente a stack de sistema sem bloquear shell, debate, lattice e validação.
6. Aplicar `backdrop-filter` somente a top bar, composer, command palette, popovers, drawers e overlays limitados.
7. Proibir blur em conversa, mensagens, Markdown, código, planos, diffs e listas longas.
8. Usar CSS para transições locais, Motion para presença/layout e View Transitions apenas para mudanças delimitadas.
9. Preservar `content-visibility` em mensagens históricas.
10. Derivar beams, glows, loaders e topologia exclusivamente de estados reais.
11. Não introduzir WebGPU, shaders, partículas aleatórias ou nova biblioteca visual nesta entrega.
12. Usar `/galeria` como superfície de aprovação antes da migração de cada slice.
13. Limitar cada tarefa a aproximadamente cinco arquivos.
14. Executar `npm run check` antes da conclusão.
15. Não fazer merge sem aprovação explícita do responsável pelo produto sobre as seis capturas canônicas.

## Fase 1 — Contrato visual

### Tarefa 1: consolidar a fonte de verdade

Arquivos:

- `SPEC-visual-identity.md`
- `PRODUCT.md`
- `DESIGN.md`
- `tasks/plan-visual-identity.md`
- `tasks/todo-visual-identity.md`

Implementar:

- Remover referências atuais aos planos de UI eliminados.
- Registrar “Liquid Instrument · Consensus Lattice” como identidade normativa.
- Documentar paleta, tipografia, materiais, profundidade, motion, layout e estados.
- Definir fronteira entre conteúdo sólido e chrome translúcido.
- Definir estados ocioso, ativo, resolvido, objetado, degradado e reduced-motion.
- Registrar proibições: neon decorativo, glass generalizado, 3D em texto, partículas aleatórias, estado comunicado apenas por cor e autorização automática.
- Registrar referências da pesquisa e distinguir fonte factual de decisão do projeto.

Aceitação:

- Produto e identidade podem ser compreendidos sem documentos removidos.
- Cada efeito possui função e estado de origem.
- Nenhum contrato backend novo é necessário.
- Os planos da iniciativa ativa permanecem intactos.

Verificação:

- Busca por referências obsoletas.
- Revisão contra as doze categorias solicitadas.
- Inspeção das automações que consomem `tasks/`.
- Aprovação humana do contrato antes dos tokens.

## Fase 2 — Fundação material

### Tarefa 2: migrar paleta, geometria e superfícies

Arquivos:

- `web/src/theme.css`
- `web/src/styles/app.css`
- `DESIGN.md`
- `web/src/components/Gallery.test.tsx`

Implementar:

- Migrar canvas, superfícies, tinta, ação, runtimes e status para OKLCH.
- Manter aliases shadcn.
- Adicionar tokens de material sólido, material flutuante, highlight superior, reflexão interna, sombra de painel, foco e glow semântico.
- Ajustar radius e espaçamento para geometria de instrumento.
- Registrar com `@property` somente propriedades realmente animadas.
- Substituir derivações RGB duplicadas por tokens quando aplicável.

Aceitação:

- Contraste AA para texto e controles.
- Claude, Codex, consenso, aviso e erro preservam significado.
- Nenhum token global aplica blur ao conteúdo.
- Componentes shadcn continuam usando aliases existentes.

Verificação:

- Testes focados da galeria.
- `npm run build:web`.
- Revisão de contraste dos níveis de tinta e estados.

### Tarefa 3: implementar tipografia local

Arquivos prováveis:

- assets WOFF2 escolhidos;
- licença correspondente;
- `web/src/styles/app.css`
- `web/src/theme.css`
- demonstração tipográfica na galeria.

Implementar:

- Verificar origem e licença oficiais.
- Usar Geist Sans/Mono; aplicar fallback Inter/JetBrains Mono se necessário.
- Auto-hospedar sem CDN.
- Definir escalas de display, título, corpo, label, metadata e dados.
- Usar numerais tabulares para custo, tokens, rodadas e timestamps.
- Configurar carregamento sem texto invisível.
- Manter stack de sistema como fallback técnico final.

Aceitação:

- Nenhum request externo de fonte.
- Corpo permanece sans; mono é reservado a dados e conteúdo técnico.
- Falha de carregamento não inviabiliza a interface.
- A indisponibilidade de Geist não bloqueia o restante da iniciativa.

Verificação:

- Browser network panel sem requests externos.
- Build com assets incluídos.
- Galeria demonstra todas as escalas.

## Checkpoint A — Fundação

- `npm run build:web` passa.
- Testes da galeria passam.
- Paleta, materiais e tipografia recebem aprovação humana.
- Nenhum comportamento de API, tradução ou permissão foi alterado.

## Fase 3 — Galeria de estados reais

### Tarefa 4: compor três cenas canônicas

Arquivos:

- `web/src/components/Gallery.tsx`
- `web/src/components/Gallery.test.tsx`
- `web/src/components/FirstRunWelcome.tsx`
- `web/src/components/FirstRunWelcome.test.tsx`

Criar com componentes de produção:

1. `data-visual-state="idle"`: nova sessão, contexto inicial e composer.
2. `data-visual-state="active"`: rodada em andamento, participante executando, atividade, custo e arquivos.
3. `data-visual-state="resolved"`: consenso, plano, melhorias e prova executável.

Adicionar casos auxiliares:

- objeção;
- live state indisponível;
- erro, limite e impasse;
- conteúdo longo;
- reduced motion;
- comparação entre superfície sólida e flutuante.

Aceitação:

- As cenas não são réplicas desconectadas dos componentes reais.
- Estados queued, running, done, agreed e objected aparecem.
- Layout funciona em 1440×1000 e 390×844.
- Apenas scrollers técnicos intencionais excedem largura.

Verificação:

- Testes dos três estados.
- Revisão em ambos os viewports.
- Aprovação antes da migração do shell.

## Fase 4 — Instrument shell

### Tarefa 5: redesenhar top bar e session rail

Arquivos:

- `web/src/components/shell/TopBar.tsx`
- `web/src/components/shell/TopBar.test.tsx`
- `web/src/components/shell/LeftSidebar.tsx`
- `web/src/components/shell/LeftSidebar.test.tsx`
- `web/src/App.tsx`

Implementar:

- Top bar como chrome flutuante contido.
- Marca baseada na lattice.
- Projeto, sessão, status, custo e contexto com hierarquia clara.
- Sidebar mais silenciosa que a área central.
- Estado de sessão redundante em texto e sinal visual.
- Preservar callbacks, colapso, drawers e recentes.

Aceitação:

- Debate domina a atenção.
- Custo e contexto continuam disponíveis.
- Sessão ativa não depende só de cor.
- Mobile mantém orientação e ações essenciais.

Verificação:

- Testes focados de TopBar e LeftSidebar.
- Percurso completo por teclado.
- Capturas desktop e mobile.

### Tarefa 6: transformar painel direito em evidence inspector

Arquivos:

- `web/src/components/shell/RightPanel.tsx`
- `web/src/components/shell/RightPanel.test.tsx`
- `web/src/components/product/ParticipantCard.tsx`
- `web/src/components/product/ParticipantCard.test.tsx`
- `web/src/components/ui/circuit-board.tsx`

Implementar:

- Topologia resumida no topo.
- Participantes compactos e progressivamente revelados.
- Atividade e arquivos como listas contínuas.
- Movimento apenas no participante ativo.
- Degradação nomeada e estável.
- Chat mais simples que Consenso.

Aceitação:

- Estado, papel, runtime, veredito e evidência permanecem legíveis.
- Inspector não vira mural de cards equivalentes.
- Texto interno usa superfície estável.
- Beam e glow desaparecem em reduced motion.

Verificação:

- Testes do painel e participantes.
- Chat e Consenso com e sem live events.
- Verificação de reduced motion.

## Checkpoint B — Shell

- Testes focados passam.
- Teclado e mobile permanecem funcionais.
- Shell recebe aprovação antes de motion avançado.

## Fase 5 — Debate stage

### Tarefa 7: implementar timeline operacional

Arquivos:

- `web/src/components/cards.tsx`
- `web/src/components/cards.test.tsx`
- `web/src/components/product/ParticipantCard.tsx`
- `web/src/styles/markdown.css`
- `web/src/theme.css`

Implementar:

- Reduzir aparência convencional de balões.
- Organizar contribuições por participante, papel, modelo e rodada.
- Usar `RoundSeparator` como espinha temporal.
- Diferenciar opinião, execução, evidência, objeção, decisão humana e plano.
- Substituir speaker colors hard-coded por tokens.
- Preservar Markdown, código, diffs, ações e tradução.

Aceitação:

- Identidade não depende apenas de cor.
- Conteúdo técnico permanece dominante.
- Mensagens históricas mantêm `content-visibility`.
- Custo ao vivo não rerenderiza o histórico.
- Eventos e reducers permanecem inalterados.

Verificação:

- Testes de cards e Markdown.
- Cena longa com código, imagem e seis participantes.
- Verificação de rerender durante métricas.

### Tarefa 8: transformar composer em command surface

Arquivos:

- `web/src/components/Composer.tsx`
- `web/src/components/Composer.test.tsx`
- `web/src/components/composer/ModeDropdown.tsx`
- `web/src/components/composer/ParticipantsPopover.tsx`
- `web/src/theme.css`

Implementar:

- Material flutuante limitado ao composer.
- Prompt como controle principal.
- Modelo, modo, permissão, participantes, prova e anexos como instrumentação secundária.
- Estados busy, disabled, erro e custo explícitos.
- Preservar slash commands, anexos, drag/drop, send e stop.

Aceitação:

- Fluxo permanece keyboard-first.
- Permissão nunca muda automaticamente.
- Ação primária mantém alvo efetivo de 44px.
- Popovers e sheets funcionam em 390px.

Verificação:

- Testes existentes e novos estados materiais.
- Interação manual completa.
- Verificação mobile.

## Checkpoint C — Core workbench

- `npm run check` passa.
- Idle e debate ativo recebem aprovação.
- Nenhuma superfície grande usa blur.

## Fase 6 — Lattice e motion semântico

### Tarefa 9: implementar mapa de estado visual

Arquivos:

- `web/src/components/ui/circuit-board.tsx`
- `web/src/components/ui/circuit-board.test.tsx`
- `web/src/components/shell/RightPanel.tsx`
- `web/src/components/product/ParticipantCard.tsx`
- `DESIGN.md`

Mapeamento:

- `queued`: nó apagado, sem beam.
- `running`: nó na cor do runtime, beam dirigido e dot-matrix contida.
- `done`: nó preenchido e estável.
- `agreed`: anel terminal consensus.
- `agreed_with_improvements`: anel consensus e contagem textual.
- `objected`: caminho interrompido warning e texto de objeção.
- `live unavailable`: topologia neutra e degradação nomeada.
- consenso alcançado: caminhos assentam em composição estável, sem loop comemorativo.

Aceitação:

- Nenhuma atividade é aleatória.
- Estado permanece compreensível sem animação.
- Seis participantes não causam overflow.
- Topologia deriva de props/eventos reais.

Verificação:

- Testes do circuit board.
- Cenas ativa e resolvida.
- Reduced motion e live unavailable.

### Tarefa 10: implementar vocabulário de motion

Arquivos:

- `web/src/components/ConversationItemMotion.tsx`
- `web/src/components/ConversationItemMotion.test.tsx`
- `web/src/App.tsx`
- `web/src/styles/app.css`
- hook pertinente de visibilidade/reduced-motion.

Implementar:

- Entrada de mensagem.
- Mudança de estado.
- Reveal de painel.
- Resolução de consenso.
- View Transition somente para modo, sessão ou painel delimitado.
- Pausa quando o documento fica oculto.
- Nenhum snapshot do histórico ou animação por token.

Aceitação:

- Movimento sempre responde a mudança observável.
- Histórico não reanima.
- Streaming permanece responsivo.
- Reduced motion conserva toda informação.

Verificação:

- Testes de motion.
- Interações de modo e painel.
- Sessão longa sem snapshot global.

## Fase 7 — Prova de navegador e rollout

### Tarefa 11: criar gate Playwright

Arquivos:

- `playwright.config.ts`
- `web/e2e/visual-identity.spec.ts`
- `package.json`
- seis baselines aprovadas.

Configuração:

- Um projeto normativo chamado `chromium`.
- `webServer` inicia Vite localmente.
- Viewports internos de 1440×1000 e 390×844.
- Contexto adicional com `reducedMotion: "reduce"`.
- Instalação do browser documentada por `npm exec playwright install chromium` quando necessária.

O teste chamado `visual identity 2026` deve:

- abrir `/galeria`;
- verificar as três cenas;
- confirmar via CSS computado que o chrome previsto usa material flutuante;
- confirmar `backdrop-filter: none` na conversa e message rows;
- verificar ausência de overflow em 390px;
- operar controles principais por teclado e confirmar foco;
- confirmar ausência de loops no contexto reduced-motion;
- capturar idle, active e resolved em desktop e mobile;
- comparar com baselines aprovadas pelo responsável pelo produto.

Aceitação:

- Alteração estrutural ou visual não aprovada quebra o teste.
- Marcadores textuais isolados não bastam.
- Screenshots são determinísticas.
- Qualquer violação termina com exit code diferente de zero.
- O responsável pelo produto aprova as seis baselines antes do merge.
- Ausência de aprovação mantém a tarefa aberta; não autoriza merge automático.

### Tarefa 12: performance, acessibilidade e limpeza

Arquivos:

- `web/src/styles/app.css`
- `web/src/components/dotmatrix-loader.css`
- `web/src/lib/dotmatrix-hooks.ts`
- `web/src/components/ui/animated-beam.tsx`
- testes pertinentes.

Implementar:

- Pausar efeitos fora da aba visível.
- Limitar blur a áreas pequenas.
- Preservar foco, nomes acessíveis e touch targets.
- Remover cores e efeitos duplicados.
- Manter aliases até todos os consumidores migrarem.
- Medir streaming com conversa longa.

Aceitação:

- Estado não depende de movimento.
- Nenhum blur acompanha o scroll da conversa.
- Nenhum loop decorativo continua em aba oculta.
- Cores hard-coded deixam `cards.tsx`.
- Safeguards de sessão longa permanecem.

### Tarefa 13: registrar o sistema entregue

Arquivos:

- `DESIGN.md`
- `PRODUCT.md`
- `SPEC-visual-identity.md`
- `tasks/plan-visual-identity.md`
- `tasks/todo-visual-identity.md`

Implementar:

- Atualizar documentos após a última correção.
- Registrar tokens, materiais, componentes e motion efetivos.
- Marcar tarefas e checkpoints com estado real.
- Registrar WebGPU e WebKit como evoluções futuras.

## Paralelização

Após a fundação:

- Top bar/session rail e timeline podem evoluir em paralelo.
- Evidence inspector e composer podem evoluir em paralelo.
- Lattice e motion aguardam shell e debate.
- Baselines só são aceitas após as fases de composição.

Arquivos compartilhados `theme.css`, `App.tsx` e `DESIGN.md` não devem ser modificados simultaneamente por tarefas diferentes.

## Riscos e mitigação

| Risco | Mitigação |
|---|---|
| Blur prejudicar streaming | Restringir ao chrome e provar CSS computado |
| Efeitos virarem decoração | Exigir estado de origem |
| Redesign quebrar comportamento | Migrar por slices através da galeria |
| Contraste falhar | Cor em marks/bordas; corpo usa ink |
| View Transition capturar logs | Restringir a regiões delimitadas |
| Mobile perder telemetria | Gate obrigatório em 390px |
| Fonte bloquear entrega | Fallback tipográfico explícito |
| Planos ativos serem sobrescritos | Arquivos nomeados e auditoria de automações |
| WebGPU ampliar escopo | Adiar formalmente |
| Baselines autoaprovarem defeitos | Aprovação obrigatória do responsável pelo produto |

## Fora do escopo

- Mudança backend/SSE.
- Mudança automática de permissões.
- Tema claro.
- Aplicações nativas.
- WebGPU/WebGL nesta entrega.
- 3D em controles ou texto.
- Reescrita dos reducers.
- Substituição de Radix/shadcn sem defeito comprovado.
- Gate WebKit obrigatório nesta primeira entrega.

## Definição de pronto

- Testes focados passam.
- `npm run check` passa.
- Playwright `visual identity 2026` passa no projeto Chromium.
- As seis capturas recebem aprovação explícita do responsável pelo produto.
- Teclado, reduced motion, mobile e sessão longa são verificados em runtime.
- Documentação descreve o sistema implementado.
- Nenhuma regressão de backend, tradução ou permissão é introduzida.
- Nenhum achado material permanece sem aceitação explícita.
- A entrega não é fundida antes da aprovação humana.

PROVA: Execute `node --input-type=module -e "import fs from 'node:fs';import {spawnSync} from 'node:child_process';const p='web/e2e/visual-identity.spec.ts';if(!fs.existsSync(p)){console.log('FAIL visual-identity-runtime: missing '+p);process.exit(1)}const r=spawnSync('npx',['playwright','test',p,'--grep','visual identity 2026','--project=chromium'],{stdio:'inherit'});process.exit(r.status??1)"`. A prova atual executa o Chromium contra `/galeria`, retorna dois testes aprovados e valida estrutura, materiais computados, mobile sem overflow, foco por teclado, reduced motion e as seis comparações de screenshot. A aprovação humana das baselines ainda é necessária antes de qualquer merge.
