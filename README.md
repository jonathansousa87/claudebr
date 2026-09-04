# claudebr

Interface web local para usar o Claude Code em português. O texto escrito no
chat é traduzido para inglês antes de chegar ao Claude. O Claude recebe uma
instrução fixa para produzir respostas, perguntas, planos e descrições em
português do Brasil, sem usar um segundo modelo para traduzir a saída.

O uso principal aproveita a instalação e a autenticação local do Claude Code.
Ele não substitui o Claude Code nem exige uma chave de API adicional para a
assinatura Anthropic. O perfil implementador opcional exige a credencial do
gateway configurada somente em seu diretório isolado.

Quando um perfil implementador separado estiver configurado, o ClaudeBR também
consegue verificar um gateway compatível com a API Anthropic sem compartilhar a
autenticação da assinatura. Esse perfil é opcional e não altera o Claude usado
nas conversas atuais.

## Recursos

- chat local no navegador com Markdown, tabelas e blocos de código;
- tradução gratuita PT → EN dos prompts pela API pública do Google Translate;
- respostas diretas em português do Brasil, sem custo adicional de tradução;
- debate opcional Claude ↔ Codex, com rodadas de contraponto até um consenso explícito;
- integração opcional com Antigravity pelo ACP oficial, em Chat, como voz de
  opinião, implementador e revisor;
- retomada conjunta: cada sessão do Claude mantém sua própria thread persistente do Codex;
- raciocínio resumido e atividades do Codex exibidos no mesmo histórico, quando disponibilizados;
- instalação por projeto do Impeccable para Claude Code e Codex, com confirmação e progresso visível;
- instalação gerenciada de agentes ACP pelo Registry oficial, com cache persistente e ações explícitas;
- tradução em blocos para não perder contextos grandes;
- preservação de código, caminhos, URLs, comandos e identificadores;
- perguntas interativas do `AskUserQuestion`;
- permissões por ação, por sessão ou persistentes no projeto;
- modos Manual, Aceitar edições, Planejamento e Automático;
- modos **Chat** (conversa livre, agentes opcionais) e **Consenso** (debate,
  plano e implementação), alternáveis a qualquer momento sem perder contexto;
- seleção dos modelos disponíveis no Claude Code e no `settings.json`;
- lista dos comandos `/` disponíveis na instalação atual;
- retomada de sessões anteriores nos runtimes que oferecem persistência; o
  Claude Code CLI integrado usa `--resume` por conversa e papel, sem
  `--continue`;
- retomada com Markdown, imagens, modelos, ferramentas e diffs reconstruídos com
  o mesmo visual da conversa ao vivo;
- histórico visual persistido no cache SQLite, sem depender do espaço
  disponível no navegador;
- imagens, PDFs e arquivos de texto/código por seleção ou arrastar e soltar;
- progresso visual durante `/compact`;
- prévia das alterações de código com remoções e adições destacadas;
- suporte a Linux e Windows/PowerShell.

## Requisitos

- Node.js 22.13 ou superior;
- npm;
- Claude Code instalado e autenticado.
- Codex CLI instalado e autenticado, opcional para o modo **Claude + Codex**.
- acesso à internet na primeira instalação gerenciada de um agente ACP;
- autenticação oficial do próprio Antigravity, quando o runtime **Antigravity**
  for usado. O binário não precisa ser copiado manualmente para o `PATH`.

Confirme as instalações:

```text
node --version
npm --version
claude --version
claude auth status
codex --version
codex login status
```

## Instalação no Windows com PowerShell

Abra o PowerShell dentro da pasta do projeto:

```powershell
npm install
npm run check
.\claudebr.cmd
```

O navegador será aberto em `http://127.0.0.1:4317`.

Para executar o Claude em outro projeto:

```powershell
.\claudebr.cmd --cwd "C:\caminho\do\projeto"
```

Esse comando funciona em máquinas corporativas: não altera variáveis de ambiente
e não depende do `PATH`. Como alternativa, inclusive durante o desenvolvimento:

```powershell
npm run dev -- --cwd "C:\caminho\do\projeto"
```

`npm link` é opcional. Se a pasta global de executáveis do npm estiver no `PATH`,
ele permite usar `claudebr` de qualquer diretório; caso contrário, use
`.\claudebr.cmd` dentro da pasta do projeto.

## Instalação no Linux

```bash
npm install
npm run check
npm link
claudebr
```

Se `npm link` retornar `EACCES`, não é necessário usar `sudo`. Execute
diretamente pelo projeto:

```bash
npm run dev -- --cwd /caminho/do/projeto
```

## Opções do executável

```text
claudebr [opções]

--cwd <diretório>  projeto em que o Claude trabalhará
--model <modelo>   modelo ou alias inicial do Claude Code
--translation-cache-url <URL>  serviço de histórico SQLite local, por exemplo http://localhost:4318
--port <porta>     porta do servidor local; padrão 4317
--no-open          inicia sem abrir o navegador
--no-translate     desativa a tradução dos prompts de entrada
-h, --help         mostra a ajuda
```

O servidor escuta somente em `127.0.0.1` por padrão. Para encerrá-lo, volte ao
PowerShell ou terminal em que está rodando e pressione `Ctrl+C`.

Depois de atualizar o código do `claudebr`, execute novamente:

```text
npm run build
```

Reinicie o processo e use `Ctrl+F5` no navegador para descartar arquivos antigos
do cache.

## Perfis isolados de provedor

O ClaudeBR mantém dois perfis locais com responsabilidades diferentes:

- **Assinatura Anthropic**: usa o diretório padrão `~/.claude` e continua sendo
  o perfil principal das conversas;
- **Implementador econômico**: usa
  `~/.claudebr/profiles/implementer` por meio de `CLAUDE_CONFIG_DIR` e será
  consumido pelo fluxo de implementação em uma etapa posterior.

O perfil implementador deve ser configurado manualmente. No Linux:

```bash
mkdir -p "$HOME/.claudebr/profiles/implementer"
chmod 700 "$HOME/.claudebr" "$HOME/.claudebr/profiles" "$HOME/.claudebr/profiles/implementer"
```

Crie `~/.claudebr/profiles/implementer/settings.json` seguindo os aliases
definidos no OmniRoute. Use placeholders ao compartilhar exemplos:

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://localhost:20128",
    "ANTHROPIC_AUTH_TOKEN": "<TOKEN_DO_OMNIROUTE>",
    "ANTHROPIC_MODEL": "<ALIAS_DO_IMPLEMENTADOR>"
  },
  "model": "<ALIAS_DO_IMPLEMENTADOR>"
}
```

Proteja o arquivo depois de criá-lo:

```bash
chmod 600 "$HOME/.claudebr/profiles/implementer/settings.json"
```

Não copie `~/.claude/.credentials.json`, não execute o login da assinatura com
esse `CLAUDE_CONFIG_DIR` e não coloque o token no repositório, navegador, URL ou
comando salvo no histórico do shell. O ClaudeBR remove do ambiente herdado
`ANTHROPIC_*`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR` e flags de
Bedrock/Vertex/Foundry antes de iniciar cada perfil. O `settings.json` isolado
reaplica somente a configuração do implementador.

### Diagnóstico

Inicie o servidor e consulte o status seguro:

```bash
npm run dev -- --no-open
curl -fsS http://127.0.0.1:4317/api/providers
```

O endpoint retorna apenas `id`, papel, rótulo, prontidão e uma categoria de
falha. Ele nunca retorna endpoint, token ou conteúdo do `settings.json`.

- `missing-config`: faltam o arquivo, endpoint ou autenticação do gateway;
- `directory-collision`: os dois perfis apontam para o mesmo diretório;
- `credential-collision`: o implementador contém credenciais da assinatura;
- `route-collision`: o perfil principal ainda contém configuração de gateway;
- `unavailable`: configuração inválida, timeout ou falha ao inicializar o CLI.

A página e `/api/state` não esperam esse probe. Um implementador ausente ou
travado não impede planejamento e revisão com a assinatura. Quando um fluxo
futuro solicitar explicitamente o implementador, uma falha bloqueará somente a
implementação, sem redirecionar silenciosamente para outro perfil ou modelo.

O isolamento usa o mecanismo oficial `CLAUDE_CONFIG_DIR` do Claude Code e as
fontes `user`, `project` e `local` do Agent SDK. Assim, o implementador carrega
seu próprio `settings.json` e continua recebendo `CLAUDE.md`, skills, hooks,
agents e MCPs do projeto aberto.

> **Limitação real:** sob `CLAUDE_CONFIG_DIR` isolado, a fonte `user` aponta
> para `~/.claudebr/profiles/implementer`, não para `~/.claude`. O perfil
> implementador **não** recebe skills, plugins e agents instalados no nível de
> usuário. Ele recebe as ferramentas nativas, as permissões, os hooks, os MCPs
> do projeto, o `CLAUDE.md` e o `.claude/settings.json` do repositório aberto.

A Anthropic não oferece suporte oficial a modelos que não são Claude através de
gateways. O DeepSeek pode funcionar pela compatibilidade do OmniRoute, mas
continua sendo uma integração não suportada oficialmente.

## Catálogo de modelos por provedor

O seletor **Modelo** é agrupado por provedor:

- **Assinatura Anthropic** — os modelos que o Claude Code publica para o perfil
  principal, incluindo a linha padrão;
- **OmniRoute** — somente os modelos adicionados ao registro local. O catálogo
  genérico do segundo Claude Code não é misturado aqui, pois ele também publica
  aliases Anthropic e duplicaria as opções da assinatura.
- **Antigravity** — somente os modelos anunciados por `session/new` do ACP
  oficial. O runtime oferece cérebro, participante de opinião, implementador e
  revisor. O implementador usa a ponte ACP de permissões para leitura, escrita
  e terminal allowlisted; o revisor pode ler e validar pelo terminal allowlisted,
  mas escrita e comandos mutantes são sempre negados.
- **Claude Code** — os modelos anunciados pelo discovery oficial do Claude Code.
  Chat, cérebro, participante, implementador e revisor usam o CLI oficial no
  caminho principal; implementador e revisor operam as ações somente pela
  política da plataforma.
- **Codex** — os modelos anunciados por `model/list` do App Server oficial.
  Chat, cérebro, participante, implementador e revisor usam o mesmo runtime
  Codex, com `modelId` e reasoning effort publicados pelo catálogo.

A opção `Default` é removida do grupo OmniRoute de propósito: sob gateway ela
resolve para um alias caro no roteador. Sem a linha no seletor, não existe
caminho para cair silenciosamente num modelo caro. Um modelo é sempre
identificado por provedor **e** identificador, porque dois provedores podem
anunciar o mesmo `modelId`.

Ao lado da caixa de mensagem, **Próximo envio** e **Cobrança** mostram quem será
cobrado antes de você enviar. **Execução ativa**, no topo, só muda depois que um
turno realmente roda.

### Registro local de modelos

Para oferecer aliases não-Anthropic no seletor, o ClaudeBR mantém um registro em
`~/.claudebr/profiles/implementer/models.json`:

```json
[
  { "id": "deepseek", "label": "DeepSeek Flash V4" },
  { "id": "minimax", "label": "MiniMax" }
]
```

Use **Modelos do OmniRoute**, na barra lateral, para listar, adicionar, editar o
rótulo, remover e recarregar. A gravação é atômica, com modo `0600`, e exige
confirmação explícita. O arquivo nunca guarda token: um campo que aparente
credencial faz a entrada ser recusada. O caminho é fixo no backend — o navegador
envia apenas `id` e `label`, nunca um caminho.

Se o arquivo não existir, o alias seguro do campo `model` do `settings.json` do
implementador é oferecido automaticamente como primeira opção. Token, endpoint
e outras configurações não entram no catálogo. Depois que `models.json` é
salvo, inclusive como uma lista vazia, ele passa a ser a fonte explícita. Se
estiver inválido, o perfil continua utilizável e o grupo mostra o diagnóstico
`invalid-models-file`. O `settings.json` nunca é alterado por esta tela.

O registro não valida se o alias existe no OmniRoute: um identificador errado só
falha na primeira chamada, com o erro do gateway.

## Trocar de provedor sem perder a conversa

Trocar de provedor **não** abre uma conversa nova. O ClaudeBR separa a conversa
lógica, que é o que você vê, das sessões técnicas do Claude Code, uma por
provedor. Uma conversa pode conter a sessão da assinatura, a sessão do OmniRoute
e a thread do Codex ao mesmo tempo.

Ao trocar, o ClaudeBR monta um resumo determinístico com a tarefa original, as
decisões, o plano, as mensagens e resultados desde a última sincronização, os
arquivos alterados e os anexos que ficaram para trás, e o envia junto com o
próximo prompt — sem uma rodada paga extra. O chat registra a transferência:

```text
Execução transferida: Assinatura Anthropic / Sonnet → Implementador econômico / DeepSeek
```

Ao voltar para um provedor já usado, a sessão técnica correspondente é retomada
nos runtimes persistentes e só o que aconteceu enquanto ela esteve inativa é
reenviado. No Claude Code CLI integrado, o primeiro turno cria uma sessão
oficial persistida e os processos seguintes usam `--resume` com somente a nova
informação necessária. Se a retomada falhar, o adapter registra o motivo e
reconstrói uma sessão nova de forma controlada, sem retry infinito.

O cursor de sincronização só avança quando o modelo de destino realmente gera
tokens. Se o gateway recusar a chamada, a perna ativa, o cursor e o histórico
ficam como estavam e o chat mostra `Transferência não concluída`. Perder o
contexto é definitivo; reenviá-lo apenas duplica.

Permissões concedidas apenas "nesta sessão" não acompanham a transferência. Ao
retomar uma sessão técnica anterior, valem as regras que o runtime persistente
restaurar para ela, mas as ações do Claude Code CLI continuam sob decisão e
execução da plataforma; a sessão do Claude não concede filesystem, terminal,
MCP ou tools próprias.

O estado das conversas fica em `~/.claudebr/workflow-sessions.sqlite`, separado
do cache de traduções, que é um LRU descartável por natureza. Conversas
anteriores a esta versão são migradas na primeira vez que você as reabre, sem
apagar nada da origem.

### Quando a assinatura falha

Cota, limite de taxa ou indisponibilidade não apagam a conversa. O erro fica
registrado no histórico, com a categoria informada pelo SDK quando existir, e o
composer continua utilizável. Se o perfil implementador estiver pronto, aparece
a ação **Continuar com OmniRoute** — que apenas seleciona o grupo e devolve o
foco. Numa falha comum, escolher o modelo e reenviar continua sendo decisão sua.
A exceção é um consenso explicitamente alcançado no modo **Claude + Codex**:
nesse fluxo o ClaudeBR pergunta qual implementador usar, como descrito abaixo.

No modo **Claude + Codex**, o cérebro principal — quem abre o debate — é
escolhido pelo seletor **Cérebro**. Com **Claude**, a posição inicial roda numa
sessão efêmera somente leitura, limitada a vinte turnos e orçamento estimado de
US$ 1,50. Com **Codex**, a primeira rodada do Codex abre o debate com a posição
inicial e o Claude passa a ser o respondente. Cada uma das até cinco réplicas
usa uma sessão efêmera sem ferramentas, com um turno e teto de US$ 0,35; cada
revisor selecionado usa a mesma política isolada com teto de US$ 0,25. Esses
limites pertencem ao perfil selecionado: com OmniRoute ativo, as chamadas são
cobradas no gateway; com a assinatura ativa, usam a franquia da Anthropic. O
acordo encerra antes do teto sempre que possível.

Endpoints privados e credenciais são removidos das mensagens de erro antes de
serem gravadas ou exibidas. Resultados de ferramentas que tocam arquivos
sensíveis — `.env`, credenciais, `settings.json` de perfil — são suprimidos, não
apenas mascarados.

## Como usar o chat

Escreva normalmente em português. O prompt é traduzido para inglês e enviado ao
Claude. A resposta não passa por um tradutor: a própria sessão do Claude Code é
instruída a responder sempre em português do Brasil.

O seletor **Modelo** fica na caixa de mensagem. A interface mostra o modelo
solicitado e o nome reportado pela API abaixo de cada nova resposta. Perguntar ao
próprio modelo “qual modelo você é?” não é uma verificação confiável. Quando um
proxy ou roteador compatível com a API Anthropic está configurado, como o
OmniRoute, o nome devolvido pela API também pode ser apenas um identificador
lógico: somente os registros do roteador confirmam o backend físico escolhido.

### Spike Claude Code CLI mínimo

O backend ACP do Claude continua congelado como referência. A Fase 2.5 validou
isoladamente um ClaudeCliTransport que chama somente o CLI oficial autenticado
em modo print, com safe-mode, tools vazias, sem persistência, stream-json,
modelo e esforço explícitos. O Consenso fica responsável pelo contexto,
histórico, tools, filesystem, terminal, permissions, compactação e lifecycle.

O gate do spike é **CLI TRANSPORT VIABLE WITH LIMITATIONS**. A coleta real
comprovou streaming incremental, stopReason, usage, dois processos com
histórico retransmitido pelo Consenso, ausência de tool/filesystem/terminal do
Claude e cancelamento por encerramento do processo. O prompt interno e parte
do comportamento de cache permanecem não expostos; portanto o transporte
continua com limitações documentadas. A integração na plataforma atual usa
esse caminho como principal para Claude Code; o ACP permanece congelado como
referência/fallback experimental.

Evidências: [relatório do benchmark CLI](spikes/claude-code-cli/reports/phase2-5-benchmark-20260830.md),
[JSON sanitizado](spikes/claude-code-cli/reports/phase2-5-benchmark-20260830.json)
e [plano da Fase 2.5](tasks/plan-claude-code-phase2-5.md).

### Integração Claude CLI na plataforma atual — 2026-08-31

O fluxo de produção é:

```text
Consenso → ClaudeCodeCliAdapter → ClaudeCliTransport → claude -p → PlatformActionExecutor
```

O subprocesso recebe somente o contrato de inferência oficial com
`--safe-mode`, `--tools ""`, `--output-format stream-json`, `--verbose` e
`--include-partial-messages`, além de modelo, esforço e prompt explícitos. No
primeiro turno de uma sessão lógica ele permite a persistência oficial; nos
turnos seguintes usa `--resume <session_id>`. `--no-session-persistence` fica
restrito ao modo stateless do spike e não é combinado com `--resume`. Não há
`--continue`, filesystem, terminal, MCP ou tools próprias.

O histórico necessário continua pertencendo à plataforma. Em um turno retomado,
o adapter envia somente a informação incremental; o campo de telemetria
`contextBytes` registra o contexto composto manualmente e `manualHistoryBytes`
fica zero quando a sessão Claude já preserva o histórico.

A integração foi adicionada aos fluxos atuais de Chat, cérebro, participante,
implementador e revisor, reutilizando `PlatformActionExecutor`,
`waitForInteraction`, `plan-proof` e as decisões de `plan_decision`/
`review_decision`. O dispatch CLI é o padrão de produção; o seam ACP só é
ativado explicitamente para compatibilidade e permanece sem novas funções.

O gate funcional anterior foi **GO**. A retomada `--resume` foi então validada
em Chat, cancelamento e debate curto real com `haiku`/`low` no Chat e
`opus`/`low` no debate: houve sessão nova no primeiro turno, `resume` no
seguinte, streaming, `stopReason=end_turn`, tools/MCP vazias e encerramento
correto. O gate da retomada é **RESUME PRODUCTION GO WITH LIMITATIONS** porque
implementador e revisor não foram repetidos em E2E real específico de resume
nesta coleta controlada por cota; os testes de isolamento e a evidência E2E
funcional anterior permanecem preservados.

O `InteractionCard` e seis decisões `allow_once` foram exercitados no fluxo
web atual. O diff intencional da implementação (`math.mjs`) permaneceu
inalterado durante a revisão; nenhuma mutação foi observada no revisor. Uma
tentativa anterior com `api_error_status=429` permanece documentada como
limite externo da conta, não como falha do adapter.

Evidências sanitizadas, incluindo o comando, invariantes do subprocesso,
stream, usage/cache, hash/diff e o resultado final estão em
[relatório da integração](docs/claude-code-platform-integration-20260830.md),
[E2E de fechamento](docs/claude-code-platform-finalization-e2e-20260831.json),
[snapshot E2E](docs/claude-code-platform-integration-e2e-20260830.json),
[E2E de resume](docs/claude-code-resume-production-e2e-20260831.json) e
[fingerprint](docs/claude-code-platform-integration-fingerprint-20260831.json).
O script controlado está em
[scripts/claude-code-resume-production-e2e.mjs](scripts/claude-code-resume-production-e2e.mjs).

A integração Claude CLI continua sendo o caminho principal da plataforma. O
ACP permanece congelado como referência/fallback experimental; a futura
plataforma agêntica e a Fase 4 não foram iniciadas.

### Fase 3 — Claude Code como implementador e revisor (registro histórico)

O `ClaudeCodeCliAdapter` mantém cada model turn stateless: o Consenso compõe
um contexto bounded e inicia um novo `claude -p` com
`--safe-mode --tools "" --no-session-persistence`. O modelo só pode devolver
uma proposta estruturada; `read_file`, `write_file` e `run_command` são
validados e executados pelo `PlatformActionExecutor`. O subprocesso não recebe
tools, MCP, filesystem, terminal ou autorização própria.

No implementador, escrita manual passa pelo InteractionCard e pelo decisor do
Consenso; teste, hash, diff e `plan-proof` determinam a conclusão. No revisor,
`write_file` é proibido estruturalmente, e a plataforma confirma teste,
hash inalterado e diff vazio. `end_turn`/`stopReason` sozinho não conclui uma
tarefa.

O gate real foi **GO** com `sonnet`/`low` em workspace temporário. O resultado
sanitizado contém as propostas, decisões `allow_once`, efeitos em disco,
usage/cache, bytes de contexto, processos e provas:
[relatório E2E da Fase 3](docs/claude-code-phase3-e2e-20260830.json).
O [fingerprint antes/depois](docs/claude-code-phase3-fingerprint-20260830.json)
registra os arquivos novos e os branches preservados.
O desenho e as limitações do gate estão em
[PLANO-claude-code-adapter-chat.md](docs/PLANO-claude-code-adapter-chat.md).

### Modos

O seletor **Modo** controla as permissões do próximo turno:

- **Manual**: pede confirmação para operações protegidas;
- **Aceitar edições**: nos runtimes que implementam esse modo, aceita
  alterações previstas; no Claude Code CLI, a política da plataforma continua
  sendo a autoridade;
- **Planejamento**: permite análise e criação de plano sem implementar mudanças;
- **Automático**: no Claude Code CLI, leitura segura e comandos allowlisted
  podem seguir pela política da plataforma; escrita continua exigindo decisão
  do Consenso.

O modo confirmado pelo Claude aparece em **Modo ativo**. O modo perigoso que
ignora todas as permissões não é exposto pela interface.

O modo pode ser alterado enquanto o Claude está trabalhando; a mudança é enviada
ao `query` ativo e vale para as próximas decisões. Uma permissão que já estiver
aberta ainda precisa ser respondida. No Claude Code CLI, o subprocesso nunca
recebe tools próprias: o `PlatformActionExecutor` aplica a política, mantém
escritas sob decisão humana e só automatiza o que for seguro e allowlisted.

Para o Kiro, a regra é explícita: **Manual** abre o cartão de permissão para uma
operação allowlisted; **Automático** aprova essa operação sem cartão. Em ambos
os modos, paths fora do workspace, ferramentas desconhecidas e comandos fora da
allowlist são negados — Automático não equivale a `--trust-all-tools`. A versão
atual aplica essa diferenciação no callback do Kiro: uma operação válida em
`Automático` não cria interação humana.

Enquanto o Claude trabalha, a caixa de mensagem continua disponível. Pressione
`Enter` para enviar uma nova mensagem ao `query` ativo ou `Shift+Enter` para inserir
uma quebra de linha. A mensagem usa `streamInput` com prioridade imediata e recebe
o selo **Enviada ao turno ativo**; o Claude a incorpora no próximo ponto seguro da
análise ou execução, sem esperar o turno inteiro terminar. O botão principal
permanece como **Parar** durante a execução.

Se você subir a conversa para ler uma parte anterior durante o streaming, a
rolagem automática é suspensa. O botão **Novas mensagens** retorna ao fim; até
você acioná-lo ou rolar manualmente para baixo, novos deltas não deslocam a sua
posição de leitura.

Os cards de **Ações preparadas** ficam visíveis acima do compositor e podem ser
recolhidos pelo botão **Ações**. Eles cobrem planejamento, implementação
econômica, revisão com o grafo, melhoria de interface e validação. Títulos e
descrições são mostrados em português, mas o texto inserido no compositor fica
em inglês. O clique nunca envia a mensagem: você pode combinar e editar as
instruções antes de iniciar o turno.

### Debate Claude + Codex

O seletor **Agentes** oferece **Claude + Codex** quando o executável `codex` está
instalado, autenticado e disponível no mesmo terminal. A autenticação é a normal
do Codex CLI; não é necessário configurar outra chave no ClaudeBR:

```text
codex login
codex login status
```

O seletor **Codex** é preenchido pelo catálogo `model/list` do próprio Codex
instalado. **Padrão do Codex** respeita o modelo definido no `config.toml`; uma
escolha explícita é guardada no navegador e aplicada aos próximos turnos, inclusive
quando a thread vinculada à sessão do Claude é retomada.

Nesse modo, o cérebro principal formula uma posição sem editar arquivos e
sempre a encerra com um bloco delimitado `<plano-acordado>…</plano-acordado>`
contendo o plano completo. O outro participante responde e só fecha com
`CONSENSO: SIM` se concordar integralmente com esse bloco — um `SIM` sem bloco
válido nunca encerra o debate, e emendas exigem `CONSENSO: NÃO`. O diálogo pode
durar até seis rodadas; a tarefa e a inspeção do projeto são enviadas ao Codex
apenas na primeira.

Alcançado o consenso, os **Revisores** selecionados (0, 1 ou 2, do catálogo)
rodam em sequência, cada um numa sessão efêmera sem
ferramentas, e o parecer, o provedor, o modelo e o custo de cada um aparecem no
histórico. Depois a interface pergunta como seguir: **implementar**, **abrir um
novo debate** com os pareceres como contexto, ou **manter só o plano**. Se não
houver acordo, o último plano válido fica guardado como um **rascunho sem
consenso**, marcado com a rodada de origem — e só uma escolha explícita
("Implementar rascunho sem consenso") o entrega a um implementador, com o aviso
de que não houve acordo.

Em qualquer caminho, implementar **para e pergunta** quem executa: aparece um
cartão com os modelos prontos dos quatro runtimes — assinatura, OmniRoute, Codex
e Antigravity — e a opção **Só o plano, não implementar**. Nada é executado antes da sua
escolha; recusar deixa o plano guardado sem gastar mais nenhuma cota.

A assinatura aparece entre as opções, mas nunca como padrão: gastar a cota dela
na execução é o que esvaziava o limite numa única sessão. O Codex implementa
numa thread própria de escrita criada só depois do gate, com a política de
permissão derivada do modo ativo — **Planejamento** recusa antes de criar a
thread.

A conversa visual permanece a mesma, mas cada provedor conserva uma sessão
técnica separada. O destino recebe somente um handoff limitado e a ordem de
executar o plano sem refazer a análise; credenciais, permissões temporárias e o
`sessionId` da assinatura não são transferidos. Perguntas e permissões continuam
aparecendo normalmente. Se não houver acordo, a interface mostra um impasse. Se
não houver modelo OmniRoute disponível, o fluxo para com um aviso e não usa o
Opus como fallback.

O painel mostra os resumos de raciocínio e detalhes brutos que o app-server do
Codex efetivamente transmitir. Isso não expõe raciocínio interno oculto e pode
variar conforme o modelo e a configuração. Comandos locais iniciados por `/`,
como `/compact`, são tratados diretamente pelo Claude Code e não abrem debate.

Durante o debate, o Codex recebe sandbox somente leitura e política sem
aprovação: solicitações de comando, alteração de arquivo ou permissão são
negadas pelo ClaudeBR, e só as perguntas estruturadas (`mcpServer/elicitation/request`)
de servidores MCP são mostradas no chat para o usuário responder ou recusar.
Quando escolhido como implementador, ele executa numa thread de implementação
separada, com escrita no workspace e política derivada do modo ativo — cada
pedido de aprovação segue o fluxo de permissões visível no chat. Os
implementadores e revisores Claude Code usam o transporte CLI sem tools e
passam pelo executor e pelo fluxo de permissões da plataforma; o perfil
Claude/OmniRoute legado continua no harness próprio quando selecionado.

Se o Codex não responder, o ClaudeBR desiste da requisição, encerra o processo do
app-server e segue funcionando em **Somente Claude** — a interface nunca fica
travada esperando. A página abre sem aguardar essa verificação: o indicador do
Codex mostra **Verificando…** e passa a **Disponível** ou **Indisponível** assim
que a busca termina. Um prompt enviado antes disso roda somente com o Claude e
avisa no chat. A disponibilidade do Codex é medida uma única vez, na abertura do
servidor: se ele estiver ausente ou travado nesse momento, reinicie o `claudebr`
para tentar novamente depois de resolver o problema.

### Integração definitiva do Codex — 2026-08-31

O Codex é um runtime suportado do produto, selecionável no Chat e no Consenso
e disponível nos papéis de cérebro, participante, implementador e revisor. O
registry publica a disponibilidade, os modelos, `isDefault`, reasoning effort,
papéis e capabilities em um único catálogo de providers; o snapshot de discovery
é usado somente para status e compatibilidade durante a inicialização.

O transporte de produção é exclusivamente o **Codex App Server oficial via
stdio JSONL**. A autenticação pertence à instalação oficial do Codex e é
verificada pelo próprio App Server; o Consenso não lê nem armazena credenciais.
Cada seleção valida `providerId` + `modelId` contra o catálogo antes de iniciar
um runtime, sem fallback silencioso para Claude, Kiro ou outro processo.

O Chat mantém uma thread por conversa; participantes têm threads próprias por
conversa, papel e modelo; implementador e revisor começam threads separadas. O
revisor usa política efetivamente read-only. A bridge de permissões do Consenso
continua sendo a autoridade para filesystem, terminal, sandbox, rede, paths,
symlinks e approvals. `workspace-write` ou outra configuração interna do Codex
não concede acesso além da política da plataforma.

Streaming, approvals, cancelamento e identificação de runtime são publicados
pelos eventos do protocolo e pelos eventos de estado do produto. A conclusão de
implementação exige diff físico, teste verde e `plan-proof`; a conclusão do
revisor exige veredicto e árvore inalterada. A mensagem final do modelo não é
prova suficiente. O servidor expõe `closeGracefully()` e o CLI aguarda o
encerramento do App Server antes de terminar.

Evidências do E2E integrado e da regressão ficam em
[`docs/codex-product-integration-e2e-20260831.json`](docs/codex-product-integration-e2e-20260831.json).
O benchmark permanece separado em
[`spikes/codex-adapter/`](spikes/codex-adapter/); nele, `codex exec` foi o run
bem-sucedido de menor duração nesta amostra, sem que isso seja generalizado
como eficiência. Para produção, o App Server continua recomendado por sessão,
streaming, observabilidade e controle.

Limitações conhecidas: usage/tokens só aparecem quando semanticamente expostos
pelo runtime; não são estimados. A aprovação explícita de um comando representa
confiança nos efeitos/descendentes daquele comando dentro dos limites
observáveis, sem instrumentação externa de process tree.

### Kiro via ACP

No `kiro-cli` 2.19.0, a sessão ACP real não publicou níveis de esforço para
nenhum dos nove modelos anunciados em `session/new`: `auto`,
`claude-sonnet-4.5`, `claude-sonnet-4`, `claude-haiku-4.5`, `deepseek-3.2`,
`minimax-m2.5`, `minimax-m2.1`, `glm-5` e `qwen3-coder-next`. A extensão
`_kiro.dev/commands/available` listou `/effort`, mas a consulta oficial
`_kiro.dev/commands/options` retornou `options: []`; a execução de
`effort=high` também foi rejeitada para cada um desses IDs pelo runtime.

Por isso, o ModelPicker não mostra **Esforço** para modelos Kiro: não existe
nível runtime-first que possa ser exibido com segurança. A plataforma já
preserva `supportedEfforts` quando o catálogo do runtime os anunciar; não há
filtro por provider, prefixo ou família que descarte esses níveis. A documentação
da CLI pode descrever `/effort` e níveis disponíveis para modelos elegíveis,
mas isso não altera o contrato ACP observado nesta versão. Isso é uma limitação
do build/runtime atual, não uma conclusão de que Kiro ou ACP sejam
incompatíveis em geral.

### Antigravity via ACP

O seletor **Modelo** mostra o grupo **Antigravity** quando o executável da
distribuição oficial responde ao `initialize`, anuncia `oauth-personal`, conclui
`authenticate` e publica modelos em `session/new`. O primeiro uso pode abrir o
login oficial do Antigravity; o ClaudeBR não lê credenciais nem implementa um
login próprio.

#### Instalação gerenciada do agente ACP

O ClaudeBR consulta o índice oficial do ACP Registry e não baixa o Antigravity
durante a descoberta. Quando o agente não está instalado, a barra lateral mostra
**Não instalado** e a ação explícita **Instalar Antigravity**. O download só
começa depois dessa ação do usuário.

O cache gerenciado fica fora do repositório e sobrevive a reinicializações:

```text
${XDG_DATA_HOME:-$HOME/.local/share}/claudebr/agents/<agentId>/<version>/<platform>/
```

Para o Antigravity, somente o registro `antigravity-acp` do índice oficial é
aceito. A resolução procura primeiro o cache gerenciado e usa o `PATH` apenas
como fallback. O comando e os argumentos são copiados exatamente do alvo
binário publicado pelo Registry; o manager não inventa uma invocação alternativa.

Cada instalação validada mantém um `install.json` com versão pinada, origem
pública, hash observado, estado do checksum e data da instalação. Se o Registry
não fornecer checksum, o metadado registra explicitamente `checksum unavailable`.
Uma versão validada não é trocada automaticamente: **Atualizar** é uma ação
explícita e só ativa a nova versão depois de download, hash, extração e validação
íntegros. **Remover** apaga somente a versão escolhida do agente escolhido.
OAuth, tokens e credenciais não são armazenados no cache nem nos metadados.

Na Fase 1, Antigravity pode abrir uma conversa, responder como cérebro ou ser
consultado como participante de opinião. A resposta chega por streaming e a
sessão é retomada por conversa, participante e modelo. A Fase 2 adiciona a
ponte de `session/request_permission`: no modo Manual, o pedido seguro aparece
no card de permissão e a decisão de uma vez é devolvida ao agente; no modo
Automático, leituras e escritas dentro do workspace passam sem card depois da
validação de containment, e comandos explícitos da allowlist também passam.
Quando o agente envia uma sequência composta (&&) cujas cláusulas são
individualmente allowlisted e seguras, a plataforma não concede a sequência
silenciosamente: ela abre o **InteractionCard** para decisão humana. Comandos
perigosos/desconhecidos, paths externos e symlink escape continuam sendo
negados, sem ampliar a allowlist.
Listagens seguras como `ls -lh <arquivo>` também são aceitas somente com
flags explicitamente allowlisted e containment no workspace; variantes
recursivas ou comandos desconhecidos continuam sendo negados.
A Fase 3 habilita o runtime como implementador e revisor: o implementador pode
alterar o workspace pela ponte de permissões, enquanto o revisor fica em
leitura e validação. Escrita não usa `auto_edit`. O encerramento da
implementação continua dependendo da evidência em disco/prova da plataforma,
não de `end_turn`.

O status **Indisponível** diferencia CLI ausente, falha de autenticação e falta
de modelos anunciados. Se `usage`, cache ou tokens não forem publicados pelo
runtime, a plataforma mantém esses campos como indisponíveis e não estima um
valor fictício. Uma falha no Registry ou na instalação não altera Claude, Kiro,
Codex ou o fluxo de permissões já validado.

#### Limitação atual do catálogo ACP do Antigravity

**CONFIRMED (2026-08-30):** o `agy_acp_server.par` oficial, build
`agy_acp_server_20260818_01_RC01`, autenticado por `oauth-personal`, anunciou
exatamente estes 11 modelos através de `session/new`:

| ID | label | metadata (`description`) |
| --- | --- | --- |
| `gemini-3.7-flash-high` | `Gemini 3.7 Flash (High)` | `gemini-3.7-flash-high` |
| `gemini-3.7-flash-medium` | `Gemini 3.7 Flash (Medium)` | `gemini-3.7-flash-medium` |
| `gemini-3.7-flash-low` | `Gemini 3.7 Flash (Low)` | `gemini-3.7-flash-low` |
| `gemini-3.6-flash-high` | `Gemini 3.6 Flash (High)` | `gemini-3.6-flash-high` |
| `gemini-3.6-flash-medium` | `Gemini 3.6 Flash (Medium)` | `gemini-3.6-flash-medium` |
| `gemini-3.6-flash-low` | `Gemini 3.6 Flash (Low)` | `gemini-3.6-flash-low` |
| `gemini-3-flash-agent` | `Gemini 3.5 Flash (High)` | `gemini-3-flash-agent` |
| `gemini-3.5-flash-low` | `Gemini 3.5 Flash (Medium)` | `gemini-3.5-flash-low` |
| `gemini-3.5-flash-extra-low` | `Gemini 3.5 Flash (Low)` | `gemini-3.5-flash-extra-low` |
| `gemini-pro-agent` | `Gemini 3.1 Pro (High)` | `gemini-pro-agent` |
| `gemini-3.1-pro-low` | `Gemini 3.1 Pro (Low)` | `gemini-3.1-pro-low` |

A mesma lista foi confirmada, sem descarte, no parser/discovery, em
`/api/antigravity`, no catálogo unificado, nos filtros de `brain`,
`participant`, `implementer` e `reviewer`, e no `ModelPicker`. Não existe no
caminho do Antigravity filtro por `gemini`, prefixo de ID, provider ou enum.
`gemini-3.7-flash-medium` foi selecionado com sucesso por
`session/set_config_option`, com streaming e `end_turn` subsequentes.

**NOT ANNOUNCED:** Claude Sonnet 4.6, Claude Opus 4.6 e GPT-OSS 120B não foram
anunciados pelo runtime ACP atual. Isso não significa que sejam incompatíveis
com ACP em geral nem que não estejam disponíveis na conta; significa apenas
que não apareceram na sessão autenticada observada.

**NOT TESTED:** seleção de um modelo não-Gemini via `session/set_config_option`,
pois o runtime não forneceu um ID não-Gemini que pudesse ser enviado sem
inventar um valor.

**INFERRED:** o `agy` CLI/IDE pode expor um catálogo diferente. Isso não altera
o contrato observado do servidor ACP. A limitação é externa ao build ACP
testado, não um bug da plataforma. Nenhum ID não anunciado foi inventado ou
enviado ao runtime.

A evidência sanitizada está em
[`docs/antigravity-model-catalog-20260830.json`](docs/antigravity-model-catalog-20260830.json),
e o registro técnico completo está em
[`docs/PLANO-antigravity-adapter-chat.md`](docs/PLANO-antigravity-adapter-chat.md).
Há regressão automatizada para preservar futuros modelos não-Gemini caso sejam
anunciados pelo runtime.

#### Modelo e esforço no Antigravity

O catálogo de apresentação é normalizado em `web/src/lib/models.ts`, antes de
chegar ao `ModelPicker`. Variantes anunciadas que representam a mesma família
aparecem como um único modelo; o seletor de esforço mostra somente os níveis
que possuem uma variante real anunciada pelo `session/new`:

```text
Gemini 3.7 Flash
  Baixo  → gemini-3.7-flash-low
  Médio  → gemini-3.7-flash-medium
  Alto   → gemini-3.7-flash-high
```

Os IDs não são reconstruídos nem renomeados. A combinação família + esforço é
resolvida de volta para o ID ACP original e continua chegando ao Antigravity
por `session/set_config_option`. Famílias incompletas não ganham níveis
fictícios; o mesmo mecanismo é genérico para outros runtimes e preserva
modelos não-Gemini anunciados no futuro. A seleção persistida usa a família,
com leitura de chaves antigas por ID como compatibilidade. Quando a perna ACP
já possui uma sessão, trocar o esforço usa `session/set_config_option` nessa
mesma sessão; não há nova sessão apenas por trocar de variante.

### Consumo por mensagem

Uma mensagem em modo consenso não é uma chamada de API: é a preparação, até
cinco réplicas e, havendo acordo, a implementação — cada uma em sua própria
sessão técnica. As sessões efêmeras não gravam transcript em
`~/.claude/projects`, então não haveria como saber o que foram custando.

Por isso cada rodada reporta o que gastou. Abaixo da resposta aparece um cartão
recolhível com o custo parcial durante o debate e, ao final, o total da
mensagem: `Custo do turno: US$ 1,42 · 6 rodadas · 191.532 tokens de contexto ·
4.120 de saída`. O total é persistido no histórico e reaparece ao retomar a
conversa; abra o cartão para ver rodada a rodada.

Os valores vêm de `total_cost_usd` e `usage` do próprio Agent SDK. Numa
assinatura eles são a medida do consumo, não uma cobrança.

As réplicas rodam fora do harness do projeto — `systemPrompt` próprio,
`settingSources: []`, nenhuma ferramenta e nenhum servidor MCP. Uma réplica é um
único turno que só revê a posição já escrita: carregar CLAUDE.md, skills e
plugins custava mais do que a própria réplica (12.381 tokens de contexto contra
539 medidos neste projeto).

### Impeccable por projeto

Em **Ferramentas do projeto**, na barra lateral, use **Impeccable** para instalar
a skill de design no projeto aberto. Antes de executar qualquer comando, o
ClaudeBR mostra o caminho que será alterado e pede confirmação. A saída do
instalador aparece no próprio modal e a execução pode ser cancelada.

A instalação equivale ao comando oficial não interativo:

```text
npx --yes impeccable@3.5.0 install -y --providers=claude,codex --scope=project
```

Ela cria a variante do Claude em `.claude/skills/impeccable` e a variante do
Codex em `.agents/skills/impeccable`, além dos hooks locais suportados pelo
Impeccable. O ClaudeBR não usa `--force`: configurações e hooks não relacionados
devem ser preservados, e um manifesto inválido faz a instalação falhar em vez de
ser substituído silenciosamente.

Depois da instalação, reinicie Claude Code e Codex. No Codex, abra `/hooks` e
aprove o hook do projeto. O botão fica desabilitado quando as duas variantes já
estão instaladas.

### Mapa do código

Em **Ferramentas do projeto**, abra **Mapa do código** para consultar o índice
local do `code-review-graph` sem sair da conversa. O painel mostra se o índice
está sincronizado com o commit atual, data da última atualização, quantidade de
nós, arestas e arquivos, risco das mudanças, arquivos alterados e impactados,
prioridades de revisão, testes relacionados e lacunas de teste. A atividade de
Claude e Codex continua identificada separadamente no mesmo painel.

A consulta é somente leitura. **Atualizar grafo** é uma ação separada e
explícita, equivalente a:

```text
code-review-graph update --repo <projeto> --brief
```

A saída fica visível durante a atualização. O ClaudeBR limita tempo e tamanho da
resposta do processo; se a ferramenta ou o índice não estiver disponível, o
painel explica o problema e o chat continua funcionando normalmente.

### Permissões

Perguntas e permissões aparecem como cartões dentro da conversa, sem bloquear o
restante da interface com uma janela modal. Dependendo da sugestão fornecida pelo
Claude Code, uma solicitação pode oferecer:

- navegação pelas opções com as setas do teclado e seleção com `Enter` ou espaço;
- **Permitir uma vez**;
- **Permitir nesta sessão**;
- **Sempre neste projeto**;
- **Negar**, com um motivo opcional.

Para `Edit`, `Write` e alterações de notebook, o diálogo mostra uma prévia do
código. Linhas removidas aparecem em vermelho suave e linhas adicionadas em
verde, usando a paleta escura da interface. A mesma prévia permanece no histórico
do chat depois da execução.

### Arquivos

É possível anexar arquivos pelo botão **Arquivo** ou arrastando-os para a caixa
de mensagem. Capturas de imagem também podem ser coladas com `Ctrl+V`.

- imagens PNG, JPEG/JPG/JFIF, GIF e WebP, com até 5 MB;
- PDFs, com até 20 MB;
- texto e código, como Markdown, JSON, YAML, CSV, Java, TypeScript, Python e SQL,
  com até 2 MB.

São aceitos até dez arquivos por mensagem. Eles seguem para o runtime principal:
Claude e Codex recebem seus blocos nativos; o Kiro 2.19.0 recebe imagens e
texto/código no `session/prompt` ACP. O Kiro não anuncia suporte a PDF/documento
nesse contrato e retorna uma limitação explícita. O conteúdo não é enviado ao
Google Translate.

### Retomar uma sessão

Clique no cartão **Sessão** no topo e escolha uma conversa do projeto. O
histórico é carregado. Runtimes persistentes podem reutilizar o mesmo
`sessionId`; o Claude Code CLI integrado mantém um `sessionId` técnico separado
por conversa, papel, participante, modelo e esforço. Depois do primeiro turno,
uma nova invocação usa:

```text
claude --resume <session_id>
```

O CLI não usa `--continue`. Se a sessão não puder ser retomada, o adapter faz
um único fallback controlado para sessão nova e registra a causa. Sessões do
cérebro, participantes, implementador, revisor e Chat nunca são compartilhadas
entre papéis.

Se essa sessão já participou de um debate, o ClaudeBR também recupera o ID da
thread correspondente do Codex. As mensagens, atividades, raciocínio
disponibilizado e estados de consenso permanecem formatados no histórico visual.

Use **Iniciar nova conversa** para começar outra sessão. Isso não apaga os
históricos existentes.

## Comandos principais do Claude

Os comandos suportados pela instalação atual aparecem na barra lateral. Clique
em um comando ou digite-o na caixa de mensagem.

- `/compact`: resume o contexto da sessão; a interface mostra o progresso e,
  quando informado pelo SDK, a quantidade de tokens antes e depois;
- `/context`: mostra informações sobre o uso do contexto;
- `/review`: inicia a revisão de alterações;
- `/help`: mostra a ajuda disponibilizada pelo Claude Code.

Comandos personalizados instalados no Claude Code também aparecem na lista. A
disponibilidade exata depende da versão, dos plugins e das configurações locais.

## Desenvolvimento e testes

```text
npm run build     compila TypeScript para dist/
npm test          compila e executa os testes
npm run check     executa build e todos os testes
npm run dev       compila e abre a interface web
npm start         executa o build existente
npm run terminal  abre a interface antiga de terminal para diagnóstico
```

## Tradução e privacidade

Somente textos escritos pelo usuário são enviados à API pública e não oficial do
Google Translate: prompts comuns, argumentos de comandos `/`, respostas livres a
perguntas e motivos de recusa. Código, comandos, caminhos, URLs e identificadores
são protegidos por marcadores e restaurados depois. Anexos nunca são enviados ao
Google.

Respostas, perguntas, planos, descrições de permissão e saídas locais não passam
pelo Google nem por um modelo tradutor. O Claude Code recebe uma instrução de
sistema para produzi-los diretamente em português do Brasil. Isso elimina o custo
de tokens que existia ao traduzir toda a saída com outro modelo.

Textos de entrada grandes são divididos em blocos de até 3.500 bytes UTF-8. A API
pública do Google não possui garantia de disponibilidade e pode responder com
HTTP 429. Nesse caso, o ClaudeBR mostra um aviso e preserva o bloco original; a
sessão ainda consegue responder em português por causa da instrução de sistema.
Use `--no-translate` para não enviar prompts ao Google.

Considere a política de privacidade da sua organização antes de enviar conteúdo
sensível: o texto do prompt passa pelo Google e depois pelo provedor configurado
no Claude Code. Quando **Claude + Codex** estiver ativo, a tarefa traduzida e as
posições do debate também seguem para o provedor configurado no Codex; os anexos
continuam seguindo somente para o provedor do Claude Code.

O SQLite é usado para preservar o histórico visual formatado das sessões, não
para traduzir respostas. Em uma máquina Windows na qual o ClaudeBR não pode criar
o SQLite, execute o armazenamento isolado pelo Docker no WSL:

```bash
docker compose up -d translation-cache
curl http://localhost:4318/health
```

O volume `translation-cache-data`, gerenciado pelo Docker Compose, conserva o
banco entre reinícios do contêiner. A porta é publicada apenas em `127.0.0.1`,
sem exposição na rede local. No Windows, a aplicação usa automaticamente esse
serviço. Depois de atualizar o projeto, basta executar:

```powershell
npm install
claudebr
```

O nome legado `--translation-cache-url` foi mantido por compatibilidade e pode
substituir o endereço padrão quando necessário.

Nesse modo, o processo Windows não abre nem cria arquivo SQLite. O histórico
visual é mantido no SQLite e tem prioridade ao retomar uma sessão. Ele é
atualizado assim que cada mensagem nova aparece, sem
depender do `localStorage` do navegador. Na primeira retomada sem essa cópia, o
ClaudeBR reconstrói o visual diretamente do transcript. Mensagens novas guardam o
prompt original em português e a resposta direta do Claude exatamente como foram
mostrados.

Planos apresentados por `ExitPlanMode` seguem a mesma instrução em português e
são renderizados diretamente como Markdown, preservando espaços, quebras de linha
e termos técnicos. O comando legado `npm run terminal` usa o mesmo fluxo de
tradução somente da entrada.
