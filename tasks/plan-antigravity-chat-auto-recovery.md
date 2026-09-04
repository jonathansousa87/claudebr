# Plano: recuperação do Chat Automático do Antigravity

## Objetivo

Corrigir o caminho de produção Chat + Antigravity + `permissionMode=auto` para
que leituras seguras como `ls -lh` não sejam negadas por uma lacuna da
allowlist, e para que uma autorização sem execução comprovada permaneça
parcial e possa ser recuperada na mesma sessão.

## Escopo

- Política de comandos de leitura/execução do Antigravity.
- Correlação de `tool_call_update` com autorização e resultado.
- Recuperação limitada no servidor web.
- Lifecycle ACP: `session/load` somente na restauração e `session/prompt` nos
  turnos seguintes da mesma conexão.
- Regressões unitárias/integradas e validação real mínima, se o runtime
  autenticado estiver disponível.

Fora do escopo: ACP novo, mudança de arquitetura, bypass de permissões,
allowlist genérica ampla e alterações nos demais runtimes.

## Tarefas

### Tarefa 1 — reproduzir o incidente

- [x] `ls -lh <path>` é aceito como leitura segura dentro do workspace.
- [x] Uma autorização seguida de `tool_call_update` falho não é tratada como
  execução.
- [x] A falha mantém implementação em `[~]` e permite uma recuperação limitada.

### Tarefa 2 — corrigir a política e a recuperação

- [x] Adicionar somente as combinações explícitas de flags `ls` observadas e
  seguras.
- [x] Preservar containment, rejeição de traversal/symlink e deny de comandos
  desconhecidos.
- [x] Manter uma única tentativa de recuperação na mesma sessão, sem concluir
  por `end_turn` ou por autorização isolada.
- [x] Não chamar `session/resume` antes de prompts seguintes quando o processo
  ACP e a sessão já estão ativos.
- [x] Classificar `doneCh/checkpoint` também quando o erro chega aninhado em
  `agent_thought_chunk`.
- [x] Invalidar a sessão ACP após falha de checkpoint repetida para que o
  próximo `Continue` abra uma sessão limpa.

### Tarefa 3 — verificar

- [x] Testes focados passam.
- [x] `npm run check` passa.
- [x] E2E real mínimo, quando possível, confirma leitura/implementação
  automática; regressão focada confirma `ls -lh` sem a falsa negação.
- [x] Documentação registra a causa e a limitação restante, se houver.
- [x] E2E real confirma dois turnos na mesma sessão e dois turnos após novo
  processo usando `session/load`, sem erro `doneCh`.

## Critério de saída

Nenhuma permissão aprovada é convertida em execução sem resultado posterior;
`ls -lh` dentro do workspace é allowlisted; falhas de artifact/checkpoint ou
ausência de evidência deixam o trabalho aberto; e não há regressão nos outros
runtimes.
