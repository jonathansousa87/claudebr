# Evidência — sidebar, tema claro e Composer

Capturas do componente de produção após a implementação de
`docs/PLANO-sidebar-tema-claro-composer.md`.

## Comparação

As referências abaixo registram o estado imediatamente anterior desta rodada,
mantendo o mesmo conteúdo da galeria:

- tema claro, desktop: [before](../visual-identity/temas/after/light/desktop-idle.png)
- tema claro, mobile: [before](../visual-identity/temas/after/light/mobile-idle.png)
- tema obsidian, desktop: [before](../visual-identity/after/desktop-idle.png)
- tema obsidian, mobile: [before](../visual-identity/after/mobile-idle.png)

O estado posterior está nesta pasta:

- tema claro, desktop: [desktop-idle.png](after/desktop-idle.png)
- tema claro, mobile: [mobile-idle.png](after/mobile-idle.png)
- cena ativa, desktop: [desktop-active.png](after/desktop-active.png)
- cena ativa, mobile: [mobile-active.png](after/mobile-active.png)
- cena resolvida, desktop: [desktop-resolved.png](after/desktop-resolved.png)
- cena resolvida, mobile: [mobile-resolved.png](after/mobile-resolved.png)
- tema obsidian, desktop: [desktop-idle-obsidian.png](after/desktop-idle-obsidian.png)
- tema obsidian, mobile: [mobile-idle-obsidian.png](after/mobile-idle-obsidian.png)

O modal de sessões foi exercitado com uma sessão atual e uma órfã mockadas no
transporte, mas renderizado pelo componente real:

- desktop: [modal de sessões](after/desktop-sessions-modal-light.png)
- mobile: [modal de sessões](after/mobile-sessions-modal-light.png)

As capturas posteriores mostram a sidebar sem a lista redundante “Recentes” nem
o grupo duplicado “Conversas”, os seis runtimes com estado textual, o bloco
“Contexto” ocupando o restante da coluna e o TopBar restrito a
sessão/custo/contexto. O Composer usa ícones nos seletores de modo, modelo,
permissão e tradução, mantém apenas a contagem de participantes, deixa o
microfone sem círculo e preserva os nomes de Skills/Arquivo; o modal continua
largo, com truncamento, apagar isolado e
importação explícita.

## Contraste do botão de nova conversa

No tema claro, o botão usa `text-action` sobre `bg-surface`:

- ação: `oklch(0.52 0.19 255)` (aprox. RGB `0, 101, 210`)
- superfície: `oklch(0.975 0.004 260)` (aprox. RGB `245, 247, 249`)
- contraste calculado: **5,17:1**

O par supera o mínimo WCAG AA de 4,5:1 para texto normal.

## Gate

`visual-identity.spec.ts` passou com 2 testes: estrutura/material em desktop e
mobile, teclado, ausência de overflow, cenas canônicas e reduced motion. As
seis baselines do gate continuam fixadas no tema `obsidian`.

Nenhum merge foi realizado; a aprovação humana permanece pendente.
