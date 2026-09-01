# Fase 2.5 — sessão persistida do spike Claude CLI

Data: 2026-08-31  
Runtime: Claude Code `2.1.251`  
Modelo: `haiku`  
Esforço: `low`  
Gate: **`RESUME VIABLE WITH LIMITATIONS`**

## Escopo

Este é um experimento adicional dentro do spike `claude -p` existente. O
baseline stateless e todos os relatórios anteriores permanecem inalterados.
Nenhum arquivo de produção, adapter, dispatch, ACP ou configuração do
Consenso foi modificado.

A mesma tarefa textual determinística foi executada em um workspace temporário
nos dois perfis:

- A — `ClaudeCliTransport` atual: processo novo por turno, histórico composto
  explicitamente pelo Consenso e `--no-session-persistence`;
- B — transporte CLI experimental do spike: primeiro processo persistente e
  segundo processo novo com `--resume <session_id>`, sem retransmitir o
  histórico.

O perfil B é deliberadamente isolado no spike: a classe de produção
`ClaudeCliTransport` continua stateless e não recebeu uma opção `resume`.
Assim o experimento valida a semântica oficial do CLI sem habilitar esse
caminho no Consenso.

## Comandos reais sanitizados

~~~text
claude -p --safe-mode --tools "" --no-session-persistence \
  --output-format stream-json --verbose --include-partial-messages \
  --model haiku --effort low <prompt>

claude -p --resume <session-id> --safe-mode --tools "" \
  --output-format stream-json --verbose --include-partial-messages \
  --model haiku --effort low <prompt>
~~~

O `claude --help` do próprio binário informa que
`--no-session-persistence` não salva a sessão e que ela não pode ser retomada.
Logo, a remoção dessa flag no perfil B foi obrigatória e observada no argv.
Nenhum `--continue` foi usado.

## Resultado comparativo

| Perfil | Turnos | Resultado / stop | Input / output | Cache read / write | Duração | Prompt enviado | Tools |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| A — stateless | 2 | sucesso / `end_turn` | 7.139 / 249 | 0 / 0 | 5.976,40 ms | 467 B | 0 |
| B — `--resume` | 2 | sucesso / `end_turn` | 7.258 / 228 | 0 / 0 | 5.553,17 ms | 199 B | 0 |

O custo oficial por turno (`total_cost_usd`) também foi exposto no `result`:

- A: `0,005224` + `0,005200` USD;
- B: `0,005189` + `0,004190` USD.

Esses valores são uma única amostra do serviço e não permitem concluir uma
economia estrutural do `--resume`. O uso total de cache foi `0/0` nos dois
perfis; nenhum token foi estimado a partir de bytes.

## Continuidade comprovada

O primeiro turno gravou o marcador `RESUME_FIRST_OK` e pediu que o runtime
lembrasse `RESUME_SPIKE_TASK_OK`. O segundo processo do perfil B recebeu apenas
`What exact marker did I ask you to remember?` e respondeu
`RESUME_SPIKE_TASK_OK`.

Evidências observadas:

- primeiro e segundo turno B compartilharam o alias sanitizado `<session-3>`;
- os processos foram distintos e o segundo recebeu `--resume <session-3>`;
- o segundo prompt B teve 85 B e nenhuma mensagem de histórico manual;
- o segundo prompt A teve 353 B, com 2 mensagens e 129 B de conteúdo de
  histórico retransmitido pelo Consenso;
- A e B emitiram `stream_event` → `content_block_delta` → `text_delta`;
- ambos os turnos B terminaram com `stop_reason: end_turn`,
  `terminal_reason: completed`, `num_turns: 1` e `is_error: false`.

## Segurança e isolamento observável

Nos dois turnos B, o `system/init` anunciou:

~~~json
{
  "tools": [],
  "mcp_servers": [],
  "model": "claude-haiku-4-5-20251001",
  "permissionMode": "default"
}
~~~

Também foram observados zero tool calls, zero operações de filesystem/terminal,
zero chamadas ao `PlatformActionExecutor` e workspace inalterado. O modelo foi
o mesmo e `--effort low` foi enviado nos dois processos; o runtime não expõe
um campo separado para confirmar o effort.

O experimento não expõe o conteúdo completo do harness. Portanto, as seguintes
fontes permanecem literalmente **`NOT EXPOSED`**: CLAUDE.md adicional,
memória, settings, system prompt e permissões internas. O fato de
`safe-mode`, `tools: []` e `mcp_servers: []` terem permanecido estáveis não
prova que todo contexto interno seja removido.

## Cancelamento real

Um terceiro processo B foi iniciado com a mesma sessão e cancelado após 150 ms.
O processo recebeu `SIGTERM`, fechou em 157,74 ms, não emitiu `result` e o
runner registrou `cleanup: true`. Não houve processo pendurado. O cancelamento
continua sendo process-level; o CLI não forneceu um cancelamento semântico
específico do turno.

## Janela oficial de cota

O evento `rate_limit_event` real anunciou, antes/depois dos turnos observados,
janela `five_hour`, status `allowed`, `utilization: 0,01`,
`overageStatus: rejected`, `isUsingOverage: false` e o mesmo `resetsAt`.
Esse é o indicador oficial disponível nesta execução; ele não atribui sozinho
qualquer diferença de custo ao mecanismo de retomada.

## Gate e limitações

**`RESUME VIABLE WITH LIMITATIONS`**.

O mecanismo oficial é viável para continuidade entre processos e reduz o
contexto que o Consenso precisa retransmitir manualmente. As limitações são
relevantes para a arquitetura:

1. `--resume` exige remover `--no-session-persistence`; o histórico passa a ser
   persistido e administrado pelo Claude Code.
2. O Consenso não controla integralmente o histórico, settings, memória ou
   prompt interno da sessão retomada; esses detalhes não são expostos.
3. `tools` e MCP ficaram vazios nesta prova, mas a garantia estrutural continua
   dependendo dos argumentos e do comportamento do CLI; não foi habilitado
   filesystem/terminal para testar execução de ações.
4. Cancelamento comprovado é encerramento do subprocesso por `SIGTERM`, sem
   confirmação semântica de `stopReason` no turno cancelado.
5. Não foi testada a retomada após reboot nem uma sessão de outro workspace; a
   prova cobre o segundo processo no mesmo workspace e a mesma sessão oficial.

Por isso o modo stateless permanece o caminho de produção e o `--resume` fica
somente como evidência para decisão posterior.

## Evidência e baseline

- [JSON sanitizado do experimento](./phase2-5-resume-20260831.json)
- [runner do experimento](../phase2-5-resume.mjs)
- [testes do runner](../phase2-5-resume.test.mjs)
- [baseline do transporte CLI](./phase2-5-benchmark-20260830.md)
- [README do spike](../README.md)
