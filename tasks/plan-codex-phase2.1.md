# Plano de hardening — Codex App Server, Fase 2.1

## Escopo aprovado

Auditar somente a ponte de permissões do Codex App Server oficial via stdio
JSONL, usando o repositório `system_prompts_leaks/OpenAI/Codex` como fonte
secundária de hipóteses. Não iniciar a Fase 3, não criar SDK/ACP e não alterar
o workflow de produção além de correções necessárias para lacunas comprovadas.

## Critérios de aceite

1. Cada hipótese material tem indicação, risco, cobertura anterior, teste,
   resultado observado e impacto documentados.
2. Nenhum `writeStdin`, shell composto, redirecionamento, comando transitivo,
   helper externo do Git, perfil de rede ou divergência de representação pode
   obter autorização automática sem a política explícita do Consenso.
3. Paths derivados do comando passam pela mesma validação física de
   `realpath`, containment, traversal e symlink; comandos não verificáveis
   falham fechados.
4. O cliente de produção não expõe `thread/shellCommand`, `command/exec`,
   `process/spawn`, `fs/*` ou outros RPCs de execução direta.
5. Testes offline e um probe real isolado com Luna/low registram requests,
   respostas, efeitos físicos e processo encerrado.
6. Claude, Kiro, Antigravity, Chat, cérebro, participante e `npm run check`
   continuam verdes.

## Fatias

### 1 — Auditoria de fontes e protocolo

- Comparar `gpt-5.6.md`, `codex-full.md`, `codex-auto-review.md` e README do
  diretório Codex com o App Server oficial e o wire já registrado.
- Catalogar diferenças entre intenção textual e pedido operacional real.

### 2 — Testes RED de lacunas materiais

- Cobrir `writeStdin`, rede contextual, rede em perfil, comandos transitivos,
  destrutivos, shell controls, env/config, dirty worktree, path oculto,
  symlink, cwd e mismatch `command`/`commandActions`.
- Verificar sanitização de bearer/credenciais nos registros de negativa.

### 3 — Correção mínima

- Endurecer somente normalização/allowlist/bridge necessárias.
- Preservar a política comum e os demais runtimes; grants continuam
  turn-scoped, sem amendment/session.

### 4 — Provas físicas e App Server real

- Executar fixture isolada com Luna/low, sem credenciais ou permissões globais.
- Provar que negações não criam/escrevem markers, não alteram dirty state e
  não abrem rede; verificar requests reais quando o modelo os emitir.
- Confirmar que RPCs diretos não aparecem no cliente e que o processo sai.

### 5 — Regressão e relatório

- Rodar testes focados e `npm run check`.
- Atualizar relatório com a seção `Prompt-derived hypotheses vs observed App
  Server behavior`, limitações e decisão.
- Parar para aprovação humana; não iniciar a Fase 3.
