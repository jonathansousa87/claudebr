# Plano de implementação: catálogo de modelos por papel

Spec: [`SPEC-role-models.md`](../SPEC-role-models.md)  
Módulo: `role-models`

## Visão geral

Publicar um catálogo de modelos **agrupado por provedor**, de modo que a
interface possa oferecer, no mesmo seletor, os modelos da assinatura Anthropic e
os modelos do gateway OmniRoute sem misturar as origens nem esconder quem será
cobrado. O módulo não executa turnos e não decide provedor: resolve identidade,
valida seleção e mantém o registro local de modelos do perfil implementador.

## Decisões de arquitetura

- Identidade composta `providerId + modelId`: dois provedores podem anunciar o
  mesmo identificador.
- Deduplicação apenas dentro do mesmo provedor; rótulo `local > sdk`.
- `default` é removido do grupo do gateway para tornar o fallback caro
  impossível por construção.
- `source: 'gateway'` fica reservado; `ModelInfo` do SDK não tem campo de origem
  e nenhuma heurística de prefixo é implementada.
- Registro local em `~/.claudebr/profiles/implementer/models.json`, com limite
  de 64 KiB, 32 entradas e recusa de chaves que aparentem segredo.
- Escrita atômica com modo `0600`; symlink e arquivo não regular são recusados.
- Nenhuma dependência npm nova.

## Grafo de dependências

```text
provider-profiles (perfis, status, issue)
          │
          └── role-models (catálogo, seleção, registro local)
                          │
                          └── web-server (rota /api/models, turno)
```

## Lista de tarefas

### Fase 1 — catálogo combinado

- [x] Tarefa 1: tipos de identidade composta e construção do catálogo agrupado.
- [x] Tarefa 2: deduplicação por provedor e remoção de `default` no gateway.

### Fase 2 — registro local

- [x] Tarefa 3: leitura e escrita atômica do registro `models.json`.
- [x] Tarefa 4: validação de entrada do navegador sem caminho e sem segredo.

### Fase 3 — seleção

- [x] Tarefa 5: resolução da identidade composta e recusa de seleção desconhecida.

### Checkpoint — módulo concluído

- [x] Nenhum DTO contém token, endpoint ou conteúdo de `settings.json`.
- [x] Grupo do gateway nunca contém `default`.
- [x] Perfil não pronto permanece visível com a categoria da falha.
- [x] `npm run check` passa.

## Riscos e mitigações

| Risco | Impacto | Mitigação |
|---|---|---|
| Rótulo genérico do SDK sobrescrever a escolha do usuário | Baixo | Precedência `local > sdk` dentro do provedor |
| Aliases do roteador expostos por `default` | Alto | `default` removido do grupo do gateway |
| Chave que aparenta segredo gravada no registro | Alto | Recusa da entrada, não sanitização silenciosa |
| Navegador enviar caminho arbitrário | Alto | Caminho fixo no backend; navegador envia só `id` e `label` |
| Arquivo inválido derrubar o perfil | Médio | Perfil continua utilizável com `invalid-models-file` |

## Fora do escopo

- Execução de turnos e decisão de provedor.
- `source: 'gateway'` (reservado até haver evidência estruturada de origem).
- Validação no Windows.

## Questões abertas

Nenhuma. A discrepância sobre descoberta automática de modelos por prefixo ficou
registrada na spec e não bloqueia o registro local.
