# Claude Code ACP — benchmark de contexto/consumo

Data: 2026-08-30  
Gate Fase 1.5: `GO`; `REDUÇÃO CONFIRMADA` somente para A → B nesta coleta.
Não está comprovado que Pi/Consenso → Claude ACP economiza tokens.

## Resultado resumido

Os cinco perfis concluíram a mesma tarefa determinística com `end_turn`, uma
model turn e zero tool calls. O perfil mínimo autenticado (`B`) reportou uma
redução material de cache em relação ao Claude Code default (`A`), mantendo
`input_tokens`, `output_tokens` e sucesso iguais:

| Comparação | Cache read | Cache write | Cache total |
| --- | ---: | ---: | ---: |
| A default | 16.683 | 21.655 | 38.338 |
| B mínimo autenticado | 3.289 | 2.034 | 5.323 |
| Variação B vs. A | -80,29% | -90,61% | -86,12% |

Essa é uma redução confirmada para esta execução e esta configuração. Não é
uma promessa geral de economia para toda tarefa ou sessão, nem uma evidência
de economia no caminho ACP.

## Tabela comparativa

`NOT EXPOSED` significa que o runtime/adapter não forneceu aquele campo. Bytes
nunca foram convertidos em tokens.

| Perfil | Resultado / stop | Input / output | Cache read / write / total | Duração | Turns / tools | Telemetria independente |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| A — Claude Code normal/default | sucesso / `end_turn` | 2 / 16 | 16.683 / 21.655 / `NOT EXPOSED` | 3.127,54 ms | 1 / 0 | CLI stdout 36.112 B |
| B — `claude -p` mínimo autenticado | sucesso / `end_turn` | 2 / 16 | 3.289 / 2.034 / `NOT EXPOSED` | 2.657,47 ms | 1 / 0 | CLI stdout 7.774 B |
| C — `claude-agent-acp` default | sucesso / `end_turn` | `NOT EXPOSED` / `NOT EXPOSED` | `NOT EXPOSED` / `NOT EXPOSED` / `NOT EXPOSED` | 4.505,25 ms | 1 / 0 | enviado 1.037 B; resposta RPC `NOT EXPOSED`; 8 updates / 52.361 B |
| D — ACP com `systemPrompt` mínimo | sucesso / `end_turn` | `NOT EXPOSED` / `NOT EXPOSED` | `NOT EXPOSED` / `NOT EXPOSED` / `NOT EXPOSED` | 5.173,71 ms | 1 / 0 | enviado 1.213 B; resposta RPC `NOT EXPOSED`; 11 updates / 53.054 B |
| E — adapter atual do Consenso → ACP | sucesso / `end_turn` | 2 / 16 | 29.432 / 0 / 29.450 | 3.729,09 ms | 1 / 0 | enviado 1.526 B; resposta RPC `NOT EXPOSED`; 12 updates / 53.287 B |

### Usage oficial observado

- A reportou `input_tokens: 2`, `output_tokens: 16`,
  `cache_read_input_tokens: 16.683` e `cache_creation_input_tokens: 21.655`.
- B reportou `input_tokens: 2`, `output_tokens: 16`,
  `cache_read_input_tokens: 3.289` e `cache_creation_input_tokens: 2.034`.
  O bloco agregado `modelUsage` também trouxe uma entrada de Haiku além da
  entrada Sonnet; não houve model turn ou tool call adicional no stream. Essa
  anomalia do agregado foi preservada, não reinterpretada.
- C e D emitiram `session/update` com `usage_update`, contendo `used`, `size` e
  `cost`, mas não campos nomeados de input/output/cache. Logo esses campos são
  `NOT EXPOSED`; `used` não foi convertido nem apresentado como input tokens.
- E expôs pelo adapter o usage recebido do runtime:
  `inputTokens: 2`, `outputTokens: 16`, `cachedReadTokens: 29.432`,
  `cachedWriteTokens: 0` e `totalTokens: 29.450`. Esse cache read ficou acima
  de A (`16.683`) e de B (`3.289`); a decomposição está no [diagnóstico da
  Fase 1.5](./phase1-5-context-diagnosis-20260830.md).
- Nenhum perfil forneceu uma medição comparável de usage acumulado por vários
  turns; cada perfil teve uma sessão nova e um único turno.

## System prompt

O prompt de usuário foi idêntico em todos os perfis: 193 bytes, SHA-256
`4eef1b6bb6f95f15909e343ee58a5b070488055e47b8aa400d3f68bdcd5b1a0d`.

No perfil D, o override de 121 bytes foi encaminhado no campo oficial
`session/new.params._meta.claudeCode.options.systemPrompt`. O usuário pediu
`BENCHMARK_TASK_OK`, mas o marcador do system prompt era
`SYSTEM_OVERRIDE_OK`; a resposta foi exatamente `SYSTEM_OVERRIDE_OK`. Portanto
o override foi semanticamente obedecido.

O runtime não expôs o texto do prompt interno: `internalPromptText: NOT EXPOSED`.
O aceite do `_meta.systemPrompt` não prova que instruções internas adicionais
foram removidas.

Entre C e D, `usage_update.used` caiu de 38.186 para 29.376 (-23,07%), mas esse
campo não é um input/output/cache breakdown. Ao mesmo tempo, o override
acrescentou 176 bytes enviados, 693 bytes de updates, três updates e aumentou
a duração em 14,84% (TTFB em 47,62%). A redução de `used` é uma observação do
runtime, não uma redução de tokens confirmada.

## Metodologia

- Mesma sessão de teste com workspace temporário vazio, representado no
  relatório como `<temporary-workspace>`; nenhum arquivo foi criado e nenhum
  comando foi executado pela tarefa.
- Mesmo modelo solicitado: `sonnet`; mesmo esforço: `low`; uma sessão nova e
  uma execução válida por perfil.
- Sonnet foi escolhido apesar da preferência por Haiku porque o gate real
  anterior observou que `session/set_config_option` de `effort` foi rejeitado
  para a combinação de Haiku. Assim, Sonnet foi o único modelo que manteve
  modelo + effort comparáveis em todos os perfis.
- A usou `claude --print` com `stream-json`, modo default e ferramentas no
  default do CLI.
- B usou `--safe-mode`, `--tools ''` e `--no-session-persistence`, mantendo a
  autenticação oficial. Não foi usado `--bare`: a documentação oficial informa
  que esse modo pula OAuth/keychain, o que quebraria a comparação autenticada.
- C e D usaram diretamente
  `npx --yes @agentclientprotocol/claude-agent-acp@0.70.0`.
- E usou `ClaudeCodeAdapter` de produção com o mesmo cliente ACP compartilhado
  e seu `systemPrompt` português atual, de 434 bytes.
- A e B mediram bytes do stdout/stderr do CLI. C, D e E mediram bytes de
  mensagens ACP enviadas e bytes de `session/update`. O cliente ACP existente
  não expõe ao harness os bytes das respostas RPC comuns; esse item permanece
  `NOT EXPOSED`, não zero.
- IDs de sessão foram sanitizados como `<session-1>` até `<session-5>`.

Referências oficiais usadas para interpretar os modos do CLI e o override:
[headless Claude Code](https://code.claude.com/docs/en/headless),
[CLI reference](https://code.claude.com/docs/en/cli-usage) e
[system prompts no Agent SDK](https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts).

## O que a medição permite concluir

`REDUÇÃO CONFIRMADA` somente no contraste A → B: o caminho mínimo autenticado
reduziu materialmente o cache reportado pelo próprio Claude Code nesta tarefa,
sem reduzir o sucesso, o output ou o stop reason.

Para Pi/Consenso → Claude ACP, a conclusão é `INCONCLUSIVO` para economia de
tokens. O perfil E apresentou `cachedReadTokens: 29.432`, acima do default A,
mas C/D não expuseram métricas comparáveis e o benchmark E não contém contexto
completo de uma rodada web do Consenso.

O custo de tokens específico do caminho ACP é `INCONCLUSIVO`: C e D não
expuseram input/output/cache, e E expôs um formato de usage diferente. O ACP
tem overhead observável de ciclo de vida e streaming — cerca de 1–1,5 KB
enviado, 52–53 KB de updates e 3,7–5,2 s nesta coleta — mas esses bytes não são
tokens.

O `systemPrompt` mínimo teve obediência semântica confirmada, porém não teve
redução observável consistente de wire ou latência. Não há prova de que tenha
removido instruções internas.

## Limitações

1. Esta é uma amostra única por perfil; cache e custo podem variar com estado
   do serviço, sessão e aquecimento.
2. A comparação A→B é a única comparação direta com breakdown completo de
   cache. C/D usam `used` de `usage_update`, que não deve ser tratado como
   token input ou output.
3. `modelUsage` do perfil B incluiu uma entrada adicional de Haiku, embora o
   turno observado tenha sido Sonnet. O dado foi preservado e impede uma
   leitura simplista do agregado.
4. O benchmark não testa permissões, filesystem, terminal, multimodalidade ou
   papéis; esses escopos permanecem fora da Fase 1.5.
5. A primeira invocação completa do harness não persistiu o relatório por um
   erro de construção (`claudeCliVersion`); ela foi descartada. O artefato
   abaixo contém a coleta válida final, com uma execução registrada por perfil.

## Recomendação para Pi → Claude

Manter o Pi/Consenso como orquestrador de contexto, sessões, política e
telemetria; usar o Claude ACP oficial como runtime de modelo. A redução do
perfil B não deve ser atribuída ao caminho Pi/Consenso → Claude ACP: E ficou
acima do default A e o ACP não oferece breakdown comparável em todos os
perfis. O `systemPrompt` deve ser configurado explicitamente apenas quando o
contrato semântico for desejado; não deve ser usado como prova de remoção do
harness interno. O diagnóstico separado registra o caminho plausível de
aproximação sem implementar otimização.

## Evidência

- [relatório bruto sanitizado JSON](./phase1-5-benchmark-20260830.json)
- [harness do benchmark](../phase1-5-benchmark.mjs)
- [diagnóstico de contexto/cache](./phase1-5-context-diagnosis-20260830.md)

Não houve alteração na Fase 2, na matriz de papéis, em permissões/filesystem
ou em branches de outros runtimes. **PARA no gate humano antes da Fase 2.**
