# Plano — Fase 3 do adapter Antigravity

## Objetivo

Habilitar o Antigravity como implementador e revisor no fluxo da plataforma,
reutilizando o adapter ACP já validado e preservando as regras de permissão,
prova e encerramento existentes.

## Escopo

1. Expor o runtime nos papéis `implementer` e `reviewer` pela matriz/catalogo.
2. Disparar implementação Antigravity pelo contrato comum da plataforma.
3. Disparar revisão Antigravity com leitura e terminal de validação allowlisted;
   escrita e comandos mutantes devem continuar negados.
4. Cobrir seleção, dispatch, permissões e regressões dos runtimes existentes.
5. Atualizar documentação e registrar o gate sem inventar E2E real não
   executado.

## Critérios de aceitação

- `ROLE_MATRIX` e os catálogos oferecem Antigravity para implementador/revisor.
- Implementador usa `AntigravityAdapter`, respeita o modo de permissão e só
  considera a implementação concluída após a prova da plataforma.
- Revisor não pode escrever nem executar comandos mutantes, mesmo quando o
  modo de interação for manual.
- Claude, Codex e Kiro mantêm seus dispatches e contratos atuais.
- `npm run check` permanece verde.
- O gate documenta separadamente a cobertura automatizada e qualquer E2E real
  ainda dependente de execução no ambiente autenticado do usuário.

## Fora de escopo

- Alterações em `spikes/antigravity-acp/`.
- Mudanças no transporte ACP ou na autenticação oficial.
- `auto_edit`, `yolo`, bypass de permissões ou comandos inventados.
- Fase 4 e merge/commit da entrega.
