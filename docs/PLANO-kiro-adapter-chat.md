# PLANO — Integração do KiroAcpClient ao Consenso (Chat primeiro, depois Consenso)

Status: Fases 1–5 concluídas. Pré-condição cumprida: spike concluído e validado (kiro-cli 2.19.0, engine v2, claude-haiku-4.5, chunks via session/update, end_turn, EOF, exit 0). `KiroAdapter`, a porta de consulta no Chat, a descoberta do CLI, a seleção na UI e a participação no Consenso foram criados e testados; os E2Es reais do Chat e do Consenso foram aceitos. O transporte ACP está fechado em `src/kiro-acp.ts` — este plano NÃO mexe nele além de consumir a API pública.

> Atualização posterior: a evolução de acesso ao repositório foi movida para `docs/PLANO-kiro-papeis-catalogo-unificado.md`, nas Fases B1 e B2. Ela habilita `repo-read` para participantes Kiro no Consenso e para o revisor de implementação Kiro, sempre com política explícita no `KiroAdapter`; os participantes do Chat continuam opinadores. O cérebro direto Kiro do Chat ganhou `repo-write` com política dependente do modo: decisão humana em `Manual` e aprovação sem card para operações allowlisted em `Automático`. O contrato de transporte deste plano permanece inalterado.

> Atualização posterior: a Fase B3 do plano unificado agora habilita Kiro como implementador explícito em `repo-write`, com allowlist de escrita/comandos, workspace canonicalizado e política de permissão dependente do modo. `Manual` pede decisão humana; `Automático` não pede decisão para operações allowlisted. A execução é efêmera e o fluxo de revisão/prova continua no orquestrador; este plano continua sendo o registro histórico da integração do adapter no Chat/Consenso.

> Estado atual do Chat: o cérebro Kiro direto usa `repo-write` sob a mesma
> allowlist do adapter. Em `Manual`, operações permitidas são encaminhadas ao
> card de permissão do frontend; em `Automático`, elas avançam sem decisão
> humana. Operações fora da allowlist continuam negadas em ambos os modos. O
> callback diferencia o modo antes de criar a interação. O transporte ACP e seu
> contrato comprovado não foram alterados.

> Correção de anexos (2026-08-29): o runtime real do `kiro-cli` 2.19.0 anuncia
> `promptCapabilities.image: true` e `embeddedContext: false`. O Kiro recebe
> imagens como blocos ACP v1 `{ type: 'image', data, mimeType }` dentro do
> mesmo `session/prompt`; arquivos `text/plain` viram blocos `text`. O marcador
> `[Image #N]` continua no texto do usuário, mas não é mais usado como caminho
> de arquivo. PDFs não são enviados silenciosamente: como não há capacidade
> ACP comprovada para documentos, o adapter retorna uma limitação explícita.

## Estado real do código (verificado)

- `src/kiro-acp.ts:391` — `KiroAcpClient`: `initialize`, `newSession`, `prompt`, `promptStream`, `close`. Modelo só via `--model` no spawn. Sem `initialized`, `session/close`, `session/set_model`, `session/set_config_option`.
- `src/turn-orchestrator.ts:212` — `TurnConsultPort.run({ participant, text, previousAnswers? }) → { text }` é a porta de consulta do chat; os branches reais ficam em `src/web-server.ts` (`runClaudeRound` em 1930/3165 para Claude; threads Codex por `participantKey`).
- `src/consensus-debate.ts:482` — `DebateParticipant.runtime: 'claude' | 'codex' | 'kiro'`; `providerId?: string`; `modelId?`; `access?: 'opinion' | 'repo' | 'repo-read' | 'repo-write'` (o último somente para o cérebro Kiro direto do Chat); `seat?`.
- `src/role-models.ts:33` — `ProviderId = ClaudeProviderProfile['id']` (tipado a partir dos perfis Claude; Kiro NÃO é perfil Claude).
- `web/src/components/composer/ModelPicker.tsx:67` — filtra grupos por runtime (`claude`, `codex` ou `kiro`).
- Requisito de idioma: toda resposta visível em português do Brasil (padrão vigente pós correção dos prompts).
- `src/kiro-discovery.ts` — `kiro-cli --version` + `kiro-cli chat --list-models --format json`, sem inventar ids e sem expor texto de autenticação.
- `src/web-server.ts` — participantes Kiro no Chat e no Consenso, com acesso `opinion` nos assentos; o cérebro direto do Chat usa `repo-write` com política dependente do modo (`Manual` humano, `Automático` sem card para operações allowlisted), adapter persistente em memória por conversa/assento/modelo e encerramento no shutdown do servidor.
- `web/src/components/shell/LeftSidebar.tsx` — disponibilidade do Kiro aparece como runtime verificado, não mais como item “Em construção”.

## Limitação atual de esforço no ACP (2026-08-30)

**CONFIRMED:** o `kiro-cli` 2.19.0 autenticado publicou nove modelos em
`session/new`: `auto`, `claude-sonnet-4.5`, `claude-sonnet-4`,
`claude-haiku-4.5`, `deepseek-3.2`, `minimax-m2.5`, `minimax-m2.1`, `glm-5` e
`qwen3-coder-next`. A resposta não continha `supportedEfforts`,
`supportedEffortLevels`, `configOptions` nem metadata equivalente por modelo.

**CONFIRMED:** o mesmo runtime publicou o comando `_kiro.dev/commands/available`
`/effort`, mas `_kiro.dev/commands/options` respondeu
`{ options: [], hasMore: false }`. A forma da consulta foi validada usando o
mesmo método para `model`, que retornou as opções dos nove modelos anunciados.
Também foi enviado `effort=high` somente para cada um dos nove IDs anunciados;
todos responderam `success: false` informando que a configuração de esforço não
está disponível naquele modelo.

**INFERRED:** a CLI/IDE do Kiro pode oferecer `/effort` e níveis diferentes
para modelos elegíveis, mas isso não prova que o servidor ACP 2.19.0 os anuncie
ou aceite nesta sessão. Não se conclui incompatibilidade geral entre esforço,
Kiro e ACP.

**DECISÃO:** nenhuma opção de esforço é mostrada para Kiro enquanto o runtime
não anunciar níveis reais. A camada de catálogo já preserva
`supportedEfforts` quando fornecido e o `ModelPicker` só renderiza o seletor
quando há pelo menos um nível; portanto não há mudança funcional a fazer nem
IDs/níveis a inventar. Nenhum ID não anunciado foi enviado ao runtime.

Evidência complementar do catálogo Antigravity está em
`docs/antigravity-model-catalog-20260830.json`; esta limitação específica do
Kiro foi validada por captura ACP real e permanece externa à plataforma.

## Arquitetura (camada única de ACP)

```
Consenso ─ KiroAdapter (domínio) ─ KiroAcpClient (src/kiro-acp.ts) ─ kiro-cli acp ─ modelo
```

Regra de ouro: `src/kiro-acp.ts` é a ÚNICA camada que conhece JSON-RPC, `session/update` vs `session/notification`, fallback `content`, EOF/SIGTERM. Nada do código de integração pode duplicar isso.

## Fase 1 — KiroAdapter fino de domínio (`src/kiro-adapter.ts`) — concluída

1. Adapter fino sobre `KiroAcpClient` com a interface mínima do domínio:
   ```ts
   start(): Promise<void>
   run(input: { prompt: string; signal?: AbortSignal; onEvent?: (e: KiroAgentEvent) => void }): Promise<{ text: string; usage?: unknown; stopReason: string }>
   close(): Promise<void>
   ```
2. `KiroAgentEvent` mapeia os eventos do `promptStream` para o vocabulário interno já usado no chat (delta de texto, tool call, fim) — mesmo formato consumido pelo stream de eventos do `web-server.ts`, sem inventar formato novo.
3. Lifecycle: processo por conversa/participante (spawn uma vez, reuso de sessão entre turnos do MESMO participante — análogo à thread persistente do Codex). `close()` no encerramento da conversa/servidor (mapear para o shutdown existente do `web-server.ts`, incluindo `session/cancel` para prompt ativo antes do EOF).
4. `AbortSignal` do turno → `session/cancel` do ACP (e responder pendentes de `session/request_permission` com `cancelled` — já coberto pelo cliente).
5. `usage`: repassar apenas o que o runtime entregar; mapear para o `turn-usage.ts` quando possível; ausente ⇒ registrar como indisponível (nunca estimar).
6. Seleção de modelo: só via `--model` no spawn (props do adapter), sem métodos de protocolo.
7. Idioma: o prompt do turno carrega a instrução de responder em português do Brasil (mesma constante usada nos outros runtimes).

### Resultado da Fase 1

- `src/kiro-adapter.ts` mantém uma instância do processo e da sessão por participante, com `start()` idempotente e reuso entre turnos.
- `KiroAdapter.run` encaminha anexos de imagem/texto pelo conteúdo do `session/prompt`; ele não fabrica caminhos locais para os marcadores da UI.
- O adapter consome somente `initialize`, `session/new`, `promptStream`, `session/cancel` e `close` do cliente ACP; não cria métodos de protocolo nem substitui a política de permissões.
- `agent_message_chunk`/`AgentMessageChunk` viram `claude_delta`, chamadas `tool_call`/`ToolCall` viram `activity` e `done` só é emitido quando chega `prompt_end` com `stopReason`. `TurnEnd` não encerra o prompt sozinho.
- `usage` é repassado apenas quando o runtime entrega um objeto; ausência permanece ausente (`unavailable` no relatório), sem estimativa.
- Testes do adapter: 13 casos offline passando após a política B1; a validação real de transporte com `kiro-cli` 2.19.0, engine v2 e `claude-haiku-4.5` observou sessão criada, 10 deltas por `session/update`, `stopReason: end_turn`, uso indisponível e EOF limpo.

## Fase 2 — Porta de consulta no modo Chat

1. `DebateParticipant.runtime` ganha `'kiro'` (união, não troca — nada dos branches claude/codex muda).
2. Em `web-server.ts`, branch `consult` para `runtime === 'kiro'`: usa `KiroAdapter`, persistindo sessão por participante (chave análoga ao `participantKey` do Codex: `conversationId + seat + modelId`), carregando `previousAnswers` quando presentes (o diálogo entre pares já entregue pela porta `TurnConsultPort`).
3. Sem acesso a repositório no primeiro milestone: participantes Kiro no chat entram como leitura de opinião (`access: 'opinion'`); ferramentas/filesystem ficam explicitamente FORA de escopo nesta fase (o adapter mantém deny explícito com log nas permissões).
4. Timeout por turno (herdar o padrão dos outros runtimes) e propagação do abort da conversa.

### Resultado da Fase 2

- `DebateParticipant.runtime` aceita `'kiro'` sem alterar os branches Claude/Codex.
- O servidor cria um `KiroAdapter` por `conversationId + seat + modelId`, reutiliza a mesma sessão nas perguntas seguintes e fecha todos os adapters no encerramento do servidor.
- A consulta injeta `previousAnswers` no prompt seguinte, encaminha `claude_delta`, registra atividades como `speakerRuntime: 'kiro'` e finaliza o status com o `stopReason` do adapter.
- `providerId: 'kiro'` no cérebro e `access: 'repo'` para participante são recusados explicitamente; não há ferramentas nem filesystem para Kiro neste milestone.
- O teste de integração com adapter fake prova dois participantes, streaming, diálogo entre pares, reuso em uma segunda pergunta e `close()` único por adapter.

## Fase 3 — Seleção na UI

1. `ModelPicker.tsx`: novo grupo "Kiro" com os modelos que o próprio `kiro-cli` expõe (nunca inventar IDs; a lista vem do catálogo existente — se o catálogo não cobrir Kiro, listar a partir do comando de listagem do CLI documentado no README do spike, com fallback de erro nomeado).
2. `Composer`/identidade: `providerId: 'kiro'` validado no servidor (enum estendido); testes existentes do ModelPicker/Composer continuam verdes.
3. Indicador de disponibilidade da sidebar (verde/vermelho) para Kiro: `command -v kiro-cli` + versão, mesmo critério dos outros CLIs.

### Resultado da Fase 3

- O catálogo publica um grupo `Kiro` somente com os modelos retornados pelo CLI; a UI preserva ids, labels e níveis de esforço declarados.
- A descoberta separa instalação/versionamento de listagem de modelos: um `kiro-cli` disponível permanece disponível mesmo quando a listagem falha por autenticação, enquanto o grupo informa `kiro-models-unavailable` e não cria modelos padrão.
- O seletor de participantes mostra os modelos Kiro; assentos Kiro são normalizados para `Opina` e o controle de acesso fica desabilitado. O payload também é protegido no `Composer` e no servidor.
- A sidebar exibe Claude, Codex e Kiro com estado nomeado e versão do `kiro-cli` quando disponível; o feed e o inspetor identificam atividades e cartões Kiro.
- Foram adicionados testes de catálogo, descoberta, filtro/seletor, normalização de acesso, reducer visual e validação HTTP do servidor.

## Fase 4 — E2E real no modo Chat (milestone de aceitação)

1. Conversa real no chat com um participante Kiro (claude-haiku-4.5 ou outro modelo listado): pergunta, resposta em streaming na UI, telemetria de custo/contexto quando disponível, parar (cancel) funcionando, e segunda pergunta na MESMA conversa provando persistência da sessão do participante.
2. Dois participantes (1 Claude + 1 Kiro) provando o diálogo entre pares: o prompt do segundo contém a resposta do primeiro.
3. Encerramento do servidor derruba o processo Kiro limpo (sem órfãos; verificar via `pgrep kiro`).

### Resultado da Fase 4

- O `kiro-cli` 2.19.0 foi observado em uma execução real com `initialize`, `session/new` e `session/prompt`; os chunks chegaram por `session/update`, a resposta terminou com `stopReason: end_turn` e o processo encerrou por EOF com exit code `0`.
- O participante `Kiro · auto` apareceu no Chat e respondeu em streaming na UI. O usuário validou o fluxo real e autorizou o avanço para o Consenso.
- `initialized` continua fora do contrato obrigatório: no runtime real ele foi rejeitado com `-32601` quando enviado, enquanto o fluxo sem essa notificação funcionou.
- A disponibilidade do Kiro continua separada da disponibilidade do cérebro: neste milestone ele era selecionável como participante de opinião; a Fase B2 do plano unificado passou a habilitar o revisor de implementação read-only.

## Fase 5 — Participante no modo Consenso (só depois do E2E do chat) — concluída

1. Branch de respondente/consulta do `consensus-debate.ts` para `runtime === 'kiro'` reutilizando o mesmo adapter/porta do chat (nada duplicado).
2. Cérebro não pode ser Kiro nesta fase (apenas respondente/consulta) — a posição do cérebro depende do runtime Claude/Codex existente.
3. E2E de consenso com 1 cérebro Claude + respondentes Claude e Kiro, validando réplica e veredicto.

### Resultado da Fase 5 — implementação

- `ConsensusDebate` agora recebe um `runKiroRound` explícito. O runtime `kiro` não cai no branch Codex, não usa ferramentas e só aceita `access: 'opinion'`.
- Chat e Consenso reutilizam o mesmo helper de execução Kiro em `web-server.ts`: mesma chave de adapter, mesma sessão persistente, mesmo streaming `claude_delta`, mesma mensagem final e mesmo `stopReason` no Chat.
- No Consenso, a fase `kiro` é emitida, a posição do Kiro entra no contexto do próximo respondente e `CONSENSO: SIM/NÃO` participa do veredicto de unanimidade. Claude/Codex continuam sendo os únicos cérebros possíveis.
- A UI libera o catálogo descoberto do Kiro também para os assentos do Consenso, preservando o assento principal sem Kiro e o acesso de opinião fixo.
- Testes de unidade, servidor e UI cobrem a réplica Kiro, o chunk realista, a finalização do debate, a seleção de modelo e a identificação visual do participante.

### Resultado da Fase 5 — E2E real aceito

- Em 2026-08-29, uma execução real do modo Consenso foi concluída na plataforma com `claude-sonnet-5` como cérebro, um participante Claude/Haiku e um participante Kiro com o modelo `auto` retornado pelo catálogo real do Kiro.
- O Kiro apareceu como opinião identificada no feed (`auto · auto`) e respondeu à pergunta real junto com os demais participantes. Isso confirma a seleção na UI, o dispatch para o runtime Kiro e a integração da resposta no debate.
- O teste não altera o contrato ACP: o participante continua usando `initialize`, `session/new`, `session/prompt` com `prompt`, updates `session/update`, `stopReason`, `--model` no spawn e EOF.

## Testes (obrigatórios)

- `src/kiro-adapter.test.ts` com fake do `KiroAcpClient` (não mockar HTTP/stdio): mapeamento de eventos, persistência de sessão por participante, cancel → `session/cancel`, deny de permissões, `usage` ausente ⇒ indisponível, close no shutdown.
- Testes de contrato da porta: `TurnConsultPort` aceita `runtime: 'kiro'` e os branches claude/codex ficam intocados (diff não deve tocar a lógica deles além do dispatch).
- Baseline antes de começar: rodar `npm run check` e registrar o fingerprint (estado atual: 453 Node + 198 Vitest). Ao final, o mesmo comando verde com nenhum teste novo falhando.

## Fora de escopo (explícito)

- Ferramentas/filesystem para Kiro (sem leitura de repo nesta fase).
- Kiro como cérebro do consenso, implementador ou revisor.
- Registry/configuração padrão: a decisão de tornar Kiro padrão/substituto de provider é do usuário, tomada depois do E2E.
- Qualquer alteração em `src/kiro-acp.ts` além de correções de bug comprovadas (se ocorrerem, registrar no README do spike).

## Validação e encerramento

- `npm run check` verde; gate do Playwright não afetado (nenhuma mudança visual E2E executada nesta fase).
- Última validação: `npm run check` verde em 2026-08-29, com 485 testes Node e 218 testes Vitest; o spike offline permanece 17/17. O build mantém apenas o aviso existente de chunk web acima de 500 kB.
- Capturas do E2E real (chat com Kiro ativo) em `docs/capturas/kiro-integration/`.
- Atualizar `spikes/kiro-acp/README.md` com o resultado da integração e `docs/PLANO-kiro-adapter-chat.md` (este arquivo) com o status final por fase.
- Fases 1–5 foram aceitas; não há outro gate de transporte ACP pendente. Qualquer etapa seguinte deve tratar rollout/política de produto, sem ampliar o contrato ACP validado.
