# Antigravity ACP — benchmark de tokens/contexto e overhead wire

Execução real em `2026-08-29`, contra o build
`agy_acp_server_20260818_01_RC01`, com autenticação oficial
`oauth-personal` e cinco turnos por cenário.

Comando de repetição, após compilar o spike e em um workspace descartável
gravável:

```bash
npm exec tsc -- -p spikes/antigravity-acp/tsconfig.json
node spikes/antigravity-acp/.dist/benchmark.js \
  --server /path/to/agy_acp_server.par \
  --cwd /absolute/path/to/workspace \
  --auth-method oauth-personal \
  --turns 5 \
  --report /tmp/antigravity-acp-benchmark.json
```

## Configuração mínima

| Item | Valor |
| --- | --- |
| `initialized` | omitido |
| `fs.readTextFile` | `false` |
| `fs.writeTextFile` | `false` |
| `terminal` | `false` |
| `authTerminal` | `false` |
| MCP servers | `0` |
| `session/set_config_option` | não enviado |
| prompts | sem ferramentas, texto curto, cinco turnos |

A autenticação foi mantida porque o servidor oficial exige login para
`session/new`; ela não é uma configuração opcional do harness.

## Resultado de tokens

| Cenário | Input | Cache read | Output | Total | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| sessão nova por turno | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` | sucesso |
| sessão persistente | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` | sucesso |
| persistente + handoff compacto | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` | `NOT EXPOSED` | sucesso |

Nenhum dos quinze turnos emitiu `usage`. O benchmark não converte caracteres
em tokens e não afirma economia de tokens quando o campo não existe.

## Resultado observável do wire

`prompt envelope` é somente o request `session/prompt` enviado. `setup wire`
inclui as mensagens anteriores ao primeiro prompt de cada processo —
`initialize`, `authenticate` e `session/new`, com suas respostas. `overhead
wire` é `wire total - prompt envelope`; inclui setup, respostas e streaming,
portanto não é custo de modelo. `setup acumulado` mede spawn + initialize +
session/new; o cliente não mede o tempo do login/browser como parte desse
campo.

| Cenário | Processos | Sessões | Wire total | Prompt envelope | Setup wire | Overhead wire | Setup acumulado |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| sessão nova por turno | 5 | 5 | 30.593 B | 1.220 B | 23.440 B | 29.373 B | 9.376,65 ms |
| sessão persistente | 1 | 1 | 10.979 B | 1.220 B | 4.688 B | 9.759 B | 1.909,48 ms |
| persistente + handoff compacto | 1 | 1 | 9.241 B | 2.035 B | 4.688 B | 7.206 B | 1.800,92 ms |

## Comparações

- A sessão persistente reduziu o overhead wire em `19.614 B` (`66,8%`) contra
  cinco processos/sessões novas.
- O handoff compacto reduziu `2.553 B` (`26,2%`) de overhead contra o prompt
  completo persistente, mas seu envelope de prompts foi `815 B` maior no
  recorte executado.
- A comparação mede serialização e tráfego observável. Ela não mede o contexto
  interno que o agente pode injetar nem prova cache/token savings.

## Tempos médios por turno

| Cenário | TTFB médio | Duração média de `session/prompt` | Stop reason observado |
| --- | ---: | ---: | --- |
| sessão nova por turno | 1.562,56 ms | 1.646,05 ms | `end_turn` em 5/5 |
| sessão persistente | 1.164,83 ms | 1.307,59 ms | `end_turn` em 5/5 |
| persistente + handoff compacto | 1.244,03 ms | 1.327,30 ms | `end_turn` em 5/5 |

## Limites da conclusão

`persistent-session` significa cinco turnos no mesmo processo e na mesma
sessão. Não é prova de `session/load` após restart; esse método continua
`NOT TESTED`. O benchmark também não mede custo de autenticação do navegador,
porque o wire ACP só mostra o RPC oficial `authenticate` e sua resposta.

## Experimento final de isolamento do harness — 2026-08-30

Com a mesma tarefa (`Responda exatamente HARNESS_OK e não use ferramentas.`),
em sessões novas e com autenticação oficial, o runner comparou capabilities
completas, perfil mínimo e perfil mínimo com `mode=auto_edit` explícito:

| Perfil | Client capabilities | Configuração | Wire total | Setup wire | Overhead wire |
| --- | --- | --- | ---: | ---: | ---: |
| default-surface | fs/terminal `true` | nenhuma extra | 5.512 B | 4.651 B | 5.308 B |
| minimal | fs/terminal `false` | nenhuma extra | 5.515 B | 4.654 B | 5.311 B |
| mode-auto-edit | fs/terminal `false` | `mode=auto_edit` | 7.343 B | 6.878 B | 7.139 B |

Diferença default − mínimo: `-3 B` (variação de payload/resposta, sem redução
observável). O modo explícito adicionou `1.828 B`, por causa do request e das
respostas de `session/set_config_option`. Todos os perfis responderam
`HARNESS_OK` com `end_turn`. O runtime não emitiu tokens, cache ou tamanho do
contexto; portanto não é possível provar redução do contexto interno apenas
reduzindo capabilities.
