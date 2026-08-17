# Plano: separar as instruções do card do prompt traduzido

## Problema

O botão **Ações** insere o texto do card direto na caixa de mensagem
(`web/prompt-library.js:37-51`, `prompt.setRangeText(...)`). No envio, todo o
conteúdo da caixa vai como um único campo `prompt` (`web/app.js:1263`), e o
servidor traduz esse conteúdo inteiro de pt→en antes de mandar ao modelo
(`src/web-server.ts:1138-1139`, `translateUserInput`). O mesmo acontece em
`/api/steer` (`src/web-server.ts:1006-1012`).

Os cinco templates de `web/prompt-library.js:1-27` já estão em inglês. Hoje eles
atravessam a API gratuita do Google sem necessidade.

São dois danos, e o segundo é o mais grave:

1. **Carga desnecessária.** O tradutor fatia o texto em pedaços de 3.500 bytes
   (`src/translator.ts:5`, `splitForTranslation`). Os templates têm entre ~480 e
   ~700 bytes. Dois cards mais um parágrafo em português costumam empurrar a
   requisição de um pedaço para dois — uma chamada HTTP extra por turno, numa
   API que já devolve 429 com frequência (há tratamento em `src/translator.ts:220`).
2. **Corrupção da instrução.** Traduzir en→(pt→en) desgasta diretivas precisas.
   `Do not implement yet.`, `Do not create a commit.` e `without modifying files`
   são exatamente o tipo de negação que a tradução automática enfraquece ou
   inverte. O card perde a função para a qual foi escrito.

## Contrato

- O texto do card **nunca** entra na caixa de mensagem e **nunca** passa pelo
  tradutor.
- Só o que o usuário digitou é traduzido.
- O modelo recebe as instruções e a tarefa em blocos rotulados e separados.
- Um turno sem card produz exatamente o prompt de hoje, byte a byte.
- Instrução sozinha não é pedido: sem texto digitado e sem anexo, o envio
  continua sendo recusado.
- Comando de barra (`/compact`, `/clear`…) ignora instruções: ele é tratado
  localmente pelo Claude Code e não deve receber bloco nenhum.

## Ordem que chega ao modelo

Instruções primeiro, tarefa por último:

```
INSTRUÇÕES SELECIONADAS:
Before modifying any files, read the project instructions and relevant
documentation. […] Do not implement yet.

Review the current uncommitted changes without modifying files. […]

TAREFA DO USUÁRIO:
Fix the login redirect that loses the query string.
```

Motivo: as instruções são o **método e as restrições**; o prompt do usuário é
**o que fazer**. Deixar a tarefa por último faz dela o contexto mais recente,
enquanto as restrições já estão estabelecidas antes. É também a convenção que o
projeto já usa — `consensusPreparationPrompt` termina em
`TAREFA DO USUÁRIO:\n${prompt}` (`src/web-protocol.ts:24-30`) e
`src/consensus-debate.ts:123-126,202-207` monta instrução → tarefa → posições na
mesma ordem. Seguir a convenção existente evita duas gramáticas de prompt no
mesmo produto.

## Fatias

Cada fatia entra com teste falhando primeiro. `npm run check` precisa passar ao
fim de cada uma, não só no fim do plano.

### Fatia 1 — composição do prompt (`src/web-protocol.ts`)

Nova função pura:

```ts
export function composeTurnPrompt(input: { instructions: string[]; task: string }): string
```

- Sem instruções, devolve `task` inalterado. **Este é o caso de regressão mais
  importante:** garante que turnos sem card não mudam em nada.
- Com instruções, devolve
  `INSTRUÇÕES SELECIONADAS:\n<i1>\n\n<i2>\n\nTAREFA DO USUÁRIO:\n<task>`.
- Descarta instruções vazias ou só com espaço.

Ajustar `consensusPreparationPrompt` para receber o texto **já composto** e
apenas concatená-lo ao preâmbulo, em vez de acrescentar o próprio rótulo
`TAREFA DO USUÁRIO:`. O rótulo passa a vir de `composeTurnPrompt`, que o emite
sempre — inclusive sem instruções — para o caminho de consenso. Confira os
testes existentes que casam com `/TAREFA DO USUÁRIO/` e mantenha-os verdes.

Testes (`src/web-protocol.test.ts` ou o arquivo de teste correspondente):
- sem instruções o resultado é idêntico à tarefa;
- com duas instruções, a ordem é instruções → tarefa e os rótulos aparecem uma
  única vez;
- instrução vazia não gera bloco nem linha em branco sobrando.

### Fatia 2 — o card deixa de entrar na caixa (`web/prompt-library.js`, `web/index.html`, `web/app.css`)

Trocar `insertPromptTemplate` por uma seleção com estado:

- guardar os templates escolhidos num `Map` por título (clicar duas vezes no
  mesmo card não duplica);
- renderizar cada escolha como um chip removível num container novo acima da
  caixa de mensagem (`<div id="composer-instructions">` em `web/index.html`,
  escondido quando vazio);
- cada chip tem o título visível e um botão `×` com `aria-label` explícito;
- exportar `selected()` (devolve `[{ title, prompt }]`) e `clear()`;
- ajustar a mensagem de status: hoje diz "Instrução adicionada. Revise o texto
  antes de enviar.", o que deixou de ser verdade — o texto não está mais lá para
  revisar. Use algo como "Instrução anexada ao envio."

Estilo: siga os tokens existentes em `web/app.css`. O padrão de chip mais
próximo já no arquivo é `.consensus-status` (linha 338); reaproveite as
variáveis, não invente paleta.

### Fatia 3 — transporte e tradução (`web/app.js`, `src/web-server.ts`, `src/web-protocol.ts`)

Cliente: incluir `instructions: promptLibrary.selected()` no corpo de
`/api/turn` (`web/app.js:1263`) e de `/api/steer` (`web/app.js:1213`). Limpar a
seleção com `clear()` **só depois** de a requisição ser aceita, para que um erro
de rede não apague o que o usuário escolheu.

Servidor, nos dois endpoints:

```ts
const instructions = parseInstructions(body.instructions)   // nova função pura
const promptToTranslate = rawPrompt || 'Analise os arquivos anexados.'
const task = await translateUserInput(translator, promptToTranslate)
const prompt = isSlashCommand ? task : composeTurnPrompt({ instructions, task })
```

`parseInstructions` valida e normaliza: aceita só array de objetos com `title` e
`prompt` string, descarta o resto sem lançar, limita a 5 instruções e cada uma a
2.000 caracteres. Não é fronteira de confiança nova — é o prompt do próprio
usuário —, mas um corpo malformado não pode derrubar o turno.

O `isSlashCommand` já existe como conceito em `src/web-server.ts:1543`
(`/^\s*\//.test(rawPrompt)`). Extraia para uma função nomeada e use nos dois
lugares em vez de repetir a regex.

Testes (`src/web-server.test.ts`, com `scriptedQuery` + `captured`):
- **o teste que o usuário pediu:** com uma instrução e um prompt em português, o
  tradutor recebe **apenas** o texto em português — verifique registrando as
  chamadas do `Translator` injetado, não só o prompt final;
- o prompt capturado traz a instrução antes da tarefa;
- sem instruções, o prompt capturado é idêntico ao de hoje;
- `/compact` com instrução selecionada não recebe bloco de instrução;
- `instructions` malformado (string, número, objeto solto) não quebra o turno;
- só instrução, sem texto digitado e sem anexo, ainda devolve 400.

### Fatia 4 — histórico e exibição (`src/web-server.ts`, `web/app.js`)

O evento `user` persistido hoje guarda `promptToTranslate`
(`src/web-server.ts:1147-1158`). Manter isso: o histórico deve continuar
mostrando o português que o usuário escreveu. Acrescentar ao payload
`instructions: string[]` com os **títulos** escolhidos, e renderizá-los como
chips discretos na bolha da mensagem, em `addUserMessage` e em `renderHistory`
(`web/app.js:909-925`).

Não altere `buildHandoff`: o bloco de instrução não precisa atravessar a troca
de provedor, porque a resposta que ele produziu já atravessa.

### Fatia 5 — propagação ao consenso (`src/consensus-debate.ts`, `src/web-server.ts`)

Só entre nesta fatia com as anteriores verdes.

Hoje `runConsensusDebate` recebe `prompt` e o corta em 2.000 caracteres como
"Tarefa original do usuário" (`src/consensus-debate.ts:20,124`). Se o texto
composto for passado inteiro nesse campo, o corte cai no fim — ou seja, **na
tarefa**, que é a parte que não pode sumir.

Portanto: passe `instructions` e `prompt` como campos **separados** em
`ConsensusDebate` e corte cada um com seu próprio limite
(`INSTRUCTION_CHARS = 1_500`, mantendo `ORIGINAL_TASK_CHARS = 2_000`). Monte o
prompt do Codex da rodada 1 e o prompt de réplica
(`src/consensus-debate.ts:202-207`) com um bloco `INSTRUÇÕES SELECIONADAS:`
próprio, antes de `TAREFA ORIGINAL:`.

Testes:
- a instrução chega ao Codex na rodada 1 e às réplicas;
- uma instrução longa não come o espaço da tarefa: as duas aparecem cortadas nos
  seus próprios limites;
- debate sem instrução produz exatamente os prompts de hoje.

## Não-objetivos

- Não mexer no catálogo de templates nem no texto dos cinco cards.
- Não traduzir instrução em hipótese alguma, nem mesmo se o usuário escrever uma
  própria no futuro.
- Não alterar `buildHandoff`, orçamento, políticas de rodada ou o fluxo de
  escolha do implementador.
- Não editar a caixa de mensagem programaticamente em nenhum ponto novo.

## Verificação

- `npm run check` verde ao fim de cada fatia (217 testes hoje; o plano
  acrescenta ~15).
- `git diff --check` limpo.
- Verificação manual no navegador: escolher dois cards, digitar uma frase em
  português, enviar, e conferir que a mensagem no chat mostra o português
  digitado com os chips dos títulos — e que o texto inglês dos cards nunca
  apareceu na caixa.
