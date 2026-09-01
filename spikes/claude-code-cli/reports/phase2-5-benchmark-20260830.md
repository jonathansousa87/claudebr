# Fase 2.5 — spike do transporte claude -p mínimo

Data: 2026-08-30  
Gate: **CLI TRANSPORT VIABLE WITH LIMITATIONS**

## Resultado

O ClaudeCliTransport executou o mesmo turno textual determinístico que os
perfis anteriores, com o Claude Code oficial 2.1.251, modelo sonnet, esforço
low, autenticação oficial e workspace temporário vazio. O perfil F terminou
com streaming incremental, result.stop_reason: end_turn, usage oficial e
zero tool calls.

O transporte é viável como candidato para:

~~~text
Consenso → ClaudeCodeAdapter → ClaudeCliTransport → claude -p → Claude
~~~

O gate permanece WITH LIMITATIONS porque o prompt interno e decisões
internas de cache do Claude Code não são expostos, cada turno é um processo
novo por desenho e cancelamento é encerramento do subprocesso, não um método de
cancelamento semântico do CLI.

## Comando real sanitizado

~~~text
claude -p --safe-mode --tools "" --no-session-persistence \
  --output-format stream-json --verbose --include-partial-messages \
  --model sonnet --effort low <same-user-prompt>
~~~

O benchmark foi executado fora do sandbox de rede somente para permitir a
autenticação oficial já existente e o acesso ao serviço. Nenhum OAuth/token foi
lido, copiado ou registrado.

## Benchmark A/B/E/F

A tarefa e o prompt foram idênticos nos quatro perfis; o prompt tem 193 bytes e
é identificado no JSON por SHA-256. Cada perfil executou uma vez, em sequência,
no mesmo workspace temporário.

| Perfil | Resultado / stop | Input / output | Cache read / write | Duração | Turns / tools | Bytes recebidos |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A — Claude default | sucesso / end_turn | 2 / 16 | 16.683 / 21.656 | 3.348,50 ms | 1 / 0 | stdout 36.111 B |
| B — claude -p mínimo original | sucesso / end_turn | 2 / 16 | 3.289 / 2.035 | 2.474,50 ms | 1 / 0 | stdout 8.441 B |
| E — Adapter Consenso → ACP | sucesso / end_turn | 2 / 16 | 13.538 / 15.894 | 4.500,52 ms | 1 / 0 | stdout ACP 72.923 B |
| F — ClaudeCliTransport | sucesso / end_turn | 2 / 16 | 5.324 / 0 | 3.056,57 ms | 1 / 0 | stdout 7.955 B |

NOT EXPOSED é usado quando o runtime não forneceu aquele campo. Bytes são
telemetria independente e nunca são convertidos em tokens.

O contraste A → B reproduz a redução material já observada: cache read caiu
80,29% e cache write 90,61%. O perfil F manteve o formato mínimo, sucesso,
modelo, esforço, input/output e uma model turn; nesta única coleta seu cache
read foi maior que B e cache write foi zero. Isso não prova uma economia de F
nem permite atribuir o valor a uma causa interna específica.

O perfil E continua sendo o baseline ACP funcional. Seus bytes são divididos em
1.526 B enviados pelo cliente e 72.923 B observados no stdout do processo ACP;
essa semântica é diferente do stdout stream-json do CLI e não é uma medida de
tokens.

## Stream e usage reais

O perfil F observou 13 eventos JSONL, incluindo oito stream_event, uma
mensagem assistant e um result. Houve três deltas incrementais
stream_event → content_block_delta → text_delta, totalizando 17 caracteres.
O evento final trouxe stop_reason: end_turn e a resposta
BENCHMARK_TASK_OK.

O usage final oficial observado pelo F foi:

~~~json
{
  "input_tokens": 2,
  "output_tokens": 16,
  "cache_read_input_tokens": 5324,
  "cache_creation_input_tokens": 0
}
~~~

O JSON completo preserva os demais campos públicos do evento de resultado de
forma sanitizada, sem transformar modelUsage ou bytes em estimativas.

## Provas adicionais obrigatórias

### Nenhuma tool, filesystem ou terminal do Claude

O F sempre enviou --safe-mode --tools "" --no-session-persistence. O probe
sem ferramentas retornou CLI_NO_TOOLS_OK, com end_turn, toolCalls: 0 e
workspace inalterado. Não há chamada a MCP, ferramenta Claude Code,
filesystem ou terminal no transporte. Tools, filesystem, terminal e
permissions permanecem responsabilidades do Consenso.

O evento system/init real também anunciou tools: [] e mcp_servers: []. Ele
continuou expondo apenas metadados de slash commands, skills e plugins; o texto
de prompt/instruções não foi exposto. Isso confirma a configuração sem tools,
mas é uma razão adicional para não afirmar que safe-mode remove todo contexto
interno do produto.

### systemPrompt mínimo/controlado

Com o mesmo prompt de usuário, o override oficial
--system-prompt <system-override> (51 bytes) produziu exatamente
SYSTEM_OVERRIDE_OK e end_turn. Isso confirma obediência semântica ao
override. O texto de instruções internas permaneceu NOT EXPOSED; aceitar o
argumento não prova que o harness interno foi removido.

### Dois turnos lógicos sem sessão Claude

O probe usou o mesmo objeto ClaudeCliTransport, mas criou dois processos:

- primeiro processo: CLI_HISTORY_FIRST, sessão <session-5>;
- segundo processo: CLI_HISTORY_OK, sessão <session-6>;
- spawnCount: 2, closeCount: 2;
- nenhum --resume ou --continue;
- --no-session-persistence presente nos dois processos;
- o segundo prompt foi composto pelo Consenso com o envelope de contexto e o
  primeiro texto do assistente: 304 caracteres, 311 bytes,
  SHA-256 eb17f4f46ce733e06309d1d0c2e2f943ebb298a6b059c3dfe8230c9ccd105532.

Portanto o segundo turno não depende de uma sessão persistida pelo Claude.

### Cancelamento e cleanup

O probe de cancelamento abortou uma execução real após 150 ms. O transporte
enviou SIGTERM, rejeitou com ClaudeCliTransportCancelledError, observou o
filho fechar com signal: SIGTERM e não deixou processo ativo no seu ciclo de
vida (cleanup: true). Não existe session/cancel no caminho CLI; o
cancelamento é process-level por desenho deste transporte.

## Decomposição de responsabilidades

| Fonte | Classificação | Evidência / limite |
| --- | --- | --- |
| Prompt e histórico explícitos | CONTROLÁVEL PELO CONSENSO | ClaudeCliTransport serializa o histórico; novo processo em cada run |
| Tools/filesystem/terminal | CONTROLÁVEL PELO CONSENSO | --tools ""; zero tool calls e workspace vazio |
| Modelo e effort | CONTROLÁVEL POR CONFIGURAÇÃO CLAUDE | --model sonnet --effort low aceitos no processo real |
| systemPrompt adicional | CONTROLÁVEL POR CONFIGURAÇÃO CLAUDE | override obedecido, sem alegar remoção interna |
| Prompt/harness interno do CLI | INEVITÁVEL/INTERNO | texto não exposto pelo stream |
| Cache e eventuais estruturas internas | INEVITÁVEL/INTERNO | valores oficiais reportados, causa interna não observável |
| Breakdown ACP correspondente | NOT EXPOSED | ACP permanece referência e não altera o spike CLI |

## Limitações

1. A coleta é uma amostra única por perfil; cache e latência são variáveis do
   serviço.
2. O CLI fornece usage nomeado nesta execução, mas não expõe o prompt interno
   completo nem garante que o override elimine instruções do próprio produto;
   system/init ainda pode anunciar metadados de customização.
3. --no-session-persistence remove a dependência de sessão, mas exige que o
   Consenso compacte e retransmita o histórico explicitamente.
4. O encerramento por SIGTERM é verificável e limpa o processo, mas não é uma
   confirmação semântica de stopReason para um turno interrompido.
5. O benchmark não altera nem valida a matriz de papéis. Implementador/revisor
   e a Fase 4 continuam fora do escopo.

## Recomendação

Manter o ACP como backend de referência congelado e tratar
ClaudeCliTransport como candidato principal para a futura integração de
transporte do Pi/Consenso. Antes de substituir o ACP, a próxima fase deve
decidir o contrato de produção para reconstrução de histórico, compactação,
telemetria de processo e cancelamento. Não iniciar essa migração nem a Fase 3
com este spike.

## Evidência

- [JSON sanitizado da execução real](./phase2-5-benchmark-20260830.json)
- [executor](../phase2-5-benchmark.mjs)
- [cliente isolado e testes](../../../src/claude-cli-transport.ts)
- [testes do cliente](../../../src/claude-cli-transport.test.ts)
