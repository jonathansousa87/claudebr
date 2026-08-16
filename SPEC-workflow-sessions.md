# Spec: conversa lógica com sessões técnicas

Módulo: `workflow-sessions`
Status: implementado no Linux em 2026-08-16

## Decisão fundamental

Trocar de provedor **não** cria uma conversa visível nova. Separam-se dois
conceitos:

- **conversa lógica** do ClaudeBR: o que o usuário vê e retoma;
- **sessão técnica** do Claude Code: um `sessionId` dentro de um
  `CLAUDE_CONFIG_DIR` específico.

Uma conversa lógica contém várias pernas técnicas: a sessão da assinatura, a
sessão do OmniRoute e a thread Codex já mapeada.

```ts
export type TechnicalLeg = {
  providerId: 'primary' | 'implementer'
  modelId?: string          // ausente em perna legada; obrigatório no gateway
  resolvedModel?: string
  sessionId?: string
  createdAt: number
  lastUsedAt: number
  syncedThroughSeq: number
}

export type ConversationRecord = {
  version: 1
  conversationId: string
  activeProviderId?: 'primary' | 'implementer'
  activeModelId?: string
  codexThreadId?: string
  createdAt: number
  updatedAt: number
}
```

A perna é indexada por `providerId`. Trocar de modelo dentro do mesmo provedor
preserva a sessão técnica e aplica o `modelId` escolhido explicitamente; trocar
de provedor cria ou retoma a perna daquele perfil. Um `sessionId` nunca é usado
sob um `CLAUDE_CONFIG_DIR` diferente daquele que o criou.

## Armazenamento

O cache de traduções é um LRU de 10.000 entradas que pode ser remoto ou apenas
em memória. Ele não pode ser a fonte de verdade de conversa: histórico,
metadados e mapeamentos seriam expulsos de forma independente, produzindo um
registro válido que aponta para histórico inexistente.

O módulo usa um banco próprio em `~/.claudebr/workflow-sessions.sqlite`, com
`node:sqlite` (já usado em produção pelo cache), diretório `0700` e arquivo
`0600`. Symlink e arquivo não regular são recusados. As tabelas são
`workflow_conversations`, `workflow_legs` e `workflow_events`, com índice por
`sessionId`. Não há política LRU. Uma transição de transferência grava conversa,
perna, cursor e evento em uma única transação. Uma implementação em memória
serve aos testes.

## Eventos e cursor

Cada evento lógico recebe `seq` monotônico por conversa. O cursor da perna é
`syncedThroughSeq`, não um índice de array: assim o delta continua correto se o
histórico for migrado, podado ou reconstituído.

Eventos visíveis alimentam o histórico do navegador. Eventos internos
(`visible: false`) existem só para o handoff: resultados resumidos de
ferramentas, associados por `tool_use_id`.

## Marco de aceite da transferência

O cursor só avança com **evidência positiva de geração** pelo modelo na perna
alvo. Perda de contexto é definitiva; duplicação é recuperável.

```ts
function acceptedHandoff(message: SDKMessage): boolean {
  if (message.type === 'assistant') {
    if (message.message.usage.output_tokens <= 0) return false
    return message.error === undefined || message.error === 'max_output_tokens'
  }
  if (message.type === 'result' && message.subtype === 'success') {
    return message.usage.output_tokens > 0
  }
  return false
}
```

| Sinal | Aceite |
| --- | --- |
| `assistant` sem `error`, `output_tokens > 0` | sim |
| `assistant` com `max_output_tokens`, `output_tokens > 0` | sim |
| `result/success` com `output_tokens > 0` | sim |
| `result/success` com zero tokens | não |
| `assistant` com zero tokens, inclusive `aborted` | não |
| `system/init`, `api_retry`, `local_command_output` | não |
| demais categorias de `SDKAssistantMessageError` | não |

Justificativas verificadas na versão instalada: `initializationResult()` prova
apenas que o processo local iniciou, não que o gateway aceitou;
`local_command_output` é saída de comando local (`/usage`, `/voice`);
`max_output_tokens` também aparece como categoria de `StopFailureHookInput`,
portanto não prova geração sozinho; comandos com barra executam um turno
completo, então `result/success` sem tokens é alcançável.

`is_error` e `api_error_status` classificam a falha para o registro, mas não
invalidam um aceite já comprovado por `output_tokens > 0`: se houve geração, o
handoff foi consumido e o erro posterior pertence ao destino.

### Máquina em dois estágios

1. **Sessão criada** — primeiro `session_id` observado na perna alvo: grava
   apenas a identidade da perna, para não deixar sessões órfãs a cada tentativa.
   Cursor, provedor ativo e evento de transferência permanecem intactos.
2. **Transferência aceita** — primeiro sinal da tabela acima: avança
   `syncedThroughSeq`, troca provedor e modelo ativos e persiste
   `provider_transfer`.

Falha antes do estágio 2: persiste `provider_transfer_failed`, mantém perna
ativa e cursor, e conserva o destino selecionado para nova tentativa explícita.
Falha depois: a transferência permanece válida e persiste `provider_failure`.

## Handoff

O bloco de handoff é prefixado ao prompt real, no mesmo `query()`. Um turno
separado custaria uma rodada paga e poderia fazer o modelo agir antes da
instrução do usuário. Apenas a primeira chamada Claude do turno o recebe; as
rodadas seguintes do consenso retomam a mesma perna sem repetir o delta.

Ordem fixa: tarefa original, decisões, plano e status, mensagens e resultados
desde `syncedThroughSeq`, arquivos alterados, anexos indisponíveis e instrução
para reinspecionar `git diff`, plano e arquivos do projeto.

Orçamento global em caracteres e limite por categoria. A poda acontece na
granularidade de evento; dentro de um evento o corte respeita fronteira de linha
e nunca deixa uma cerca de código aberta. O conteúdo omitido é anunciado.
Raciocínio interno não é transferido. O histórico não é retraduzido. O prompt
atual não entra no delta.

## Segredos

Handoff é divulgação para um provedor diferente daquele que originou o conteúdo.
Por isso:

- resultados de leitura em caminhos sensíveis (`.env`, credenciais,
  `settings.json` de perfil) são **suprimidos**, não redigidos;
- todo texto persistido ou transferido passa por redação de formatos de segredo;
- endpoints privados são removidos de mensagens de erro antes da persistência e
  antes da renderização.

Minimizar o conteúdo persistido é a defesa estrutural; a redação por formato é
defesa em profundidade.

## Permissões

Permissões temporárias não são copiadas para outra sessão técnica. Ao retomar
uma sessão técnica anterior, valem as regras que o próprio Claude Code restaurar
para aquela sessão. Regras persistentes do projeto continuam vindo de
`settingSources`. O handoff nunca concede ferramenta.

## Retomada e migração

Ao reabrir, restaura `conversationId`, perna ativa, provedor e modelo ativos,
todas as pernas conhecidas, a thread Codex mapeada, os cursores, os eventos de
transferência e o histórico formatado.

Conversas anteriores a este módulo são migradas logicamente, de forma idempotente
e sem apagar a origem, em três níveis:

1. histórico visual e thread Codex do cache antigo;
2. transcript primário via SDK quando o cache não tiver histórico;
3. conversa mínima com metadados da sessão quando nem o transcript for legível.

A perna primária recebe o `sessionId` legado; `modelId` permanece ausente até ser
recuperado ou escolhido — `default` não é inventado. Nenhum arquivo de sessão é
copiado entre `~/.claude` e `~/.claudebr`.

## Enumeração

`listSessions()` do SDK não aceita diretório de configuração: sessões do perfil
implementador são invisíveis para ele. Portanto o store enumera as conversas
lógicas e o SDK apenas enriquece as pernas primárias com título, data e branch.
Sessões já vinculadas a uma conversa não aparecem duas vezes.

## Custo

O consenso usa uma preparação efêmera e até cinco réplicas efêmeras limitadas,
conforme `SPEC-consensus-budget.md`. Um consenso explicitamente alcançado é a
confirmação para transferir automaticamente a execução ao primeiro modelo
disponível do perfil implementador. Essa exceção não autoriza ferramentas: todas
as perguntas e permissões do turno de implementação continuam visíveis. Trocas
manuais e continuação depois de falha permanecem sob decisão do usuário.

## Estratégia de testes

Persistência: migra sessão antiga, mantém `conversationId`, persiste pernas
separadas, retoma a perna correta, não passa `sessionId` entre perfis, restaura
provedor e modelo após reiniciar.

Handoff: cria perna nova na primeira troca, reutiliza ao voltar, envia só o
delta, não avança o cursor quando o envio falha, limita o tamanho, preserva
termos técnicos, informa anexos indisponíveis e não duplica mensagens.

Aceite: `local_command_output` seguido de `result/success` com zero tokens
mantém o cursor intacto.

Permissões: não transfere permissão de uma vez, não concede ferramenta no
handoff, mantém apenas as regras persistentes já autorizadas no projeto.

Falhas: cota ou erro não apaga a conversa, o OmniRoute só é usado quando está
pronto, timeout do implementador não trava a interface e nenhum impasse dispara
uma troca.
