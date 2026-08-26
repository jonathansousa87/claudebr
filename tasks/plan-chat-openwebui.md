# Plano de implementação: chat com paridade Open WebUI

Spec: [`SPEC-chat-openwebui.md`](../docs/SPEC-chat-openwebui.md)

## Visão geral

Portar para a área de exibição do Consenso o pipeline de markdown no cliente,
blocos de código ricos, revelação progressiva, rolagem aderente, indicador de
geração e refinamentos de chrome, mantendo o protocolo aditivo e o fallback de
históricos legados que contêm somente `html`.

## Decisões e limites

- O servidor continuará renderizando `html` e passará também o markdown bruto
  em eventos e histórico; o cliente prefere `text` e mantém `html` como
  fallback.
- `markdown-it` continuará com `html: false`, `breaks: true` e `linkify: true`.
- O bloco de usuário continuará full-width, preservando rótulo, instruções e
  anexos; o balão alinhado à direita fica fora desta entrega.
- O toggle `claudebr:rich-markdown` será habilitado por padrão, mas permitirá
  desligar o caminho novo durante a estabilização.
- A dependência nova será somente `highlight.js`, com registro enxuto de
  linguagens.

## Grafo de dependências

```text
fixtures + tipos de segmento
          └── renderer markdown/highlight
                    └── RichMarkdown + CodeBlock + CSS
                              └── estado/protocolo/cards
                                        └── reveal + scroll + chrome
```

## Lista de tarefas

### Fase 0 — contrato e fixtures

- [x] Criar o corpus de markdown representativo e cobrir os comportamentos
  esperados nos testes.
- [x] Adicionar `text?` aos itens de resposta sem quebrar o fallback legado.

### Fase 1 — markdown rico

- [x] Implementar segmentação de fences, renderer seguro e highlight.js.
- [x] Implementar `CodeBlock`/`RichMarkdown` com copiar e colapsar.
- [x] Portar a tipografia para `.message-prose` e integrar os cards.
- [x] Incluir `text` nos eventos/payloads de mensagens do servidor.

### Checkpoint — markdown rico

- [x] Testes focados de segmentos, renderer, componente, cards e servidor
  passam.
- [x] `npm run build` passa.

### Fase 2 — fluidez

- [x] Implementar `useRevealedText` com rAF, aceleração, replay instantâneo e
  respeito a reduced-motion/aba oculta.
- [x] Atualizar auto-scroll para limiar de 50 px, rAF e double-scroll.
- [x] Exibir `GenerationIndicator` durante geração sem resposta em revelação.
- [x] Aplicar contenção `content-visibility` sem interferir na revelação.

### Fase 3 — efeitos e chrome

- [x] Animar entrada de itens, respeitando reduced-motion.
- [x] Adicionar ações de copiar/baixar e badge nas respostas.
- [x] Refinar collapse de raciocínio/atividade/plano e o botão de novas
  mensagens.

### Fase 4 — sessões longas

- [x] Estabilizar chaves/memoização das linhas e replay instantâneo.
- [x] Adicionar regressão não-bloqueante para listas longas.

### Checkpoint final

- [x] `npm run check` passa.
- [x] Nenhuma mudança sai da área de exibição do chat/protocolo necessário.
- [x] Revisão final do diff concluída; a validação visual interativa fica
  pendente nesta sessão, sem navegador conectado.

## Riscos e mitigação

| Risco | Impacto | Mitigação |
|---|---|---|
| HTML opaco ou HTML cru entrar no cliente | Alto | `text` aditivo, `markdown-it` com `html: false`, fallback legado explícito |
| Fence aninhada quebrar o conteúdo | Alto | segmentador testado com fences internas e fechamento compatível |
| Revelação deixar mensagens presas | Médio | boost por tamanho do buffer, teto prático e fast-forward seguro |
| Reflow/containment causar salto de scroll | Médio | rAF único, double-scroll e exclusão de linhas em revelação |
| Histórico antigo perder renderização | Alto | teste de `html` e toggle de rollback |

## Questões abertas

Nenhuma bloqueante para o escopo autorizado. A proposta da spec para manter o
bloco full-width do usuário será seguida.
