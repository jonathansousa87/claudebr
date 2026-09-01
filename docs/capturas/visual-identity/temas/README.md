# Evidência visual — sistema Apple-tier de temas

Estas capturas foram geradas da galeria `/galeria` com a árvore real de
produção. Cada tema foi aplicado no elemento `<html>` e fotografado nos
viewports normativos: desktop 1440×1000 e mobile 390×844.

## Comparativo antes/depois

`before/obsidian/` é a baseline comum imediatamente anterior à Fase B: antes
do sistema de temas, a interface só tinha a superfície escura padrão. Apple e
Claro ainda não eram estados disponíveis, portanto não há uma captura
honesta de “antes” específica para esses dois IDs; `after/` registra os três
estados implementados.

| Tema | Antes — idle desktop | Depois — idle desktop | Depois — active desktop | Depois — idle mobile |
| --- | --- | --- | --- | --- |
| `obsidian` | [before/obsidian/desktop-idle.png](before/obsidian/desktop-idle.png) | [after/obsidian/desktop-idle.png](after/obsidian/desktop-idle.png) | [after/obsidian/desktop-active.png](after/obsidian/desktop-active.png) | [after/obsidian/mobile-idle.png](after/obsidian/mobile-idle.png) |
| `apple` | baseline comum acima | [after/apple/desktop-idle.png](after/apple/desktop-idle.png) | [after/apple/desktop-active.png](after/apple/desktop-active.png) | [after/apple/mobile-idle.png](after/apple/mobile-idle.png) |
| `light` | baseline comum acima | [after/light/desktop-idle.png](after/light/desktop-idle.png) | [after/light/desktop-active.png](after/light/desktop-active.png) | [after/light/mobile-idle.png](after/light/mobile-idle.png) |

As versões mobile ativas e as áreas de auditoria de conteúdo também estão
registradas por tema:

- `after/<tema>/mobile-active.png` — shell responsivo durante rodada ativa;
- `after/<tema>/desktop-content-audit.png` e
  `after/<tema>/mobile-content-audit.png` — Markdown, código com highlight.js
  e `DiffPreview` reais, sem blur.

Os screenshots de gate em `web/e2e/snapshots/` continuam fixados
explicitamente em `obsidian`; as imagens desta pasta são a prova comparativa
dos três temas, não novas baselines de regressão.
