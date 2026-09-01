import { readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const themeCss = readFileSync(resolve(projectRoot, 'src/theme.css'), 'utf8')
const appCss = readFileSync(resolve(projectRoot, 'src/styles/app.css'), 'utf8')
const markdownCss = readFileSync(resolve(projectRoot, 'src/styles/markdown.css'), 'utf8')
const indexHtml = readFileSync(resolve(projectRoot, 'index.html'), 'utf8')
const mainTsx = readFileSync(resolve(projectRoot, 'src/main.tsx'), 'utf8')

describe('tipografia local do tema', () => {
  it('declara Geist Sans e Geist Mono variáveis com font-display swap', () => {
    expect(themeCss).toMatch(/@font-face[\s\S]*font-family:\s*["']Geist Sans["'][\s\S]*font-display:\s*swap/)
    expect(themeCss).toMatch(/@font-face[\s\S]*font-family:\s*["']Geist Mono["'][\s\S]*font-display:\s*swap/)
    expect(themeCss).not.toMatch(/https?:\/\//)
  })

  it('mantém os WOFF2 e a licença no pacote do front', () => {
    for (const asset of ['assets/fonts/Geist-Variable.woff2', 'assets/fonts/GeistMono-Variable.woff2', 'assets/fonts/OFL.txt']) {
      expect(statSync(resolve(projectRoot, 'src', asset)).size).toBeGreaterThan(0)
    }
  })
})

describe('profundidade do canvas', () => {
  it('declara uma camada de profundidade neutra e aplica o canvas no corpo', async () => {
    expect(themeCss).toMatch(/--canvas-depth:\s*radial-gradient\(/)
    expect(themeCss).toMatch(/--color-canvas:\s*oklch\(0\.12/)
    expect(themeCss).toMatch(/--color-surface:\s*oklch\(0\.18/)
    expect(themeCss).toMatch(/--color-surface-elevated:\s*oklch\(0\.22/)
    expect(appCss).toMatch(/background-image:\s*var\(--canvas-depth\)/)
  })
})

describe('sistema de temas', () => {
  it('declara os quatro temas com color-scheme e geometria por tema', () => {
    expect(themeCss).toMatch(/:root\s*,\s*\[data-theme="obsidian"\]/)
    expect(themeCss).toMatch(/\[data-theme="apple"\]/)
    expect(themeCss).toMatch(/\[data-theme="light"\]/)
    expect(themeCss).toMatch(/--theme-color-scheme:\s*dark/)
    expect(themeCss).toMatch(/\[data-theme="light"\][\s\S]*--theme-color-scheme:\s*light/)
    expect(themeCss).toMatch(/\[data-theme="apple"\][\s\S]*--radius-xs:\s*10px/)
    expect(themeCss).toMatch(/\[data-theme="apple"\][\s\S]*--radius-md:\s*18px/)
    expect(appCss).toMatch(/color-scheme:\s*var\(--theme-color-scheme/)
  })

  it('declara o tema Dark Neon Glass com vidro e brilho próprios', () => {
    const neon = themeCss.slice(themeCss.indexOf('[data-theme="neon"]'))

    expect(themeCss).toMatch(/\[data-theme="neon"\]/)
    expect(neon).toMatch(/--theme-color-scheme:\s*dark/)
    expect(neon).toMatch(/--chrome-opacity:\s*58%/)
    expect(neon).toMatch(/--canvas-depth:\s*[\s\S]*radial-gradient\(/)
    expect(appCss).toMatch(/var\(--chrome-opacity, 82%\)/)
    expect(appCss).toMatch(/\.theme-swatch-neon/)
  })

  it('mantém os rótulos semânticos do tema claro em contraste AA', () => {
    const lightTheme = themeCss.slice(themeCss.indexOf('[data-theme="light"]'))

    expect(lightTheme).toMatch(/--color-ink-subtle:\s*oklch\(0\.54/)
    expect(lightTheme).toMatch(/--color-claude:\s*oklch\(0\.55/)
    expect(lightTheme).toMatch(/--color-warning:\s*oklch\(0\.54/)
    expect(lightTheme).toMatch(/--color-diff-add:\s*oklch\(0\.52/)
    expect(lightTheme).toMatch(/--color-diff-remove:\s*oklch\(0\.55/)
    expect(lightTheme).toMatch(/--color-speaker-1:\s*oklch\(0\.52/)
    expect(lightTheme).toMatch(/--color-speaker-4:\s*oklch\(0\.55/)
    expect(lightTheme).toMatch(/--color-speaker-5:\s*oklch\(0\.51/)
  })

  it('applies the validated local cache before React starts', () => {
    expect(indexHtml).toMatch(/localStorage\.getItem\(['"]claudebr:theme['"]\)/)
    expect(indexHtml).toMatch(/\['obsidian',\s*'apple',\s*'light',\s*'neon'\]/)
    expect(indexHtml).toMatch(/dataset\.theme\s*=\s*theme/)
    expect(mainTsx).toMatch(/applyTheme\(readStoredTheme\(\)\)/)
  })

  it('keeps highlight.js palettes explicit for dark and light roots', () => {
    expect(markdownCss).toMatch(/@import\s+["']highlight\.js\/styles\/github-dark\.min\.css["']/)
    expect(markdownCss).toMatch(/@import\s+["']highlight\.js\/styles\/github\.min\.css["']/)
    expect(markdownCss).toMatch(/\[data-theme="light"\][\s\S]*\.hljs/)
    expect(markdownCss).toMatch(/:root:not\(\[data-theme="light"\]\)[\s\S]*\.hljs/)
    expect(markdownCss).not.toContain('#d6d9df')
    expect(markdownCss).not.toContain('#c4d7f5')
  })
})
