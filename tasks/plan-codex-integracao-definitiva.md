# Plano — integração definitiva do Codex

## Escopo aprovado

Consolidar o Codex já validado como runtime suportado nas superfícies e papéis
existentes do Consenso. O transporte permanece exclusivamente no Codex App
Server oficial via stdio JSONL. A bridge de permissões, o dispatch e o adapter
não serão reimplementados.

## Critérios de aceitação

- o registry/catalog publica Codex com disponibilidade, modelos, esforços,
  papéis e capabilities sem uma segunda fonte paralela;
- Chat, cérebro, participante, implementador e reviewer continuam usando o
  dispatch existente, com sessões isoladas por papel;
- reviewer permanece read-only e a bridge/política aprovada não é relaxada;
- estados de seleção, streaming, approval, cancelamento e erro continuam
  identificando o runtime correto;
- `spikes/codex-adapter/` permanece reproduzível e separado do caminho de
  produção;
- documentação distingue integração de produção, baseline e pesquisa futura;
- E2E integrado e regressão completa passam com Luna/low nos testes reais.

## Fatias

1. Consolidar o provider Codex no catálogo/registry e cobrir resolução por
   papel, esforço e disponibilidade.
2. Remover duplicações temporárias da apresentação e cobrir seleção Codex nos
   papéis relevantes sem alterar o desenho da UI.
3. Verificar lifecycle de sessões/shutdown e acrescentar o E2E integrado do
   produto, preservando os E2Es históricos.
4. Atualizar README, plano e documentação do baseline; não iniciar pesquisa de
   harness.
5. Rodar testes focados, E2E, `npm run check`, `git diff --check` e revisão
   final de escopo.

## Execução e encerramento — 2026-08-31

- [x] Provider Codex consolidado no catálogo/registry, com disponibilidade,
      modelos, `isDefault`, reasoning effort, papéis e resolução por runtime.
- [x] Revisão final corrigiu a identificação visual do Codex em streaming,
      atividade e status/parecer do reviewer, com registry visual comum e
      testes de regressão.
- [x] Seleção de Chat e papéis coberta sem duplicar o snapshot legado de
      discovery; estado de checking/unavailable permanece visível.
- [x] Lifecycle de servidor e runtime fechado por `closeGracefully()`, com
      prova de EOF e sem processos órfãos nos E2Es reais.
- [x] E2E integrado validado a partir dos relatórios reais recentes: Chat em
      dois turnos, cérebro, participante, implementador, reviewer,
      cancelamento/recovery, streaming, prova física e plan-proof.
- [x] Documentação de produção e baseline atualizada; o spike continua em
      `spikes/codex-adapter/`.
- [x] `npm run check` verde: build, suítes Node e 38 arquivos Vitest / 243
      testes; `git diff --check` verde.

O relatório agregado é
`docs/codex-product-integration-e2e-20260831.json`. A validação agregada
reutilizou duas evidências E2E reais recém-executadas, sem nova chamada de
modelo nessa etapa; os relatórios de origem preservam wire/events, threads,
testes, hashes e shutdown.

A antiga Fase 4 fica registrada como `DEFERRED — harness research moved to
future agentic-platform work`. Nenhuma pesquisa Pi/Cline, ACP, SDK ou executor
paralelo foi iniciada nesta fase. A execução para aqui para aprovação humana.

## Fora de escopo

Fase 4 antiga, Pi, Cline, ACP/SDK/executor paralelo, novo adapter, mudança da
bridge de permissões e redesign da interface.
