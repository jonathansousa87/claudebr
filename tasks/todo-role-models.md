# Tarefas: `role-models`

## Tarefa 1: criar o catálogo combinado por provedor

**Descrição:** Definir a identidade composta `providerId + modelId`, os grupos
por provedor e a construção do catálogo a partir das linhas do SDK de cada perfil
e do registro local do implementador.

**Critérios de aceitação:**

- [x] Cada opção preserva `providerId`, `modelId`, `label` e `source`.
- [x] O grupo da assinatura publica as linhas do SDK do perfil principal,
      inclusive `default`.
- [x] O grupo do gateway publica o registro local e as linhas do SDK do
      implementador, exceto `default`.
- [x] Um grupo cujo perfil não está pronto é publicado com `ready: false` e a
      categoria da falha.

**Verificação:**

- [x] Testes comprovam que o mesmo `modelId` em provedores diferentes gera duas
      opções e que a origem de cada linha é preservada.
- [x] Testes comprovam ausência de `default` no grupo do gateway.
- [x] `npm run check` passa.

**Dependências:** `provider-profiles` (perfis, status, `issue`).

**Arquivos prováveis:**

- `src/role-models.ts`
- `src/role-models.test.ts`

**Escopo estimado:** pequeno, 2 arquivos.

## Tarefa 2: deduplicar por provedor com precedência local

**Descrição:** Deduplicar apenas dentro do mesmo `providerId`, por `modelId`,
com precedência `local > sdk`, de modo que o rótulo escolhido pelo usuário vença
o genérico do SDK.

**Critérios de aceitação:**

- [x] Duplicatas dentro do mesmo provedor geram uma única opção.
- [x] O mesmo `modelId` em provedores diferentes não é deduplicado.
- [x] Vários modelos locais são aceitos e ordenados antes das linhas do SDK.

**Verificação:**

- [x] Teste focado de deduplicação e ordenação.
- [x] `npm run check` passa.

**Dependências:** Tarefa 1.

**Arquivos prováveis:**

- `src/role-models.ts`
- `src/role-models.test.ts`

**Escopo estimado:** pequeno.

## Tarefa 3: manter o registro local de modelos

**Descrição:** Ler e escrever `~/.claudebr/profiles/implementer/models.json` com
limites (64 KiB, 32 entradas), escrita atômica com modo `0600` e recusa de
symlink e arquivo não regular. Arquivo ausente mantém o perfil utilizável;
arquivo inválido produz `issue: 'invalid-models-file'`.

**Critérios de aceitação:**

- [x] Nenhuma gravação acontece sem ação explícita do usuário.
- [x] `settings.json` nunca é alterado.
- [x] Arquivo ausente: perfil utilizável com lista vazia; inválido: perfil
      utilizável com diagnóstico.

**Verificação:**

- [x] Testes cobrem arquivo válido, malformado, duplicado, grande demais e com
      rótulo/identificador inválido.
- [x] Testes comprovam que a escrita é atômica e não deixa o registro ilegível.
- [x] `npm run check` passa.

**Dependências:** `provider-profiles` (caminho do diretório do perfil).

**Arquivos prováveis:**

- `src/role-models.ts`
- `src/role-models.test.ts`

**Escopo estimado:** pequeno.

## Tarefa 4: validar a entrada do navegador sem caminho e sem segredo

**Descrição:** Validar listas vindas do navegador: `id` casando
`^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`, `label` com 1 a 80 caracteres, sem ids
duplicados ou vazios. Recusar qualquer chave que aparente segredo e nunca aceitar
caminho.

**Critérios de aceitação:**

- [x] O navegador envia apenas dados de modelo; o caminho é fixo no backend.
- [x] Campo que aparente segredo recusa a entrada, em vez de sanitizar em
      silêncio.
- [x] Mensagens de erro são acionáveis e em português.

**Verificação:**

- [x] Testes com valores sentinela confirmam ausência de segredo no resultado.
- [x] `npm run check` passa.

**Dependências:** Tarefa 3.

**Arquivos prováveis:**

- `src/role-models.ts`
- `src/role-models.test.ts`

**Escopo estimado:** pequeno.

## Tarefa 5: resolver a seleção composta

**Descrição:** Validar `providerId`/`modelId` antes de qualquer chamada paga e
devolver a opção correspondente, com `resolvedModel` quando existir.

**Critérios de aceitação:**

- [x] Seleção desconhecida é recusada antes de iniciar chamada paga.
- [x] O gateway nunca cai silenciosamente em `default`.
- [x] Nenhum DTO contém token, endpoint ou conteúdo de `settings.json`.

**Verificação:**

- [x] Testes de identidade conhecida, provedor desconhecido, modelo desconhecido
      e `modelId` vazio.
- [x] Teste que serializa o catálogo e exige ausência de segredos.
- [x] `npm run check` passa.

**Dependências:** Tarefas 1 a 4.

**Arquivos prováveis:**

- `src/role-models.ts`
- `src/role-models.test.ts`

**Escopo estimado:** pequeno.

## Checkpoint final

- [x] Todos os critérios da spec estão atendidos.
- [x] `npm run check` passa.
- [x] O comportamento foi verificado em runtime no Linux.
- [x] Revisão de qualidade não encontra bloqueadores.
- [ ] O usuário aprovou o resultado antes do commit.
