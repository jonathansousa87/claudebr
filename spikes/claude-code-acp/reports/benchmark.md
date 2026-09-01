# Claude Code ACP — benchmark

## Fase 0 — 2026-08-30

**Status: `NOT TESTED`.**

Esta fase executou apenas `initialize` e `session/new`. Não houve chamada de
modelo, portanto não há input/output tokens, cache, custo, número de turns,
tool calls ou comparação de contexto para registrar.

As métricas observáveis do handshake estão em
[`phase0-real-20260830.json`](./phase0-real-20260830.json): duração de
`initialize`, duração de `session/new`, encerramento por EOF e código de saída.

O benchmark das fases seguintes deve repetir a mesma tarefa, usando somente
`haiku` ou `sonnet` e esforço `low` ou `medium` para controlar a cota. Se o
runtime não expuser tokens/cache, registrar `NOT EXPOSED` e usar somente
métricas observáveis; não estimar tokens por caracteres.

## Fase 1.5 — 2026-08-30

**Status: `GO`; `REDUÇÃO CONFIRMADA` somente no contraste A → B.** A coleta
não comprovou economia de tokens no caminho Pi/Consenso → Claude ACP.

Os perfis A–E executaram uma tarefa textual determinística no mesmo workspace
temporário, com `sonnet`, esforço `low` e prompt idêntico. Todos tiveram sucesso,
uma model turn, zero tool calls e `stopReason: end_turn`.

O perfil B (`claude -p` mínimo autenticado, com `--safe-mode`, ferramentas
desabilitadas e sem persistência) reduziu o cache reportado em relação ao perfil
A default: cache read de 16.683 para 3.289 (-80,29%) e cache write de 21.655
para 2.034 (-90,61%), mantendo input 2, output 16 e sucesso. Essa é uma
observação confirmada para esta tarefa, não uma promessa geral de economia nem
uma evidência de economia no caminho ACP.

C e D, no ACP direto, emitiram `usage_update` com `used`, `size` e `cost`, mas
`inputTokens`, `outputTokens`, cache e total ficaram `NOT EXPOSED`. E, pelo
adapter de produção, expôs `inputTokens: 2`, `outputTokens: 16`,
`cachedReadTokens: 29.432`, `cachedWriteTokens: 0` e `totalTokens: 29.450`.
Portanto o custo de tokens do ACP não é comparável de ponta a ponta.
Além disso, o cache read de E ficou acima do default A (`16.683`) e do mínimo B
(`3.289`). A decomposição do valor e a separação entre contexto controlável e
harness interno estão no [diagnóstico](./phase1-5-context-diagnosis-20260830.md).

O override mínimo de `systemPrompt` foi obedecido semanticamente pelo perfil D
(`SYSTEM_OVERRIDE_OK`), mas o texto de instruções internas permaneceu
`NOT EXPOSED`; não se conclui que tenha sido removido. `usage_update.used` foi
menor com o override, enquanto bytes, quantidade de updates e latência foram
maiores, então a redução de tokens permanece `INCONCLUSIVO`.

| Perfil | Duração | Wire/stream observado | Usage de tokens |
| --- | ---: | --- | --- |
| A default | 3.127,54 ms | CLI stdout 36.112 B | input 2; output 16; cache 16.683/21.655 |
| B mínimo | 2.657,47 ms | CLI stdout 7.774 B | input 2; output 16; cache 3.289/2.034 |
| C ACP default | 4.505,25 ms | 1.037 B enviados; 8 updates / 52.361 B | input/output/cache `NOT EXPOSED`; `used=38.186` |
| D ACP override | 5.173,71 ms | 1.213 B enviados; 11 updates / 53.054 B | input/output/cache `NOT EXPOSED`; `used=29.376` |
| E adapter Consenso | 3.729,09 ms | 1.526 B enviados; 12 updates / 53.287 B | input 2; output 16; cache 29.432/0; total 29.450 |

Os bytes das respostas RPC comuns não são expostos pelo cliente ACP atual e
foram registrados como `NOT EXPOSED`; bytes não foram convertidos em tokens.
IDs de sessão e prompts foram sanitizados. A evidência detalhada está em
[`phase1-5-benchmark-20260830.json`](./phase1-5-benchmark-20260830.json), com
metodologia e limitações em
[`phase1-5-benchmark-20260830.md`](./phase1-5-benchmark-20260830.md).

O benchmark não iniciou a Fase 2, não alterou permissões/filesystem nem a
matriz de papéis. **PARA no gate humano.**
