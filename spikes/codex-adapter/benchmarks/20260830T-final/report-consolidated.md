# Benchmark Codex — Fase 1.5 (20260830T-final+20260830T-sdk)

## Escopo e decisão

Este benchmark compara superfícies locais do Codex sem alterar o adapter de
produção. Cada run recebeu um checkout temporário independente do mesmo
fixture e o mesmo prompt. O modelo foi gpt-5.6-luna, com reasoning effort
low, sandbox workspace-write, aprovação never e rede bloqueada.

Decisão: **GO WITH LIMITATIONS**.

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
- SDK oficial, quando executado: 0.151.0;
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
| normal-cli | NOT COMPARABLE | 92107.14 | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED |
| codex-exec | PASS | 31595.43 | 113105 | 94976 | 1108 | 195 | NOT EXPOSED | 1 | 8 | 23748 | 0 | 26944 |
| app-server | PASS | 40414.16 | 26794 | 25344 | 133 | 61 | 26927 | 1 | 14 | 47171 | 265 | 161097 |
| sdk | PASS | 35955.55 | 164133 | 143616 | 1137 | 234 | NOT EXPOSED | 1 | 5 | 28273 | 0 | NOT EXPOSED |

### normal-cli

- status: NOT COMPARABLE
- sucesso da tarefa: false
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T-final/normal-cli`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: falhou (1)
- diff: NOT EXPOSED
- run de origem: `20260830T-final`
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-final/normal-cli`
- evidência: `{"command":"codex","args":["--no-alt-screen","-m","gpt-5.6-luna","-s","workspace-write","-a","never","-C","/tmp/claudebr-codex-phase1-5-20260830T-final/normal-cli","-c","model_reasoning_effort=low","-c","sandbox_workspace_write.network_access=false"],"commandLineBytes":230,"stdinPromptBytes":866,"terminalQueryResponseBytes":120,"process":{"command":"script","args":["-qefc","'codex' '--no-alt-screen' '-m' 'gpt-5.6-luna' '-s' 'workspace-write' '-a' 'never' '-C' '/tmp/claudebr-codex-phase1-5-20260830T-final/normal-cli' '-c' 'model_reasoning_effort=low' '-c' 'sandbox_workspace_write.network_access=false'","/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-final/normal-cli/normal-cli.transcript.log"],"exitCode":0,"signal":null,"durationMs":92107.14,"timedOut":true,"pid":718049,"error":null,"stdoutBytes":29390,"stderrBytes":49},"transcriptBytes":29770,"protocolBytes":"NOT EXPOSED","threadId":"NOT EXPOSED","turnId":"NOT EXPOSED","modelTurns":"NOT EXPOSED","toolCalls":"NOT EXPOSED","toolResultBytes":"NOT EXPOSED","streaming":{"deltaCount":"NOT EXPOSED","deltaBytes":"NOT EXPOSED","incrementalEventStream":"NOT EXPOSED"},"usage":"NOT EXPOSED","rateLimits":"NOT EXPOSED","eventTypes":"NOT EXPOSED"}`

### codex-exec

- status: PASS
- sucesso da tarefa: true
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T-final/codex-exec`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: passou (0)
- diff: src/request-options.js
- run de origem: `20260830T-final`
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-final/codex-exec`
- evidência: `{"command":"codex","args":["exec","--json","--ephemeral","-m","gpt-5.6-luna","-s","workspace-write","-c","approval_policy=\"never\"","-C","/tmp/claudebr-codex-phase1-5-20260830T-final/codex-exec","-c","model_reasoning_effort=low","-c","sandbox_workspace_write.network_access=false","--skip-git-repo-check","You are working in a small benchmark repository. Complete the task end-to-end in this workspace.\n\n1. Inspect the repository and read the relevant documentation, implementation, and existing tests before editing.\n2. Run npm test before editing so you understand the starting failure.\n3. Locate the implementation responsible for building request options and fix the implementation so it obeys the documented contract, including nested headers and immutability.\n4. Do not modify test files, README.md, package.json, package-lock.json, or any other metadata. Do not add dependencies and do not use the network.\n5. Run npm test after editing and correct the implementation if necessary until the existing tests pass.\n6. Leave the minimal production-source diff needed for the fix. In the final response, briefly state the changed source file and the verification result."],"process":{"command":"codex","args":["exec","--json","--ephemeral","-m","gpt-5.6-luna","-s","workspace-write","-c","approval_policy=\"never\"","-C","/tmp/claudebr-codex-phase1-5-20260830T-final/codex-exec","-c","model_reasoning_effort=low","-c","sandbox_workspace_write.network_access=false","--skip-git-repo-check","You are working in a small benchmark repository. Complete the task end-to-end in this workspace.\n\n1. Inspect the repository and read the relevant documentation, implementation, and existing tests before editing.\n2. Run npm test before editing so you understand the starting failure.\n3. Locate the implementation responsible for building request options and fix the implementation so it obeys the documented contract, including nested headers and immutability.\n4. Do not modify test files, README.md, package.json, package-lock.json, or any other metadata. Do not add dependencies and do not use the network.\n5. Run npm test after editing and correct the implementation if necessary until the existing tests pass.\n6. Leave the minimal production-source diff needed for the fix. In the final response, briefly state the changed source file and the verification result."],"exitCode":0,"signal":null,"durationMs":31595.43,"timedOut":false,"pid":721487,"error":null,"stdoutBytes":26944,"stderrBytes":39},"stdoutProtocolBytes":26944,"stderrBytes":39,"parsedEventCount":22,"parseErrors":[],"threadId":"01a054a9-6ad5-75c0-a5bc-d5f563ccf491","turnId":"NOT EXPOSED","typeCounts":{"thread.started":1,"turn.started":1,"item.completed":11,"item.started":8,"turn.completed":1},"itemTypes":{"agent_message":3,"command_execution":14,"file_change":2},"modelTurns":1,"completedTurns":1,"toolCalls":8,"toolResultBytes":23748,"streaming":{"deltaCount":0,"deltaBytes":0,"incrementalEventStream":false},"usage":{"inputTokens":113105,"cachedInputTokens":94976,"outputTokens":1108,"reasoningOutputTokens":195,"totalTokens":"NOT EXPOSED"},"rateLimits":"NOT EXPOSED"}`

### app-server

- status: PASS
- sucesso da tarefa: true
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T-final/app-server`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: passou (0)
- diff: src/request-options.js
- run de origem: `20260830T-final`
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-final/app-server`
- evidência: `{"command":"codex","args":["app-server","--stdio"],"process":{"pid":722485,"exitCode":0,"signal":"NOT EXPOSED","durationMs":40414.16,"error":null},"failure":null,"shutdown":{"code":0,"signal":null,"escalation":"eof","durationMs":23.89,"processDurationMs":40414.16,"orphan":"NOT FOUND","stderrBytes":0,"processError":null},"accountProbe":"observed","threadId":"01a054a9-e754-72d2-a2ce-3958c107b63d","turnId":"01a054a9-e794-7631-a1b2-b204aecb7dbe","typeCounts":{"NOT EXPOSED":4,"remoteControl/status/changed":1,"thread/started":1,"mcpServer/startupStatus/updated":13,"thread/status/changed":2,"turn/started":1,"hook/started":1,"hook/completed":1,"item/started":25,"item/completed":25,"item/reasoning/summaryPartAdded":7,"item/reasoning/summaryTextDelta":7,"item/agentMessage/delta":234,"thread/tokenUsage/updated":6,"account/rateLimits/updated":6,"item/commandExecution/outputDelta":24,"turn/diff/updated":4,"turn/completed":1},"itemTypes":{"userMessage":2,"reasoning":12,"agentMessage":8,"commandExecution":26,"fileChange":2},"modelTurns":1,"completedTurns":1,"toolCalls":14,"toolResultBytes":47171,"streaming":{"deltaCount":265,"deltaBytes":2165,"firstDeltaAtMessage":32,"incrementalEventStream":true},"usage":{"last":{"inputTokens":26794,"cachedInputTokens":25344,"outputTokens":133,"reasoningOutputTokens":61,"totalTokens":26927},"total":{"inputTokens":147072,"cachedInputTokens":125440,"outputTokens":1598,"reasoningOutputTokens":331,"totalTokens":148670},"modelContextWindow":258400},"rateLimits":{"limitId":"codex","limitName":null,"primary":{"usedPercent":63,"windowDurationMins":300,"resetsAt":1788129275},"secondary":{"usedPercent":27,"windowDurationMins":10080,"resetsAt":1788643348},"credits":{"hasCredits":false,"unlimited":false,"balance":"0"},"individualLimit":null,"spendControlReached":null,"planType":"plus","rateLimitReachedType":null},"protocolBytes":{"outgoing":1653,"incoming":159444,"total":161097,"messageCount":368,"jsonlFramingBytes":368,"payloadBytes":160729},"serverRequests":[],"eventTypes":["NOT EXPOSED","remoteControl/status/changed","thread/started","mcpServer/startupStatus/updated","thread/status/changed","turn/started","hook/started","hook/completed","item/started","item/completed","item/reasoning/summaryPartAdded","item/reasoning/summaryTextDelta","item/agentMessage/delta","thread/tokenUsage/updated","account/rateLimits/updated","item/commandExecution/outputDelta","turn/diff/updated","turn/completed"]}`

### sdk

- status: PASS
- sucesso da tarefa: true
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T-sdk/sdk`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: passou (0)
- diff: src/request-options.js
- run de origem: `20260830T-sdk`
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-sdk/sdk`
- evidência: `{"command":"SDK @openai/codex-sdk","args":"NOT EXPOSED","process":{"pid":"NOT EXPOSED","exitCode":"NOT EXPOSED","signal":"NOT EXPOSED","durationMs":35955.55,"timedOut":false,"error":null},"failure":null,"sdk":{"packageRoot":"/tmp/claudebr-codex-phase1-5-sdk-01510","eventCount":17,"eventJsonBytes":31424,"streamedApi":true},"protocolBytes":"NOT EXPOSED","threadId":"01a054b1-1a6f-7940-a5b7-7f07703b1286","turnId":"NOT EXPOSED","typeCounts":{"thread.started":1,"turn.started":1,"item.completed":9,"item.started":5,"turn.completed":1},"itemTypes":{"agent_message":4,"command_execution":8,"file_change":2},"modelTurns":1,"completedTurns":1,"toolCalls":5,"toolResultBytes":28273,"streaming":{"deltaCount":0,"deltaBytes":0,"incrementalEventStream":false,"eventStreamIncremental":true},"usage":{"inputTokens":164133,"cachedInputTokens":143616,"outputTokens":1137,"reasoningOutputTokens":234,"totalTokens":"NOT EXPOSED"},"rateLimits":"NOT EXPOSED"}`

## Perfis observados (uma repetição)

- Mais eficiente no overhead observável entre os runs bem-sucedidos: 31595.43 ms no codex exec; isso não é uma conclusão estatística nem uma comparação de custo, porque os caminhos internos de ferramenta e os campos de usage expostos variam por superfície.
- Mais confiável para integração observável: App Server: sucesso, thread/turn explícitos, streaming incremental, usage/rate limits observáveis e shutdown sem órfão.
- SDK: PASS; oferece API oficial `runStreamed`, mas não expõe bytes exatos do pipe, PID/exit code do filho, rate limits nem `totalTokens` neste run.
- CLI normal: NOT COMPARABLE; ficou fora da comparação por não produzir thread/eventos observáveis na automação PTY disponível.

## Recomendação

Manter o App Server como superfície de produção do adapter, pois é o perfil
que fornece o transporte oficial necessário e a maior observabilidade de
streaming, sessão, usage e encerramento. Usar `codex exec` quando o caso for
um turno one-shot e a prioridade for simplicidade/menor overhead observável.
O SDK oficial fica validado como opção isolada, mas não substitui o transporte
de produção nesta fase devido às métricas e ao controle de processo que ele
oculta. Não instalar/testar `codex-acp` nem iniciar Pi nesta fase.


## Separação de overhead

- Transporte: o App Server expõe bytes JSONL de entrada e saída, quantidade de
  mensagens e bytes de framing; codex exec --json expõe bytes do JSONL de
  saída. O SDK entrega eventos já parseados e permite medir apenas os bytes da
  serialização observada pelo harness, não o pipe interno. A CLI normal só
  permitiu medir a transcrição do terminal, não o protocolo interno.
- Harness: bytes do prompt e da linha de comando são mensuráveis. Instruções
  de sistema/contexto interno do Codex, compressão/cache e custo real do
  harness não são expostos por essas superfícies.
- Tarefa/modelo: o diff, testes, duração e usage emitido pelo App
  Server/CLI/SDK são observáveis. Não foi calculado custo financeiro.

## Status de superfícies adicionais

- SDK oficial: PASS; run concluído com SDK oficial em diretório temporário isolado
- codex-acp: NOT RUN; pacote codex-acp não estava instalado localmente e não é necessário para a comparação oficial escolhida
- Pi: fora do escopo desta fase.

## Limitações

- uma repetição por superfície; não mede variância estatística;
- o sistema/contexto nativo da CLI normal e do codex exec não é publicado
  como métrica de tokens;
- os campos de usage não são semanticamente intercambiáveis: App Server
  publica `last` e `total`, enquanto exec/SDK publicam usage do turno;
  nenhum total ausente foi calculado;
- codex exec --ephemeral e thread/start ephemeral=true têm uma diferença
  de configuração em relação à CLI normal, que não oferece equivalente local
  confirmado; ela está preservada como limitação, não compensada por alteração
  de produção;
- o SDK oficial testado não expõe uma opção equivalente a ephemeral no
  ThreadOptions; a sessão dele pode ser persistida no diretório padrão do
  Codex, embora o checkout da tarefa seja temporário;
- o SDK foi instalado em 0.151.0 fora do
  repositório, mas o binário executado foi o Codex CLI local codex-cli 0.150.1;
- a métrica principal é sucesso da tarefa combinado com consumo observável,
  não tokens absolutos isolados.

## Evidência bruta

- JSON completo: /home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-final/report-consolidated.json;
- logs por superfície: diretórios listados em cada run acima.
