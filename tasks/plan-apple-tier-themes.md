# Plano de implementação: sistema Apple-tier de temas

Spec: [`docs/PLANO-Apple-tier-sistema-de-temas.md`](../docs/PLANO-Apple-tier-sistema-de-temas.md)

## Objetivo

Implementar a Fase B do sistema de temas com três IDs fechados (`obsidian`,
`apple`, `light`), preferência persistida no SQLite, hidratação sem flash,
seletor acessível no inspector e auditoria de contraste/highlight.js.

## Decisões

- O servidor é a fonte autoritativa da preferência quando o endpoint responde;
  `localStorage` é apenas cache inicial e fila de sincronização.
- A persistência usa `node:sqlite`, WAL e o banco isolado
  `~/.claudebr/preferences.sqlite`.
- Falhas de abertura ou escrita do banco degradam para memória com aviso
  explícito, sem impedir o boot.
- Os três temas compartilham acentos semânticos; somente superfícies, linhas,
  tintas, geometria e sombras variam por tema.
- O highlight.js recebe ambos os estilos globais, mas suas variáveis são
  aplicadas por escopos explícitos de tema; nenhum JavaScript troca classes de
  sintaxe.

## Tarefas

### Incremento 1 — contrato e persistência

- [x] Criar `src/user-preferences.ts` com IDs, validação, store em memória,
  store SQLite, WAL e fallback seguro.
- [x] Adicionar testes de gravação/reabertura e fallback com aviso.

### Incremento 2 — API e prova de disco

- [x] Injetar o store no `WebConfig`, expor `GET`/`PUT /api/preferences` e
  fechar o store no ciclo de vida do servidor.
- [x] Adicionar teste HTTP sintético sem socket real para default, persistência
  e valor inválido.
- [x] Executar a prova pós-plano com duas instâncias do store.

### Checkpoint de backend

- [x] Testes focados e build passam.
- [x] Respostas não expõem caminho, conteúdo ou segredo do banco.

### Incremento 3 — boot e hook autoritativo

- [x] Aplicar tema válido no `web/index.html` antes do bundle e reforçar em
  `main.tsx`.
- [x] Criar `useTheme` com GET autoritativo, cache local, fila/retry de PUT e
  evento `storage`.
- [x] Cobrir reload, GET falho, PUT falho e troca entre abas.

### Incremento 4 — tokens e highlights

- [x] Publicar `obsidian`, `apple` e `light` em `theme.css`, com
  `color-scheme` e raios/sombras consumidos por componentes existentes.
- [x] Auditar cores hardcoded listadas no plano e criar escopos explícitos
  dark/light para highlight.js.
- [x] Atualizar meta de `color-scheme`, documentação e testes CSS.

### Incremento 5 — seletor e integração visual

- [x] Adicionar botão discreto no rodapé do `RightPanel`.
- [x] Implementar grupo `radiogroup`/`radio` com texto, swatch, teclado e
  estado de sincronização pendente.
- [x] Cobrir seleção, acessibilidade e erro de sincronização.

### Checkpoint final

- [x] Capturas desktop/mobile dos três temas em `docs/capturas/visual-identity/temas/`.
- [x] Baselines do gate fixadas explicitamente em `obsidian` e regeneradas.
- [x] `npm run check`, `git diff --check` e revisão de qualidade passam.
- [x] Sem commit ou merge; aguardar aprovação humana.
