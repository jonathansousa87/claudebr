# claudebr

Interface web local para usar o Claude Code em português. O texto escrito no
chat é traduzido para inglês antes de chegar ao Claude. O Claude recebe uma
instrução fixa para produzir respostas, perguntas, planos e descrições em
português do Brasil, sem usar um segundo modelo para traduzir a saída.

O projeto usa a instalação e a autenticação local do Claude Code. Ele não
substitui o Claude Code e não exige uma chave de API adicional.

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

Nesse modo, o Claude primeiro investiga o projeto e formula uma posição sem
editar arquivos. O Codex recebe a tarefa e essa posição, investiga o mesmo
projeto em modo somente leitura e apresenta contrapontos. O diálogo pode durar
até três rodadas. Quando o Codex confirma explicitamente que concorda com a
posição revisada, o Claude conclui a tarefa pelo harness normal, respeitando o
modo ativo e todas as permissões do usuário. Se não houver acordo, a interface
mostra um impasse em vez de fingir consenso. Use **Somente Claude** para evitar a
latência e o consumo adicional de uma segunda execução.

O painel mostra os resumos de raciocínio e detalhes brutos que o app-server do
Codex efetivamente transmitir. Isso não expõe raciocínio interno oculto e pode
variar conforme o modelo e a configuração. Comandos locais iniciados por `/`,
como `/compact`, são tratados diretamente pelo Claude Code e não abrem debate.

O Codex atua apenas como cérebro de análise: recebe sandbox somente leitura e
política sem aprovação. Qualquer solicitação de comando privilegiado, alteração
de arquivo ou permissão adicional feita por ele é negada pelo ClaudeBR.
perguntas estruturadas (`mcpServer/elicitation/request`) de servidores MCP são
mostradas no chat para o usuário responder ou recusar; elas não concedem acesso
de escrita ao Codex.
Somente o Claude executa a solução final, passando pelo fluxo de permissões visível no
chat.

Se o Codex não responder, o ClaudeBR desiste da requisição, encerra o processo do
app-server e segue funcionando em **Somente Claude** — a interface nunca fica
travada esperando. A página abre sem aguardar essa verificação: o indicador do
Codex mostra **Verificando…** e passa a **Disponível** ou **Indisponível** assim
que a busca termina. Um prompt enviado antes disso roda somente com o Claude e
avisa no chat. A disponibilidade do Codex é medida uma única vez, na abertura do
servidor: se ele estiver ausente ou travado nesse momento, reinicie o `claudebr`
para tentar novamente depois de resolver o problema.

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
