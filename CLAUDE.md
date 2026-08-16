# Guia do Claude neste projeto

As regras de código e de processo estão em `AGENTS.md`. Leia aquele arquivo
também.

## MCP code-review-graph

O projeto tem um grafo de conhecimento em `.code-review-graph/graph.db`,
construído com `code-review-graph build` e atualizado com
`code-review-graph update`.

Só estas cinco ferramentas estão expostas pelo servidor MCP:

| Ferramenta | Use quando |
| ---------- | ---------- |
| `detect_changes_tool` | Analisar as alterações atuais com pontuação de risco |
| `get_impact_radius_tool` | Descobrir o raio de impacto de uma mudança |
| `get_review_context_tool` | Obter os trechos de código necessários para revisar |
| `get_minimal_context_tool` | Reunir o contexto mínimo sobre um símbolo ou arquivo |
| `query_graph_tool` | Traçar chamadores, chamados, imports e testes relacionados |

Quando usar o grafo:

- antes de revisar um conjunto de alterações;
- antes de estimar o alcance de um refactor;
- para descobrir quais testes cobrem o código alterado.

Quando não usar:

- leitura pontual de um arquivo ou trecho conhecido — use `Read`, `Grep` ou
  `Glob` direto, que é mais simples e mais direto;
- qualquer coisa fora do que as cinco ferramentas acima cobrem.

O grafo não substitui a leitura do código. Ele responde perguntas estruturais;
o conteúdo continua vindo dos arquivos.

Se o grafo estiver desatualizado, rode `code-review-graph update` antes de
confiar no resultado.
