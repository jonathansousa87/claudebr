# Tarefas: `provider-profiles`

## Tarefa 1: criar a fronteira de ambiente dos perfis

**Descrição:** Criar os tipos, a resolução portável dos diretórios e uma função pura que produza o ambiente completo do processo Claude Code sem mutar `process.env`.

**Critérios de aceitação:**

- [x] `primary` resolve a configuração padrão e `implementer` resolve `~/.claudebr/profiles/implementer` usando `node:os`/`node:path`.
- [x] Credenciais, endpoint e aliases Anthropic herdados são removidos; variáveis operacionais como `PATH`, `HOME` e temporários são preservadas.
- [x] O implementador recebe `CLAUDE_CONFIG_DIR`; o principal não é redirecionado para esse diretório.

**Verificação:**

- [x] Escrever primeiro testes que falham sem a implementação.
- [x] Executar o teste focado de `provider-profiles`.
- [x] Confirmar que o objeto fornecido como ambiente herdado não foi modificado.

**Dependências:** nenhuma.

**Arquivos prováveis:**

- `src/provider-profiles.ts`
- `src/provider-profiles.test.ts`

**Escopo estimado:** pequeno, 2 arquivos.

## Tarefa 2: validar perfis sem revelar configuração

**Descrição:** Validar diretórios distintos, presença do perfil implementador, colisão de credencial da assinatura e chaves de rota proibidas no principal por meio de uma interface de filesystem injetável.

**Critérios de aceitação:**

- [x] Diretórios iguais, credencial de assinatura no gateway e rota externa no principal produzem categorias de erro distintas.
- [x] Nenhum erro, status ou DTO contém token, conteúdo do `settings.json` ou caminho de credencial além do rótulo seguro do perfil.
- [x] Perfil implementador ausente não impede o uso do principal.

**Verificação:**

- [x] Escrever primeiro testes com tokens sentinela e confirmar que eles não aparecem nos resultados serializados.
- [x] Executar o teste focado de `provider-profiles`.
- [x] Executar `npm run build`.

**Dependências:** Tarefa 1.

**Arquivos prováveis:**

- `src/provider-profiles.ts`
- `src/provider-profiles.test.ts`

**Escopo estimado:** pequeno, 2 arquivos.

## Tarefa 3: integrar o perfil principal ao Agent SDK

**Descrição:** Fazer catálogo web, turnos web e terminal construírem suas opções do SDK pela fronteira aprovada, mantendo `user`, `project` e `local` e preservando o comportamento atual de permissões, sessões e tradução.

**Critérios de aceitação:**

- [x] As três chamadas atuais de `query()` recebem o ambiente do perfil principal pela mesma API.
- [x] `settingSources` mantém configurações do usuário isolado e instruções/configurações do projeto.
- [x] Sessão, modelo, permissões, hooks, anexos e system prompt continuam inalterados.

**Verificação:**

- [x] Testes capturam as opções fornecidas ao SDK ou a um seam equivalente, sem iniciar chamada paga.
- [x] Executar os testes focados de perfis e servidor web.
- [x] Executar `npm run check`.

**Dependências:** Tarefas 1 e 2.

**Arquivos prováveis:**

- `src/provider-profiles.ts`
- `src/provider-profiles.test.ts`
- `src/cli.ts`
- `src/web-server.ts`
- `src/web-server.test.ts`

**Escopo estimado:** médio, 5 arquivos.

## Tarefa 4: publicar status e probe seguro do implementador

**Descrição:** Adicionar descoberta assíncrona do perfil implementador e um endpoint local que exponha somente ID, rótulo, prontidão e categoria de falha.

**Critérios de aceitação:**

- [x] `GET /api/providers` publica somente perfis conhecidos e nunca retorna configuração ou segredo.
- [x] `/api/state` responde sem aguardar o probe; timeout ou cancelamento assenta o implementador como indisponível.
- [x] Um implementador inválido não afeta o perfil principal, mas a API permite que módulos futuros bloqueiem sua seleção explícita.

**Verificação:**

- [x] Testar perfil disponível, ausente, inválido, travado e cancelado com um probe falso.
- [x] Procurar tokens sentinela nos resultados serializados e exigir ausência.
- [x] Executar `npm run check`.

**Dependências:** Tarefas 1, 2 e 3.

**Arquivos prováveis:**

- `src/provider-profiles.ts`
- `src/provider-profiles.test.ts`
- `src/web-server.ts`
- `src/web-server.test.ts`

**Escopo estimado:** médio, 4 arquivos.

## Tarefa 5: documentar e validar os perfis no Linux

**Descrição:** Explicar a configuração manual do implementador sem incluir valores reais e registrar a validação runtime dos dois processos isolados.

**Critérios de aceitação:**

- [x] README mostra estrutura e exemplo com placeholders, diagnóstico e recuperação sem alterar variáveis globais.
- [x] Principal reporta o papel de assinatura e implementador inicializa o gateway com o alias `deepseek` disponível no catálogo.
- [x] Falha do implementador não redireciona silenciosamente para o perfil principal nem para outro modelo, comprovado pelos testes de ausência e timeout.

**Verificação:**

- [x] Executar `npm run check`.
- [x] Executar os probes locais exibindo somente status e metadados seguros do catálogo.
- [x] Inspecionar `git diff` para confirmar ausência de segredos e preservar mudanças preexistentes fora do módulo.

**Dependências:** Tarefas 1 a 4.

**Arquivos prováveis:**

- `README.md`
- `SPEC-provider-profiles.md`
- `tasks/todo.md`

**Escopo estimado:** pequeno, 3 arquivos.

## Checkpoint final

- [x] Todos os critérios de sucesso da spec estão atendidos.
- [x] `npm run check` passa.
- [x] O comportamento foi verificado em runtime no Linux.
- [x] Revisão com `code-review-and-quality` não encontra bloqueadores.
- [ ] O usuário aprovou o resultado antes do commit.
