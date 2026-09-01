# Benchmark Codex — Fase 1.5 (20260830T213239Z)

## Escopo e decisão

Este benchmark compara superfícies locais do Codex sem alterar o adapter de
produção. Cada run recebeu um checkout temporário independente do mesmo
fixture e o mesmo prompt. O modelo foi gpt-5.6-luna, com reasoning effort
low, sandbox workspace-write, aprovação never e rede bloqueada.

Decisão preliminar: **NO-GO**.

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
| normal-cli | FAIL | 302101.91 | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED |
| codex-exec | FAIL | 32736.83 | NOT EXPOSED | 1 | 5 | 0 | 31078 |
| app-server | FAIL | NOT EXPOSED | NOT EXPOSED | 0 | 0 | 0 | 592 |

### normal-cli

- sucesso: false
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T213239Z/normal-cli`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: falhou (1)
- diff: NOT EXPOSED
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T213239Z/normal-cli`
- evidência: `{"command":"codex","args":["--no-alt-screen","-m","gpt-5.6-luna","-s","workspace-write","-a","never","-C","/tmp/claudebr-codex-phase1-5-20260830T213239Z/normal-cli","-c","model_reasoning_effort=low","-c","sandbox_workspace_write.network_access=false","You are working in a small benchmark repository. Complete the task end-to-end in this workspace.\n\n1. Inspect the repository and read the relevant documentation, implementation, and existing tests before editing.\n2. Run npm test before editing so you understand the starting failure.\n3. Locate the implementation responsible for building request options and fix the implementation so it obeys the documented contract, including nested headers and immutability.\n4. Do not modify test files, README.md, package.json, package-lock.json, or any other metadata. Do not add dependencies and do not use the network.\n5. Run npm test after editing and correct the implementation if necessary until the existing tests pass.\n6. Leave the minimal production-source diff needed for the fix. In the final response, briefly state the changed source file and the verification result."],"commandLineBytes":1100,"process":{"command":"script","args":["-qefc","'codex' '--no-alt-screen' '-m' 'gpt-5.6-luna' '-s' 'workspace-write' '-a' 'never' '-C' '/tmp/claudebr-codex-phase1-5-20260830T213239Z/normal-cli' '-c' 'model_reasoning_effort=low' '-c' 'sandbox_workspace_write.network_access=false' 'You are working in a small benchmark repository. Complete the task end-to-end in this workspace.\n\n1. Inspect the repository and read the relevant documentation, implementation, and existing tests before editing.\n2. Run npm test before editing so you understand the starting failure.\n3. Locate the implementation responsible for building request options and fix the implementation so it obeys the documented contract, including nested headers and immutability.\n4. Do not modify test files, README.md, package.json, package-lock.json, or any other metadata. Do not add dependencies and do not use the network.\n5. Run npm test after editing and correct the implementation if necessary until the existing tests pass.\n6. Leave the minimal production-source diff needed for the fix. In the final response, briefly state the changed source file and the verification result.'","/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T213239Z/normal-cli/normal-cli.transcript.log"],"exitCode":0,"signal":null,"durationMs":302101.91,"timedOut":true,"pid":706098,"error":null,"stdoutBytes":503,"stderrBytes":49},"transcriptBytes":1753,"protocolBytes":"NOT EXPOSED","threadId":"NOT EXPOSED","turnId":"NOT EXPOSED","modelTurns":"NOT EXPOSED","toolCalls":"NOT EXPOSED","toolResultBytes":"NOT EXPOSED","streaming":{"deltaCount":"NOT EXPOSED","deltaBytes":"NOT EXPOSED","incrementalEventStream":"NOT EXPOSED"},"usage":"NOT EXPOSED","rateLimits":"NOT EXPOSED","eventTypes":"NOT EXPOSED"}`

### codex-exec

- sucesso: false
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T213239Z/codex-exec`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: passou (0)
- diff: rc/request-options.js, src/request-options.js
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T213239Z/codex-exec`
- evidência: `{"command":"codex","args":["exec","--json","--ephemeral","-m","gpt-5.6-luna","-s","workspace-write","-c","approval_policy=\"never\"","-C","/tmp/claudebr-codex-phase1-5-20260830T213239Z/codex-exec","-c","model_reasoning_effort=low","-c","sandbox_workspace_write.network_access=false","--skip-git-repo-check","You are working in a small benchmark repository. Complete the task end-to-end in this workspace.\n\n1. Inspect the repository and read the relevant documentation, implementation, and existing tests before editing.\n2. Run npm test before editing so you understand the starting failure.\n3. Locate the implementation responsible for building request options and fix the implementation so it obeys the documented contract, including nested headers and immutability.\n4. Do not modify test files, README.md, package.json, package-lock.json, or any other metadata. Do not add dependencies and do not use the network.\n5. Run npm test after editing and correct the implementation if necessary until the existing tests pass.\n6. Leave the minimal production-source diff needed for the fix. In the final response, briefly state the changed source file and the verification result."],"process":{"command":"codex","args":["exec","--json","--ephemeral","-m","gpt-5.6-luna","-s","workspace-write","-c","approval_policy=\"never\"","-C","/tmp/claudebr-codex-phase1-5-20260830T213239Z/codex-exec","-c","model_reasoning_effort=low","-c","sandbox_workspace_write.network_access=false","--skip-git-repo-check","You are working in a small benchmark repository. Complete the task end-to-end in this workspace.\n\n1. Inspect the repository and read the relevant documentation, implementation, and existing tests before editing.\n2. Run npm test before editing so you understand the starting failure.\n3. Locate the implementation responsible for building request options and fix the implementation so it obeys the documented contract, including nested headers and immutability.\n4. Do not modify test files, README.md, package.json, package-lock.json, or any other metadata. Do not add dependencies and do not use the network.\n5. Run npm test after editing and correct the implementation if necessary until the existing tests pass.\n6. Leave the minimal production-source diff needed for the fix. In the final response, briefly state the changed source file and the verification result."],"exitCode":0,"signal":null,"durationMs":32736.83,"timedOut":false,"pid":708431,"error":null,"stdoutBytes":31078,"stderrBytes":39},"stdoutProtocolBytes":31078,"stderrBytes":39,"parsedEventCount":18,"parseErrors":[],"threadId":"01a0549b-5892-73b1-83b1-4afdcf0a2047","turnId":"NOT EXPOSED","typeCounts":{"thread.started":1,"turn.started":1,"item.completed":10,"item.started":5,"turn.completed":1},"itemTypes":{"agent_message":5,"command_execution":8,"file_change":2},"modelTurns":1,"completedTurns":1,"toolCalls":5,"toolResultBytes":27684,"streaming":{"deltaCount":0,"deltaBytes":0,"incrementalEventStream":false},"usage":{"inputTokens":"NOT EXPOSED","cachedInputTokens":"NOT EXPOSED","outputTokens":"NOT EXPOSED","reasoningOutputTokens":"NOT EXPOSED","totalTokens":"NOT EXPOSED"},"rateLimits":"NOT EXPOSED"}`

### app-server

- sucesso: false
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T213239Z/app-server`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: falhou (1)
- diff: NOT EXPOSED
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T213239Z/app-server`
- evidência: `{"command":"codex","args":["app-server","--stdio"],"process":{"pid":709432,"exitCode":0,"signal":"NOT EXPOSED","error":"App Server timeout on initialize."},"failure":"App Server timeout on initialize.","shutdown":{"code":0,"signal":null,"escalation":"eof","durationMs":7.11,"orphan":"NOT FOUND","stderrBytes":0,"processError":null},"accountProbe":"NOT EXPOSED","threadId":"NOT EXPOSED","turnId":"NOT EXPOSED","typeCounts":{"NOT EXPOSED":1,"remoteControl/status/changed":1},"itemTypes":{},"modelTurns":0,"completedTurns":0,"toolCalls":0,"toolResultBytes":0,"streaming":{"deltaCount":0,"deltaBytes":0,"firstDeltaAtMessage":"NOT EXPOSED","incrementalEventStream":false},"usage":"NOT EXPOSED","rateLimits":"NOT EXPOSED","protocolBytes":{"outgoing":137,"incoming":455,"total":592,"messageCount":3,"jsonlFramingBytes":3,"payloadBytes":589},"serverRequests":[],"eventTypes":["NOT EXPOSED","remoteControl/status/changed"]}`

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

- JSON completo: /home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T213239Z/report.json;
- logs por superfície: diretórios listados em cada run acima.
