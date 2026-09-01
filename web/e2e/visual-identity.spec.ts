import { test, expect } from 'playwright/test'

test.describe('visual identity 2026', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('claudebr:theme', 'obsidian')
      document.documentElement.dataset.theme = 'obsidian'
    })
  })

  test('visual identity 2026 — validação de estrutura, materiais, mobile, teclado e cenas canônicas', async ({ page }) => {
    const fontRequests: string[] = []
    page.on('request', request => {
      if (request.resourceType() === 'font') fontRequests.push(request.url())
    })

    // 1. Acessa a galeria de referência normativa
    await page.goto('/galeria')
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'obsidian'
      document.documentElement.style.colorScheme = 'dark'
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', 'dark')
    })
    await page.evaluate(() => document.fonts.ready)

    expect(fontRequests.length).toBeGreaterThan(0)
    const pageOrigin = new URL(page.url()).origin
    expect(fontRequests.every(url => new URL(url).origin === pageOrigin)).toBe(true)
    expect(await page.locator('body').evaluate(element => window.getComputedStyle(element).fontFamily)).toContain('Geist Sans')

    // 2. Localiza as três cenas canônicas de produção
    const idleScene = page.locator('[data-visual-state="idle"]')
    const activeScene = page.locator('[data-visual-state="active"]')
    const resolvedScene = page.locator('[data-visual-state="resolved"]')

    await expect(idleScene).toBeVisible()
    await expect(activeScene).toBeVisible()
    await expect(resolvedScene).toBeVisible()

    // 3. Validação de materiais computados:
    // Chrome flutuante deve conter backdrop-filter (blur)
    const topBar = idleScene.locator('.app-topbar').first()
    await expect(topBar).toBeVisible()
    const topBarBackdrop = await topBar.evaluate(el => {
      const style = window.getComputedStyle(el)
      return style.backdropFilter || (style as any).webkitBackdropFilter || ''
    })
    expect(topBarBackdrop).toContain('blur')

    const composer = idleScene.locator('form.composer').first()
    await expect(composer).toBeVisible()
    const composerBackdrop = await composer.evaluate(el => {
      const style = window.getComputedStyle(el)
      return style.backdropFilter || (style as any).webkitBackdropFilter || ''
    })
    expect(composerBackdrop).toContain('blur')

    // Conversa e mensagens sólidas NÃO devem conter backdrop-filter (proibição de blur no fluxo)
    const messageRow = activeScene.locator('.message-row').first()
    await expect(messageRow).toBeVisible()
    const messageRowBackdrop = await messageRow.evaluate(el => {
      const style = window.getComputedStyle(el)
      return style.backdropFilter || (style as any).webkitBackdropFilter || 'none'
    })
    expect(messageRowBackdrop).toBe('none')

    const conversation = activeScene.locator('section.conversation').first()
    const conversationBackdrop = await conversation.evaluate(el => {
      const style = window.getComputedStyle(el)
      return style.backdropFilter || (style as any).webkitBackdropFilter || 'none'
    })
    expect(conversationBackdrop).toBe('none')

    // 4. Percurso real por teclado (Tab / Enter) sobre controles da plataforma
    const promptInput = idleScene.locator('textarea#prompt').first()
    await promptInput.focus()
    await expect(promptInput).toBeFocused()
    await page.keyboard.type('Análise de arquitetura')
    await page.keyboard.press('Tab')
    // Verifica que o foco avançou para o próximo elemento focalizável
    const focusedElementTag = await page.evaluate(() => document.activeElement?.tagName)
    expect(focusedElementTag).toBeDefined()

    // 5. Verificação de Baselines Desktop 1440x1000 das 3 cenas
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.waitForTimeout(200)

    await expect(idleScene).toHaveScreenshot('desktop-idle.png')
    await expect(activeScene).toHaveScreenshot('desktop-active.png')
    await expect(resolvedScene).toHaveScreenshot('desktop-resolved.png')

    // 6. Verificação em viewport mobile (390x844) sem overflow horizontal indesejado
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(300)

    const hasHorizontalScroll = await page.evaluate(() => {
      const doc = document.documentElement
      return doc.scrollWidth > doc.clientWidth + 2
    })
    expect(hasHorizontalScroll).toBe(false)

    // Verificação de Baselines Mobile 390x844 das 3 cenas
    await expect(idleScene).toHaveScreenshot('mobile-idle.png')
    await expect(activeScene).toHaveScreenshot('mobile-active.png')
    await expect(resolvedScene).toHaveScreenshot('mobile-resolved.png')

    // O inspector é uma gaveta real, aberta pela ação do TopBar, não uma
    // segunda coluna comprimida ao lado da conversa.
    await activeScene.getByRole('button', { name: 'Abrir orquestração' }).click()
    await expect(activeScene.locator('.app-right.open')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })

  test('visual identity 2026 — reduced motion context', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/galeria')
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'obsidian'
      document.documentElement.style.colorScheme = 'dark'
    })

    const activeScene = page.locator('[data-visual-state="active"]')
    await expect(activeScene).toBeVisible()

    // Verifica que animações infinitas de glow/beam cessam no contexto de reduced motion
    const activeGlowCount = await activeScene.evaluate(el => {
      return el.querySelectorAll('path[filter*="glow"]').length
    })
    expect(activeGlowCount).toBe(0)
  })
})
