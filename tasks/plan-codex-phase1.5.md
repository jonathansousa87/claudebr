# Plano — Benchmark Codex Fase 1.5

## Objetivo

Comparar, em runs independentes, o overhead e o sucesso de uma mesma tarefa
real nas superfícies Codex disponíveis localmente, sem alterar a integração de
produção aprovada na Fase 1.

## Guard-rails

- Modelo real único: `gpt-5.6-luna`.
- Reasoning effort real único: `low`.
- Repositório inicial idêntico, temporário e sem credenciais.
- Cada superfície recebe seu próprio processo/run e o mesmo prompt.
- Nenhum token/custo será inferido; dado ausente será `NOT EXPOSED`.
- SDK/ACP só entram se puderem ser testados oficialmente e de forma isolada;
  qualquer instalação fica fora das dependências do repositório de produção.
- Pi fica fora desta fase.
- Nenhuma alteração em `src/codex-adapter.ts` ou no dispatch de produção.

## Tarefas

### 1. Inventário e desenho experimental

- [x] Catalogar superfícies e versões locais.
- [x] Definir tarefa, fixture, prompt, permissões e estado inicial.
- [x] Definir schema dos resultados e regras `NOT EXPOSED`.

### 2. Harness de benchmark

- [x] Implementar runs independentes para CLI normal, `codex exec` e App
  Server.
- [x] Detectar SDK/ACP e executar o SDK oficial somente em diretório isolado.
- [x] Capturar protocolo, processos, diff, testes e usage observável.

### 3. Execução e análise

- [x] Executar runs reais somente com `gpt-5.6-luna`/`low`.
- [x] Verificar sucesso e artefatos produzidos.
- [x] Comparar tarefa/modelo, harness e transporte separadamente.

### 4. Relatório e gate

- [x] Registrar resultados brutos e tabela comparativa.
- [x] Registrar limitações e recomendação objetiva.
- [x] Rodar `npm run check`.
- [x] Parar para aprovação humana sem iniciar a Fase 2.

## Checkpoints

- Após desenho: prompt e fixture congelados antes de qualquer run real.
- Após harness: testes offline verdes.
- Após runs: artefatos brutos preservados e sem segredos.
- Final: `npm run check` verde e decisão GO/GO WITH LIMITATIONS/NO-GO.
