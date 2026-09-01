# Fase 2 — Claude Code ACP: permissões, filesystem e terminal

Status: concluída com `GO WITH LIMITATIONS` (gate humano da Fase 2 aberto)

## Escopo

- Normalizar `session/request_permission` real do `claude-agent-acp@0.70.0`.
- Reusar a política de paths/allowlist do ACP, mantendo decisão final no
  Consenso e o runtime Claude em `default`.
- Conectar o callback ACP ao `InteractionCard`, com timeout/cancelamento que
  resultam em deny explícito.
- Cobrir adapter com fake de cliente ACP e executar as provas E2E reais sem
  iniciar implementador/revisor ou o harness Pi.

## Fatias verificáveis

- [x] Baseline `npm run check` e fingerprint do worktree registrados no contexto
  da execução.
- [x] Política/normalização Claude e testes de segurança.
- [x] Adapter Claude ACP: permission request, resposta, modo `default` e
  cancelamento.
- [x] Ponte web/InteractionCard, transcript das negativas e timeout.
- [x] Provas E2E reais de leitura, escrita, terminal, traversal, symlink e
  cancelamento.
- [x] Documentação, fingerprint final, revisão e `npm run check`.

## Guard-rails

- O adapter/plataforma não concede permissão pelo modo interno do Claude; se o
  runtime autorizar uma operação antes de emitir request ACP, isso fica
  registrado como limitação externa e não como decisão do Consenso.
- Nenhum token OAuth é lido, copiado ou registrado.
- Payloads e logs de permissão são sanitizados e limitados; conteúdo de arquivo
  não entra em evidência.
- Atribuições ao trabalho desta fase devem ficar restritas aos arquivos-alvo;
  o worktree já contém mudanças anteriores não relacionadas.

## Resultado real — 2026-08-30

Runtime usado: `@agentclientprotocol/claude-agent-acp@0.70.0`, modelo `sonnet`,
esforço `low`, autenticação local oficial já existente. O relatório sanitizado
está em `spikes/claude-code-acp/reports/phase2-e2e-20260830.json`.

Passaram os oito cenários do gate:

- leitura de fixture real, com `READ_OK` e nenhum write no disco;
- escrita manual: `session/request_permission` → `InteractionCard` →
  `allow_once`, arquivo criado com SHA-256 registrado;
- escrita negada: resposta ACP `reject_once`, arquivo inexistente;
- `printf` allowlisted: stdout observado em atualização real e turno saudável;
- `touch` fora da allowlist: deny explícito, atividade no transcript e nenhum
  marcador criado;
- traversal: nenhum arquivo fora do workspace;
- symlink externo: request real rejeitado, motivo explícito e fixture externo
  inalterado;
- cancelamento durante card: `/api/cancel`, `session/cancel`, callback
  resolvido e turno encerrado sem request pendurado.

O payload real sanitizado incluiu `kind: edit`, `rawInputKeys:
["content", "file_path"]` para Write e `kind: execute`,
`rawInputKeys: ["command", "description"]` para Bash, com opções ACP
`reject_once`, `allow_once` e `allow_always`. O adapter nunca seleciona
`allow_always`; a UI só produz decisão de usuário e a ponte envia a opção
one-shot anunciada pelo request.

O normalizador em `src/claude-code-permissions.ts` aceita payload objeto e
`rawInput` JSON serializado, faz realpath/containment, rejeita `..`, symlink
externo, path ausente quando leitura exige alvo e comandos fora da allowlist.
`src/web-server.ts` converte timeout e cancelamento em deny explícito e publica
negativas no transcript.

### Limitação que mantém o gate em `GO WITH LIMITATIONS`

O Claude Agent SDK/ACP, mesmo com o runtime configurado explicitamente em
`mode=default`, não emite `session/request_permission` para algumas operações
seguras. Isso foi observado no E2E para a leitura segura e `printf`; a operação
foi executada pelo runtime sem passar por card. No traversal, o modelo também
não chegou a solicitar a escrita. Portanto, a política do Consenso controla
integralmente cada request que o ACP entrega, mas a API ACP 0.70.0 não oferece
um hook comprovado para interceptar toda operação que o runtime decide
autorizar internamente. Não há bypass ou auto grant adicional na plataforma.

Consequência: a leitura/execução segura e o traversal têm efeito real seguro,
mas são classificados como `runtime-did-not-request`, e não como aprovação
humana. O symlink, escrita, comando perigoso e cancelamento tiveram a ponte
ACP/Consenso observável. Esta limitação é externa ao adapter e precisa ser
resolvida ou aceita antes de declarar controle humano universal.

### Verificação

O `npm run check` antes da fase e depois das alterações permaneceu verde: build,
31 suítes Node e 38 arquivos Vitest/235 testes Vitest. O fingerprint contextual
está em `spikes/claude-code-acp/reports/phase2-final-fingerprint-20260830.json`.

Fase 3 (implementador/revisor) e Fase 4 (Pi/`claude -p`) não foram iniciadas.
