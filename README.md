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
- retomada conjunta: cada sessão do Claude mantém sua própria thread persistente do Codex;
- raciocínio resumido e atividades do Codex exibidos no mesmo histórico, quando disponibilizados;
- instalação por projeto do Impeccable para Claude Code e Codex, com confirmação e progresso visível;
- tradução em blocos para não perder contextos grandes;
- preservação de código, caminhos, URLs, comandos e identificadores;
- perguntas interativas do `AskUserQuestion`;
- permissões por ação, por sessão ou persistentes no projeto;
- modos Manual, Aceitar edições, Planejamento e Automático;
- modos **Chat** (conversa livre, agentes opcionais) e **Consenso** (debate,
  plano e implementação), alternáveis a qualquer momento sem perder contexto;
- seleção dos modelos disponíveis no Claude Code e no `settings.json`;
- lista dos comandos `/` disponíveis na instalação atual;
- retomada de sessões anteriores, equivalente a `claude --resume`;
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
e só o que aconteceu enquanto ela esteve inativa é reenviado.

O cursor de sincronização só avança quando o modelo de destino realmente gera
tokens. Se o gateway recusar a chamada, a perna ativa, o cursor e o histórico
ficam como estavam e o chat mostra `Transferência não concluída`. Perder o
contexto é definitivo; reenviá-lo apenas duplica.

Permissões concedidas apenas "nesta sessão" não acompanham a transferência. Ao
retomar uma sessão técnica anterior, valem as regras que o próprio Claude Code
restaurar para ela. As regras persistentes do projeto continuam vindo das fontes
de configuração.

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

### Modos

O seletor **Modo** controla as permissões do próximo turno:

- **Manual**: pede confirmação para operações protegidas;
- **Aceitar edições**: aceita automaticamente alterações em arquivos;
- **Planejamento**: permite análise e criação de plano sem implementar mudanças;
- **Automático**: usa o classificador do Claude Code para decidir permissões.

O modo confirmado pelo Claude aparece em **Modo ativo**. O modo perigoso que
ignora todas as permissões não é exposto pela interface.

O modo pode ser alterado enquanto o Claude está trabalhando; a mudança é enviada
ao `query` ativo e vale para as próximas decisões. Uma permissão que já estiver
aberta ainda precisa ser respondida. **Aceitar edições** aprova automaticamente
somente ferramentas de edição, e **Automático** ainda pode solicitar confirmação
para ações consideradas sensíveis.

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

Alcançado o consenso, os **Revisores** selecionados (0, 1 ou 2, do catálogo
Claude/OmniRoute) rodam em sequência, cada um numa sessão efêmera sem
ferramentas, e o parecer, o provedor, o modelo e o custo de cada um aparecem no
histórico. Depois a interface pergunta como seguir: **implementar**, **abrir um
novo debate** com os pareceres como contexto, ou **manter só o plano**. Se não
houver acordo, o último plano válido fica guardado como um **rascunho sem
consenso**, marcado com a rodada de origem — e só uma escolha explícita
("Implementar rascunho sem consenso") o entrega a um implementador, com o aviso
de que não houve acordo.

Em qualquer caminho, implementar **para e pergunta** quem executa: aparece um
cartão com os modelos prontos dos três grupos — assinatura, OmniRoute e Codex —
e a opção **Só o plano, não implementar**. Nada é executado antes da sua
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
implementadores Claude/OmniRoute executam pelo harness normal do Claude Code,
também passando pelo fluxo de permissões.

Se o Codex não responder, o ClaudeBR desiste da requisição, encerra o processo do
app-server e segue funcionando em **Somente Claude** — a interface nunca fica
travada esperando. A página abre sem aguardar essa verificação: o indicador do
Codex mostra **Verificando…** e passa a **Disponível** ou **Indisponível** assim
que a busca termina. Um prompt enviado antes disso roda somente com o Claude e
avisa no chat. A disponibilidade do Codex é medida uma única vez, na abertura do
servidor: se ele estiver ausente ou travado nesse momento, reinicie o `claudebr`
para tentar novamente depois de resolver o problema.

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

São aceitos até dez arquivos por mensagem. Eles seguem diretamente para o Claude;
seu conteúdo não é enviado ao Google Translate.

### Retomar uma sessão

Clique no cartão **Sessão** no topo e escolha uma conversa do projeto. O
histórico é carregado e a próxima mensagem usa o mesmo `sessionId`, como em:

```text
claude --resume
```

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
