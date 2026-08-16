# Spec: orçamento seguro do consenso

## Objetivo

Impedir que uma rodada visual do consenso Claude ↔ Codex abra um laço pago e
ilimitado sobre o histórico inteiro da sessão. O consenso produz um plano
compacto e, quando há acordo, transfere automaticamente a execução ao primeiro
modelo disponível do perfil OmniRoute.

## Contrato

- A preparação do Claude usa uma sessão técnica efêmera, somente leitura,
  limitada por turnos e orçamento.
- Réplicas do Claude usam sessão efêmera, nenhuma ferramenta, um turno e
  orçamento próprio.
- A tarefa original é enviada ao Codex apenas na primeira rodada; a thread
  retomada conserva o restante do debate.
- Posições inseridas em prompts são limitadas antes do envio.
- O debate dura no máximo seis rodadas. Um impasse não inicia implementação.
- Alcançar consenso inicia uma única execução no primeiro modelo registrado e
  disponível do perfil OmniRoute; o modelo da assinatura não implementa.
- A troca para OmniRoute mantém a conversa lógica, mas usa uma perna técnica
  separada e o handoff limitado existente. Nenhum `sessionId` ou credencial da
  assinatura é transferido.
- O implementador recebe o plano acordado e a ordem para continuar sem repetir
  a análise. O seletor visual passa para esse modelo e para **Somente Claude**.
- Se o perfil ou o catálogo OmniRoute estiver indisponível, o fluxo para com um
  aviso. Não existe fallback automático para Opus.
- Perguntas e permissões do implementador continuam no fluxo interativo normal;
  nenhuma ferramenta é autorizada automaticamente.

## Verificação

- Testes provam que acordo abre exatamente um turno persistente no implementador
  OmniRoute e que impasse não abre esse turno.
- Testes provam políticas efêmeras e sem ferramentas nas réplicas.
- Testes provam que a tarefa original não é repetida ao Codex.
- Testes provam limites de tamanho nas posições.
- `npm run check` e `git diff --check` passam.

## Limites

- Nenhuma permissão é concedida automaticamente.
- Turnos normais com consenso desligado continuam usando o harness completo.
- O loop autônomo externo continua fora do escopo.
