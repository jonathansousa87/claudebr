# Diagnóstico do cache do Adapter Consenso → Claude ACP

Data: 2026-08-30  
Escopo: diagnóstico curto posterior à Fase 1.5; nenhuma otimização estrutural
ou mudança de arquitetura foi feita.

## Conclusão executiva

O `cache_read = 29.432` do perfil E não foi calculado pelo Consenso nem surgiu
de uma segunda cópia do prompt. Ele foi recebido do runtime ACP no usage da
execução do adapter, no formato `cachedReadTokens`. No benchmark E, o adapter
enviou somente:

- o mesmo prompt de usuário de 193 caracteres;
- o `PORTUGUESE_RESPONSE_INSTRUCTIONS` de 434 caracteres como
  `session/new.params._meta.claudeCode.options.systemPrompt`;
- `mcpServers: []`;
- capacidades ACP padrão com filesystem, terminal e auth de terminal
  desabilitados;
- `clientInfo`, `cwd`, seleção `sonnet`/`low` e o envelope JSON-RPC esperado.

Não houve histórico, anexos, skills, `handoffPrefix`, posições de pares,
instruções da plataforma ou ferramentas usadas nessa execução do perfil E.

A evidência mais forte está na comparação com o próprio ACP: C, sem override,
reportou `usage_update.used = 38.186`; D, com um `systemPrompt` mínimo,
reportou `used = 29.376`; E reportou `cachedReadTokens = 29.432`. Os campos C/D
e E não são um breakdown homogêneo de tokens, portanto essa proximidade não é
uma subtração token a token. Ela demonstra, porém, que o valor de E está na
ordem do contexto/harness interno do ACP/Claude Agent SDK, e não na soma de um
contexto grande enviado pela plataforma.

A diferença contra B (`claude -p` mínimo, cache read `3.289`) é principalmente
uma diferença de entrada/runtime: B é o caminho CLI em `safe-mode`, com
ferramentas vazias e sem persistência; E é o caminho ACP oficial, com o
Claude Agent SDK/Claude Code empacotado pelo adapter ACP. O texto renderizado
interno, schemas, instruções internas e decomposição do cache não são expostos
por esse runtime.

## Payloads e contexto observáveis

### Perfil B — `claude -p` mínimo

O processo foi iniciado com a configuração sanitizada abaixo:

```text
claude --safe-mode --tools '' --no-session-persistence --print
  --output-format stream-json --verbose --include-partial-messages
  --model sonnet --effort low --max-turns 1 <same-user-prompt>
```

Esse caminho não tem payload ACP observável pelo cliente. O CLI recebe o
prompt e compõe seu próprio contexto interno. A tarefa não usou ferramenta,
teve uma model turn e terminou com `end_turn`.

### Perfil E — adapter atual

O wire real sanitizado registrou a sequência:

```text
initialize
session/new { cwd: <temporary-workspace>, mcpServers: [], _meta: {
  claudeCode: { options: { systemPrompt: <434-byte prompt> } }
} }
session/set_config_option { configId: model, value: sonnet }
session/set_config_option { configId: effort, value: low }
session/prompt { prompt: [{ type: text, text: <193-byte prompt> }] }
EOF
```

O cliente ACP constrói `initialize` com `protocolVersion: 1`,
`fs.readTextFile: false`, `fs.writeTextFile: false`, `terminal: false`,
`auth.terminal: false` e `clientInfo` público. `session/new` acrescenta apenas
`cwd` e `mcpServers: []`, além do `_meta` quando o adapter recebe um
`systemPrompt`. A fonte é o cliente compartilhado em
`src/acp/acp-client.ts`; o adapter apenas encaminha o `_meta` em
`src/claude-code-adapter.ts`.

No benchmark, E mediu 1.526 bytes enviados, 12 `session/update` e 53.287 bytes
de updates. O conteúdo dos updates internos não foi persistido integralmente.
As respostas RPC comuns permanecem `NOT EXPOSED`.

## Decomposição por fonte

`NOT EXPOSED` é literal: não há evidência suficiente para atribuir a fonte ao
runtime, e bytes não são convertidos em tokens.

| Fonte | A — CLI default | B — CLI mínimo | C — ACP default | D — ACP mínimo | E — adapter Consenso |
| --- | --- | --- | --- | --- | --- |
| System prompt | preset interno CLI; `NOT EXPOSED` | preset reduzido pelo `safe-mode`; texto `NOT EXPOSED` | preset interno ACP/SDK; `NOT EXPOSED` | override de 121 B controlado pelo Consenso + internals `NOT EXPOSED` | override português de 434 B controlado pelo Consenso + internals `NOT EXPOSED` |
| Contexto da plataforma | tarefa controlada; demais defaults `NOT EXPOSED` | mesma tarefa; sem contexto adicional controlado | prompt de 193 B; nenhum contexto de plataforma | prompt de 193 B; nenhum contexto de plataforma | prompt de 193 B; nenhum `handoff`, skill, peer ou instrução de plataforma |
| Histórico | sessão nova; renderização interna `NOT EXPOSED` | `--no-session-persistence`; histórico `NOT EXPOSED` | sessão nova; histórico interno `NOT EXPOSED` | sessão nova; histórico interno `NOT EXPOSED` | sessão nova; nenhum histórico enviado pelo benchmark |
| Schemas/tools | defaults do CLI; schemas `NOT EXPOSED`; 0 calls | `--tools ''`; 0 calls | capabilities falsas e `mcpServers: []`; schemas internos `NOT EXPOSED`; 0 calls | igual a C; 0 calls | igual a C/D; 0 calls; `available_commands_update` não é tool call |
| Metadados | flags CLI; payload interno `NOT EXPOSED` | flags CLI mínimas; payload interno `NOT EXPOSED` | `protocolVersion`, `clientInfo`, `cwd`, `mcpServers` | igual a C + `_meta` mínimo | igual a D + `_meta` de 434 B + model/effort |
| ACP/Agent SDK | não aplicável; internals CLI `NOT EXPOSED` | não aplicável; internals CLI `NOT EXPOSED` | `used=38.186`; breakdown `NOT EXPOSED` | `used=29.376`; breakdown `NOT EXPOSED` | `cachedReadTokens=29.432`; internals restantes `NOT EXPOSED` |

## Classificação de controle

### CONTROLÁVEL PELO CONSENSO

- texto do prompt enviado ao adapter;
- `systemPrompt` encaminhado em `_meta`;
- contexto que a plataforma acrescenta antes do adapter: tarefa composta,
  skills, instruções, handoff, posições de pares, anexos e histórico de
  transferência;
- `mcpServers`, capabilities oferecidas ao runtime e seleção de modelo/effort,
  dentro do contrato aceito pelo ACP.

No benchmark E, todos os itens de contexto de plataforma, exceto o
`systemPrompt` de idioma, estavam ausentes. Logo eles não explicam os 29.432
observados nessa execução. Eles podem aumentar o consumo em uma execução web
real, mas isso ainda não foi medido.

### CONTROLÁVEL POR CONFIGURAÇÃO CLAUDE

- no CLI: `--safe-mode`, `--tools ''` e `--no-session-persistence` reduziram o
  contexto/cache observado em B;
- no ACP: o override oficial de `systemPrompt` é aceito, mas o runtime não
  expõe uma opção comprovada que remova seu harness interno;
- `--bare` não foi usado porque pula OAuth/keychain e não seria uma comparação
  autenticada equivalente.

### INEVITÁVEL/INTERNO

- envelope/preset interno do caminho `claude-agent-acp` + Claude Agent SDK;
- instruções internas e schemas/contexto que o runtime não publica;
- custo de lifecycle/streaming ACP observado no wire;
- qualquer parte do contexto que o runtime constrói depois de receber
  `session/new`/`session/prompt` e que não é retornada em campos públicos.

Essa é a explicação mais provável e mais estreita sustentada pelos dados para a
diferença B → E. Não é uma afirmação de que todo esse contexto seja
matematicamente inevitável em versões futuras.

### NOT EXPOSED

- texto final do system prompt interno;
- schemas efetivamente renderizados no contexto;
- histórico interno e conteúdo completo dos `session/update`;
- breakdown input/output/cache para C/D;
- bytes das respostas RPC comuns;
- separação token a token entre `_meta.systemPrompt`, ACP, SDK e preset do
  Claude Code.

## Caminho plausível, sem implementar otimização

Existe um caminho tecnicamente plausível para aproximar o adapter do perfil B:
reduzir e medir separadamente o contexto controlável do Consenso e usar apenas
as opções oficiais do ACP/Claude que forem comprovadas. Porém, o limite atual é
o harness interno do caminho ACP/SDK, que já aparece em C/D mesmo com prompt
curto e sem ferramentas. Sem uma métrica pública equivalente ao breakdown do
CLI, não é possível prometer que o adapter chegará ao cache de B.

Nenhuma otimização foi implementada nesta investigação. A Fase 2 continua
parada para avaliação humana.

## Evidência e fontes do diagnóstico

- [benchmark bruto sanitizado](./phase1-5-benchmark-20260830.json)
- [análise da Fase 1.5](./phase1-5-benchmark-20260830.md)
- [adapter Claude Code](../../../src/claude-code-adapter.ts)
- [cliente ACP compartilhado](../../../src/acp/acp-client.ts)
- [composição de contexto do servidor](../../../src/web-server.ts)
- [orquestração de prompts](../../../src/turn-orchestrator.ts)

Classificação final: o cache alto de E é **CONTROLÁVEL PELO CONSENSO** apenas
na pequena parte do payload/contexto que o adapter envia e
**INEVITÁVEL/INTERNO** ou **NOT EXPOSED** na parte construída pelo ACP/Agent
SDK. A economia de B não deve ser atribuída ao caminho Pi/Consenso → Claude ACP
sem nova evidência.
