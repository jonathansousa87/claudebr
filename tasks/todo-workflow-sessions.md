# Tarefas: `workflow-sessions`

## Tarefa 1: definir contratos de conversa, perna, evento e cursor

**Descrição:** Tipar a conversa lógica (`ConversationRecord`), as pernas
técnicas (`TechnicalLeg`), os eventos de fluxo (`WorkflowEvent`) e o cursor por
seq monotônico (`syncedThroughSeq`), não por índice de array.

**Critérios de aceitação:**

- [x] Perna indexada por `providerId`; `sessionId` nunca atravessa
      `CLAUDE_CONFIG_DIR`.
- [x] Eventos internos (`visible: false`) existem só para o handoff, associados
      por `tool_use_id`.
- [x] Cursor é seq, não posição de array: o delta continua correto se o
      histórico for migrado, podado ou reconstituído.

**Verificação:**

- [x] Testes comprovam a persistência de pernas separadas e a retomada da perna
      correta.
- [x] Testes comprovam que o cursor nunca é tratado como índice.

**Dependências:** `role-models` (`ProviderId`), `provider-profiles`.

**Arquivos prováveis:**

- `src/workflow-sessions.ts`
- `src/workflow-sessions.test.ts`

**Escopo estimado:** pequeno, 2 arquivos.

## Tarefa 2: implementar o store durável com transações

**Descrição:** Store em `~/.claudebr/workflow-sessions.sqlite` com `node:sqlite`
(igual ao translation-cache), diretório `0700`, arquivo `0600`, symlink e
arquivo não regular recusados, tabelas `workflow_conversations` /
`workflow_legs` / `workflow_events` com índice por `sessionId`, sem política LRU.
Uma transição de transferência grava conversa, perna, cursor e evento numa única
transação. Implementação em memória para testes.

**Critérios de aceitação:**

- [x] Nenhum uso de LRU ou de cache de traduções como fonte de verdade.
- [x] `commitTransfer` move conversa, perna, cursor e evento como uma unidade.
- [x] Banco fechado no `server.on('close')`.

**Verificação:**

- [x] Testes do store em memória e do store SQLite (migração, persistência,
      retomada, restauração após reiniciar).
- [x] `npm run check` passa.

**Dependências:** Tarefa 1.

**Arquivos prováveis:**

- `src/workflow-sessions.ts`
- `src/workflow-sessions.test.ts`

**Escopo estimado:** médio, 2 arquivos.

## Tarefa 3: implementar o marco de aceite em dois estágios

**Descrição:** O cursor só avança com evidência positiva de geração na perna
alvo. `acceptedHandoff` aceita `assistant` sem erro com `output_tokens > 0`,
`assistant` com `max_output_tokens` e `output_tokens > 0`, e `result/success`
com `output_tokens > 0`. Não aceita `system/init`, `api_retry`,
`local_command_output`, `aborted` sem tokens nem as demais categorias de erro.

**Critérios de aceitação:**

- [x] Estágio 1 (primeiro `session_id`): grava só a identidade da perna.
- [x] Estágio 2 (primeiro sinal aceito): avança o cursor, troca provedor/modelo
      ativos e persiste `provider_transfer`.
- [x] Falha antes do estágio 2 persiste `provider_transfer_failed` e conserva a
      perna ativa, o cursor e o destino selecionado.
- [x] `local_command_output` seguido de `result/success` com zero tokens mantém
      o cursor intacto.

**Verificação:**

- [x] Teste específico do cenário `local_command_output` → `result/success` com
      zero tokens.
- [x] Testes de aceite com as categorias da tabela da spec.

**Dependências:** Tarefas 1 e 2.

**Arquivos prováveis:**

- `src/workflow-sessions.ts`
- `src/workflow-sessions.test.ts`

**Escopo estimado:** médio.

## Tarefa 4: montar o bloco de handoff com orçamento

**Descrição:** Prefixar o handoff ao prompt real no mesmo `query()`, na primeira
chamada Claude do turno. Ordem fixa: tarefa original, decisões, plano e status,
mensagens e resultados desde `syncedThroughSeq`, arquivos alterados, anexos
indisponíveis e instrução de reinspeção. Orçamento global em caracteres e limite
por categoria; poda na granularidade de evento com fronteira de linha e cerca de
código fechada.

**Critérios de aceitação:**

- [x] Apenas a primeira chamada Claude do turno recebe o delta; as rodadas
      seguintes retomam a mesma perna sem repetir.
- [x] Raciocínio interno não é transferido; o histórico não é retraduzido; o
      prompt atual não entra no delta.
- [x] Conteúdo omitido é anunciado (`[…trecho anterior omitido por limite de
      tamanho]`).

**Verificação:**

- [x] Testes de tamanho, ordem, delta desde o cursor e não-duplicação de
      mensagens.
- [x] Teste que o envio falha não avança o cursor.

**Dependências:** Tarefas 1 a 3.

**Arquivos prováveis:**

- `src/workflow-sessions.ts`
- `src/workflow-sessions.test.ts`

**Escopo estimado:** médio.

## Tarefa 5: redigir segredos e suprimir leituras sensíveis

**Descrição:** Redigir formatos de segredo em todo texto persistido ou
transferido; remover endpoints privados de mensagens de erro antes de persistir
e renderizar; suprimir (não redigir) resultados de leitura em caminhos sensíveis
(`.env`, credenciais, `settings.json` de perfil).

**Critérios de aceitação:**

- [x] Handoff é tratado como divulgação a terceiro: supressão é a defesa
      estrutural, redação é defesa em profundidade.
- [x] Nenhum token, endpoint ou conteúdo de `settings.json` atravessa a fronteira.
- [x] Minimização de conteúdo persistido é a defesa principal.

**Verificação:**

- [x] Testes com tokens sentinela e caminhos sensíveis exigem ausência no
      resultado serializado.
- [x] `npm run check` passa.

**Dependências:** Tarefa 4.

**Arquivos prováveis:**

- `src/workflow-sessions.ts`
- `src/workflow-sessions.test.ts`

**Escopo estimado:** pequeno.

## Tarefa 6: clamp com fronteira de linha e cerca fechada

**Descrição:** Cortar texto por linha, nunca deixando bloco de código cercado
aberto, e anunciar a omissão. Aplicar `clampText` nas categorias de evento e no
handoff completo.

**Critérios de aceitação:**

- [x] Cortes respeitam fronteira de linha.
- [x] Uma cerca ` ``` ` aberta no trecho mantido é fechada.

**Verificação:**

- [x] Testes de clamp com e sem cerca de código.
- [x] `npm run check` passa.

**Dependências:** Tarefa 4.

**Arquivos prováveis:**

- `src/workflow-sessions.ts`
- `src/workflow-sessions.test.ts`

**Escopo estimado:** pequeno.

## Tarefa 7: retomada e enumeração de conversas

**Descrição:** Ao reabrir, restaurar `conversationId`, perna ativa, provedor e
modelo ativos, todas as pernas conhecidas, a thread Codex mapeada, os cursores,
os eventos de transferência e o histórico formatado. `listSessions()` do SDK não
aceita diretório de configuração: o store enumera as conversas lógicas e o SDK
apenas enriquece as pernas primárias. Sessões já vinculadas não aparecem duas
vezes.

**Critérios de aceitação:**

- [x] Sessões do perfil implementador nunca são expostas a `listSessions()`.
- [x] Retomada restaura exatamente a perna ativa e os cursores.

**Verificação:**

- [x] Testes de retomada e restauração de estado após reiniciar.
- [x] Teste de enumeração sem duplicatas.

**Dependências:** Tarefas 1 a 3.

**Arquivos prováveis:**

- `src/workflow-sessions.ts`
- `src/workflow-sessions.test.ts`

**Escopo estimado:** pequeno.

## Tarefa 8: migrar conversas legadas

**Descrição:** Migrar logicamente, de forma idempotente e sem apagar a origem,
em três níveis: (1) histórico visual e thread Codex do cache antigo; (2)
transcript primário via SDK quando o cache não tiver histórico; (3) conversa
mínima com metadados da sessão quando nem o transcript for legível. A perna
primária recebe o `sessionId` legado; `modelId` permanece ausente até ser
recuperado ou escolhido.

**Critérios de aceitação:**

- [x] `default` não é inventado como `modelId` legado.
- [x] Nenhum arquivo de sessão é copiado entre `~/.claude` e `~/.claudebr`.
- [x] A migração começa o cursor além do histórico importado para não reenviar
      nada à própria sessão.

**Verificação:**

- [x] Testes: sessão antiga vira uma conversa com perna primária única; sem
      histórico, conversa mínima; cursor além do importado.
- [x] `npm run check` passa.

**Dependências:** Tarefas 1 a 3.

**Arquivos prováveis:**

- `src/workflow-sessions.ts`
- `src/workflow-sessions.test.ts`

**Escopo estimado:** médio.

## Tarefa 9: integrar a migração e a enumeração no servidor web

**Descrição:** Migrar a sessão selecionada antes do primeiro turno, publicar a
lista de conversas lógicas e restaurar a conversa ao retomar.

**Critérios de aceitação:**

- [x] `conversationId` é preservado na migração.
- [x] A restauração não passa `sessionId` entre perfis.

**Verificação:**

- [x] Testes de integração de migração, enumeração e retomada.
- [x] `npm run check` passa.

**Dependências:** Tarefas 7 e 8.

**Arquivos prováveis:**

- `src/workflow-sessions.ts`
- `src/workflow-sessions.test.ts`
- `src/web-server.ts`
- `src/web-server.test.ts`

**Escopo estimado:** médio, 4 arquivos.

## Tarefa 10: turno com troca de provedor e handoff

**Descrição:** No turno, selecionar a identidade composta, obter a perna alvo,
montar e prefixar o handoff ao primeiro prompt, e validar o destino antes de
qualquer chamada paga.

**Critérios de aceitação:**

- [x] Primeira troca cria a perna; voltar ao mesmo provedor reutiliza a sessão
      técnica.
- [x] O turno envia identidade composta, nunca só o `modelId`.
- [x] Seleção desconhecida é recusada antes de iniciar chamada paga.

**Verificação:**

- [x] Testes de integração do turno com troca de provedor.
- [x] `npm run check` passa.

**Dependências:** Tarefas 1 a 5, `role-models`, `provider-profiles`.

**Arquivos prováveis:**

- `src/web-server.ts`
- `src/web-server.test.ts`

**Escopo estimado:** médio.

## Tarefa 11: laço de mensagens com identidade da perna

**Descrição:** No laço de mensagens, registrar o primeiro `session_id` como
identidade da perna (estágio 1), avaliar o marco de aceite (estágio 2), persistir
eventos visíveis e internos, e trocar provedor/modelo ativos no aceite.

**Critérios de aceitação:**

- [x] Uma rodada pode produzir várias mensagens `assistant` com o mesmo
      `message.id`; o aceite tolera falsos negativos transitórios.
- [x] Tool results são capturados como eventos internos para o handoff.
- [x] Nenhum `sessionId` cruza `CLAUDE_CONFIG_DIR`.

**Verificação:**

- [x] Testes do laço de mensagens com identidade, aceite e persistência.
- [x] `npm run check` passa.

**Dependências:** Tarefas 1 a 3.

**Arquivos prováveis:**

- `src/web-server.ts`
- `src/web-server.test.ts`

**Escopo estimado:** médio.

## Tarefa 12: encerramento do turno com falha e cursor

**Descrição:** No encerramento, persistir o cursor até o último evento, registrar
`provider_failure` em caso de erro após o aceite, e `provider_transfer_failed`
quando a transferência não é aceita, preservando perna ativa, cursor e destino.

**Critérios de aceitação:**

- [x] Cota ou erro não apaga a conversa nem o erro original.
- [x] Endpoints privados são removidos do texto do erro antes da persistência.
- [x] A interface separa seleção pendente de execução ativa.

**Verificação:**

- [x] Testes de falha de provedor e de `provider_transfer_failed`.
- [x] `npm run check` passa.

**Dependências:** Tarefas 1 a 3.

**Arquivos prováveis:**

- `src/web-server.ts`
- `src/web-server.test.ts`

**Escopo estimado:** médio.

## Tarefa 13: confirmação de custo e estado de execução

**Descrição:** Na primeira transferência para o gateway com consenso ativo,
exigir confirmação exibindo provedor, modelo e número máximo de chamadas
Claude. Recusar preserva perna, cursor e histórico. Trocar provedor, modelo ou
modo de agentes invalida a confirmação.

**Critérios de aceitação:**

- [x] Nenhuma troca de provedor nem geração de custo acontece sem confirmação.
- [x] O OmniRoute só é oferecido quando o perfil implementador está pronto.
- [x] Timeout do implementador não trava a interface.
- [x] A preferência padrão de agentes não muda pelas costas do usuário.

**Verificação:**

- [x] Testes: recusa preserva perna/cursor/histórico; gateway indisponível não é
      oferecido; timeout não trava; confirmação exigida.
- [x] `npm run check` passa.

**Dependências:** Tarefas 10 a 12.

**Arquivos prováveis:**

- `src/web-server.ts`
- `src/web-server.test.ts`
- `web/app.js`
- `web/index.html`
- `src/web-assets.test.ts`

**Escopo estimado:** médio, 5 arquivos.

## Checkpoint final

- [x] Todos os critérios da spec estão atendidos.
- [x] `npm run check` passa.
- [x] O comportamento foi verificado em runtime no Linux.
- [x] Revisão de qualidade não encontra bloqueadores.
- [ ] O usuário aprovou o resultado antes do commit.
