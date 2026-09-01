# Benchmark Codex — Fase 1.5 (20260830T-sdk)

## Escopo e decisão

Este benchmark compara superfícies locais do Codex sem alterar o adapter de
produção. Cada run recebeu um checkout temporário independente do mesmo
fixture e o mesmo prompt. O modelo foi gpt-5.6-luna, com reasoning effort
low, sandbox workspace-write, aprovação never e rede bloqueada.

Decisão preliminar: **GO WITH LIMITATIONS**.

## Metodologia

- tarefa pequena, não trivial e verificável: localizar e corrigir um merge
  raso de headers sem alterar testes ou metadados;
- teste antes obrigatório: falha conhecida no fixture inicial;
- teste depois obrigatório: npm test verde;
- sucesso exige teste depois verde, git diff --check verde e alteração somente
  em src/request-options.js;
- runs sequenciais, independentes e com o mesmo initial tree;
- nenhum token, custo ou overhead oculto foi estimado;
- métricas ausentes aparecem literalmente como NOT EXPOSED.

## Configuração exata

- Codex CLI local: codex-cli 0.150.1;
- Node: v22.23.2;
- modelo: gpt-5.6-luna;
- effort: low;
- prompt SHA-256: 974f6d555e284cc8f784bf967fbd1ae7d1071facc447aafeeff61b27098bb55a;
- prompt bytes: 866;
- sandbox/aprovação/rede: workspace-write / never / false;
- autenticação: mecanismo oficial herdado da instalação do Codex; nenhum
  segredo foi capturado.

## Tabela comparativa

| superfície | status | duração (ms) | input | cached input | output | reasoning | total | model turns | tool calls | bytes de tool result | deltas | bytes de protocolo/JSON |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| sdk | PASS | 35955.55 | 164133 | 143616 | 1137 | 234 | NOT EXPOSED | 1 | 5 | 28273 | 0 | NOT EXPOSED |

### sdk

- status: PASS
- sucesso da tarefa: true
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T-sdk/sdk`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: passou (0)
- diff: src/request-options.js
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-sdk/sdk`
- evidência: `{"command":"SDK @openai/codex-sdk","args":"NOT EXPOSED","process":{"pid":"NOT EXPOSED","exitCode":"NOT EXPOSED","signal":"NOT EXPOSED","durationMs":35955.55,"timedOut":false,"error":null},"failure":null,"sdk":{"packageRoot":"/tmp/claudebr-codex-phase1-5-sdk-01510","eventCount":17,"eventJsonBytes":31424,"streamedApi":true},"protocolBytes":"NOT EXPOSED","threadId":"01a054b1-1a6f-7940-a5b7-7f07703b1286","turnId":"NOT EXPOSED","typeCounts":{"thread.started":1,"turn.started":1,"item.completed":9,"item.started":5,"turn.completed":1},"itemTypes":{"agent_message":4,"command_execution":8,"file_change":2},"modelTurns":1,"completedTurns":1,"toolCalls":5,"toolResultBytes":28273,"streaming":{"deltaCount":0,"deltaBytes":0,"incrementalEventStream":false,"eventStreamIncremental":true},"usage":{"inputTokens":164133,"cachedInputTokens":143616,"outputTokens":1137,"reasoningOutputTokens":234,"totalTokens":"NOT EXPOSED"},"rateLimits":"NOT EXPOSED"}`

## Separação de overhead

- Transporte: o App Server expõe bytes JSONL de entrada e saída, quantidade de
  mensagens e bytes de framing; codex exec --json expõe bytes do JSONL de
  saída. A CLI normal só permitiu medir a transcrição do terminal, não o
  protocolo interno.
- Harness: bytes do prompt e da linha de comando são mensuráveis. Instruções
  de sistema/contexto interno do Codex, compressão/cache e custo real do
  harness não são expostos por essas superfícies.
- Tarefa/modelo: o diff, testes, duração e usage emitido pelo App Server/CLI
  são observáveis. Não foi calculado custo financeiro.

## Superfícies fora do run

- SDK oficial: PASS; run concluído com SDK oficial em diretório temporário isolado
- codex-acp: NOT RUN; pacote codex-acp não estava instalado localmente e não é necessário para a comparação oficial escolhida
- Pi: fora do escopo desta fase.

## Limitações

- uma repetição por superfície; não mede variância estatística;
- o sistema/contexto nativo da CLI normal e do codex exec não é publicado
  como métrica de tokens;
- codex exec --ephemeral e thread/start ephemeral=true têm uma diferença
  de configuração em relação à CLI normal, que não oferece equivalente local
  confirmado; ela está preservada como limitação, não compensada por alteração
  de produção;
- a métrica principal é sucesso da tarefa combinado com consumo observável,
  não tokens absolutos isolados.

## Evidência bruta

- JSON completo: /home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-sdk/report.json;
- logs por superfície: diretórios listados em cada run acima.
