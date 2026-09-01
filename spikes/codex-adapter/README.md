# Spike Codex App Server — Fase 0 (baseline)

Status acima é o registro histórico do gate da Fase 0. Este diretório continua
contendo somente descoberta, transporte experimental, benchmarks e evidências;
nenhuma alteração de produção é habilitada por este spike.

## Resultado observado em 2026-08-30

- `codex-cli 0.150.1`, instalado pelo binário local em
  `/home/kadabra/.codex/packages/standalone/releases/0.150.1-x86_64-unknown-linux-musl/bin/codex`.
- O transporte recomendado é o **Codex App Server sobre stdio JSONL**. O
  handshake, `account/read`, `model/list`, `thread/start`, `turn/start`,
  notificações de streaming, `turn/completed` e EOF foram observados no
  binário real.
- `account/read` retornou uma conta presente e não indicou falta de
  autenticação. O método de login e qualquer credencial não foram
  inspecionados.
- O catálogo real anunciou `gpt-5.6-luna`. As duas chamadas de modelo deste
  spike usaram `gpt-5.6-luna`; a chamada App Server usou explicitamente
  `effort: "low"`,
  `approvalPolicy: "never"`, `sandboxPolicy: { type: "readOnly", networkAccess: false }`
  e o prompt curto que pede `OK` sem ferramentas.
- A resposta real foi `OK`; foram observados `item/agentMessage/delta`,
  `item/completed`, `thread/tokenUsage/updated`, `account/rateLimits/updated` e
  `turn/completed`. O encerramento foi EOF com código 0.
- O spike não instalou `@openai/codex-sdk` nem
  `@agentclientprotocol/codex-acp`; portanto SDK e ACP permanecem
  comparações documentais, não provas locais.

Evidências:

- [transport-comparison.md](./reports/transport-comparison.md)
- [capability-matrix.md](./reports/capability-matrix.md)
- [benchmark.md](./reports/benchmark.md)
- [final-phase.md](./reports/final-phase.md)
- [app-server-discovery-20260830.jsonl](./protocol-log/app-server-discovery-20260830.jsonl)
- [app-server-live-luna-20260830.jsonl](./protocol-log/app-server-live-luna-20260830.jsonl)

Os logs são sanitizados antes da escrita: campos de credencial e conta são
redigidos, caminhos locais são normalizados e não há leitura ou cópia de
arquivos de autenticação. O cliente reconhece o evento de usage; a captura
preserva somente os dados necessários ao relatório e nunca deve ser tratada
como armazenamento de credenciais.

## Executar

Compilar e executar os testes offline:

```sh
./node_modules/.bin/tsc -p spikes/codex-adapter/tsconfig.json
node --test --test-concurrency=1 spikes/codex-adapter/.dist/*.test.js
```

Executar a descoberta sem chamada de modelo:

```sh
node spikes/codex-adapter/.dist/run.js --cwd /home/kadabra/Documentos/projetos/back/consenso
```

Executar a única prova E2E curta do App Server:

```sh
node spikes/codex-adapter/.dist/run.js --cwd /home/kadabra/Documentos/projetos/back/consenso --live
```

O flag `--live` é necessário para a chamada App Server e fixa
`gpt-5.6-luna`/`low` no código. `--exec-live` faz uma chamada adicional
independente ao `codex exec`; seu one-shot válido também usou
`gpt-5.6-luna`, mas o `exec` não expõe uma policy `never` no help local, por
isso a prova não usa `--approve-for-me` nem bypass.

O schema local pode ser regenerado, sem instalar dependências:

```sh
codex app-server generate-json-schema --experimental --out spikes/codex-adapter/schema
```

O diretório gerado é descartável e ignorado pelo Git. O contrato oficial
versionado pelo binário deve ser regenerado quando `codex-cli` mudar.

## Política do spike

O cliente mínimo usa `shell: false`, trabalha em `cwd` explícito, envia
`initialized` após `initialize`, correlaciona IDs JSON-RPC e encerra por EOF
antes de escalar para `SIGTERM`/`SIGKILL`. Pedidos de aprovação têm resposta
default de recusa; não existe auto-approve. O cliente fake cobre o contrato
sem consumir cota.

Não iniciar fases de produção a partir deste diretório. A integração definitiva
usa os arquivos de `src/` e o registry do produto; o baseline aqui permanece
reproduzível para comparações futuras, sem instalar ACP/SDK ou alterar o
transporte de produção.

## Baseline preservado para pesquisa futura — 2026-08-31

O baseline aprovado cobre as Fases 1, 1.5, 2, 2.1 e 3 com `codex-cli 0.150.1`,
modelo `gpt-5.6-luna`, reasoning effort `low` e Codex App Server oficial via
stdio JSONL. A autenticação observada é a oficial do Codex (`account/read`), sem
captura de credenciais. As tarefas, fixtures, logs sanitizados, métricas e
limitações estão nos relatórios deste diretório.

Para reproduzir a comparação de harness, use a fixture
`benchmark-fixture/`, o prompt registrado em
`benchmarks/20260830T-final/report-consolidated.json` e os relatórios
`benchmarks/20260830T-final/`. O `codex exec` foi o run bem-sucedido de menor
duração nesta amostra; isso não é uma conclusão geral de eficiência. O App
Server continua sendo a superfície recomendada para produção por sessão,
streaming, observabilidade e controle. Diferenças de tokens/usage entre
superfícies são somente métricas observadas quando semanticamente comparáveis.

A antiga Fase 4 de pesquisa de harness está registrada como:

`DEFERRED — harness research moved to future agentic-platform work`

Pi, Cline e outros harnesses não fazem parte desta integração e não foram
iniciados.

## Fontes oficiais

- [Codex App Server README](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md)
- [Codex App Server MCP interface](https://github.com/openai/codex/blob/main/codex-rs/docs/codex_mcp_interface.md)
- [Codex TypeScript SDK](https://github.com/openai/codex/blob/main/sdk/typescript/README.md)
- [Agent Client Protocol](https://github.com/agentclientprotocol/agent-client-protocol)
- [Codex ACP adapter](https://github.com/agentclientprotocol/codex-acp)
