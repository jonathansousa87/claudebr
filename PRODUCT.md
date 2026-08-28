# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

O usuário principal é uma pessoa que opera o navegador enquanto acompanha um
debate técnico por minutos. Ela quer entender quem está falando, em que rodada,
quanto está custando e se o plano pode ser aprovado. Esse contexto é derivado
de `docs/PLANO-UI.md` e `docs/PLANO-UI-MELHORIAS.md`.

## Product Purpose

Consenso reúne modelos diferentes para debater um plano técnico até a
unanimidade, com prova executável antes de qualquer código ser escrito. Sucesso
é o usuário conseguir configurar, acompanhar, revisar e aprovar um plano com
estado, custo e evidência suficientes para tomar a decisão.

## Positioning

O mecanismo distintivo é a combinação de debate entre runtimes, consenso
explícito e prova executável do plano antes da implementação. Esta descrição é
derivada dos planos de interface e do contrato do produto.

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

## Brand Commitments

- O nome do produto é Consenso.
- A interface usa português para sua própria orientação e mantém nomes técnicos,
  comandos, caminhos, URLs e código fora da tradução.
- O produto deve parecer uma ferramenta de operação: preciso, denso e atento ao
  custo e à evidência. Esta caracterização é derivada do material de direção
  existente, não uma nova decisão visual.

## Evidence on Hand

- `docs/PLANO-UI.md`: propósito, superfícies, fluxos e portões de qualidade.
- `docs/PLANO-UI-MELHORIAS.md`: diagnóstico medido, decisões de interface e
  situação das fases M0–M8.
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

## Accessibility & Inclusion

Os fluxos principais devem ser operáveis por teclado e leitor de tela, com
nomes acessíveis, foco visível, estados anunciados e alvos de toque adequados.
As superfícies estreitas devem manter a tarefa possível sem depender de hover;
overlays de configuração usam uma superfície própria para toque.
