# Tarefas: decomposição de `web-server.ts` e `app.js`

## 1. Backend: contratos e helpers

- [x] Extrair tipos e funções puras de anexos, permissões, histórico e previews.
- [x] Preservar reexports públicos do módulo anterior.
- [x] Rodar build e testes focados do servidor.

## 2. Backend: orquestração independente

- [x] Extrair o debate Claude ↔ Codex para módulo próprio.
- [x] Manter cancelamento, elicitação e eventos sem mudança.
- [x] Rodar build e testes focados de consenso.

## 3. Frontend: módulos coesos

- [x] Extrair controladores de mapa do código, modelos e interações.
- [x] Manter dependências DOM explícitas e sem estado duplicado.
- [x] Servir os módulos por allowlist e validar imports/sintaxe.

## 4. Verificação final

- [x] `npm run check` passa sem testes ignorados.
- [x] `git diff --check` passa.
- [x] Arquivos centrais diminuíram materialmente e os novos módulos têm foco.
- [x] Revisão de correção, legibilidade, arquitetura, segurança e desempenho sem bloqueadores.
- [ ] Aprovação humana antes de qualquer commit.
