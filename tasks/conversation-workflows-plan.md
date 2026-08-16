# Plano: catálogo, consenso e fluxos preparados

## Objetivo

Corrigir a separação dos dois perfis Claude Code, ampliar o limite do debate e
tornar a conversa legível durante streaming. Disponibilizar instruções prontas
que combinem os recursos já instalados sem executar ou enviar nada ao clique.

## Capacidades e ordem

| Capacidade | Responsabilidade | Depende de |
|---|---|---|
| `provider-catalog` | Separar catálogo Anthropic do registro OmniRoute | — |
| `consensus-depth` | Permitir até seis rodadas, encerrando antes ao concordar | — |
| `reading-position` | Respeitar a posição de leitura durante streaming | — |
| `prepared-actions` | Exibir cards que acrescentam prompts técnicos em inglês | `reading-position` |
| `automatic-handoff` | Executar o plano acordado no implementador OmniRoute | `consensus-depth`, `provider-catalog` |

Ordem: catálogo e consenso → posição de leitura → ações preparadas →
handoff automático → validação.

## Decisões

- O perfil principal publica os modelos devolvidos pela assinatura Anthropic.
- O perfil implementador publica somente `models.json`; o SDK é usado apenas
  para verificar se o perfil consegue iniciar.
- Seis rodadas são um teto. Um consenso explícito encerra o debate imediatamente.
- O chat acompanha novas mensagens somente quando o leitor está próximo do fim.
  Quando ele sobe, um botão informa que há conteúdo novo e permite retornar.
- As ações preparadas têm título e descrição em português e corpo em inglês.
  Os cards ficam visíveis por padrão; o clique apenas insere texto no campo,
  preservando o que já foi digitado.
- Um acordo transfere automaticamente o contexto limitado ao primeiro modelo
  OmniRoute disponível e inicia um turno persistente com consenso desligado.
- Sem implementador disponível, o fluxo para; a assinatura não é fallback.
- LoopX fica fora desta entrega: ele governa trabalhos duráveis entre várias
  execuções, enquanto estes atalhos organizam um turno ou uma sessão atual.

## Verificação

- Testes unitários do catálogo e do limite do consenso.
- Testes de contrato dos módulos e controles do navegador.
- Servidor web servindo apenas módulos presentes na allowlist.
- `npm run check` e `git diff --check`.

## Limites

- Nenhuma credencial ou configuração do OmniRoute é exposta ao navegador.
- Nenhum card envia o prompt automaticamente. A única execução automática é o
  handoff posterior a um consenso explícito.
- Nenhuma ferramenta ou permissão é autorizada automaticamente.
- Nenhuma integração com LoopX nesta etapa.
