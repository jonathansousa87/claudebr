import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import {
  MemoryUserPreferencesStore,
  SqliteUserPreferencesStore,
  THEME_IDS,
  defaultUserPreferencesPath,
  isThemeId,
} from './user-preferences.js'

describe('user preferences', () => {
  test('accepts only the four supported theme IDs', () => {
    assert.deepEqual(THEME_IDS, ['obsidian', 'apple', 'light', 'neon'])
    assert.equal(isThemeId('obsidian'), true)
    assert.equal(isThemeId('apple'), true)
    assert.equal(isThemeId('light'), true)
    assert.equal(isThemeId('neon'), true)
    assert.equal(isThemeId('system'), false)
    assert.equal(isThemeId(''), false)
  })

  test('keeps an in-memory preference with obsidian as the safe default', async () => {
    const store = new MemoryUserPreferencesStore()

    assert.equal(await store.getTheme(), 'obsidian')
    assert.equal(await store.setTheme('apple'), 'apple')
    assert.equal(await store.getTheme(), 'apple')
    assert.throws(() => store.setTheme('system' as never), /Tema inválido/)
  })

  test('writes a theme to SQLite and reads it after reopening the store', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claudebr-preferences-'))
    const path = join(directory, 'preferences.sqlite')

    try {
      const first = new SqliteUserPreferencesStore(path)
      assert.equal(await first.getTheme(), 'obsidian')
      await first.setTheme('apple')
      first.close()

      const reopened = new SqliteUserPreferencesStore(path)
      assert.equal(await reopened.getTheme(), 'apple')
      reopened.close()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test('falls back to memory and warns when the SQLite path cannot be opened', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'claudebr-preferences-failure-'))
    const warnings: unknown[][] = []
    const originalWarn = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args)
    }

    try {
      const store = new SqliteUserPreferencesStore(directory)
      assert.equal(await store.setTheme('light'), 'light')
      assert.equal(await store.getTheme(), 'light')
      assert.ok(warnings.some(args => args.join(' ').includes('preferências')))
      store.close()
    } finally {
      console.warn = originalWarn
      rmSync(directory, { recursive: true, force: true })
    }
  })

  test('resolves the documented database path from the home directory', () => {
    assert.equal(
      defaultUserPreferencesPath('/users/example'),
      join('/users/example', '.claudebr', 'preferences.sqlite'),
    )
  })
})

