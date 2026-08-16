# Guia para agentes

Este repositório contém somente o wrapper `claudebr`.

- Use TypeScript estrito, ESM, Node.js 22 e npm.
- Mantenha comandos, caminhos, URLs e código fora da tradução.
- Toda mudança em tradução, perguntas ou permissões precisa de teste.
- Não autorize ferramentas automaticamente: a decisão pertence ao usuário.
- Rode `npm run check` antes de concluir uma mudança.

## Skills de engenharia (agent-skills)

O marketplace `addy-agent-skills` está instalado no Claude e no Codex. Das
skills desse plugin, use somente estas neste projeto:

- `spec-driven-development`
- `planning-and-task-breakdown`
- `incremental-implementation`
- `test-driven-development`
- `source-driven-development`
- `code-review-and-quality`
- `context-engineering`

Não use `doubt-driven-development`: ela abre um ciclo de debate próprio que se
sobrepõe ao consenso Claude ↔ Codex do claudebr.

Esta lista vale apenas para as skills do plugin `agent-skills`. Ela não
restringe as skills internas do Claude Code, as skills de outros plugins nem as
ferramentas MCP do `code-review-graph`, descritas em `CLAUDE.md`.
