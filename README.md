# claudebr

Interface web local para usar o Claude Code em português. O texto escrito no
chat é traduzido para inglês antes de chegar ao Claude; respostas, perguntas e
pedidos de permissão são apresentados em português.

O projeto usa a instalação e a autenticação local do Claude Code. Ele não
substitui o Claude Code e não exige uma chave de API adicional.

## Recursos

- chat local no navegador com Markdown, tabelas e blocos de código;
- tradução PT → EN dos prompts e EN → PT das respostas por um modelo econômico
  selecionável;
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
- snapshot visual local no navegador para restaurar exatamente cores, cartões e
  decisões das sessões usadas pela interface web;
- imagens por arquivo, `Ctrl+V` ou arrastar e soltar;
- progresso visual durante `/compact`;
- prévia das alterações de código com remoções e adições destacadas;
- suporte a Linux e Windows/PowerShell.

## Requisitos

- Node.js 22.13 ou superior;
- npm;
- Claude Code instalado e autenticado.

Confirme as instalações:

```text
node --version
npm --version
claude --version
claude auth status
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
--translation-model <modelo>  modelo de tradução inicial
--translation-cache-url <URL>  serviço de cache SQLite local, por exemplo http://localhost:4318
--port <porta>     porta do servidor local; padrão 4317
--no-open          inicia sem abrir o navegador
--no-translate     desativa a tradução de texto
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

Escreva normalmente em português. O prompt é traduzido para inglês, enviado ao
Claude e a resposta volta traduzida para português.

O seletor **Modelo** fica na caixa de mensagem. A interface mostra o modelo
solicitado e o nome reportado pela API abaixo de cada nova resposta. Perguntar ao
próprio modelo “qual modelo você é?” não é uma verificação confiável. Quando um
proxy ou roteador compatível com a API Anthropic está configurado, como o
OmniRoute, o nome devolvido pela API também pode ser apenas um identificador
lógico: somente os registros do roteador confirmam o backend físico escolhido.

O seletor **Tradutor** escolhe um modelo separado apenas para traduzir prompts,
respostas, perguntas e justificativas de permissão. Ele mostra o mesmo catálogo
de modelos disponibilizado pelo Claude Code e pelo roteador configurado. Assim,
um combo econômico criado no OmniRoute aparecerá automaticamente na lista, sem
precisar alterar o ClaudeBR.

A escolha fica salva neste navegador e pode ser alterada entre turnos. A opção
**Padrão do settings.json** usa o modelo padrão configurado no Claude Code. Para
definir diretamente um modelo ou alias inicial ao iniciar o servidor, use, por
exemplo:

```text
claudebr --translation-model meu-combo-traducao
```

Por exemplo, se o `settings.json` mapear
`ANTHROPIC_DEFAULT_FABLE_MODEL` para `traducao`, escolha **Fable** no campo
**Tradutor**. Esse alias será resolvido pelo Claude Code para o combo `traducao`.
O campo **Modelo** é independente; nele você pode manter **Sonnet**, **Opus** ou
outro modelo para o trabalho principal.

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

### Imagens

É possível anexar uma imagem de três maneiras:

- botão **Imagem**;
- colar uma captura com `Ctrl+V`;
- arrastar arquivos para a caixa de mensagem.

São aceitas até cinco imagens de 5 MB cada nos formatos PNG, JPEG/JPG/JFIF, GIF
e WebP. As imagens seguem diretamente para o Claude como conteúdo multimodal;
somente o texto é enviado ao tradutor.

### Retomar uma sessão

Clique no cartão **Sessão** no topo e escolha uma conversa do projeto. O
histórico é carregado e a próxima mensagem usa o mesmo `sessionId`, como em:

```text
claude --resume
```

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

A interface web usa o modelo escolhido no seletor **Tradutor** por meio da mesma
configuração local do Claude Code, incluindo roteadores configurados no
`settings.json`, como o OmniRoute. O modelo principal recebe o prompt em inglês;
a resposta dele é traduzida de volta para português pelo modelo econômico.

As traduções usam sessões efêmeras, sem ferramentas, e são enfileiradas para não
sobrecarregar o roteador. Textos grandes são divididos em blocos de até 24 KB e
traduções concluídas são mantidas em um cache SQLite local persistente, com
descarte automático das entradas mais antigas. Assim, retomar uma sessão ou
reiniciar o ClaudeBR não consome tokens traduzindo novamente o mesmo texto. O
código, comandos, caminhos e URLs são substituídos por marcadores antes da
tradução e restaurados depois. Se o tradutor falhar, a interface avisa e preserva
o texto original; essa falha não é guardada no cache, permitindo uma nova tentativa.

O banco guarda no máximo 10 mil traduções. Sem configuração adicional, ele fica
em `%LOCALAPPDATA%\claudebr\translations.sqlite` no Windows ou em
`${XDG_CACHE_HOME:-~/.cache}/claudebr/translations.sqlite` no Linux.

As chaves usam JSON e hash SHA-256, sem caracteres NUL. Bancos criados pela
primeira versão do cache são compatíveis: as traduções antigas são recuperadas pelo
hash preservado e migradas automaticamente na primeira leitura.

Em uma máquina Windows na qual o ClaudeBR não pode criar o SQLite, execute o cache
isolado pelo Docker no WSL:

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

O argumento `--translation-cache-url` continua disponível para substituir o
endereço padrão quando necessário.

Nesse modo, o processo Windows não abre nem cria arquivo SQLite. O cache passa a
ser obrigatório: se o contêiner estiver indisponível, o ClaudeBR interrompe a
tradução antes de chamar o modelo, evitando consumo acidental de tokens.

Os snapshots compatíveis no armazenamento do navegador continuam tendo prioridade.
Ao retomar uma dessas sessões, o servidor nem percorre nem traduz o
histórico novamente. O SQLite cobre retomadas sem snapshot e conserva o resultado
para as próximas execuções. Retomar uma sessão nunca chama o modelo tradutor: se
um trecho antigo não estiver no snapshot nem no SQLite, ele aparece no idioma
original com um aviso, sem consumir tokens.

O snapshot visual possui versão própria. Mudanças incompatíveis no formato do
cache invalidam apenas o snapshot antigo; a conversa é reconstruída pelo SQLite e
um novo snapshot é salvo automaticamente.

Durante as interações novas, tanto cada resposta traduzida quanto a associação
entre o prompt em inglês do transcript e o texto original em português são gravadas
no SQLite. Por isso, essas mensagens novas reaparecem em português ao retomar a
sessão, sem chamar novamente o tradutor.

Planos apresentados por `ExitPlanMode` já seguem as instruções em português da
sessão e são renderizados diretamente como Markdown. Eles não passam novamente
pelo tradutor, preservando espaços, quebras de linha e termos técnicos.

As imagens não são enviadas ao modelo tradutor, mas são enviadas ao modelo
principal. Prompts, respostas, perguntas e descrições de permissão passam pelo
tradutor selecionado. Avalie esse fluxo antes de usar informações sensíveis.

O comando legado `npm run terminal` ainda usa o tradutor público do Google; a
seleção de modelos descrita acima se aplica à interface web.
