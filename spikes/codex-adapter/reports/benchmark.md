# Baseline e benchmark — Fase 0

Este documento registra somente o baseline necessário para decidir o
transporte. O benchmark comparativo de CLI/exec/App Server/SDK/ACP previsto na
Fase 1.5 ainda não foi executado, para evitar chamadas de modelo desnecessárias.

## Fingerprint

| Campo | Valor |
| --- | --- |
| data | `2026-08-30` |
| commit observado | `bdba2e7b3debb1605f1b48cdfaf0905bda3e2415` |
| branch | `fix/orcamento-e-log-duravel` |
| estado do worktree | dirty; 129 entradas antes dos arquivos deste spike |
| Node | `v22.23.2` |
| npm | `12.0.2` |
| Codex | `codex-cli 0.150.1` |
| modelo permitido em teste real | `gpt-5.6-luna` |
| esforço permitido em teste real | `low` |
| prompt E2E | `Responda exatamente OK. Não use ferramentas, não leia arquivos e não altere nada.` |

## Execuções

| Superfície | Tipo | Modelo | Resultado | Métricas observadas |
| --- | --- | --- | --- | --- |
| App Server | descoberta | nenhuma chamada | sucesso | `initialize`, `account/read`, `model/list`, `thread/start`, EOF/código 0 |
| App Server | E2E curto | `gpt-5.6-luna` + `low` | `OK`, `completed` | delta de mensagem, completion, usage/rate-limit notifications, EOF/código 0 |
| `codex exec` | one-shot | `gpt-5.6-luna` | `OK`, código 0 | JSONL, `--model`, `--sandbox read-only`, `--cd`, `--ephemeral`; esforço/policy não expostos |
| `@openai/codex-sdk` | instalação | nenhum | não testado | pacote ausente; nenhuma dependência adicionada |
| `@agentclientprotocol/codex-acp` | instalação | nenhum | não testado | pacote ausente; nenhuma dependência adicionada |

O primeiro intento dentro do sandbox falhou antes do handshake porque o
processo não pôde inicializar o state runtime SQLite em `/home/kadabra/.codex`.
O mesmo spike foi então executado com a permissão necessária para usar o
estado local já configurado, sem ler ou copiar credenciais; a descoberta e o
E2E acima passaram.

## Usage, cache e custo

O App Server enviou `thread/tokenUsage/updated` e
`account/rateLimits/updated`. Isso prova que há telemetria de uso na superfície
observada, mas esta captura não foi transformada em uma tabela de tokens/cache:
os valores não foram repetidos em outro turno para economizar cota e a
execução que gerou o log marcou usage como `NOT EXPOSED`. Não inferir custo,
cache hit ou saldo a partir de tempo de resposta.

Para preservar cota, não foi feito um par equivalente com Sol/Terra. Foram
feitas duas provas reais mínimas, uma App Server e uma `codex exec`, ambas com
Luna; todos os testes offline usam fake process. Se a Fase 1.5 for aprovada,
cada célula deverá fixar
`gpt-5.6-luna`/`low`, prompt, `cwd` e estado do repositório, além de registrar
explicitamente `NOT EXPOSED` quando um transporte não fornecer uma métrica.

## Evidência

- descoberta: [app-server-discovery-20260830.jsonl](../protocol-log/app-server-discovery-20260830.jsonl)
- E2E Luna: [app-server-live-luna-20260830.jsonl](../protocol-log/app-server-live-luna-20260830.jsonl)
- runner: [run.ts](../run.ts)
- cliente: [client.ts](../client.ts)

## Conclusão do baseline

O App Server atende a sessão e streaming necessários com uma única prova real
curta e com o modelo econômico solicitado. O custo comparativo entre
transportes permanece desconhecido; isso é uma limitação declarada, não um
argumento para habilitar SDK, ACP ou produção sem aprovação.
