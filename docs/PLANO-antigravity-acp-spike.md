# PLANO — Spike: Integração oficial do Google Antigravity via ACP

> Status final: fases de autenticação, primeiro turno, configuração/modelo,
> permissões, filesystem interno, cancelamento, multimodalidade, persistência,
> anexos e benchmark executadas. O transporte continua isolado no spike; o gate
> é **`GO WITH LIMITATIONS`** para um adapter futuro de chat, com terminal e
> escrita ainda deny-only, `fs/write_text_file`/`terminal/create` não observados
> e usage/tokens/cache não expostos.
> Isolamento: `spikes/antigravity-acp/` — proibido tocar `src/`, `web/`, registro de providers, UI, Chat ou Consenso antes do gate final.
> Regra central herdada do spike Kiro: **runtime-first** — nada de método, evento ou fluxo é assumido sem prova empírica contra o binário real. Implementar ACP não significa implementar a spec inteira (o Kiro provou: `rawInput` serializado como string, streaming com nomenclatura própria, modelo via flag de spawn).

---

## Atualização de execução final — 2026-08-30

O build oficial `agy_acp_server_20260818_01_RC01` foi testado autenticado com
`oauth-personal` em workspaces temporários. Foram confirmados:

- `session/set_config_option` para `model` e `mode`, inclusive rejeição literal
  de modelo inválido;
- pedidos reais de permissão para edição e terminal, sem auto-aprovação;
- edição interna em `auto_edit`, leitura interna por `view_file` e verificação
  dos arquivos em disco;
- `session/cancel`, `stopReason: "cancelled"` e follow-up bem-sucedido na mesma
  sessão;
- imagem PNG sintética nas ordens `image,text` e `text,image`;
- benchmark real de cinco turnos em sessão nova, persistente e handoff compacto.

O relatório consolidado está em
`spikes/antigravity-acp/README.md`, com a matriz em
`spikes/antigravity-acp/reports/capability-matrix.md`, as métricas em
`spikes/antigravity-acp/reports/benchmark.md` e a fase final em
`spikes/antigravity-acp/reports/final-phase.md`.

Na execução final, um processo criou e semeou a sessão; processos novos
confirmaram `session/list`, `session/load` e `session/resume`, com
`LOAD_OK`/`RESUME_OK` e `stopReason: "end_turn"`. O runtime aceitou
`resource_link`, texto embedded, blob binário e `audio/wav` sintético. Com
capabilities completas, emitiu `fs/read_text_file`; escrita e terminal foram
tratados por `session/request_permission` e negados pelo spike. Nenhum arquivo
de escrita nem marcador de terminal foi criado.

O experimento do harness usou a mesma tarefa nos perfis default, mínimo e
`mode=auto_edit`: default e mínimo diferiram em 3 B; o modo explícito adicionou
1.828 B. Nenhum perfil expôs usage, tokens, cache ou contexto interno.

O gate final é `GO WITH LIMITATIONS` para um adapter ACP fino de chat. Isso não
autoriza alterar produção: permanecem fora da prova aprovação efetiva de
escrita/terminal, `fs/write_text_file`, `terminal/create`,
`session/notification` real, `yolo`, effort/thinking e telemetria de tokens.

---

## 0. Pré-condições e fonte oficial (Fase 0)

Antes de qualquer código:

1. Consultar o **ACP Registry** atual e confirmar a entrada oficial do Google Antigravity.
2. Registrar na Fase 0 do relatório: nome, versão, publisher/author, URL/distribuição oficial, comando/binário exato, plataforma (Linux x86_64) e versão/build real do `agy_acp_server.par`.
3. **Proibido** usar `agy-acp`, forks ou adapters comunitários como backend. Projetos comunitários servem apenas como referência de comportamento/bugs — toda referência citada é `INFERRED` até ser reproduzida.
4. Verificar se o CLI/agent já está instalado. A execução inicial não testa login/OAuth; o gate posterior pode chamar **somente** o `authenticate` ACP oficial com um `methodId` anunciado, sem ler/copiar tokens nem alterar credenciais manualmente.
5. Se o binário oficial não estiver disponível nem instalável por canal oficial: **parar** e relatar NO-GO por indisponibilidade, sem alternativas comunitárias.

PROVA da Fase 0: relatório com nome/versão/publisher/URL/comando reais + saída literal de `--version`/`--help` colada no README. Sem essa prova, as fases seguintes não começam.

---

## 1. Estrutura do spike

```text
spikes/antigravity-acp/
├── README.md          # relatório final com evidências classificadas
├── client.ts          # cliente ACP (JSON-RPC newline-delimited over stdio)
├── run.ts             # execução manual determinística das cenas de teste
├── fake-agent.mjs     # agente fake para testes offline
├── client.test.ts     # testes offline (node:test)
├── protocol-log/      # sequências cronológicas capturadas (sanitizadas)
├── fixtures/          # workspace temporário, imagens e anexos de teste
├── reports/           # tabelas de capabilities, benchmark, matrizes
└── tsconfig.json      # TS estrito, ESM, Node 22 — sem dependências npm novas
```

Regras de implementação (iguais ao Kiro):
- TypeScript estrito, ESM, Node 22, `node:test`; **zero dependências npm novas**.
- Spawn com `shell: false`; stdin/stdout/stderr separados; stdout = somente mensagens ACP; stderr capturado com limite de tamanho.
- Parser JSON-RPC que despacha as **3 formas**: response (tem `id`), notification (tem `method`, sem `id`) e **request do servidor** (tem `method` E `id`, exige resposta — tratá-lo como notification é o deadlock nº 1, já visto com `session/request_permission`).
- Correlação de requests por `id`; timeout **por request** (configurável) além de teto global do script (60–120s).
- Captura de `error`, `exit`, `close`, código de saída e sinal, separando resultado do protocolo de resultado do processo (`close`, não `exit`, para exit code).
- Limite para stderr e mensagens inválidas; JSON inválido é logado e descartado, nunca crasha o cliente.

---

## 2. Matriz real de capacidades (Fase 1 — obrigatória antes de qualquer política)

Preencher cada célula com request enviado, response/erro JSON-RPC literal e comportamento observado:

| Capacidade | Resultado (supported / rejected / ignored / NOT TESTED) |
|---|---|
| `initialize` | `CONFIRMED` |
| `initialized` (notificação) | `OBSERVED`: a sessão autenticada funcionou sem ela; necessidade geral continua indeterminada |
| `authenticate` | `CONFIRMED`: `oauth-personal` |
| `session/new` | `CONFIRMED` após auth |
| `session/prompt` | `CONFIRMED` |
| `session/cancel` | `CONFIRMED` |
| `session/load` | `CONFIRMED` após restart |
| `session/list` | `CONFIRMED` após restart |
| `session/resume` | `CONFIRMED` após restart |
| `session/set_mode` | `NOT TESTED` como método separado |
| `session/set_config_option` | `CONFIRMED` para `model` e `mode` |
| `session/update` | `CONFIRMED` |
| `session/notification` | `NOT TESTED` no servidor real |
| `fs/read_text_file` | `CONFIRMED` como request do agente; negado de forma controlada |
| `fs/write_text_file` | `NOT OBSERVED`; escrita usou `session/request_permission` |
| `terminal/create` | `NOT OBSERVED`; terminal usou `session/request_permission` |
| permission requests | `CONFIRMED`; escrita e terminal negados explicitamente |
| imagens | `CONFIRMED` para PNG nas duas ordens |
| text/resource attachments | `CONFIRMED` para URI, texto embedded e blob binário |
| áudio | `CONFIRMED` para WAV sintético |
| model selection | `CONFIRMED` via `session/set_config_option` |

Proibições de suposição (herdadas do Kiro):
- **Não** copiar o fluxo do Kiro cegamente (o Kiro não usa `initialized`, não usa `session/close`, e o modelo é flag de spawn `--model`).
- **Não** assumir `prompt` vs `content` no `session/prompt`: testar o formato ACP padrão primeiro, depois o que o agente documentar; em caso de erro JSON-RPC, registrar código/mensagem literal (distingue incompatibilidade de schema de outra versão de protocolo).
- **Não** assumir nomenclatura de streaming (`session/update` vs `session/notification` vs nomes proprietários).
- Diagnóstico obrigatório: gravação do tráfego wire em JSONL (se o agente expuser variável equivalente a `KIRO_ACP_RECORD_PATH`; registrar qual é) + logs do agente. A última mensagem antes de qualquer morte do processo deve ficar registrada.

---

## 3. Lifecycle real (Fase 2)

Descobrir empiricamente e documentar o fluxo real:

```text
process start → initialize? → authenticate? → session/new → session/prompt
→ streaming → tool calls → stop condition → next prompt → shutdown
```

Responder com evidência:
- qual método/evento realmente encerra um turno; existência e enum real de `stopReason`;
- EOF como mecanismo de shutdown (fechar stdin → aguardar `close` → SIGTERM com timeout → SIGKILL só como fallback);
- diferenças entre `session/update` e demais eventos;
- se a mesma sessão suporta múltiplos turns; se o processo permanece vivo entre turnos;
- se sessões sobrevivem ao restart do processo (`session/load` ou equivalente).

## 4. Autenticação (Fase 2b)

Usar exclusivamente o mecanismo oficial do agente ACP. Investigar e registrar:
- métodos de autenticação anunciados no `initialize` (`authMethods`);
- `oauth-personal`, se presente; onde ocorre o browser login;
- reutilização da sessão autenticada do Antigravity desktop/CLI entre execuções do spike;
- persistência após reiniciar o processo;
- comportamento quando não autenticado (erro literal); erros de quota/autorização.

**Proibido:** ler tokens OAuth manualmente, copiar credenciais, usar endpoints privados, alterar banco interno do Antigravity, MITM. Toda credencial observada em log deve ser sanitizada antes de entrar no relatório.

## 5. Catálogo e modelos (Fase 3)

**Resultado:** `CONFIRMED` para o build testado. `session/new` anunciou o
catálogo real; `session/set_config_option` aceitou `model` com valor string
direta e trocou para `gemini-3.7-flash-medium`. Um ID inexistente retornou
`-32602`. O mecanismo comprovado neste runtime é RPC por sessão; não foi
assumida flag `--model`.

- **Não hardcodar modelos.** Descobrir o que o agente realmente anuncia (capabilities do `initialize`, config options, `session/set_mode`, `session/set_config_option`, flag de spawn — registrar QUAL mecanismo o build real aceita).
- Registrar: lista real de modelos com IDs exatos, modelo default, se há troca por RPC, se a escolha ocorre no processo (flag/env), effort/thinking level, e comportamento com modelo inválido (erro literal).
- Registrar explicitamente como isso difere do Kiro (`--model` no spawn, sem RPC de modelo).
- Nunca inventar IDs; modelo só é considerado suportado se o runtime responder com sucesso.

## 6. Streaming (Fase 3b)

- Capturar, **em ordem cronológica**, todos os eventos de um turno completo e salvar em `protocol-log/` (sanitizado).
- Identificar: texto incremental, thinking/reasoning (se exposto), tool calls, tool updates, status, usage, stop reason, erros.
- Cliente tolerante a variantes de evento — não codificar um único nome de evento sem comprovação.

Métricas obrigatórias por turno (três números, como no Kiro): TTFB (prompt → primeiro chunk), tempo total (prompt → resolução), contagem de chunks, caracteres de resposta, exit code/sinal.

## 7. Permissões (Fase 4) — crítica

**Resultado:** `CONFIRMED` no modo `default` para requests de edição e
terminal. O payload real usou `TargetFile`, `CommandLine` e `Cwd`; a resposta
do spike foi deny explícito. No modo `auto_edit`, a escrita interna ocorreu
sem request e foi verificada em disco. Nenhuma decisão foi auto-aprovada pelo
cliente.

Lições do Kiro que devem ser verificadas de novo, **contra o payload REAL, antes de escrever política**:
- `rawInput` pode vir como JSON string serializada (bug que bloqueou o Kiro inteiro — o extrator ficava cego e negava silenciosamente "não informou um path");
- `path`/`command` em campos diferentes ou aninhados;
- `trustOptions`/`options` contendo dados importantes;
- operações allowlisted ainda solicitando confirmação.

Mapear: leitura, escrita, criação, exclusão, terminal, comandos, paths, working directory, ferramentas desconhecidas e requests de autorização — sempre com o payload literal anexado ao relatório.

Entregável desta fase: normalizador independente de protocolo:

```text
ACP payload → NormalizedPermissionRequest { kind, command, paths[], workingDirectory, toolName, rawPayload }
```

Somente depois da normalização aplica-se política. **Nunca auto-aprovar**: request de permissão do servidor é respondido explicitamente (deny/log) ou roteado ao humano. `dangerously-skip-permissions` / equivalentes a `--trust-all-tools` não são solução do spike (podem, no máximo, aparecer num experimento separado, claramente marcado como não recomendado).

## 8. Segurança de paths (Fase 4b)

Reutilizar o padrão seguro já validado no Kiro (`src/kiro-adapter.ts` é a referência):
- `realpath` + canonicalização dos DOIS lados (workspace root e path pedido);
- workspace root explícito; negar path fora do workspace; negar escape via `..`;
- negar symlink que resolve fora do workspace (cuidado real: `/home/<user>/Documentos` pode ser symlink);
- comportamento explícito e testado para path inexistente (leaf ausente) e workspace inválido;
- **proibido** prefix comparison textual.

## 9. Modo automático (Fase 4c)

**Resultado:** `CONFIRMED` para `default` e `auto_edit`; `yolo` permanece apenas
anunciado. `default` gerou `session/request_permission` e `auto_edit` permitiu
edição interna sem esse request. A política do produto ainda deve permanecer
acima dessa configuração do agente.

Descobrir se o Antigravity expõe: permission modes, autonomous mode, session modes, config options equivalentes. Objetivo futuro comprovável:

```text
Manual:     request → card no frontend → usuário decide
Automático: allowlisted → aprova; desconhecido/perigoso → nega
```

Registrar qual mecanismo do agente permite mapear para esse modelo (e se é por sessão, por turn ou global).


---

## 10. Multimodalidade (Fase 5) — ordem dos blocos importa

**Resultado:** `CONFIRMED` para uma imagem PNG sintética nas ordens
`image,text` e `text,image`, e para os anexos finais `resource_link`,
`resource.text`, `resource.blob` e `audio/wav` sintético. Todos os quatro
prompts de anexo terminaram com `stopReason: "end_turn"`.

Casos mínimos, cada um com resultado registrado:
1. texto puro;
2. uma imagem + texto;
3. texto + imagem;
4. duas imagens + texto;
5. arquivo de texto anexado;
6. arquivo não textual.

No Kiro descobriu-se que `texto → imagem` causava `-32603` enquanto `imagem → texto` funcionava. **Não assumir que o Antigravity segue o Kiro**: testar a ordem dos content blocks e documentar o comportamento real com os erros literais.

## 11. Filesystem e implementação real (Fase 6)

**Resultado final:** com capabilities ACP completas, o runtime emitiu
`fs/read_text_file`; o spike respondeu erro controlado `-32000`, o agente fez
fallback interno e o turno terminou. A escrita e o terminal reais emitiram
`session/request_permission`, que recebeu `cancelled`; nenhum arquivo ou
comando foi produzido. `fs/write_text_file` e `terminal/create` não foram
emitidos. O perfil mínimo continua útil para medir o caminho sem capabilities,
mas não prova suporte a métodos que não foram enviados.

Em workspace temporário controlado:

```text
workspace/
  README.md
  src/example.ts
```

Pedir ao agente: (1) ler `src/example.ts`; (2) explicar o conteúdo; (3) editar uma linha; (4) executar um comando simples de validação; (5) retornar o resultado. Verificar a alteração **em disco** (não confiar na resposta do agente). Depois descartar o workspace.

PROVA desta fase: diff real do arquivo antes/depois + log do request de permissão correspondente (normalizado).

## 12. Cancelamento (Fase 6b)

**Resultado:** `session/cancel` terminou o prompt com
`stopReason: "cancelled"`; um follow-up na mesma sessão terminou com
`end_turn` e o processo encerrou por EOF com exit code `0`. Fechar
imediatamente após cancelar pode exigir SIGTERM defensivo.

Tarefa suficientemente longa + cancelamento. Determinar: método correto, resposta, latência, se o subprocesso continua saudável, se a sessão aceita novo prompt depois, se tool em execução é interrompida. Registrar com o mesmo rigor da matriz de capabilities.

## 13. Tokens/custo (Fase 7) — parte obrigatória

**Resultado:** benchmark real executado com quinze turnos. O servidor não
emitiu `usage`; todos os campos de token permanecem `NOT EXPOSED`. O overhead
wire foi medido: `29.373 B` em sessão nova, `9.759 B` persistente e `7.206 B`
no handoff compacto. Detalhes em
`spikes/antigravity-acp/reports/benchmark.md`.

Objetivo: descobrir se o ACP oficial permite arquitetura mais econômica que o antigo GMR/AGG.

Capturar quando disponível: `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `thinking_tokens`, `total_tokens` — ou estrutura equivalente anunciada. **Número não exposto = NOT EXPOSED; proibido estimar tokens por caracteres.**

### Benchmark de contexto — três cenários equivalentes

- **A — sessão nova por turno**: 5 prompts semanticamente equivalentes, sessão nova em cada um. Medir custo total.
- **B — sessão persistente**: mesmos 5 turnos na mesma sessão. Medir input, cache, output e crescimento do contexto.
- **C — sessão persistente + handoff compacto** (simula a arquitetura futura do Consenso): em vez de transcript completo, enviar apenas `OBJECTIVE / DECISIONS / CONSTRAINTS / RELEVANT FILES / CURRENT TASK`. Comparar com A e B.

Tabela final obrigatória:

| Cenário | Input | Cache read | Output | Total |
|---|---:|---:|---:|---:|
| sessão nova | | | | |
| persistente | | | | |
| handoff compacto | | | | |

Calcular quando os dados permitirem: economia persistente vs nova, e handoff vs transcript. Se usage não for exposto, a tabela fica NOT EXPOSED e o gate avalia por outros critérios.

## 14. Harness e duplicação de contexto (Fase 7b)

**Resultado final:** no benchmark de cinco turnos a sessão persistente reduziu
o setup wire de `23.440 B` para `4.688 B` e o overhead total em `66,8%`. No
experimento isolado com a mesma tarefa, default e mínimo diferiram em apenas
`3 B`; o perfil mínimo mais `mode=auto_edit` adicionou `1.828 B`. O contexto
interno e os tokens do harness não foram expostos, então não podem ser medidos
ou inferidos.

Não assumir que ACP significa ausência de harness. Investigar empiricamente quanto contexto o próprio Antigravity injeta: system instructions, tools, skills, repository context, agent rules, contexto persistente e contexto oculto observável por métricas (input maior que o prompt enviado = harness interno).

Objetivo arquitetural futuro — evitar a pilha inflada:

```text
Consenso history + Antigravity history + tool schemas duplicados + debate inteiro + repo inteiro
```

Ideal a validar:

```text
Consenso:     memória/orquestração global
Antigravity:  sessão específica do papel + contexto mínimo necessário
```

## 15. Papéis (Fase 8) — testes independentes pequenos

- **Brain**: só análise e resposta, idealmente sem mutação.
- **Participant**: contexto curto → opinião; sem filesystem se possível.
- **Implementer**: ler, editar, executar comandos.
- **Reviewer**: ler diff/arquivos, executar testes; sem editar, se conseguirmos restringir.

Documentar se cada papel pode ser implementado por: mode, config, permissions, prompt ou processos separados — e qual mecanismo é o mais restritivo que funciona. (Lição do Consenso: papel é política do orquestrador, não do agente.)


---

## 16. Testes offline (Fase 9)

**Resultado:** `26` testes do cliente, `4` do runner, `2` do benchmark e `3`
da fase final; `35/35` passaram, além da compilação TypeScript. O teste real
continua opt-in e fora do `npm test`.

`fake-agent.mjs` deve simular: handshake (com variante que exige/não exige `initialized`), criação de sessão, streaming em múltiplas mensagens, response final, usage_update, seleção de modelo, erro JSON-RPC, JSON inválido, timeout, saída não-zero, encerramento e request de permissão.

`client.test.ts` deve verificar: fragmentação de stdout, correlação de responses, notificações entre requests, dispatch das 3 formas JSON-RPC, ordem dos chunks, métricas, fallback de modelo/parâmetro (`prompt`→`content`), ausência de auto-aprovação, código de saída e sinal, ausência de campos de credenciais nas mensagens enviadas, e o normalizador de permissões (payload string-JSON, objeto, campos aninhados).

**Teste real contra o agente oficial é opt-in e NÃO faz parte do `npm test`** (igual ao Kiro).

Validação de compilação: `npm exec tsc -- -p spikes/antigravity-acp/tsconfig.json`, `node --test` dos testes compilados e `npm run check` na raiz (que deve continuar verde e intocado).

## 17. Classificação de evidência e redação

Toda conclusão deve ser classificada:

```text
CONFIRMED | OBSERVED | INFERRED | NOT SUPPORTED | NOT TESTED
```

Proibido escrever "ACP suporta X" quando apenas a spec suporta X. Escrever sempre: "Antigravity ACP build X respondeu Y ao método Z." Logs sanitizados (sem credenciais, sem paths do usuário além do workspace de teste).


## 18. Gate final — relatório e decisão

`spikes/antigravity-acp/README.md` deve responder objetivamente:

- **Protocol**: fluxo real; métodos suportados; eventos; stop condition; multi-turn; cancelamento.
- **Auth**: método; persistência; necessidade de browser; riscos/limitações.
- **Models**: lista/configuração; seleção; effort.
- **Permissions**: formato real; manual/automático; segurança.
- **Multimodal**: imagens; ordem dos blocos; anexos.
- **Repository**: leitura; edição; terminal; testes.
- **Tokens**: tabela dos 3 cenários + economias calculadas (ou NOT EXPOSED).
- **Reliability**: nº de chamadas, sucessos, erros JSON-RPC, hangs, sessões perdidas.
- **Diferenças Antigravity × Kiro** (tabela lado a lado: modelo, initialized, streaming, permissões, multimodal, shutdown).
- **Riscos e recomendação arquitetural** (cliente tipo KiroAcpClient? adapter fino? normalizador de permissões compartilhado entre runtimes?).
- **10 entregáveis**: implementação mínima executável; protocolo observado; logs sanitizados; testes; tabela de capabilities; benchmark de tokens/contexto; diferenças × Kiro; riscos; recomendação; decisão.

### Critério de decisão

**Resultado final deste ciclo:** **`GO WITH LIMITATIONS`** para um adapter ACP
fino de chat. A decisão não autoriza alterar produção neste spike. A execução
de ferramentas continua deny-only, `fs/write_text_file` e `terminal/create` não
foram emitidos, e usage/tokens/cache/contexto não foram expostos.

**GO** — somente se: binário oficial Google; ACP estável; autenticação oficial; chat/turn básico confiável; streaming compreendido; permissões controláveis; filesystem seguro; imagens funcionais ou limitação aceitável; modelo compreendido; sessão persistente funciona; ganho de contexto/custo mensurável ou a arquitetura ainda justifica a adoção.

**GO WITH LIMITATIONS** — funciona, mas com limitações isoladas e documentáveis;
é o gate deste spike para uma futura integração de chat, não para liberar
execução automática de ferramentas.

**NO-GO** — se depender de: scraping; SQLite interno; protobuf interno; OAuth manual; endpoint privado; MITM; comportamento não reproduzível; `dangerously-skip-permissions` obrigatório; ou impossibilidade de controlar a segurança do workspace.

### Recomendação arquitetural (sem alteração de produção)

Adotar, em uma fase futura e com aprovação humana, um adapter ACP fino que
mantenha `initialize` → autenticação oficial → `session/new`/`session/load`/
`session/resume` → `session/prompt` → `session/update` → `stopReason`, com EOF
como encerramento normal. Usar uma sessão persistente por papel, capabilities
mínimas sem assumir redução de contexto, e uma ponte de permissões no cliente
com normalização/realpath/containment e decisão humana explícita.

Tratar `fs/*` e `terminal/*` como handlers opcionais: no runtime testado,
`fs/read_text_file` apareceu e foi negado, enquanto escrita e terminal usaram
`session/request_permission`. Não criar contrato de usage/cache até haver
campo oficial observado. O adapter de domínio e o registro do provider ficam
fora deste spike.

### Encaixe futuro (FORA do escopo deste spike)

A decisão de como o Antigravity entra no Consenso (cérebro? participante? implementador? revisor? registro de providers? catálogo unificado?) pertence ao usuário, depois do gate. O caminho aprovado por este spike é somente a próxima fase de desenho/implementação do chat controlado; aprovação efetiva de escrita, terminal, telemetria de tokens e papéis ainda requer validação própria.

## 19. Validação e encerramento

- `npm run check` verde na raiz em 2026-08-30: 507 testes Node e 222 testes
  Vitest passaram; o spike não alterou produção.
- Baseline de testes registrada antes de começar; fingerprint de falhas preexistentes comparado ao final.
- Testes offline finais: 26 client + 4 runner + 2 benchmark + 3 final-phase =
  35/35.
- Nenhum merge; entrega pronta para decisão humana do gate
  `GO WITH LIMITATIONS`. Registro de provider e alteração de produção continuam
  fora deste spike.
