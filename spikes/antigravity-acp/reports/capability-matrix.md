# Antigravity ACP — capability matrix

Resultado real do build `agy_acp_server_20260818_01_RC01`, autenticado pelo
método oficial `oauth-personal`. Cada classificação descreve o que foi
observado no runtime; capability anunciada sem exercício continua apenas
`OBSERVED`.

| Capability | Resultado | Evidência |
| --- | --- | --- |
| `initialize` | `CONFIRMED` | response ACP v1 em todas as execuções reais |
| `initialized` | `OBSERVED` | execução autenticada sem a notificação criou sessão; necessidade geral não determinada |
| `authenticate` | `CONFIRMED` | `oauth-personal` respondeu `{}` |
| `session/new` | `CONFIRMED` após auth | sem auth retornou `-32000`; após auth criou sessão |
| `session/prompt` | `CONFIRMED` | quinze turnos do benchmark e cenários reais terminaram normalmente |
| `session/cancel` | `CONFIRMED` | prompt cancelado retornou `stopReason: "cancelled"` |
| `session/load` | `CONFIRMED` | após novo processo, `session/load` restaurou o histórico e o prompt terminou com `LOAD_OK`/`end_turn` |
| `session/list` | `CONFIRMED` | novo processo listou a sessão criada antes do restart |
| `session/resume` | `CONFIRMED` | novo processo retomou a sessão e o prompt terminou com `RESUME_OK`/`end_turn` |
| `session/set_mode` | `NOT TESTED` | método não chamado |
| `session/set_config_option` | `CONFIRMED` | `model` e `mode` aceitaram valores válidos; valor ACP foi string direta |
| modelo inválido | `CONFIRMED` como rejeição | ID inexistente retornou `-32602` e mensagem de modelo indisponível |
| `session/update` | `CONFIRMED` | chunks `agent_message_chunk`, tool calls e updates reais |
| `session/notification` | `NOT TESTED` no real | variante coberta somente pelo fake |
| filesystem ACP `fs/read_text_file` | `CONFIRMED` como request do agente | capabilities `true`; request real foi negado pelo handler e o agente fez fallback interno |
| filesystem ACP `fs/write_text_file` | `NOT OBSERVED` | escrita real usou a ferramenta interna e `session/request_permission`, não o método ACP |
| filesystem interno — leitura | `CONFIRMED` | `view_file` leu o arquivo criado e retornou `AUTO_EDIT_PROBE` |
| filesystem interno — escrita | `CONFIRMED` com `auto_edit` | arquivo `auto-edit-probe.txt` verificado em disco |
| `terminal/create` | `NOT OBSERVED` | o runtime não emitiu esse método no cenário; usou `session/request_permission` |
| terminal permitido | `NOT TESTED` | request real foi deliberadamente negado; nenhum comando foi executado |
| permission request de escrita | `CONFIRMED` | modo `default` pediu autorização com `TargetFile`; resposta foi deny |
| permission request de terminal | `CONFIRMED` | `CommandLine`/`Cwd` foram normalizados; resposta foi deny |
| `default` / confirmação | `CONFIRMED` | request chegou ao cliente; sem auto-aprovação |
| `auto_edit` | `CONFIRMED` | edição ocorreu sem request de permissão e foi verificada em disco |
| `yolo` | `OBSERVED` | anunciado em `session/new`, não exercitado |
| imagem PNG | `CONFIRMED` | imagem sintética interpretada em duas ordens de blocos |
| áudio | `CONFIRMED` | áudio WAV sintético enviado e prompt terminou com `AUDIO_ATTACHMENT_OK`/`end_turn` |
| `resource_link` | `CONFIRMED` | anexo textual por URI enviado e prompt terminou com `end_turn` |
| recurso textual embedded | `CONFIRMED` | `resource.text` enviado e prompt terminou com `end_turn` |
| blob binário embedded | `CONFIRMED` | `resource.blob` enviado e prompt terminou com `end_turn` |
| `embeddedContext` / anexos | `CONFIRMED` no recorte | quatro formas de anexo completaram; não generaliza MIME não testado |
| modelos | `CONFIRMED` | catálogo/default observados e troca por `session/set_config_option` aceita |

## Payloads reais relevantes

O pedido de edição trouxe os caminhos em três lugares:

```json
{
  "toolCall": {
    "kind": "edit",
    "content": [{"type": "diff", "path": "<workspace>/permission-probe.txt"}],
    "locations": [{"path": "<workspace>/permission-probe.txt"}],
    "rawInput": {"TargetFile": "<workspace>/permission-probe.txt"}
  }
}
```

O pedido de terminal trouxe campos específicos do Antigravity:

```json
{
  "toolCall": {
    "kind": "execute",
    "rawInput": {"CommandLine": "printf TERMINAL_PROBE", "Cwd": "<workspace>"}
  }
}
```

A leitura interna trouxe `rawInput.AbsolutePath`. O normalizador do spike
reconhece esses nomes, JSON em string ou objeto, e aplica containment por
`realpath` antes de qualquer callback de aprovação.

## Sessão, cancelamento e multimodalidade

- Cinco turnos consecutivos na mesma sessão e no mesmo processo terminaram com
  `end_turn`.
- Após `session/cancel`, um segundo `session/prompt` na mesma sessão respondeu
  `RECOVERED.` e terminou com `end_turn`.
- A imagem PNG sintética foi enviada como `image/png` em `image,text` e em
  `text,image`; ambas as respostas identificaram corretamente o retângulo
  vermelho.
- O shutdown bem-sucedido foi fechar stdin e aguardar EOF/`close`, com exit code
  `0`. Fechar imediatamente após cancelamento pode exigir a escalada defensiva
  para `SIGTERM`.

Os excertos wire reais, anotados por cenário, estão em
[`phase-next-real-excerpts.jsonl`](../protocol-log/phase-next-real-excerpts.jsonl).
O runner sanitiza os registros: IDs de sessão não são evidência contratual,
paths são reduzidos a `<workspace>` e bytes de imagem são substituídos por
`<BINARY_DATA_REDACTED>`.

## Fase final — execução real

Execução de 2026-08-30 contra o mesmo build, em ambiente normal com acesso à
autenticação oficial. O relatório e os JSONL completos ficaram em `/tmp` para
não versionar credenciais nem caminhos locais; os excertos sanitizados estão em
[`final-phase-real-excerpts.jsonl`](../protocol-log/final-phase-real-excerpts.jsonl).

| Grupo | Resultado observado |
| --- | --- |
| retomada | processo A criou e semeou a sessão; processo B listou/carregou; processo C retomou; `LOAD_OK` e `RESUME_OK` com `end_turn` |
| anexos | `resource_link`, `resource.text`, `resource.blob` e `audio/wav` terminaram com `end_turn` |
| filesystem | `fs/read_text_file` chegou como request e foi negado com `-32000`; o agente continuou e respondeu `FS_READ_OK` |
| escrita | request real `session/request_permission` com diff/path; resposta `cancelled`; arquivo não criado |
| terminal | request real `session/request_permission` com `CommandLine`/`Cwd`; resposta `cancelled`; marcador não criado |
| harness | perfil default: 5.512 B; mínimo: 5.515 B; mínimo + `mode=auto_edit`: 7.343 B |
| usage/cache | nenhum campo emitido; `usage`, tokens, cache e contexto interno ficaram indisponíveis |

O runtime não emitiu `fs/write_text_file` nem `terminal/create` no cenário de
teste. Isso é uma limitação observada do caminho usado pelo agente, não uma
permissão implícita: escrita e terminal foram tratados pelo pedido de
permissão, e o cliente permaneceu deny-by-default.
