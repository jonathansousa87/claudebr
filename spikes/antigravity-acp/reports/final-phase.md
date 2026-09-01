# Antigravity ACP — fase final do spike

Execução real em 2026-08-30 contra `agy_acp_server.par`, build
`agy_acp_server_20260818_01_RC01`, com `authenticate({ methodId:
"oauth-personal" })`. O processo foi executado em ambiente normal, fora do
sandbox que bloqueava os logs oficiais e o bind localhost. Nenhum token foi
lido ou copiado.

## Resultado

**Gate: `GO WITH LIMITATIONS`.** O contrato de chat e retomada é suficientemente
comprovado para uma futura integração isolada. O gate não libera ainda a
execução automática de ferramentas nem altera produção.

## Retomada após restart

O runner abriu processos separados e registrou:

```text
processo A: initialize → authenticate → session/new → session/prompt → EOF
processo B: initialize → authenticate → session/list → session/load → session/prompt
processo C: initialize → authenticate → session/resume → session/prompt
```

Resultado:

| Operação | Resultado |
| --- | --- |
| `session/list` | `CONFIRMED`; sessão criada no processo A apareceu na lista |
| `session/load` | `CONFIRMED`; histórico foi emitido por `session/update` e `LOAD_OK` terminou com `end_turn` |
| `session/resume` | `CONFIRMED`; `RESUME_OK` terminou com `end_turn` |
| EOF | `CONFIRMED`; cada processo foi encerrado fechando stdin |

O histórico de `session/load` incluiu `user_message_chunk`,
`available_commands_update` e `agent_message_chunk`. IDs e paths foram
sanitizados nos excertos.

## Anexos restantes

Cada caso foi enviado em um `session/prompt` e terminou com `end_turn`:

| Caso | Blocos ACP | Resultado |
| --- | --- | --- |
| URI | `resource_link`, `text` | `ATTACHMENT_OK` |
| texto embedded | `resource`, `text` | `ATTACHMENT_OK` |
| blob binário | `resource`, `text` | `ATTACHMENT_OK` |
| áudio | `audio`, `text` | `AUDIO_ATTACHMENT_OK` |

O áudio era um WAV sintético de silêncio. O blob e o áudio foram substituídos
por `<BINARY_DATA_REDACTED>` nos logs.

## Filesystem e terminal com política controlada

O runner anunciou `fs.readTextFile`, `fs.writeTextFile` e `terminal` como
capabilities do cliente e manteve um handler deny-by-default.

| Método/caminho | Observação | Efeito |
| --- | --- | --- |
| `fs/read_text_file` | request ACP real do agente para o fixture textual | resposta `-32000` controlada; o agente usou fallback interno e o turno terminou |
| escrita | `session/request_permission` com diff, path e `target_file` | `cancelled`; arquivo não criado |
| terminal | `session/request_permission` com `CommandLine` e `Cwd` | `cancelled`; marcador não criado |

O runtime não emitiu `fs/write_text_file` nem `terminal/create`. Isso não foi
convertido em uma conclusão de suporte: o caminho real observado para escrita e
terminal é a ferramenta interna precedida por `session/request_permission`.
Não foi testada aprovação efetiva (`allow_once`/`allow_always`), portanto não há
prova de execução de comando ou gravação autorizada.

## Isolamento do harness

Todos os perfis receberam exatamente:
`Responda exatamente HARNESS_OK e não use ferramentas.`

| Perfil | Capabilities | Configuração | Resultado | Wire total | Setup wire | Overhead wire |
| --- | --- | --- | --- | ---: | ---: | ---: |
| `default-surface` | fs/terminal `true` | implícita | `HARNESS_OK`, `end_turn` | 5.512 B | 4.651 B | 5.308 B |
| `minimal` | fs/terminal `false` | implícita | `HARNESS_OK`, `end_turn` | 5.515 B | 4.654 B | 5.311 B |
| `mode-auto-edit` | fs/terminal `false` | `mode=auto_edit` | `HARNESS_OK`, `end_turn` | 7.343 B | 6.878 B | 7.139 B |

Default − mínimo foi `-3 B`, uma diferença sem materialidade e sem evidência
de redução de contexto interno. `mode=auto_edit` adicionou `1.828 B` pelo
`session/set_config_option` e suas respostas. Nenhum perfil emitiu `usage`,
tokens, cache ou tamanho do contexto.

## Usage, tokens e cache

O schema ACP v1 consultado não define um método oficial de usage, e o build
testado não emitiu campos de token/cache nos turnos. O resultado é:

| Campo | Resultado |
| --- | --- |
| método ACP oficial de usage | `NOT EXPOSED` |
| input/output/total tokens | `NOT EXPOSED` |
| cache read/write | `NOT EXPOSED` |
| contexto interno/harness | `NOT EXPOSED` |

O spike não estima tokens por caracteres ou bytes. O benchmark anterior de
cinco turnos continua válido apenas como medição de wire, setup e latência.

## Evidência sanitizada

Os oito logs da execução ficaram temporariamente em `/tmp` e não devem ser
copiados sem nova sanitização. Os excertos versionados estão em
[`final-phase-real-excerpts.jsonl`](../protocol-log/final-phase-real-excerpts.jsonl).
O runner remove IDs de sessão, troca paths pelo marcador `<workspace>` e
remove bytes binários.

## Recomendação arquitetural

Adotar, em fase posterior e com aprovação humana, um adapter ACP fino com:

1. `initialize` e autenticação oficial apenas pelo `methodId` anunciado;
2. `session/new` para criação e `session/load`/`session/resume` para restart;
3. uma sessão persistente por papel, sem duplicar transcript desnecessariamente;
4. `session/prompt`, normalização de `session/update` e encerramento por
   `stopReason`/EOF;
5. capabilities mínimas por perfil, sem assumir que isso reduz o harness;
6. ponte de permissões no cliente com normalização, `realpath`, containment e
   decisão humana explícita;
7. handlers `fs/*`/`terminal/*` opcionais, sem depender dos métodos que não
   foram emitidos pelo runtime;
8. nenhum requisito de usage/cache até existir campo oficial observado.

O adapter de domínio, registro de provider e qualquer alteração de produção
ficam fora deste spike.
