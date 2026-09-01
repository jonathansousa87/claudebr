# Benchmark Codex — Fase 1.5 (20260830T-app1)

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

| superfície | sucesso | duração (ms) | total tokens observável | model turns | tool calls | deltas incrementais | bytes de protocolo/JSON |
|---|---:|---:|---:|---:|---:|---:|---:|
| app-server | PASS | NOT EXPOSED | 26481 | 1 | 8 | 206 | 137288 |

### app-server

- sucesso: true
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T-app1/app-server`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: passou (0)
- diff: src/request-options.js
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-app1/app-server`
- evidência: `{"command":"codex","args":["app-server","--stdio"],"process":{"pid":715280,"exitCode":0,"signal":"NOT EXPOSED","error":null},"failure":null,"shutdown":{"code":0,"signal":null,"escalation":"eof","durationMs":24.87,"orphan":"NOT FOUND","stderrBytes":0,"processError":null},"accountProbe":"observed","threadId":"01a054a3-6f7b-7333-a401-53583974d676","turnId":"01a054a3-6fbc-7a30-8706-d3307b21317c","typeCounts":{"NOT EXPOSED":4,"remoteControl/status/changed":1,"thread/started":1,"mcpServer/startupStatus/updated":13,"thread/status/changed":2,"turn/started":1,"hook/started":1,"hook/completed":1,"item/started":18,"item/completed":18,"item/reasoning/summaryPartAdded":7,"item/reasoning/summaryTextDelta":7,"item/agentMessage/delta":173,"thread/tokenUsage/updated":6,"account/rateLimits/updated":6,"item/commandExecution/outputDelta":26,"turn/diff/updated":4,"turn/completed":1},"itemTypes":{"userMessage":2,"reasoning":12,"agentMessage":6,"commandExecution":14,"fileChange":2},"modelTurns":1,"completedTurns":1,"toolCalls":8,"toolResultBytes":44127,"streaming":{"deltaCount":206,"deltaBytes":2250,"firstDeltaAtMessage":32,"incrementalEventStream":true},"usage":{"last":{"inputTokens":26322,"cachedInputTokens":25344,"outputTokens":159,"reasoningOutputTokens":90,"totalTokens":26481},"total":{"inputTokens":145640,"cachedInputTokens":125440,"outputTokens":1183,"reasoningOutputTokens":325,"totalTokens":146823},"modelContextWindow":258400},"rateLimits":{"limitId":"codex","limitName":null,"primary":{"usedPercent":60,"windowDurationMins":300,"resetsAt":1788129275},"secondary":{"usedPercent":27,"windowDurationMins":10080,"resetsAt":1788643348},"credits":{"hasCredits":false,"unlimited":false,"balance":"0"},"individualLimit":null,"spendControlReached":null,"planType":"plus","rateLimitReachedType":null},"protocolBytes":{"outgoing":1651,"incoming":135637,"total":137288,"messageCount":295,"jsonlFramingBytes":295,"payloadBytes":136993},"serverRequests":[],"eventTypes":["NOT EXPOSED","remoteControl/status/changed","thread/started","mcpServer/startupStatus/updated","thread/status/changed","turn/started","hook/started","hook/completed","item/started","item/completed","item/reasoning/summaryPartAdded","item/reasoning/summaryTextDelta","item/agentMessage/delta","thread/tokenUsage/updated","account/rateLimits/updated","item/commandExecution/outputDelta","turn/diff/updated","turn/completed"]}`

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

- SDK oficial: NOT RUN; pacote @openai/codex-sdk não estava instalado localmente; não foi instalado para não misturar dependências ao repositório de produção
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

- JSON completo: /home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-app1/report.json;
- logs por superfície: diretórios listados em cada run acima.
