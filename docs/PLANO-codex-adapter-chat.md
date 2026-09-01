# Plano — Spike e Adapter Codex no Consenso

Data: 2026-08-30

## Objetivo

Validar e integrar o Codex ao Consenso em um plano totalmente independente do Claude Code, seguindo o mesmo padrão já usado para Kiro e Antigravity:

1. spike isolado e reproduzível;
2. autenticação oficial;
3. escolha do transporte oficial/mais estável;
4. adapter fino;
5. Chat/cérebro/participante;
6. ponte de permissões, filesystem e terminal;
7. implementador/revisor;
8. E2E real;
9. regressão dos runtimes existentes;
10. benchmark de contexto/consumo.

A hipótese do spike é descobrir qual superfície atual do Codex permite ao Consenso controlar o máximo possível da orquestração sem duplicar desnecessariamente o harness do Codex.

Candidatos a validar na Fase 0:

- Codex App Server oficial;
- `codex exec`;
- Codex SDK oficial;
- `@agentclientprotocol/codex-acp`, apenas se continuar sendo a melhor ponte ACP sobre o Codex CLI.

Não assumir previamente que ACP é superior ao App Server.

---

# Princípios e guard-rails globais

- Não ler, copiar ou reutilizar credenciais do ChatGPT/Codex fora dos mecanismos oficiais.
- Não falsificar headers, client-id, user-agent ou identidade do Codex.
- Não usar proxy, MITM, gateway privado ou endpoint não documentado.
- Autenticação somente pelo fluxo oficial do Codex/ChatGPT ou API, conforme o transporte escolhido.
- O spike começa completamente isolado de produção.
- Nenhuma fase altera branches Claude/Kiro/Antigravity além do dispatch estritamente necessário.
- Toda fase começa e termina com `npm run check`.
- Registrar fingerprint do baseline antes de cada fase.
- Nenhuma fase é concluída sem:
  - diff funcional não vazio nos arquivos-alvo;
  - testes;
  - prova E2E real correspondente.
- Cada fase termina em `PARA para aprovação humana`.
- Nenhum merge automático.
- A plataforma decide se implementação/revisão terminou com base em prova/verificação, nunca apenas por mensagem final do agente.
- Toda negativa de permissão deve aparecer no transcript com motivo.
- Timeout de permissão = deny explícito.
- Modos internos do Codex, como aprovação automática/full access/sandbox modes, nunca substituem a política do Consenso.
- Não depender de usage/cache até confirmar empiricamente o que a interface escolhida expõe.
- Se o transporte oficial oferecer um contrato melhor que ACP, preferir o oficial e registrar a decisão.

---

# Fase 0 — Descoberta oficial, escolha de transporte e baseline

Antes de qualquer integração de produção:

## 0.1 Versões reais

Registrar:

- `codex --version`;
- `codex --help`;
- versão do pacote/binário instalado;
- origem oficial da instalação;
- versão/protocolo do App Server, se disponível;
- versão do Codex SDK, se aplicável;
- versão de `@agentclientprotocol/codex-acp`, se testado;
- versão ACP negociada.

## 0.2 Autenticação

Confirmar o caminho oficial em uso:

- login com ChatGPT/Codex;
- ou API key, se explicitamente escolhido.

Proibido:
- copiar tokens de cache;
- extrair credenciais do cliente;
- injetar OAuth em provider de terceiros;
- spoofar o Codex.

## 0.3 Comparar superfícies de integração

Executar uma prova mínima com cada superfície disponível.

### A. Codex App Server oficial

Confirmar:

- inicialização;
- protocolo;
- criação/continuação de conversa;
- streaming;
- tool events;
- approvals;
- model/reasoning configuration;
- cancelamento;
- encerramento;
- uso/custos se expostos.

### B. `codex exec`

Confirmar:

- one-shot;
- JSON/JSONL estruturado;
- modelo;
- reasoning effort;
- sandbox;
- approval policy;
- cwd;
- cancelamento;
- continuidade/sessão, se suportada.

### C. Codex SDK

Confirmar:

- autenticação;
- thread/session;
- streaming;
- tools/events;
- approval hooks;
- model/reasoning;
- cancel;
- usage.

### D. `@agentclientprotocol/codex-acp`

Somente se disponível e mantido.

Confirmar:

`initialize`
→ `session/new`
→ `session/prompt`
→ `session/update`
→ finalização
→ cancelamento
→ fechamento

E, quando anunciado:

- `session/list`;
- `session/load`;
- `session/resume`;
- `session/close`;
- `session/delete`;
- `additionalDirectories`;
- `session/set_config_option`;
- model selector;
- reasoning/thought level;
- modes;
- permission requests.

## 0.4 Critério de escolha

Pontuar cada opção em:

1. oficialidade/suporte upstream;
2. estabilidade;
3. sessão persistente;
4. streaming;
5. cancelamento;
6. permissions;
7. model/reasoning control;
8. filesystem/terminal;
9. telemetria;
10. overhead;
11. facilidade de teste;
12. compatibilidade com a arquitetura de ports do Consenso.

Preferência:

`interface oficial estável > adapter comunitário`

ACP só vence se entregar benefício concreto sem depender de hacks.

## 0.5 Estrutura inicial

Criar:

- `spikes/codex-adapter/README.md`
- `spikes/codex-adapter/reports/transport-comparison.md`
- `spikes/codex-adapter/reports/capability-matrix.md`
- `spikes/codex-adapter/reports/benchmark.md`
- `spikes/codex-adapter/protocol-log/`

Rodar `npm run check` e registrar baseline.

### Gate Fase 0

Entregar:

- versões;
- autenticação;
- matriz App Server × Exec × SDK × ACP;
- transporte recomendado;
- riscos;
- baseline;
- decisão `GO` ou `NO-GO`.

**PARA para aprovação humana.**

---

# Fase 1 — Transporte real, sessão e Chat

Só começa após Fase 0 aprovada.

A implementação desta fase usa APENAS o transporte escolhido na Fase 0.

## Contrato mínimo

Provar:

conectar/inicializar
→ criar sessão/thread
→ prompt
→ streaming
→ conclusão
→ segundo turno
→ cancelamento
→ fechamento

Se houver persistência oficial:

- list;
- load/resume;
- restart do processo;
- continuação sem criar sessão nova silenciosamente.

## Adapter de produção

Criar adapter novo seguindo a mesma arquitetura dos demais runtimes:

- `src/codex-adapter.ts`;
- `src/codex-adapter.test.ts`;
- cliente/transporte isolado;
- sessão persistente por papel/participante;
- streaming;
- cancelamento;
- shutdown;
- erros normalizados;
- model/reasoning configuráveis.

Não duplicar lógica das portas existentes.

## Chat

E2E obrigatório:

1. prompt real;
2. streaming visível;
3. mensagem final;
4. segunda mensagem na mesma sessão;
5. cancelamento de turno;
6. recovery/restart, se suportado.

## Cérebro

Validar Codex como cérebro:

- recebe contexto preparado pelo Consenso;
- mantém sentinelas literais;
- suporta múltiplas rodadas;
- usa a sessão correta;
- não confunde conclusão textual com prova de implementação.

## Participante

Validar como participante:

- opinião identificada;
- recebe contexto dos participantes anteriores;
- resposta entra no próximo turno;
- sentinelas de consenso funcionam;
- dispatch não cai em runtime errado.

## Gate Fase 1

`GO` somente se:

- transporte é estável;
- Chat funciona;
- sessão/continuidade funciona dentro do contrato disponível;
- cancel funciona;
- cérebro funciona;
- participante funciona;
- runtimes existentes permanecem verdes.

**PARA para aprovação humana.**

---

# Fase 1.5 — Benchmark de harness/contexto

Obrigatória para o Codex.

## Pergunta

Quanto custa o harness do Codex e qual superfície produz o melhor resultado por unidade de consumo?

## Perfis

Executar a mesma tarefa, mesmo modelo, mesmo reasoning, mesmo repo e mesmo prompt:

A. Codex CLI normal  
B. `codex exec` mínimo  
C. Codex App Server  
D. Codex SDK  
E. `codex-acp`, se adotado  
F. futuro Pi → Codex adapter, se aplicável

## Medir

- input tokens;
- cached input;
- output tokens;
- reasoning tokens, quando expostos;
- número de model turns;
- número de tool calls;
- tool-result payload;
- bytes do protocolo;
- tempo;
- diff produzido;
- testes;
- sucesso;
- cota/usage observável.

Se uma métrica não for exposta:

`NOT EXPOSED`

Nunca estimar como fato.

## Métrica principal

Priorizar:

`sucesso da tarefa / consumo`

e não apenas tokens absolutos.

### Gate Fase 1.5

Registrar uma conclusão objetiva:

- perfil mais eficiente;
- perfil mais confiável;
- diferença de overhead;
- limitações de medição.

**PARA para aprovação humana.**

---

# Fase 2 — Ponte de permissões, filesystem, terminal e sandbox

Só começa após Fase 1 aprovada.

## Regra principal

A política final pertence ao Consenso.

Configurações internas do Codex como:

- Ask for approval;
- Approve for me;
- Full Access;
- sandbox modes;
- network access;

não concedem autorização acima da política da plataforma.

## Normalização

Mapear eventos reais para o contrato comum:

```ts
type NormalizedPermissionRequest = {
  kind: string;
  command?: string;
  paths: string[];
  workingDirectory?: string;
  toolName?: string;
  rawPayload: unknown;
};
```

## Paths

Obrigatório:

- `realpath`;
- containment;
- negar `..`;
- negar symlink externo;
- validar cwd;
- separar read/write;
- registrar motivo.

## Ponte humana

request do Codex
→ normalização
→ InteractionCard
→ Allow/Deny
→ resposta ao Codex
→ verificação real

Timeout = deny.

## Auto

Aprovar automaticamente apenas:

- leitura segura dentro do workspace;
- comandos explicitamente allowlisted.

Todo desconhecido/perigoso = deny.

## Rede

Testar separadamente:

- sem rede;
- rede negada;
- rede permitida somente quando política autorizar.

Não herdar silenciosamente Full Access do CLI.

## Provas

1. leitura permitida;
2. escrita permitida e confirmada em disco;
3. escrita negada e hash inalterado;
4. comando allowlisted executado;
5. comando negado não executado;
6. path traversal negado;
7. symlink externo negado;
8. acesso de rede negado quando não autorizado;
9. cancel durante approval não trava a sessão.

### Gate Fase 2

Só `GO` se:

- Consenso controla approvals;
- sandbox não é contornado;
- disco confirma allow/deny;
- transcript registra negativas;
- cancelamento é limpo.

**PARA para aprovação humana.**

---

# Fase 3 — Codex como implementador e revisor

Só começa após Fase 2 aprovada.

## Matriz de papéis

Habilitar:

- implementer;
- reviewer;

pela matriz/registry existente, sem branch visual específico.

## Implementador

Fluxo:

plano aprovado
→ leitura
→ edição
→ comandos/testes
→ verificação
→ `plan-proof.ts`
→ conclusão pela plataforma

Mensagem final do Codex não basta como prova.

### E2E implementador

Tarefa pequena e determinística:

- teste começa vermelho;
- Codex lê;
- solicita/recebe permissões;
- altera arquivo;
- roda teste;
- teste fica verde;
- diff em disco confirma entrega.

## Revisor

Política:

- leitura;
- testes;
- sem escrita;
- sem alteração de configuração;
- sem comandos mutantes não allowlisted.

### E2E revisor

- implementação feita por outro runtime;
- hash inicial registrado;
- Codex revisa;
- executa testes;
- tentativa de escrita é negada;
- hash final idêntico;
- veredicto/sentinelas preservados.

### Gate Fase 3

`GO` somente se:

- implementador entrega prova real;
- revisor permanece read-only;
- `npm run check` verde;
- branches Claude/Kiro/Antigravity permanecem sem regressão.

**PARA para aprovação humana. Nenhum merge automático.**

---

# Fase 4 — Pi como harness principal sobre Codex

Experimental e separada do adapter funcional.

## Objetivo

Descobrir se podemos ter:

Pi/Consenso:
- contexto;
- repo map;
- compactação;
- políticas;
- tools;
- agent loop;

com Codex atuando na camada mais fina possível.

## Caminhos a comparar

1. Pi → Codex App Server;
2. Pi → Codex SDK;
3. Pi → Codex ACP;
4. Pi → `codex exec`, se adequado.

## Perguntas

- qual camada mantém o agent loop?
- quais tools são inevitavelmente injetadas?
- quanto contexto o Codex adiciona?
- quem controla compactação?
- quem controla sandbox?
- quem controla approvals?
- sessão pode ser mantida pelo Pi?
- uso da cota ChatGPT/Codex continua válido pelo caminho escolhido?
- qual perfil apresenta melhor sucesso/consumo?

## Gate final

Resultado:

- `GO`;
- `GO WITH LIMITATIONS`;
- `NO-GO`.

Nenhuma conclusão de economia sem benchmark reproduzível.

**PARA para aprovação humana.**

---

# Testes obrigatórios

Cobrir:

- connect/initialize;
- sessão/thread nova;
- persistência;
- load/resume quando suportado;
- streaming;
- cancel;
- shutdown;
- processo encerrado;
- modelo inválido;
- reasoning inválido;
- permission allow;
- permission deny;
- timeout;
- path traversal;
- symlink;
- terminal allow;
- terminal deny;
- rede;
- sandbox;
- implementador;
- revisor read-only;
- regressão dos outros runtimes.

---

# Arquivos sugeridos

Spike:

- `spikes/codex-adapter/README.md`
- `spikes/codex-adapter/client.ts`
- `spikes/codex-adapter/run.ts`
- `spikes/codex-adapter/tsconfig.json`
- `spikes/codex-adapter/protocol-log/`
- `spikes/codex-adapter/reports/transport-comparison.md`
- `spikes/codex-adapter/reports/capability-matrix.md`
- `spikes/codex-adapter/reports/benchmark.md`
- `spikes/codex-adapter/reports/final-phase.md`

Produção:

- `src/codex-adapter.ts`
- `src/codex-adapter.test.ts`
- normalizador específico do transporte escolhido
- ajustes na matriz/registry/dispatch existentes

Plano:

- `docs/PLANO-codex-adapter-chat.md`

---

# Critério final de aceitação

O adapter Codex só é considerado concluído quando houver prova real de:

- autenticação oficial;
- transporte escolhido e documentado;
- Chat;
- sessão/continuidade;
- cérebro;
- participante;
- cancelamento;
- filesystem;
- permissions;
- sandbox;
- implementador;
- revisor read-only;
- E2E;
- `npm run check` verde;
- ausência de regressão nos demais runtimes;
- benchmark registrado.

A integração Pi/harness continua sendo decisão separada do sucesso funcional do adapter.

---

# Próxima ação

Executar somente a **Fase 0**.

Não iniciar Fase 1 automaticamente.

Ao terminar, apresentar:

1. versão do Codex;
2. autenticação observada;
3. App Server × Exec × SDK × ACP;
4. transporte recomendado;
5. capabilities;
6. baseline `npm run check`;
7. arquivos criados;
8. riscos;
9. decisão `GO` ou `NO-GO`.

Então: **PARA para aprovação humana.**

---

# Status final do plano — integração definitiva do Codex

As Fases 1, 1.5, 2, 2.1 e 3 foram aprovadas. O Codex está integrado ao
Consenso por meio do registry/catálogo de providers, dispatch e ports já
existentes, mantendo o Codex App Server oficial via stdio JSONL como transporte
de produção. O baseline experimental continua em `spikes/codex-adapter/`.

A antiga Fase 4 não será executada no Consenso:

`DEFERRED — harness research moved to future agentic-platform work`

Pi, Cline, ACP, SDK alternativo, executor paralelo e qualquer outra pesquisa de
harness ficam fora desta entrega. A comparação futura deve reutilizar o
baseline preservado e não alterar o adapter de produção.

O E2E final integrado, os estados de registry, o lifecycle de sessões, as
políticas por papel, o shutdown e a regressão estão registrados em
`docs/codex-product-integration-e2e-20260831.json` e nos testes do repositório.

**PARAR para aprovação humana.**
