import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'

export const THEME_IDS = ['obsidian', 'apple', 'light', 'neon'] as const
export type ThemeId = (typeof THEME_IDS)[number]

const DEFAULT_THEME: ThemeId = 'obsidian'
const THEME_PREFERENCE_KEY = 'theme'

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value)
}

function assertThemeId(value: string): asserts value is ThemeId {
  if (!isThemeId(value)) throw new TypeError(`Tema inválido: ${value}`)
}

export type UserPreferencesStore = {
  getTheme(): ThemeId
  setTheme(theme: ThemeId): ThemeId
  close(): void
}

export class MemoryUserPreferencesStore implements UserPreferencesStore {
  private theme: ThemeId

  constructor(initialTheme: ThemeId = DEFAULT_THEME) {
    assertThemeId(initialTheme)
    this.theme = initialTheme
  }

  getTheme(): ThemeId {
    return this.theme
  }

  setTheme(theme: ThemeId): ThemeId {
    assertThemeId(theme)
    this.theme = theme
    return theme
  }

  close(): void {}
}

export function defaultUserPreferencesPath(homeDirectory: string = homedir()): string {
  return join(homeDirectory, '.claudebr', 'preferences.sqlite')
}

/**
 * The database is deliberately tiny and synchronous: node:sqlite's
 * DatabaseSync keeps preference reads out of the request/event hot path while
 * the store remains replaceable in tests and in an unwritable environment.
 */
export class SqliteUserPreferencesStore implements UserPreferencesStore {
  private database: DatabaseSync | undefined
  private selectPreference: StatementSync | undefined
  private upsertPreference: StatementSync | undefined
  private readonly memory: MemoryUserPreferencesStore
  private warned = false

  constructor(path = defaultUserPreferencesPath()) {
    this.memory = new MemoryUserPreferencesStore()

    let database: DatabaseSync | undefined
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      database = new DatabaseSync(path)
      database.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS user_preferences (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `)
      this.database = database
      this.selectPreference = database.prepare(
        'SELECT value FROM user_preferences WHERE key = ?',
      )
      this.upsertPreference = database.prepare(`
        INSERT INTO user_preferences (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at
      `)
    } catch (error) {
      try {
        database?.close()
      } catch {
        // The original open error is more useful than a cleanup failure.
      }
      this.useMemoryFallback('abertura', error)
    }
  }

  getTheme(): ThemeId {
    const statement = this.selectPreference
    if (!this.database || !statement) return this.memory.getTheme()

    try {
      const row = statement.get(THEME_PREFERENCE_KEY) as { value?: unknown } | undefined
      if (!isThemeId(row?.value)) return this.memory.getTheme()
      this.memory.setTheme(row.value)
      return row.value
    } catch (error) {
      this.useMemoryFallback('leitura', error)
      return this.memory.getTheme()
    }
  }

  setTheme(theme: ThemeId): ThemeId {
    assertThemeId(theme)
    const statement = this.upsertPreference
    if (!this.database || !statement) return this.memory.setTheme(theme)

    try {
      statement.run(THEME_PREFERENCE_KEY, theme, Date.now())
      return this.memory.setTheme(theme)
    } catch (error) {
      this.useMemoryFallback('gravação', error)
      return this.memory.setTheme(theme)
    }
  }

  close(): void {
    const database = this.database
    this.database = undefined
    this.selectPreference = undefined
    this.upsertPreference = undefined
    database?.close()
  }

  private useMemoryFallback(operation: string, error: unknown): void {
    if (this.database) {
      try {
        this.database.close()
      } catch {
        // Preserve the safe fallback even if SQLite is already unhealthy.
      }
    }
    this.database = undefined
    this.selectPreference = undefined
    this.upsertPreference = undefined
    if (this.warned) return
    this.warned = true
    const kind = error instanceof Error ? error.name : 'Erro desconhecido'
    console.warn(
      `Banco de preferências indisponível durante ${operation}; usando somente memória nesta execução (${kind}).`,
    )
  }
}

export function createUserPreferencesStore(
  path = defaultUserPreferencesPath(),
): UserPreferencesStore {
  return new SqliteUserPreferencesStore(path)
}

