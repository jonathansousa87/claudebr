# Benchmark Codex — Fase 1.5 (20260830T-normal4)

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
| normal-cli | FAIL | 92047 | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED | NOT EXPOSED |

### normal-cli

- sucesso: false
- diretório independente: `/tmp/claudebr-codex-phase1-5-20260830T-normal4/normal-cli`
- initial tree: `fc0b6f0e16d1c71d8ecb47b4a5ab714b293711c3`
- teste antes: falhou como esperado (1)
- teste depois: falhou (1)
- diff: NOT EXPOSED
- artefatos: `/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-normal4/normal-cli`
- evidência: `{"command":"codex","args":["--no-alt-screen","-m","gpt-5.6-luna","-s","workspace-write","-a","never","-C","/tmp/claudebr-codex-phase1-5-20260830T-normal4/normal-cli","-c","model_reasoning_effort=low","-c","sandbox_workspace_write.network_access=false"],"commandLineBytes":232,"stdinPromptBytes":866,"terminalQueryResponseBytes":120,"process":{"command":"script","args":["-qefc","'codex' '--no-alt-screen' '-m' 'gpt-5.6-luna' '-s' 'workspace-write' '-a' 'never' '-C' '/tmp/claudebr-codex-phase1-5-20260830T-normal4/normal-cli' '-c' 'model_reasoning_effort=low' '-c' 'sandbox_workspace_write.network_access=false'","/home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-normal4/normal-cli/normal-cli.transcript.log"],"exitCode":0,"signal":null,"durationMs":92047,"timedOut":true,"pid":717274,"error":null,"stdoutBytes":29390,"stderrBytes":49},"transcriptBytes":29772,"protocolBytes":"NOT EXPOSED","threadId":"NOT EXPOSED","turnId":"NOT EXPOSED","modelTurns":"NOT EXPOSED","toolCalls":"NOT EXPOSED","toolResultBytes":"NOT EXPOSED","streaming":{"deltaCount":"NOT EXPOSED","deltaBytes":"NOT EXPOSED","incrementalEventStream":"NOT EXPOSED"},"usage":"NOT EXPOSED","rateLimits":"NOT EXPOSED","eventTypes":"NOT EXPOSED"}`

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

- JSON completo: /home/kadabra/Documentos/projetos/back/consenso/spikes/codex-adapter/benchmarks/20260830T-normal4/report.json;
- logs por superfície: diretórios listados em cada run acima.
