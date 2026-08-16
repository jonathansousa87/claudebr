# Plano de implementação: conversa lógica com sessões técnicas

Spec: [`SPEC-workflow-sessions.md`](../SPEC-workflow-sessions.md)  
Módulo: `workflow-sessions`

## Visão geral

Separar a conversa lógica do ClaudeBR das sessões técnicas do Claude Code (uma
por `CLAUDE_CONFIG_DIR`). Trocar de provedor não abre conversa visível nova: a
conversa contém várias pernas técnicas e o handoff entre elas é um resumo
determinístico prefixado ao próximo prompt.

## Decisões de arquitetura

- Perna indexada por `providerId`; trocar de modelo preserva a sessão técnica,
  trocar de provedor cria ou retoma a perna daquele perfil.
- Cursor é `syncedThroughSeq` (seq monotônico), não índice de array.
- Store durável em `~/.claudebr/workflow-sessions.sqlite` (`node:sqlite`, já em
  produção pelo cache), diretório `0700`, arquivo `0600`, sem LRU. Store em
  memória para testes.
- Marco de aceite em dois estágios: primeiro `session_id` grava só a identidade
  da perna; o cursor e o provedor ativo só avançam com evidência positiva de
  geração (`output_tokens > 0`).
- Handoff prefixado ao prompt real, no mesmo `query()`, sem rodada paga extra;
  orçamento global em caracteres e poda por categoria com fronteira de linha.
- Segredos: leitura em caminhos sensíveis é suprimida; todo texto persistido ou
  transferido passa por redação de formatos; endpoints privados removidos.
- Migração legada idempotente em três níveis, sem inventar `modelId: 'default'`.
- Nenhuma dependência npm nova.

## Grafo de dependências

```text
provider-profiles ──┐
role-models ────────┼──→ workflow-sessions ──→ web-server (turno, handoff)
codex (threads) ────┘
```

## Lista de tarefas

### Fase 1 — contratos e store

- [x] Tarefa 1: tipos de conversa, perna técnica, evento e cursor.
- [x] Tarefa 2: store SQLite com transações e store em memória para testes.
- [x] Tarefa 3: marco de aceite em dois estágios (`acceptedHandoff`).

### Fase 2 — handoff

- [x] Tarefa 4: montagem do bloco de handoff com orçamento e poda por categoria.
- [x] Tarefa 5: redação de segredos e supressão de leituras sensíveis.
- [x] Tarefa 6: clamps com fronteira de linha e cerca de código fechada.

### Fase 3 — retomada e migração

- [x] Tarefa 7: retomada de conversa lógica e restauração de pernas/cursores.
- [x] Tarefa 8: migração de conversas legadas em três níveis, idempotente.
- [x] Tarefa 9: enumeração de conversas sem duplicar sessões já vinculadas.

### Fase 4 — integração no servidor web

- [x] Tarefa 10: turno com troca de provedor e handoff na primeira chamada.
- [x] Tarefa 11: laço de mensagens com identidade da perna e persistência.
- [x] Tarefa 12: encerramento do turno com falha, cursor e eventos de transferência.
- [x] Tarefa 13: confirmação de custo na primeira transferência para o gateway.

### Checkpoint — módulo concluído

- [x] `local_command_output` seguido de `result/success` com zero tokens mantém o
  cursor intacto.
- [x] `sessionId` nunca atravessa `CLAUDE_CONFIG_DIR`.
- [x] Erros persistem para sobreviver à retomada; endpoint removido do texto.
- [x] Nenhuma troca acontece sem confirmação; permissão temporária não é copiada.
- [x] `npm run check` passa.

## Riscos e mitigações

| Risco | Impacto | Mitigação |
|---|---|---|
| Handoff perdido em definitivo (cursor avança sem geração) | Alto | Marco de aceite exige `output_tokens > 0`; duplicação é recuperável, perda não |
| Store confundido com o LRU de traduções | Alto | Banco próprio em `workflow-sessions.sqlite`, sem política de evasão |
| Segredo vazar no handoff para outro provedor | Alto | Supressão de leituras sensíveis + redação por formato em profundidade |
| Sessão órfã a cada tentativa de transferência | Médio | Dois estágios: identidade da perna no primeiro `session_id` |
| Rodada paga extra para o handoff | Médio | Bloco prefixado ao prompt real no mesmo `query()` |
| Custo de até quatro chamadas Claude na perna gateway | Médio | Confirmação explícita na primeira transferência com consenso ativo |

## Fora do escopo

- Orquestrador plano → aprovação → implementação → revisão.
- Cards de prompt e guardrails de custo completos.
- Validação no Windows.

## Questões abertas

Nenhuma. O consenso Claude ↔ Codex fechou as três rodadas de divergência
(max_output_tokens, result/success sem tokens e confirmação de custo) antes da
implementação.
