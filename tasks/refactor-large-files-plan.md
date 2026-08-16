# Plano: decompor os arquivos centrais da interface web

## Objetivo

Reduzir as responsabilidades de `src/web-server.ts` e `web/app.js` sem alterar
rotas, eventos NDJSON, persistência, permissões, tradução ou aparência. A
refatoração cria módulos coesos, sem dependências novas, e mantém os arquivos
centrais como pontos de composição.

## Dependências

```text
contratos e helpers puros do backend
                 │
                 └── servidor HTTP

utilitários de UI ──→ controladores de painel/modelos/interações ──→ app.js
```

## Decisões

- Reexportar do `web-server.ts` os helpers públicos atuais para preservar os
  imports dos testes e consumidores.
- Módulos do navegador recebem DOM e callbacks explicitamente; não acessam
  estado global oculto.
- Extrair por responsabilidade, sem reescrever lógica durante a movimentação.
- Servir apenas uma allowlist fixa de módulos JavaScript.
- Não alterar CSS, HTML, endpoints ou payloads nesta tarefa.

## Fases

1. Extrair contratos e helpers puros do backend.
2. Extrair o laço de consenso e descoberta de catálogo, se isso reduzir o
   servidor sem aumentar acoplamento.
3. Extrair controladores coesos do frontend e atualizar os testes dos assets.
4. Executar a suíte completa, revisão estrutural e inspeção de código morto.

## Riscos

| Risco | Mitigação |
| --- | --- |
| Quebrar imports públicos | Reexports e testes de compilação existentes |
| Quebrar carregamento ESM no navegador | Testar todos os módulos e a allowlist HTTP |
| Introduzir estado duplicado no frontend | Dependências e callbacks explícitos |
| Misturar correções funcionais | Movimentação mecânica; comportamento novo fica fora do escopo |

## Fora do escopo

- Alterar UX, estilos ou textos.
- Mudar contratos HTTP/NDJSON.
- Adicionar framework, bundler ou dependência.
- Criar commit.
