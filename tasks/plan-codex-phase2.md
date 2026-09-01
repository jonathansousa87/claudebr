# Plano de implementação — Codex Adapter, Fase 2

## Escopo aprovado

Implementar somente a ponte de permissões, filesystem, terminal e sandbox do
Codex App Server oficial via stdio JSONL. A política de segurança continua
pertencendo ao Consenso; as opções internas do Codex são apenas um limite
adicional. Não iniciar implementador/revisor, Fase 2.5 ou Fase 3.

## Decisões de arquitetura

1. Reutilizar `NormalizedPermissionRequest`, `assessPermissionPaths`,
   `isAllowlistedCommand` e `TurnPorts.elicitation` existentes.
2. Criar somente um adaptador fino específico do transporte:
   `CodexPermissionBridge`. Ele traduz os requests reais do App Server,
   chama a política comum, entrega uma InteractionCard quando necessária e
   traduz a decisão para o response oficial do método recebido.
3. Responder sempre com o vocabulário atual do protocolo oficial (`accept`,
   `decline`, `cancel`; ou perfil de permissões com subconjunto explícito).
   Decisões persistentes de sessão, amendments de execpolicy e grants de rede
   não serão concedidos implicitamente.
4. Requests sem path verificável, método desconhecido, traversal, symlink
   externo, cwd inválido e timeout resultam em deny.
5. A bridge não executa filesystem, terminal ou rede. O efeito continua sendo
   responsabilidade do App Server/Codex, sob a interseção do sandbox dele com
   a política do Consenso; os testes verificam o efeito observado.

## Fatias e critérios de aceite

### Slice 1 — Descoberta observável

- Executar o App Server real v0.150.1 com Luna/low em fixture isolado,
  `sandbox=read-only`, sem copiar credenciais nem mudar permissões globais.
- Registrar JSONL bruto sanitizado e um relatório dos eventos observados para
  leitura, command execution, file change, paths, approval, sandbox e rede.
- Fixar no relatório quais superfícies não emitiram um evento distinto como
  `NOT EXPOSED`.

### Slice 2 — Contrato e normalização

- Preservar tipo, comando, paths, cwd, tool name, razão/contexto e payload
  original sanitizado.
- Cobrir `item/commandExecution/requestApproval`,
  `item/fileChange/requestApproval`, `item/permissions/requestApproval` e as
  formas legadas observadas no schema.
- Usar `realpath`, containment, parent traversal, symlink e cwd real; manter
  read/write distintos.

### Slice 3 — Bridge e decisões

- Implementar deny-by-default com allow automático somente para leitura segura
  e comandos da allowlist existente.
- Escrita e rede exigem decisão explícita do Consenso; o grant nunca excede
  paths/hosts pedidos e nunca usa `session` por conveniência.
- Timeout, abort/cancelamento e erro do callback viram deny/cancel sem promise
  pendente ou deadlock.
- Registrar toda negativa com operação, recurso, decisão, motivo, origem,
  timestamp e turn quando disponível, sem conteúdo sensível.

### Slice 4 — Integração do transporte

- Entregar contexto do `item/started` ao request de aprovação sem inventar
  evento wire, para que file changes tenham paths verificáveis.
- Substituir o callback Codex permissivo existente pela bridge comum no ponto
  de interação do Consenso.
- Corrigir respostas para o protocolo oficial e manter Chat/cérebro/
  participante e os runtimes Claude/Kiro/Antigravity compatíveis.

### Slice 5 — Provas automatizadas

- Testar unitariamente as decisões e a segurança de paths.
- Testar protocolo com fake JSONL determinístico: allow/deny, efeito de
  escrita, comando, rede, timeout, cancelamento e recovery.
- Não chamar implementador/revisor como workflow; qualquer turno real é um
  probe isolado de permissão/sandbox.

### Slice 6 — E2E e gate

- Executar o App Server real em fixture isolado e registrar IDs, eventos,
  requests, responses, efeitos em disco, hashes e processos.
- Demonstrar os 16 casos exigidos; separar claramente prova real, prova
  determinística e `NOT EXPOSED`.
- Rodar `npm run check`, regressão dos runtimes e validações da Fase 1.
- Atualizar relatório final e parar para aprovação humana.

## Arquivos previstos

- `src/acp/permission-normalizer.ts` e testes relacionados;
- `src/codex-permissions.ts` e teste unitário/protocolo;
- `src/codex-app-server.ts` e testes focados;
- `src/web-server.ts` somente no ponto de integração da bridge;
- scripts/artifacts/report da Fase 2 em `spikes/codex-adapter/`;
- este plano e `tasks/todo-codex-phase2.md`.

## Verificações por checkpoint

- Após cada slice: testes do slice e `npm run check` quando a superfície
  pública mudar.
- Antes do relatório: `npm run check` final, inspeção de diff, confirmação de
  ausência de processos filhos órfãos e revisão de segurança.
