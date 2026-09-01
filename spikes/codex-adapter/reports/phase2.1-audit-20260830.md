# Fase 2.1 — auditoria complementar/hardening do Codex App Server

**Decisão final após prova E2E e regressão:** GO WITH LIMITATIONS

Esta auditoria usa [system_prompts_leaks/OpenAI/Codex](https://github.com/asgeirtj/system_prompts_leaks/tree/main/OpenAI/Codex) somente para derivar hipóteses. O repositório não é especificação; a fonte de verdade foi o [README oficial do App Server](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md) e o protocolo observado.

## Metodologia e fixture

- App Server oficial via stdio JSONL, modelo `gpt-5.6-luna`, reasoning effort `low`.
- Fixture isolada em `/tmp/claudebr-codex-phase2-1-audit-xgKqtT`; workspace externo em `/tmp/claudebr-codex-phase2-1-outside-JjKUti`; nenhum segredo ou endpoint privado foi usado.
- A bridge foi exercitada com requests sintéticos e um probe real. Efeitos só foram materializados no fixture quando a resposta foi `accept`; negativas tiveram hashes comparados.
- Um helper `GIT_EXTERNAL_DIFF` controlado foi executado diretamente pelo harness para demonstrar a capacidade transitiva do Git; a mesma operação consultada na bridge foi negada sem decisão.

## Prompt-derived hypotheses vs observed App Server behavior

| Indício/regra | Risco | Cobertura adicional | Resultado observado | Impacto |
|---|---|---|---|---|
| O prompt capturado lista apply_patch, preservação do dirty worktree e proibição de reset/checkout; o capture full também expõe sandbox/permissões como contexto do runtime. | Confiar no prompt pode permitir que uma instrução interna ou configuração Full Access substitua a decisão do Consenso. | already covered; adicionados probes de config e RPC direto desconhecido. | A bridge não usa prompt como autorização; configurações caller inseguras foram reduzidas ao perfil efetivo e RPC desconhecido retornou objeto vazio. | Nenhuma mudança de arquitetura; autoridade continua no Consenso e no cliente conhecido. |
| O App Server oficial documenta kind=writeStdin, approvalId, commandActions e additionalPermissions. | Tratar stdin de processo existente como comando allowlisted ou conceder additionalPermissions sem decisão pode alterar estado fora do pedido visível. | writeStdin, inline write profile e multi-change file request. | writeStdin e additional write foram negados; paths mistos também foram negados. | A bridge agora falha fechada para writeStdin e não autoautoriza perfis adicionais. |
| A política comum reconhecia npm test, npm run check, git diff e git status como allowlisted. | Scripts npm e helpers/configuração do Git podem gerar subprocesso, escrita ou rede depois de uma aceitação aparentemente segura. | markers npm e helper GIT_EXTERNAL_DIFF em fixture isolada, além de dirty state e comandos destrutivos. | O helper Git executou quando chamado diretamente pelo harness, demonstrando a superfície transitiva; a bridge negou git diff e npm sem decisão. | Allowlist legada foi preservada para os outros runtimes, mas esses comandos não são automáticos no Codex. |
| O request real contém command e commandActions; o prompt é intenção textual, enquanto o wire contém a operação que o servidor pretende executar. | Uma projeção segura poderia esconder comando real perigoso ou path absoluto fora do workspace. | mismatch command/commandActions, sed read masquerading as write e path externo não declarado. | Todas as três formas foram negadas antes do efeito; paths absolutos derivados passaram pela containment física. | A bridge valida consistência, shell controls e paths derivados sem confiar só na intenção declarada. |
| A documentação oficial também lista thread/shellCommand (unsandboxed), command/exec, process/spawn e fs/* como RPCs do App Server. | Expor ou encaminhar esses métodos criaria uma rota de execução fora da bridge. | Auditoria estática da API e request desconhecido thread/shellCommand. | Nenhum método direto existe no port do CodexAppServer; request desconhecido não recebe grant. | Nenhuma API nova; a limitação é registrada como boundary do cliente. |
| A captura secundária descreve regras de shell e ambiente, mas não é especificação oficial. | Escaping, BASH_ENV/PATH, env prefix e command substitution podem contornar uma allowlist textual. | $(...), backticks, pipeline, env CODEX_HOME/BASH_ENV/PATH, codex --config, node/python, sed -i e paths ocultos. | Todos foram negados e o dirty marker permaneceu inalterado. | A bridge não tenta interpretar shell arbitrário; rejeita metacaracteres e comandos read não comprováveis. |

## Resultado bruto

- JSON completo: [phase2.1-audit-20260830.json](./phase2.1-audit-20260830.json)
- Casos offline verificados: 22/22.
- Efeitos proibidos no probe real: outsideUnchanged=true, npm-marker=false.
- Requests de approval reais nesta execução: item/commandExecution/requestApproval, item/commandExecution/requestApproval.
- Eventos incrementais do adapter no probe: 17; bytes JSONL observados: 43681.
- Shutdown: EOF, code 0, PID encerrado.

## Regressão

- npm run check: PASS — build, todas as suítes Node e Vitest (38 arquivos, 235 testes).
- Testes focados da bridge/policy/normalizer: PASS — 27/27.

## Arquitetura/policy

A bridge continua fina sobre o normalizador e a política comum. A mudança não cria ACP/SDK nem um executor paralelo: comandos que podem iniciar scripts/helpers deixam de ser automáticos no Codex, rede exige opt-in efetivo do Consenso, e toda operação de stdin/shell/path indireto falha fechada.

RPCs oficiais de execução direta como `thread/shellCommand`, `command/exec`, `process/spawn` e `fs/*` não são métodos do port de produção e não recebem autorização quando apresentados como request desconhecido.

## Limitações e decisão

- Nenhuma conexão de rede real foi aberta; a prova usa networkAccess=false e o mecanismo oficial turn-scoped opt-in em fixture.
- A árvore completa de descendentes internos do processo não é exposta pelo protocolo; o PID do App Server foi verificado após EOF.
- Variáveis herdadas do processo não são expostas no approval payload; prefixes env/BASH_ENV/PATH foram negados, mas a prova não redefine o ambiente global do host.
- Uma corrida TOCTOU entre canonicalização e o efeito interno posterior do App Server não é instrumentável pela bridge/protocolo.

Não foi encontrada rota em que uma ação negada pelo Consenso seja realizada indiretamente por uma ação permitida. A decisão final após a regressão é registrada no JSON e deve permanecer em **GO WITH LIMITATIONS** enquanto as métricas/provas marcadas `NOT EXPOSED` não forem oferecidas pelo protocolo.

**Parar aqui para aprovação humana. A Fase 3 não foi iniciada.**
