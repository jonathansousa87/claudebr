# Spec: catálogo de modelos por papel

Módulo: `role-models`
Status: implementado no Linux em 2026-08-16

## Objetivo

Publicar um catálogo de modelos **agrupado por provedor**, de modo que a
interface possa oferecer, no mesmo seletor, os modelos da assinatura Anthropic e
os modelos do gateway OmniRoute sem misturar as origens nem esconder quem será
cobrado.

O módulo não executa turnos e não decide provedor: ele resolve identidade,
valida seleção e mantém o registro local de modelos do perfil implementador.

## Identidade composta

Um modelo nunca é identificado apenas por `modelId`: dois provedores podem
anunciar o mesmo identificador. A identidade é sempre `providerId + modelId`.

```ts
export type ProviderModelOption = {
  providerId: 'primary' | 'implementer'
  modelId: string
  label: string
  resolvedModel?: string
  source: 'sdk' | 'gateway' | 'local'
}
```

`source` registra a origem da linha:

- `sdk` — veio de `initializationResult().models` daquele perfil;
- `local` — veio de `models.json` do perfil implementador;
- `gateway` — **reservado**. Só pode ser emitido quando houver evidência
  estruturada de origem. O `ModelInfo` do SDK instalado não possui campo de
  origem, portanto hoje nenhuma linha recebe esse valor. Origem nunca é inferida
  por prefixo, nome ou descrição.

## Regras do catálogo

1. Deduplicação acontece **apenas dentro do mesmo `providerId`**, por `modelId`.
   Precedência `local > sdk`: o rótulo escolhido pelo usuário vence o genérico.
2. O grupo da assinatura publica as linhas do SDK do perfil principal,
   inclusive `default`.
3. O grupo do gateway publica as entradas de `models.json` e as linhas do SDK do
   perfil implementador, **exceto `default`**. A linha `default` sob gateway
   resolve para um alias caro no roteador; removê-la do seletor torna o fallback
   silencioso impossível por construção.
4. `modelId` vazio é recusado para o perfil implementador.
5. Um grupo cujo perfil não está pronto continua sendo publicado, com `ready:
   false` e a categoria da falha, para que a interface explique em vez de
   esconder.

## Registro local

Caminho fixo, conhecido pelo backend:
`~/.claudebr/profiles/implementer/models.json`. O navegador nunca envia caminho;
envia apenas dados de modelo.

```json
[
  { "id": "deepseek", "label": "DeepSeek Flash V4" },
  { "id": "minimax", "label": "MiniMax" }
]
```

Validação:

- arquivo até 64 KiB e no máximo 32 entradas;
- `id` casando `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`;
- `label` com 1 a 80 caracteres;
- ids duplicados ou vazios recusados;
- qualquer chave que aparente segredo (`token`, `key`, `secret`, `password`,
  `auth`) **recusa a entrada** em vez de sanitizá-la em silêncio;
- arquivo ausente: o perfil segue utilizável com lista vazia;
- arquivo inválido: o perfil segue utilizável e o grupo recebe
  `issue: 'invalid-models-file'`.

Escrita: arquivo temporário no mesmo diretório com modo `0600`, seguido de
`rename`. Symlink e arquivo não regular são recusados antes da leitura e antes
da escrita. Nenhuma gravação acontece sem ação explícita do usuário, e
`settings.json` nunca é alterado.

## Limites

### Sempre fazer

- Tratar o navegador como entrada não confiável: ele escolhe IDs conhecidos.
- Preservar a origem de cada modelo ao combinar catálogos.
- Recusar seleção desconhecida antes de iniciar qualquer chamada paga.

### Nunca fazer

- Guardar token, endpoint ou conteúdo de `settings.json` neste registro.
- Aceitar caminho vindo do navegador.
- Inferir `source: 'gateway'` por heurística de nome.
- Oferecer `default` no grupo do gateway.

## Discrepância registrada

A documentação oficial descreve que um gateway pode preencher o seletor a partir
de `/v1/models` e que, sob `ANTHROPIC_BASE_URL` personalizado, identificadores de
modelo são repassados sem validação prévia. O enunciado desta entrega afirmava
que a descoberta automática inclui apenas IDs iniciados por `claude` ou
`anthropic`; essa restrição **não foi confirmada** na versão instalada.

O que foi verificado em `@anthropic-ai/claude-agent-sdk` `0.3.222`:

- os nomes `CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY`,
  `ANTHROPIC_CUSTOM_MODEL_OPTION` e `ANTHROPIC_DEFAULT_*_MODEL` existem no
  bundle;
- `ModelInfo` não possui campo de origem;
- nenhum contrato de filtro por prefixo foi encontrado.

Por isso o registro local continua necessário e nenhuma heurística de prefixo é
implementada.

## Estratégia de testes

1. Catálogos combinados preservam `providerId` de cada linha.
2. Deduplicação ocorre só dentro do provedor; o mesmo `modelId` em provedores
   diferentes gera duas opções.
3. Vários modelos locais são aceitos e ordenados antes das linhas do SDK.
4. `models.json` inválido não derruba o perfil e produz diagnóstico específico.
5. Nenhum DTO contém token, endpoint ou conteúdo de `settings.json`.
6. `providerId`/`modelId` desconhecido é recusado.
7. O grupo do gateway nunca contém `default`.
