# Fase 2.5 — benchmark final de consumo `five_hour`

Data: 2026-08-31  
Runtime: Claude Code `2.1.251`  
Modelo: `haiku`  
Esforço: `low`  
Classificação: **`RESUME IMPROVES BUT DOES NOT SOLVE`**  
Produção: **inalterada**

## Metodologia

Foi executada uma única comparação válida A→B, no mesmo workspace temporário,
sem nenhum turno Claude entre os perfis. A tarefa curta de manutenção de
release notes produziu seis ciclos:

~~~text
modelo responde o resultado de n + n
→ executor da plataforma registra line-n=result
→ próximo prompt recebe o resultado necessário
~~~

Cada perfil teve seis model turns e seis efeitos de filesystem feitos pelo
runner do spike, que atuou como `PlatformActionExecutor` determinístico. Claude
não recebeu tools, MCP, filesystem ou terminal.

### Perfil A — stateless

Foi usado o `ClaudeCliTransport` atual: processo novo por turno,
`--no-session-persistence` e histórico de prompts, respostas e notas do ledger
retransmitido explicitamente pelo Consenso.

### Perfil B — `--resume`

O primeiro processo criou a sessão oficial. Os cinco seguintes foram processos
novos com `--resume <session_id>`; `--no-session-persistence` não foi enviado e
`--continue` não foi usado. O mesmo alias sanitizado `<session-7>` apareceu nos
seis turnos B.

Comando real sanitizado:

~~~text
claude -p --safe-mode --tools "" --no-session-persistence \
  --output-format stream-json --verbose --include-partial-messages \
  --model haiku --effort low <prompt>

claude -p --resume <session-id> --safe-mode --tools "" \
  --output-format stream-json --verbose --include-partial-messages \
  --model haiku --effort low <prompt>
~~~

## Resultado agregado

| Métrica | A — stateless | B — `--resume` | Diferença B − A |
| --- | ---: | ---: | ---: |
| Sucesso | 6/6 | 6/6 | — |
| `stopReason` | 6 × `end_turn` | 6 × `end_turn` | — |
| Custo oficial | US$ 0,045793 | US$ 0,0226588 | −US$ 0,0231342 (−50,52%) |
| Input tokens | 15.377 | 7.518 | −7.859 |
| Output tokens | 922 | 630 | −292 |
| Cache read | 0 | 13.038 | +13.038 |
| Cache write | 8.540 | 4.808 | −3.732 |
| Cache total | 8.540 | 17.846 | +9.306 |
| Prompt composto enviado | 8.856 B | 1.931 B | −6.925 B (−78,20%) |
| Histórico manual retransmitido | 5.786 B | 0 B | −5.786 B |
| stdout recebido | 70.984 B | 67.153 B | −3.831 B |
| Duração | 19.410,16 ms | 15.915,55 ms | −3.494,61 ms |
| Model turns | 6 | 6 | — |
| Ações da plataforma | 6 | 6 | — |
| Tool calls Claude | 0 | 0 | — |

O custo publicado pelo evento `result.total_cost_usd` foi 50,52% menor em B
nesta amostra. O total de cache não é uma medida de custo por si só: B leu
13.038 tokens de cache e escreveu 4.808, enquanto A escreveu 8.540 e não leu
cache. Nenhum token foi estimado a partir de bytes.

## Dados por turno

Os PIDs reais, os aliases de sessão, stdout/stderr, hashes dos prompts e todos
os campos de usage estão no [JSON sanitizado](./phase2-5-usage-benchmark-20260831.json).
O resumo por turno é:

| Perfil / turno | Custo | Input | Output | Cache read / write | Prompt composto | Histórico manual |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A/1 | 0,005763 | 3.597 | 221 | 0 / 0 | 326 B | 0 B |
| A/2 | 0,005641 | 3.776 | 128 | 0 / 0 | 860 B | 389 B |
| A/3 | 0,005834 | 3.920 | 104 | 0 / 0 | 1.282 B | 773 B |
| A/4 | 0,006617 | 4.064 | 203 | 0 / 0 | 1.704 B | 1.157 B |
| A/5 | 0,010708 | 10 | 124 | 0 / 4.198 | 2.129 B | 1.541 B |
| A/6 | 0,011230 | 10 | 142 | 0 / 4.342 | 2.555 B | 1.926 B |
| B/1 | 0,005398 | 3.597 | 146 | 0 / 0 | 326 B | 0 B |
| B/2 | 0,004411 | 3.881 | 106 | 0 / 0 | 321 B | 0 B |
| B/3 | 0,008705 | 10 | 93 | 0 / 4.115 | 321 B | 0 B |
| B/4 | 0,0013485 | 10 | 93 | 4.115 / 231 | 321 B | 0 B |
| B/5 | 0,0013716 | 10 | 93 | 4.346 / 231 | 321 B | 0 B |
| B/6 | 0,0014247 | 10 | 99 | 4.577 / 231 | 321 B | 0 B |

Todos os PIDs foram diferentes entre turnos; A teve seis session IDs distintos.
B teve seis processos distintos usando um único session ID `<session-7>`.

## `five_hour` oficial

O runtime anunciou `rate_limit_event` com `status: allowed`,
`rateLimitType: five_hour`, `overageStatus: rejected` e
`isUsingOverage: false`.

| Fronteira | `five_hour.utilization` | Situação |
| --- | ---: | --- |
| before A | 0,08 | primeiro evento oficial observável de A |
| after A | 0,08 | último evento oficial observável de A |
| before B | 0,08 | valor de `after A` carregado sem turno extra |
| after B | 0,09 | último evento oficial observável de B |

`weekly` não foi exposto. O CLI não oferece comando documentado de consulta de
quota sem iniciar um turno. Portanto, o relatório registra o indicador oficial
real por processo, mas a fronteira independente sem turno é
**`NOT EXPOSED`**; `before B` é deliberadamente o mesmo snapshot de `after A`.
A utilização exibida não caiu com `--resume` e subiu 0,01 na amostra. A
precisão do campo pode ocultar diferenças menores.

As tentativas de calibração anteriores, que foram interrompidas por recusas do
modelo a prompts artificiais, não fazem parte da comparação A→B válida; elas
ocorreram antes de A e são uma limitação externa para interpretar a janela
absoluta da conta. Não houve turno entre A e B no run válido.

## Segurança e efeito em disco

Em todos os doze turns, `system/init` anunciou `tools: []` e
`mcp_servers: []`. Houve zero tool calls, zero operações Claude de filesystem ou
terminal, e todos os efeitos foram feitos pelo runner da plataforma.

O conteúdo final comprovado foi:

~~~text
line-1=2
line-2=4
line-3=6
line-4=8
line-5=10
line-6=12
~~~

SHA-256 observado e esperado:
`334788e6836e260267c78a96244ea73a50ff255f504fc00ced11bd885782926f`.
O workspace temporário foi removido após a coleta; nenhum arquivo do projeto
foi alterado.

## Decisão

**`RESUME IMPROVES BUT DOES NOT SOLVE`**.

Nesta tarefa, `--resume` reduziu custo oficial e contexto manual retransmitido,
além de manter continuidade entre processos. Não resolveu o problema de uso da
janela oficial porque `five_hour` não mostrou redução e terminou 0,01 acima do
snapshot de entrada. O resultado não autoriza mudar o caminho de produção:
stateless continua sendo o baseline do Consenso e o `--resume` permanece apenas
no spike.

## Evidência

- [JSON sanitizado completo](./phase2-5-usage-benchmark-20260831.json)
- [runner](../phase2-5-usage-benchmark.mjs)
- [testes offline](../phase2-5-usage-benchmark.test.mjs)
- [experimento anterior de continuidade](./phase2-5-resume-20260831.md)
- [benchmark baseline](./phase2-5-benchmark-20260830.md)
