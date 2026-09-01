# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

O usuário principal é uma pessoa que opera o navegador enquanto acompanha um
debate técnico por minutos. Ela quer entender quem está falando, em que rodada,
quanto está custando e se o plano pode ser aprovado. Esse contexto é derivado
de `SPEC-visual-identity.md` e `DESIGN.md`.

## Product Purpose

Consenso reúne modelos diferentes para debater um plano técnico até a
unanimidade, com prova executável antes de qualquer código ser escrito. Sucesso
é o usuário conseguir configurar, acompanhar, revisar e aprovar um plano com
estado, custo e evidência suficientes para tomar a decisão.

## Positioning

O mecanismo distintivo é a combinação de debate entre runtimes, consenso
explícito e prova executável do plano antes da implementação. A identidade
normativa da interface é **Liquid Instrument · Consensus Lattice**, uma mesa
operacional precisa, densa e viva.

## Operating Context

- A pessoa acompanha uma sessão aberta por minutos enquanto o debate roda.
- O fluxo tem dois modos, Chat e Consenso, alternáveis a qualquer momento sem
  perder contexto; o Chat pode envolver agentes opcionais consultados na
  conversa, e o Consenso pode envolver participantes com papéis de opinião ou
  leitura do código, portão humano do plano e escolha de implementador com
  esforço.
- O painel de orquestração mostra rodada, contexto, custo, atividade, arquivos
  e estados dos participantes quando esses eventos estão disponíveis.
- A interface precisa degradar com clareza quando Codex, OmniRoute, mapa do
  código ou prova executável não estão disponíveis.
- O Antigravity é um runtime opcional via ACP oficial; participa do Chat e do
  debate como cérebro ou voz de opinião, e na Fase 3 pode ser implementador ou
  revisor. A ponte de permissões da Fase 2 usa
  `session/request_permission` com paths canonicalizados, decisão humana no
  modo Manual e allowlist restrita no modo Automático; implementador, revisor e
  `auto_edit` não ampliam essa política. O implementador pode escrever somente
  após decisão humana; o revisor fica restrito a leitura e terminal de validação,
  com escrita e comandos mutantes negados. A distribuição binária é instalada
  pelo ACP Agent Manager a partir do Registry oficial, com cache persistente e
  sem download silencioso.

## Capabilities and Constraints

- A aplicação é um console web em React, TypeScript, Vite e Tailwind, com
  componentes shadcn/Radix e efeitos de bibliotecas registradas.
- O front usa SSE e contratos existentes do servidor; mudanças de contrato
  pertencem ao plano de backend.
- Identidade de modelo inclui provedor e modelo; esforço é lembrado por modelo.
- A interface deve preservar estado de rascunho, teclado, rolagem e saídas
  técnicas sem traduzir comandos, caminhos, URLs, código ou texto produzido por
  modelos.
- Estados vazios, carregamento, erro, indisponibilidade, limite e impasse são
  estados de produto, não espaços em branco.
- A disponibilidade do Antigravity depende de `initialize`, autenticação
  `oauth-personal` e modelos anunciados por `session/new`; credenciais não são
  lidas pela plataforma. O executável é resolvido primeiro no cache gerenciado
  e depois no `PATH` como fallback.

## Brand Commitments

- O nome do produto é Consenso.
- A interface usa português para sua própria orientação e mantém nomes técnicos,
  comandos, caminhos, URLs e código fora da tradução.
- O produto deve parecer uma ferramenta de operação: preciso, denso e atento ao
  custo e à evidência, seguindo o arquétipo Liquid Instrument · Consensus Lattice.

## Evidence on Hand

- `SPEC-visual-identity.md`: especificação normativa da identidade visual e estados reais.
- `DESIGN.md`: tokens, paleta OKLCH, tipografia e diretrizes do design system.
- `docs/PLANO-CONSENSO.md`: contrato entre interface e servidor.
- `web/src/`: implementação React, componentes, estados e testes do front.

## Product Principles

- **Estado antes de decoração:** quem acompanha uma sessão deve saber o que
  está acontecendo e o que pode fazer a seguir.
- **Evidência antes de aprovação:** decisões caras precisam de prova legível e
  recuperável.
- **Progressive disclosure:** configurações ocasionais não ocupam o fluxo
  permanente, mas continuam acessíveis e preservam seu estado.
- **Degradação honesta:** indisponibilidade, limite e impasse devem explicar o
  que aconteceu e qual alternativa permanece.

## Supported Codex Runtime

O Codex é uma opção de runtime do produto nas superfícies Chat e Consenso, nos
papéis de cérebro, participante, implementador e revisor. O catálogo unificado
publica seus modelos, reasoning effort, disponibilidade e papéis junto dos
demais providers; a seleção é sempre qualificada por `providerId` + `modelId`.

O transporte de produção é o Codex App Server oficial via stdio JSONL, com
autenticação pertencente à instalação oficial. Sessões de Chat, participantes,
implementador e revisor são isoladas conforme o papel. A política efetiva de
filesystem, terminal, sandbox, rede e approvals pertence ao Consenso; o revisor
é read-only. A conclusão depende de eventos/provas observáveis, incluindo diff,
teste e `plan-proof` para implementação.

Baseline reproduzível: `spikes/codex-adapter/`. E2E integrado:
`docs/codex-product-integration-e2e-20260831.json`. Pesquisa de harness da antiga
Fase 4 está deferred e não é requisito da integração do Codex.

## Accessibility & Inclusion

Os fluxos principais devem ser operáveis por teclado e leitor de tela, com
nomes acessíveis, foco visível, estados anunciados e alvos de toque adequados.
As superfícies estreitas devem manter a tarefa possível sem depender de hover;
overlays de configuração usam uma superfície própria para toque.
