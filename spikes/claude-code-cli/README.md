# Spike `claude -p` mínimo

Spike isolado da Fase 2.5 do adapter Claude. O objetivo é validar o Claude
Code oficial como transporte de inferência programática, deixando o harness do
Consenso responsável pelo contexto, histórico, tools, filesystem, terminal,
permissions, compactação e lifecycle da tarefa.

## Contrato exercitado

O transporte usa somente o executável oficial `claude` já autenticado pelo
usuário e constrói argv, sem shell:

```text
claude -p --safe-mode --tools "" --no-session-persistence \
  --output-format stream-json --verbose --include-partial-messages \
  --model <model> --effort <effort> <prompt>
```

Não são usados OAuth extraído, chamadas Anthropic diretas, Agent SDK,
`claude-agent-acp`, MCP, tools do Claude Code ou filesystem/terminal do Claude.
Cada `run()` inicia um subprocesso novo. Histórico é renderizado como texto
explícito pelo Consenso; não são usados `--continue`, `--resume` ou sessão
persistida do Claude.

O `ClaudeCliTransport` normaliza os eventos `stream-json`, entrega deltas
incrementais, captura o `result.stop_reason` e os campos de usage oficialmente
expostos, e encerra o processo com `SIGTERM`/`SIGKILL` somente no cancelamento
ou fechamento defensivo.

O evento `system/init` real anunciou `tools: []` e `mcp_servers: []`. Ainda
assim, o CLI pode anunciar metadados de slash commands, skills e plugins; o
texto do prompt interno não foi exposto. Portanto `safe-mode` controla o
conjunto de ferramentas usado pelo spike, mas não permite afirmar que todo
contexto interno do produto foi removido.

## Execução real — 2026-08-30

O benchmark foi executado com o Claude Code `2.1.251`, modelo `sonnet`, esforço
`low`, autenticação oficial já configurada e workspace temporário vazio. A
tarefa primária foi idêntica nos quatro perfis e terminou com
`BENCHMARK_TASK_OK`/`end_turn`:

- A — Claude Code normal/default;
- B — `claude -p` mínimo original;
- E — `ClaudeCodeAdapter` ACP atual, mantido como referência;
- F — novo `ClaudeCliTransport` real.

O resultado do gate é **`CLI TRANSPORT VIABLE WITH LIMITATIONS`**. O caminho
CLI comprovou inferência, stream incremental, usage, ausência de tools,
histórico explícito em dois processos e cancelamento com cleanup. A limitação
é que o prompt interno e parte do comportamento de cache permanecem internos
ao CLI; o transporte não promete sessão persistida nem breakdown adicional não
exposto pelo runtime.

## Experimento de sessão persistida — 2026-08-31

O spike também executou a comparação controlada entre o transporte stateless
atual e uma sessão oficial retomada por `--resume`. O executável foi o Claude
Code `2.1.251`, com Haiku e esforço `low`, autenticação oficial e workspace
temporário vazio. A mesma tarefa textual teve dois turnos em cada perfil.

O `claude --help` real informa que `--no-session-persistence` torna a sessão
não retomável. Portanto, o perfil persistente removeu essa flag; não foi usado
`--continue`:

~~~text
claude -p --safe-mode --tools "" --output-format stream-json \
  --verbose --include-partial-messages --model haiku --effort low <prompt>

claude -p --resume <session-id> --safe-mode --tools "" \
  --output-format stream-json --verbose --include-partial-messages \
  --model haiku --effort low <prompt>
~~~

| Perfil | Resultado | Input / output | Cache read / write | Duração total | Prompt enviado | Turns / tools |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A — `ClaudeCliTransport` stateless | sucesso / `end_turn` | 7.139 / 249 | 0 / 0 | 5.976,40 ms | 467 B | 2 / 0 |
| B — `--resume` | sucesso / `end_turn` | 7.258 / 228 | 0 / 0 | 5.553,17 ms | 199 B | 2 / 0 |

No perfil A, o segundo processo recebeu 2 mensagens de histórico compostas
explicitamente pelo Consenso (129 B de conteúdo). No perfil B, o segundo
processo recebeu somente a nova mensagem e recuperou o contexto pela sessão
oficial. O primeiro e o segundo turno do B usaram o mesmo alias sanitizado
`<session-3>`, embora tenham sido processos distintos.

O segundo turno do B respondeu `RESUME_SPIKE_TASK_OK`, produziu deltas reais
`stream_event/content_block_delta/text_delta` e terminou com `end_turn`. Um
terceiro processo retomado foi cancelado após 150 ms; recebeu `SIGTERM`, fechou
em 157,74 ms, não produziu `result` e deixou `cleanup: true`.

Nos dois turnos retomados, `system/init` anunciou `tools: []` e
`mcp_servers: []`; não houve tool call, filesystem, terminal ou chamada ao
`PlatformActionExecutor`. Modelo, `permissionMode` e esforço solicitado
permaneceram estáveis. CLAUDE.md, memória, settings, system prompt e detalhes
das permissões internas continuam **`NOT EXPOSED`**; a ausência de tools/MCP no
evento observável não prova que todo o harness interno desapareceu.

A janela oficial observada permaneceu `five_hour`, `allowed`, utilização
`0,01`, antes e depois dos perfis. Isso é um indicador do runtime, não uma
atribuição causal de custo ao `--resume`.

O gate deste experimento é **`RESUME VIABLE WITH LIMITATIONS`**. `--resume` é
funcional para continuidade entre processos, mas exige persistência oficial do
Claude Code e devolve ao CLI o controle sobre parte do histórico/configuração.
O resultado não altera o caminho stateless de produção nem habilita resume no
Consenso.

## Benchmark final de consumo `five_hour` — 2026-08-31

O experimento final comparou uma tarefa determinística de seis ciclos entre o
`ClaudeCliTransport` stateless e o CLI com `--resume`. Em cada ciclo o modelo
respondeu uma soma curta; somente depois o executor do spike registrou uma
linha no workspace temporário. O mesmo workspace, modelo Haiku, esforço `low`,
tarefa, seis ciclos e seis efeitos foram usados nos dois perfis. Tools e MCP
permaneceram vazios; Claude não recebeu filesystem ou terminal.

| Perfil | Sucesso | Custo | Input / output | Cache read / write | Prompt composto | Histórico manual | Duração |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A — stateless | sim, 6/6 `end_turn` | US$ 0,045793 | 15.377 / 922 | 0 / 8.540 | 8.856 B | 5.786 B | 19.410,16 ms |
| B — `--resume` | sim, 6/6 `end_turn` | US$ 0,0226588 | 7.518 / 630 | 13.038 / 4.808 | 1.931 B | 0 B | 15.915,55 ms |

O custo oficial do perfil B caiu 50,52% nesta amostra e o contexto manual
retransmitido caiu 100%; o cache total, porém, aumentou de 8.540 para 17.846
tokens. O indicador `five_hour` permaneceu `allowed`: A foi observado em
0,08→0,08; B começou na fronteira carregada de 0,08 e terminou em 0,09.
Assim, `--resume` mostrou redução observável de custo/contexto, mas não
resolveu nem demonstrou redução da janela oficial de quota.

O primeiro processo B criou a sessão `<session-7>` e os cinco processos
seguintes retomaram esse mesmo alias; A usou seis aliases distintos. Todos os
doze processos terminaram com `end_turn`, streaming incremental, zero tool
calls e zero MCP. O ledger final em disco foi:

~~~text
line-1=2
line-2=4
line-3=6
line-4=8
line-5=10
line-6=12
~~~

O CLI não fornece um comando documentado de consulta de `five_hour` sem iniciar
um turno. Por isso, `beforeA` é o primeiro `rate_limit_event` oficial observado
no perfil A, `afterA` é o último de A, `beforeB` reutiliza esse último valor
sem executar um turno extra entre os perfis e `afterB` é o último evento de B.
Essa limitação e os dados por processo estão preservados no [relatório JSON do
benchmark](./reports/phase2-5-usage-benchmark-20260831.json); não foram
estimados tokens a partir de bytes.

O gate de decisão é **`RESUME IMPROVES BUT DOES NOT SOLVE`**. O modo stateless
continua sendo o caminho de produção; este resultado não altera o adapter nem
habilita `--resume` no Consenso.

## Evidência

- [benchmark sanitizado](./reports/phase2-5-benchmark-20260830.json)
- [análise do benchmark](./reports/phase2-5-benchmark-20260830.md)
- [experimento sanitizado de `--resume`](./reports/phase2-5-resume-20260831.json)
- [análise do experimento de `--resume`](./reports/phase2-5-resume-20260831.md)
- [fingerprint da verificação](./reports/phase2-5-final-fingerprint-20260830.json)
- [executor real](./phase2-5-benchmark.mjs)
- [runner do experimento de `--resume`](./phase2-5-resume.mjs)
- [benchmark final A/B de seis ciclos](./reports/phase2-5-usage-benchmark-20260831.json)
- [teste offline do benchmark final](./phase2-5-usage-benchmark.test.mjs)

IDs de sessão e prompts são sanitizados por alias, tamanho e SHA-256. Nenhuma
credencial é gravada. O adapter ACP, a matriz de papéis e as Fases 3/4 não são
alterados por este spike.
