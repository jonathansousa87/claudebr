# Plano de implementação: Fase 3 Claude Code via CLI e loop de ações da plataforma

Data: 2026-08-30  
Plano revisado após o gate `CLI TRANSPORT VIABLE WITH LIMITATIONS` da Fase 2.5.

## Objetivo

Habilitar Claude Code como implementador e revisor usando o caminho oficial
`claude -p` mínimo, sem entregar tools ao subprocesso Claude. O Consenso
continua sendo o agent loop e a autoridade sobre contexto, histórico, leitura,
edição, terminal, testes, permissões e prova de conclusão.

## Mapa do código existente

- `TurnPorts` em `src/turn-orchestrator.ts` já é a fronteira canônica entre
  orquestração e efeitos externos.
- `TurnImplementationPort`, `TurnReviewPort`, `TurnElicitationPort` e
  `TurnProofPort` já representam as etapas do fluxo; eles serão reutilizados.
- `src/claude-cli-transport.ts` já encapsula spawn seguro, `stream-json`,
  `usage`, `stop_reason`, histórico explícito e cancelamento por processo novo.
- `src/acp/permission-normalizer.ts` e `src/acp/permission-policy.ts` já
  fornecem a validação comum de paths, realpath, containment e allowlist de
  comandos. Serão reutilizados pelo executor de ações, sem tratar ACP como
  transporte principal.
- `waitForInteraction` em `src/web-server.ts` já é a ponte de decisão humana e
  timeout/cancelamento da UI.
- `executePlanProof` e a validação de plano existente continuam sendo a prova
  da plataforma; `end_turn` não será usado como conclusão.
- Codex, Kiro e Antigravity permanecem nos seus ports e branches atuais.

Não existe hoje um executor genérico de ações da plataforma. Portanto a única
abstração nova necessária é um contrato provider-neutral de propostas de ação,
reutilizado pelo loop Claude CLI e pelos futuros runtimes que precisarem do
mesmo controle. Não será criado um segundo loop paralelo dentro do adapter.

## Decisões de arquitetura

1. `ClaudeCliTransport` continua sem `--tools`, sem MCP e sem persistência:
   `--tools ''`, `mcp_servers: []` conceitualmente vazio e
   `--no-session-persistence` permanecem obrigatórios.
2. O adapter CLI (`ClaudeCodeCliAdapter`) usa `ClaudeCliTransport`; cada
   model turn nasce em um subprocesso novo. Histórico e contexto são enviados
   explicitamente pelo Consenso, com limite e telemetria de bytes por turno.
3. O modelo retorna uma proposta estruturada usando o `--json-schema` oficial
   do CLI. O schema aceita apenas `action` ou `final`; uma proposta inválida
   nunca executa nada.
4. O contrato genérico inicial é deliberadamente pequeno:
   `read_file`, `write_file`, `run_command` e `final`. O primeiro e o segundo
   usam paths canonicalizados; o terceiro usa `execFile` com `shell: false`,
   executável e argumentos da allowlist, nunca uma string de shell.
5. A política final pertence ao Consenso:
   - leitura dentro do workspace pode ser autorizada pela política automática;
   - comando só é automático se estiver na allowlist existente;
   - escrita exige decisão humana no modo manual;
   - modo revisor nega qualquer escrita;
   - desconhecido, traversal, symlink externo e comando inseguro são negados
     com motivo no transcript;
   - timeout e cancelamento resolvem como deny e não deixam promessa pendente.
6. A validação de path reaproveita `assessPermissionPaths`; conteúdo de escrita
   não é enviado ao card nem aos logs completos. A execução usa diretório
   temporário apenas onde a operação precisar de atomicidade.
7. Para compatibilidade, a seam explícita de `createClaudeCodeAdapter` ACP
   permanece disponível nos testes e como fallback experimental. O default de
   produção para `providerId: claude-code` será o adapter CLI. Nenhuma nova
   funcionalidade será adicionada ao ACP.
8. O revisor será read-only estruturalmente: o subprocesso não tem tools e o
   `PlatformActionPolicy` rejeita `write_file`, mesmo que o modelo proponha a
   ação.

## Dependências e ordem

```text
contrato de ação + segurança
        ↓
executor de ação + InteractionCard
        ↓
schema/structured output do ClaudeCliTransport
        ↓
ClaudeCodeCliAdapter / loop multi-turn
        ↓
TurnPorts + Chat/implementador/revisor
        ↓
E2E real + provas em disco + regressão
```

## Tarefas

### Tarefa 1 — contrato e executor de ações controladas

**Descrição:** Criar tipos provider-neutral, validação de propostas e executor
de leitura/escrita/comando que use as funções de segurança existentes.

**Critérios de aceitação:**

- [x] propostas desconhecidas, paths fora do workspace, `..`, symlink externo e
  comandos fora da allowlist são negados sem efeito;
- [x] leitura, escrita e comando allowlisted produzem resultado bounded;
- [x] modo manual chama o decisor da plataforma; modo revisor nunca escreve;
- [x] resultado e negativa têm motivo seguro para transcript.

**Verificação:** testes unitários com filesystem temporário, hash antes/depois e
comando marcador; nenhum spawn de shell.

**Dependências:** nenhuma.

### Tarefa 2 — saída estruturada e adapter CLI

**Descrição:** Estender o transporte somente para encaminhar schema oficial e
capturar a decisão estruturada, depois construir o adapter stateless que repete
turnos com histórico explícito.

**Critérios de aceitação:**

- [x] argv mantém as três travas do transporte e inclui apenas schema validado;
- [x] `action` chega ao executor e `final` encerra sem executar ação;
- [x] cada ação executada gera novo processo Claude com contexto bounded;
- [x] `stop_reason`, usage, deltas, contagem de ações e bytes são preservados;
- [x] abort encerra o filho e limpa o loop.

**Verificação:** fake do processo CLI para RED/GREEN e um probe real
autenticado com Haiku ou Sonnet/low.

**Dependências:** Tarefa 1.

### Tarefa 3 — integração nos ports sem regressão

**Descrição:** Adicionar o adapter CLI como default de Claude Code no servidor,
reutilizando `TurnPorts`, `waitForInteraction`, `TurnImplementationPort`,
`TurnReviewPort` e `TurnProofPort`; manter ACP somente na seam de referência.

**Critérios de aceitação:**

- [x] Chat Claude Code passa pelo transporte CLI sem tools;
- [x] histórico não cresce por concatenação ilimitada e registra bytes por turno;
- [x] implementador e revisor usam o mesmo loop de ações, com policies distintas;
- [x] Codex, Kiro, Antigravity e Claude primário seguem seus dispatches atuais.

**Verificação:** testes de servidor com fake do adapter/transport e regressão
completa das portas.

**Dependências:** Tarefa 2.

### Tarefa 4 — implementador e revisor reais

**Descrição:** Executar uma tarefa pequena com teste vermelho/verde e um
revisor read-only sobre uma alteração feita por outro runtime.

**Critérios de aceitação:**

- [x] Claude propõe leitura/escrita; somente a plataforma executa;
- [x] aprovação explícita `allow_once` controla a escrita no E2E;
- [x] `plan-proof` e estado em disco determinam conclusão;
- [x] revisor produz veredicto, não escreve, e hash/diff não mudam.

**Verificação:** E2E real autenticado, com artefatos sanitizados e hashes.

**Dependências:** Tarefa 3.

### Tarefa 5 — gate e documentação

**Descrição:** Registrar desenho, telemetria, usage/cache, crescimento de
contexto, limitações e resultado do gate.

**Critérios de aceitação:**

- [x] `npm run check` passa antes e depois;
- [x] fingerprint dos branches existentes permite identificar regressão;
- [x] plano, README e relatório E2E distinguem `end_turn` de prova real;
- [x] Fase 4 não é iniciada.

**Verificação:** revisão de qualidade nos cinco eixos, auditoria de segredos e
check final.

**Dependências:** Tarefa 4.

## Checkpoints

### Checkpoint A — fundação

- [x] Tarefas 1 e 2 concluídas;
- [x] testes focados e build verdes;
- [x] nenhum arquivo de workspace alterado por subprocesso Claude.

### Checkpoint B — integração

- [x] Tarefa 3 concluída;
- [x] Chat e dispatches legados verdes;
- [x] revisão do diff antes do E2E pago.

### Checkpoint final — gate Fase 3

- [x] implementador real;
- [x] revisor real read-only;
- [x] hashes/diffs/provas documentados;
- [x] usage/cache e contexto por turno registrados;
- [x] `npm run check` verde;
- [x] gate `GO`, `GO WITH LIMITATIONS` ou `NO-GO`;
- [x] parada para aprovação humana.

## Riscos e mitigações

| Risco | Impacto | Mitigação |
|---|---|---|
| Modelo retorna JSON inválido | Alto | `--json-schema`, validação fechada e deny sem efeito |
| Modelo tenta escrever por texto | Alto | texto nunca é executado; somente proposta estruturada passa ao executor |
| Contexto cresce a cada ação | Alto | limite por prompt, janela de histórico explícita e telemetria por turno |
| Ação aprovada muda path errado | Alto | realpath/containment/`..`/symlink antes da decisão e antes da execução |
| `execFile` recebe argumento perigoso | Alto | allowlist provider-neutral e `shell: false` |
| CLI altera comportamento com configuração local | Médio | `--safe-mode`, `--tools ''`, sem persistência e system prompt controlado |
| Branch ACP quebra durante a migração | Médio | manter adapter ACP, testes e seam de fallback sem remover artefatos |
| Prova passa sem implementação | Alto | executar `plan-proof` antes/depois e exigir mudança/hash real quando aplicável |

## Fora do escopo

- Fase 4/Pi como harness separado;
- novas funcionalidades ACP;
- MCP, tools próprias do Claude Code ou Agent SDK no caminho principal;
- otimização complexa de compactação;
- alteração de catálogo ou matriz de papéis dos outros runtimes.

## Fontes verificadas

- `claude --help` local do Claude Code `2.1.251`: `--json-schema`,
  `--tools`, `--no-session-persistence`, `--output-format stream-json`,
  `--include-partial-messages`, `--model` e `--effort` são opções anunciadas
  pelo binário oficial testado.
- `src/claude-cli-transport.ts` e o relatório da Fase 2.5 comprovam o uso real
  de `stream-json`, `stop_reason`, usage e cancelamento process-level.
