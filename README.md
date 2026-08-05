# claudebr

Interface web local para usar o Claude Code em português. O texto escrito no
chat é traduzido para inglês antes de chegar ao Claude; respostas, perguntas e
pedidos de permissão são apresentados em português.

O projeto usa a instalação e a autenticação local do Claude Code. Ele não
substitui o Claude Code e não exige uma chave de API adicional.

## Recursos

- chat local no navegador com Markdown, tabelas e blocos de código;
- tradução PT → EN dos prompts e EN → PT das respostas;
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

- Node.js 22 ou superior;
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

### Modos

O seletor **Modo** controla as permissões do próximo turno:

- **Manual**: pede confirmação para operações protegidas;
- **Aceitar edições**: aceita automaticamente alterações em arquivos;
- **Planejamento**: permite análise e criação de plano sem implementar mudanças;
- **Automático**: usa o classificador do Claude Code para decidir permissões.

O modo confirmado pelo Claude aparece em **Modo ativo**. O modo perigoso que
ignora todas as permissões não é exposto pela interface.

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

A tradução padrão usa o endpoint público do Google Translate. Textos grandes são
divididos por tamanho UTF-8 para evitar o limite de caracteres. As requisições são
enfileiradas; respostas HTTP `429` respeitam `Retry-After` e suspendem novas
chamadas temporariamente. A interface mostra um aviso quando isso acontece.

O Claude também recebe a instrução de responder nativamente em português. Assim,
se a tradução externa estiver bloqueada, a conversa continua em português sem
depender do fallback em inglês. Código, comandos, caminhos e URLs são substituídos
por marcadores antes da tradução e restaurados depois.

As imagens não são enviadas ao tradutor, mas são enviadas ao Claude. Não use a
tradução padrão ou o Claude com informações sensíveis sem avaliar esse fluxo.
