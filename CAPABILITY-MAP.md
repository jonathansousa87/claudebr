# Mapa de capacidades: execução por papéis no ClaudeBR

O objetivo desta iniciativa é separar planejamento, implementação e revisão para reduzir custo sem misturar a assinatura Anthropic com provedores externos. Os identificadores abaixo são estáveis e serão usados nos documentos e tarefas seguintes.

| Módulo | Responsabilidade | Depende de |
|---|---|---|
| `provider-profiles` | Isolar diretórios de configuração, credenciais, endpoint e ambiente de cada processo Claude Code | — |
| `role-models` | Associar modelos e capacidades aos papéis de planejador, implementador e revisor | `provider-profiles` |
| `workflow-sessions` | Persistir a relação entre a sessão Claude principal, a sessão Claude implementadora e a thread Codex | `provider-profiles`, `role-models` |
| `staged-orchestrator` | Executar plano → aprovação humana → implementação → revisão, sem ciclo autônomo de correções | `role-models`, `workflow-sessions` |
| `prompt-library` | Oferecer cards em português com blocos internos em inglês que complementam, sem substituir, o prompt do usuário | — |
| `cost-guardrails` | Aplicar limites de rodadas, tempo, cancelamento e exibir o papel/modelo ativo | `staged-orchestrator` |

Ordem de construção:

1. `provider-profiles`
2. `role-models`
3. `workflow-sessions`
4. `staged-orchestrator`
5. `prompt-library`
6. `cost-guardrails`

`prompt-library` não possui dependência técnica dos perfis e pode ser desenvolvido em paralelo depois que o contrato de `provider-profiles` estiver validado. A ordem acima prioriza primeiro a barreira de segurança e depois o fluxo de execução.

## Decisões da iniciativa

- Claude principal: assinatura Anthropic, configuração padrão em `~/.claude`, responsável por planejamento e revisão.
- Codex: configuração própria em `~/.codex`, responsável por planejamento e revisão em consenso com o Claude principal.
- Claude implementador: processo separado, com `CLAUDE_CONFIG_DIR` próprio e gateway OmniRoute, destinado a um modelo econômico como DeepSeek Flash V4.
- O implementador pode editar somente depois da aprovação explícita do plano pelo usuário.
- Planejadores e revisores operam em modo somente leitura durante essas etapas.
- Não haverá, nesta iniciativa inicial, um loop autônomo e ilimitado de implementar/revisar/corrigir.
- Os cards exibem título e descrição em português; o payload de instrução é mantido em inglês e anexado ao prompt no servidor.

