# Plano de implementação: perfis isolados de provedor

Spec: [`SPEC-provider-profiles.md`](../SPEC-provider-profiles.md)  
Módulo: `provider-profiles`

## Visão geral

Criar uma fronteira única para resolver, validar e aplicar os perfis Claude principal e implementador. O perfil principal continuará usando a assinatura Anthropic; o implementador será descoberto em `~/.claudebr/profiles/implementer` e usará sua própria configuração OmniRoute. Esta entrega não executa ainda o implementador em um fluxo de trabalho: deixa o isolamento provado, o status consultável e todos os pontos atuais do SDK preparados para os módulos seguintes.

## Grafo de dependências

```text
tipos e resolução de caminhos
          │
          ├── construção de ambiente isolado
          │               │
          │               └── integração nos pontos atuais do Agent SDK
          │
          └── validação segura do perfil
                          │
                          └── status/probe no backend web

integração + status ──→ documentação e validação manual Linux
```

## Decisões de arquitetura

- `src/provider-profiles.ts` será a única fonte de verdade para caminhos, sanitização e erros de perfil.
- Nenhuma função altera `process.env`; cada chamada do SDK recebe um novo objeto `env`.
- Os dois ambientes removem rota e credenciais Anthropic herdadas. O principal autentica pela configuração padrão; o implementador recarrega endpoint/token de seu `settings.json` isolado por meio da fonte `user`.
- A seleção vinda do navegador usa IDs fechados (`primary` e `implementer`), nunca caminhos arbitrários.
- A validação verifica presença e chaves proibidas sem retornar valores de configuração.
- O probe do implementador usa inicialização sem prompt e tem timeout/cancelamento; falhar não impede o perfil principal de planejar ou revisar.
- O perfil implementador inválido só bloqueia uma operação que o solicite explicitamente.
- Nenhuma dependência npm nova será adicionada.

## Lista de tarefas

### Fase 1 — barreira de isolamento

- [x] Tarefa 1: criar tipos, caminhos e construção determinística dos ambientes.
- [x] Tarefa 2: validar diretório, colisões e configuração sem expor segredos.

### Checkpoint — isolamento

- [x] Testes focados comprovam que tokens, endpoints e aliases não atravessam perfis.
- [x] Nenhum teste ou implementação escreve fora do repositório ou altera `process.env`.
- [x] Revisar o diff antes de integrar o SDK.

### Fase 2 — integração e observação

- [x] Tarefa 3: aplicar o perfil principal a todos os pontos atuais do Agent SDK.
- [x] Tarefa 4: publicar status seguro e probe cancelável do implementador.

### Checkpoint — integração

- [x] Catálogo, terminal e turnos web usam a mesma fronteira de ambiente.
- [x] `/api/providers` não retorna segredos e não bloqueia `/api/state`.
- [x] `npm run check` passa.

### Fase 3 — entrega Linux

- [x] Tarefa 5: documentar configuração e executar validação manual dos dois perfis.

### Checkpoint — módulo concluído

- [x] Critérios da spec atendidos.
- [x] Runtime confirma rotas independentes sem revelar tokens.
- [x] Revisão de qualidade concluída.
- [ ] Aprovação humana antes do commit.

## Riscos e mitigações

| Risco | Impacto | Mitigação |
|---|---|---|
| `Options.env` substituir o ambiente inteiro e remover `PATH`/`HOME` | Alto | Builder parte de uma cópia do ambiente e remove somente chaves sensíveis enumeradas; teste com processo falso |
| `settingSources: ['user']` ler `~/.claude` por engano | Alto | `CLAUDE_CONFIG_DIR` explícito no implementador e teste de integração capturando o diretório resolvido |
| Configuração do gateway no perfil principal | Alto | Detectar chaves de rota e bloquear o principal com diagnóstico, sem exibir valores |
| Token aparecer em erro ou JSON | Alto | Erros categóricos, DTO allowlist e testes com valores sentinela |
| Probe travar a interface | Médio | Estado assíncrono, timeout, cancelamento e endpoint separado; `/api/state` nunca aguarda o probe |
| Compatibilidade DeepSeek + OmniRoute divergir do protocolo Anthropic | Médio | Probe local sem prompt antes de habilitar o perfil; reportar como indisponível sem fallback silencioso |
| Alterações preexistentes no working tree se misturarem ao módulo | Médio | Limitar arquivos por tarefa e revisar `git diff`/`git status` em cada checkpoint |

## Fora do escopo

- Seleção de modelo por papel.
- Sessão implementadora e mapeamento entre sessões.
- Fluxo plano → aprovação → implementação → revisão.
- Cards de prompt e guardrails de custo.
- Validação no Windows.

## Questões abertas

Nenhuma questão bloqueante. O nome exato do modelo DeepSeek e os aliases do OmniRoute pertencem ao perfil configurado pelo usuário e serão descobertos, não fixados no código.
