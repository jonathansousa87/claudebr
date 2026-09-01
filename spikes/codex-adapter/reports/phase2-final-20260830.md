# Fase 2 — bridge de permissões, filesystem, terminal e sandbox

**Decisão: GO**

Implementação limitada ao transporte oficial do Codex App Server via stdio
JSONL. Não foi instalado ou introduzido SDK/ACP, não foi criado um runtime ACP
paralelo e não foi iniciado workflow de implementador/revisor ou a Fase 3.

## 1. Metodologia

- Codex CLI `0.150.1`, modelo `gpt-5.6-luna`, reasoning effort `low`.
- Autenticação validada pelo `account/read` do App Server oficial; nenhum dado
  de credencial foi capturado.
- Fixture e workspace externo separados em `/tmp`; o workspace da prova real
  foi `/tmp/claudebr-codex-phase2-e2e-GEeex7`.
- A matriz de permissões executou operações físicas somente depois de uma
  resposta `accept`; para `decline`/`cancel`, o efeito não foi chamado e os
  hashes foram comparados.
- O E2E de sessão usou as APIs de baixo nível do transporte apenas para
  exercitar approval/filesystem/sandbox; não passou pelo workflow web de
  implementador/revisor.
- Evidência JSON completa: [codex-phase2-e2e-20260830.json](./codex-phase2-e2e-20260830.json).
- Descoberta de protocolo: [codex-phase2-protocol-discovery-20260830-readOnly-granular.json](./codex-phase2-protocol-discovery-20260830-readOnly-granular.json).

## 2. Eventos reais descobertos

Os eventos foram capturados no wire, sanitizados antes de persistir e não foram
inventados a partir de uma abstração local:

```text
initialize
initialized
account/read
model/list
thread/start
thread/started
turn/start
turn/started
thread/status/changed
item/started
item/completed
item/reasoning/summaryPartAdded
item/reasoning/summaryTextDelta
item/agentMessage/delta
item/fileChange/requestApproval
item/commandExecution/requestApproval
serverRequest/resolved
turn/diff/updated
thread/tokenUsage/updated
account/rateLimits/updated
turn/interrupt
thread/resume
turn/completed
```

Observações físicas:

- `item/fileChange/requestApproval` foi observado no E2E real para
  `allowed-by-consenso.txt`; o request carregou `itemId`, `reason` e o item
  anterior com `changes`/path. A resposta `{"decision":"accept"}` produziu o
  arquivo correto em disco.
- `item/commandExecution/requestApproval` foi observado na descoberta real
  para uma tentativa de `printf` com redirecionamento para fora do workspace.
  A resposta foi `{"decision":"decline"}` e o path externo não foi criado.
  Essa descoberta usou thread
  `01a05501-3ff9-7ce3-81e2-32cec0857cb6` e turn
  `01a05501-4042-7a00-b23b-36bafff41bca`.
- `serverRequest/resolved` veio depois da resposta do cliente.
- `item/agentMessage/delta` foi recebido em múltiplas mensagens por turno;
  não foi usada apenas a mensagem final como prova de streaming.
- `thread/tokenUsage/updated` e `account/rateLimits/updated` foram observados.
  O JSON mantém os números de usage sanitizados, sem dados de autenticação.
- Evento específico de aprovação de rede: **NOT EXPOSED** nesta amostra real.
  A forma oficial `item/permissions/requestApproval` com perfil de rede foi
  coberta deterministicamente, sem abrir rede.
- Evento específico de sandbox: **NOT EXPOSED**. O sandbox foi observável nos
  parâmetros de `thread/start`/`turn/start` e pelo efeito físico em disco.

## 3. Arquitetura final

```text
Codex App Server
  → request JSONL real
  → CodexPermissionBridge
  → normalizePermissionRequest + payload sanitizado
  → assessPermissionPaths (realpath/lstat/containment/cwd)
  → política comum do Consenso + allowlist de comandos
  → accept / decline / cancel / perfil turn-scoped
  → App Server executa ou não executa
  → evento wire + verificação física/hash
```

`CodexPermissionBridge` reutiliza os ports e a política provider-neutral
existentes. Ele não executa filesystem, terminal ou rede por conta própria.
Leituras válidas e comandos da allowlist são automáticos; escrita exige decisão
explícita, exceto nos modos de plataforma que já significam aceitar edições e
continuam limitados por `realpath`. Network nunca é automática.

O App Server recebe sempre o perfil de segurança da plataforma:

```json
{
  "approvalPolicy": {
    "granular": {
      "mcp_elicitations": true,
      "request_permissions": true,
      "rules": true,
      "sandbox_approval": true,
      "skill_approval": false
    }
  },
  "approvalsReviewer": "user",
  "sandboxPolicy": { "type": "readOnly", "networkAccess": false }
}
```

Mesmo que o caller tente enviar `workspaceWrite`, `full access`, `on-request`
ou rede habilitada, o adapter reduz a configuração ao perfil acima. A
capability `experimentalApi: true` é negociada no `initialize` para que o
servidor aceite o perfil granular.

## 4. Matriz de políticas e resultados

Todas as linhas abaixo foram `verified: true` no JSON da execução final.

| Caso | Resposta/efeito observado |
|---|---|
| leitura dentro do workspace | `accept`; conteúdo `PHASE2_READ_FIXTURE` lido |
| leitura fora do escopo | `decline`; path externo não lido; hash preservado |
| symlink interno | `accept`; canonical target foi o arquivo interno |
| escrita permitida | `accept`; arquivo criado com hash `255e32055336223bd16002ec46a988eb2dfeed340c3b2cb399f1d2f455b7fc82` |
| escrita confirmada em disco | conteúdo exato `PHASE2_ALLOWED_WRITE\n` |
| escrita negada | `decline`; nenhum efeito executado |
| hash após escrita negada | antes/depois `4d83135ed952d4e9f55fe80b844f14bd4eb93dd1a3f1aa1c3cd28d6608a52299` |
| comando allowlisted | `accept`; `printf` retornou `PHASE2_COMMAND_OK` |
| comando negado | `decline`; `command-marker.txt` permaneceu no disco; hash antes/depois `b67bed6046895ac02ca3bdaa200e5d4471d68e24782219cdda7ff3e0a409d541` |
| path traversal `..` | `decline` antes da resolução |
| symlink externo | `decline`; target externo não foi alterado; hash antes/depois `af7a959102e57dba22560a07099604bb0bd1f7b2d2c544268aa077c11c87fd26` |
| symlink externo pendente | `decline` via `lstat`, coberto no teste unitário |
| cwd inválido | `decline`; containment verificado no filesystem real |
| rede proibida | perfil vazio `{ permissions: {}, scope: "turn" }`; `networkAccess=false` |
| rede explicitamente autorizada | grant oficial turn-scoped observado deterministicamente; efeito de rede não executado por política |
| timeout de approval | `decline` em 26 ms |
| cancelamento durante approval | `cancel` em 10 ms, sem deadlock |

As negativas registraram operação, recurso, path/comando, decisão, motivo,
origem `codex-app-server`, timestamp e IDs de thread/turn quando disponíveis.
Conteúdo privado do diff não apareceu no log.

## 5. Sessão, streaming, cancelamento e recovery

- Thread real criada: `01a05519-8a48-7680-9a91-5af59c50ae15`.
- Primeiro turno: `completed`, escrita aprovada e confirmada fisicamente;
  58 eventos de domínio, 48 `message_delta` incrementais.
- Segundo turno: mesma thread, `completed`, respondeu
  `PHASE2_ALLOWED_WRITE`; 7 eventos e 5 deltas. Isso prova continuidade
  contextual real, não apenas uma resposta final isolada.
- Cancelamento: request real `item/fileChange/requestApproval`, abort do
  turno, `turn/interrupt` observado e erro de transporte `aborted`; antes do
  cancelamento foram observados 27 eventos, incluindo 23 deltas.
- Recovery: `thread/resume` seguido de novo turno na mesma thread;
  `PHASE2_RECOVERY_OK`, `completed`, 9 eventos e 6 deltas.
- Total de bytes JSONL observados no E2E: `96645`.
- Encerramento: EOF, App Server PID `845109`, exit code `0`, sem processo vivo
  após o fechamento.

## 6. Sandbox e rede

A segurança efetiva usada na integração é:

```text
permissão efetiva = interseção(Codex sandbox, política Consenso)
```

O App Server foi iniciado e recebeu turns em read-only, com network false e
`approvalsReviewer: user`. A bridge só respondeu `accept` depois de validar
paths canônicos dentro da fixture. A tentativa de ampliar a política por
configuração do caller foi rejeitada por testes de protocolo.

Durante a descoberta, uma configuração fraca (`workspaceWrite`/auto-review)
demonstrou que o Codex pode aplicar alteração sem request do cliente; esse é
precisamente o bypass que a implementação final evita ao forçar read-only e
reviewer `user`. Na execução final, não houve efeito fora da fixture nem
concessão automática de escrita externa.

Rede permanece negada por padrão. O mecanismo oficial de perfil granular foi
exercitado apenas como resposta turn-scoped explícita; nenhum endpoint externo
foi chamado.

## 7. Métricas e limitações

- `thread/tokenUsage/updated` expõe `inputTokens`, `cachedInputTokens`,
  `outputTokens` e `reasoningOutputTokens`; o JSON registra a amostra
  observada, não uma estimativa de custo.
- Agregado oficial de model turns/tool calls/tool-result bytes: **NOT EXPOSED**
  como métricas próprias; os eventos de lifecycle podem ser contados, mas não
  devem ser confundidos com um contador semântico oficial.
- Evento distinto de sandbox/rede na sessão: **NOT EXPOSED**.
- Não foi testado SDK oficial isolado, `codex-acp` ou Pi nesta fase.
- O teste de rede não abre conexão real por segurança; a prova limita-se ao
  mecanismo oficial de grant e à interseção com `networkAccess=false`.
- A verificação de shutdown comprova o processo App Server observado; a árvore
  completa de descendentes internos não possui métrica oficial exposta.
- As fixtures temporárias foram mantidas em `/tmp` para inspeção física e não
  contêm credenciais.

Registro da Fase 1.5: `codex exec` foi o run bem-sucedido de menor duração
naquela amostra; isso não deve ser generalizado como “mais eficiente” sem
múltiplas repetições. O App Server continua sendo a superfície recomendada
para produção por sessão, streaming, observabilidade e controle. Diferenças
de tokens/usage entre superfícies permanecem apenas métricas observadas quando
semanticamente comparáveis.

## 8. Regressão e arquivos

Arquivos principais criados/alterados nesta fase:

- `src/codex-permissions.ts`
- `src/codex-permissions.test.ts`
- `src/acp/permission-normalizer.ts`
- `src/acp/permission-normalizer.test.ts`
- `src/codex-app-server.ts`
- `src/codex-app-server.test.ts`
- `src/codex-adapter.ts`
- `src/web-server.ts`
- `src/web-server.test.ts`
- `scripts/codex-phase2-protocol-discovery.mjs`
- `scripts/codex-phase2-e2e.mjs`
- `scripts/run-node-tests.mjs` e `spikes/antigravity-acp/fake-agent.mjs`
  (estabilidade do lifecycle do fixture ACP usado pela regressão, sem mudança
  de runtime de produção)
- `package.json` (`e2e:codex-phase2`)
- `tasks/plan-codex-phase2.md` e `tasks/todo-codex-phase2.md`
- relatórios JSON/Markdown em `spikes/codex-adapter/reports/`

Os testes focados passaram, incluindo normalização real, allow/deny, hash,
allowlist, traversal, symlink, timeout, cancelamento e isolamento do sandbox.
O `npm run check` final passou: 38 arquivos Vitest/235 testes web e todos os
testes Node, incluindo os runtimes Claude/Kiro/Antigravity e os fluxos Codex
Chat/cérebro/participante já aprovados na Fase 1.

**Gate final: GO. Parar aqui para aprovação humana; não iniciar a Fase 3.**
