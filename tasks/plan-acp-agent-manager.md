# Plano de implementação: Fase 2.5 — ACP Agent Manager

## Objetivo

Substituir a dependência de `agy_acp_server.par` no `PATH` por uma camada
genérica que consulta o ACP Registry, instala distribuições binary em cache
persistente e resolve o executável gerenciado antes do fallback do `PATH`.
Antigravity será o primeiro consumidor; seu adapter continuará responsável
somente pelo protocolo ACP e pela autenticação oficial do agente.

## Decisões

- A fonte padrão é o índice oficial do ACP Registry; o manifesto é validado
  antes de qualquer download e o Antigravity só aceita o agente
  `antigravity-acp`.
- A implementação inicial suporta a distribuição `binary`; o tipo de
  distribuição fica modelado como união para permitir outras no futuro, sem
  instalar `npx`/`uvx` nesta fase.
- O cache usa `XDG_DATA_HOME` ou `~/.local/share`, sob
  `claudebr/agents/<agentId>/<version>/<platform>/`, e cada instalação possui
  `install.json` sanitizado.
- Instalação e atualização são ações explícitas; a descoberta não baixa nada.
  A versão já instalada é pinada e nunca é substituída automaticamente.
- Download e extração ocorrem fora do destino final; promoção e remoção usam
  operações atômicas/limitadas ao diretório do agente.

## Tarefas

### Fase A — contrato e registro

- [x] Criar tipos, parser e cliente do Registry com validação de manifesto,
  plataforma/arquitetura e distribuição binary.
- [x] Criar testes RED/GREEN para manifestos válidos, inválidos, agente não
  permitido e plataforma não suportada.

### Fase B — cache e ciclo de vida

- [x] Implementar `status`, `install`, `update`, `remove` e
  `resolveExecutable` com cache persistente, checksum e promoção segura.
- [x] Testar interrupção/corrupção, novo processo, pin, atualização explícita,
  remoção isolada e ausência de segredos.

### Checkpoint — manager isolado

- [x] Testes focados e build passam.
- [x] Nenhuma operação escreve no destino final antes da validação completa.

### Fase C — integração Antigravity

- [x] Resolver o binário gerenciado antes do `PATH` em discovery e adapter.
- [x] Adicionar endpoints de status/manifesto/instalação/atualização/remoção,
  sem download durante discovery.
- [x] Preservar `initialize`, `authenticate`, `session/new`, streaming,
  permissões e shutdown já validados.

### Fase D — UI e documentação

- [x] Exibir `Não instalado` + `Instalar`, `Disponível` + versão e
  `Atualização disponível` sem autoatualizar.
- [x] Testar o fluxo UI com API fake e atualizar README/plano.

### Checkpoint final

- [x] `npm run check` passa sem regressões em Claude/Kiro/Codex.
- [x] Cache gerenciado resolve após novo processo sem `/tmp`/`PATH` manual.
- [x] InteractionCard continua usando a ponte de interação existente.
- [x] Parar para aprovação humana; não iniciar a Fase 3.

## Riscos

| Risco | Mitigação |
|---|---|
| Manifesto remoto muda ou está inválido | validação estrita e erro seguro; instalação não começa |
| Archive malicioso ou corrompido | URL HTTPS do manifesto, checksum quando publicado, hash observado e promoção após validação |
| Zip path traversal | extrator próprio limitado a entradas relativas e destino temporário |
| Download interrompido | temporário isolado; destino final não é criado/promovido |
| Credencial aparecer em logs | logs/metadados em allowlist pública, sem ambiente ou payload ACP |
| Runtime antigo depender do `PATH` | fallback permanece depois do cache gerenciado |
