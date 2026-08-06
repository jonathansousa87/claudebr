import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'

const DEFAULT_MAX_ENTRIES = 10_000
const MEMORY_MAX_ENTRIES = 200

export interface TranslationCache {
  readonly required?: boolean
  get(key: string): string | undefined | Promise<string | undefined>
  set(key: string, value: string): void | Promise<void>
  close?(): void | Promise<void>
}

export class MemoryTranslationCache implements TranslationCache {
  private readonly entries = new Map<string, string>()

  constructor(private readonly maxEntries = MEMORY_MAX_ENTRIES) {}

  get(key: string): string | undefined {
    return this.entries.get(key)
  }

  set(key: string, value: string): void {
    if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
    this.entries.set(key, value)
  }
}

export function defaultTranslationCachePath(): string {
  const base =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
      : process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
  return join(base, 'claudebr', 'translations.sqlite')
}

function keyHash(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

export class PersistentTranslationCache implements TranslationCache {
  private readonly database: DatabaseSync
  private readonly selectEntry: StatementSync
  private readonly touchEntry: StatementSync
  private readonly upsertEntry: StatementSync
  private readonly countEntries: StatementSync
  private readonly deleteOldest: StatementSync

  constructor(
    path = defaultTranslationCachePath(),
    private readonly maxEntries = DEFAULT_MAX_ENTRIES,
  ) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error('Translation cache size must be a positive integer')
    }
    mkdirSync(dirname(path), { recursive: true })
    this.database = new DatabaseSync(path)
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS translations (
        key_hash TEXT PRIMARY KEY,
        source_key TEXT NOT NULL,
        translated_text TEXT NOT NULL,
        last_used_at INTEGER NOT NULL
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS translations_last_used
        ON translations(last_used_at);
    `)
    this.selectEntry = this.database.prepare(
      'SELECT source_key, translated_text FROM translations WHERE key_hash = ?',
    )
    this.touchEntry = this.database.prepare(
      'UPDATE translations SET last_used_at = ? WHERE key_hash = ?',
    )
    this.upsertEntry = this.database.prepare(`
      INSERT INTO translations (key_hash, source_key, translated_text, last_used_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(key_hash) DO UPDATE SET
        source_key = excluded.source_key,
        translated_text = excluded.translated_text,
        last_used_at = excluded.last_used_at
    `)
    this.countEntries = this.database.prepare('SELECT COUNT(*) AS count FROM translations')
    this.deleteOldest = this.database.prepare(`
      DELETE FROM translations WHERE key_hash IN (
        SELECT key_hash FROM translations ORDER BY last_used_at ASC LIMIT ?
      )
    `)
  }

  get(key: string): string | undefined {
    const hash = keyHash(key)
    const row = this.selectEntry.get(hash) as
      | { source_key: string; translated_text: string }
      | undefined
    if (!row) return undefined
    const nulIndex = key.indexOf('\0')
    const legacyTruncatedKey = nulIndex >= 0 ? key.slice(0, nulIndex) : undefined
    if (row.source_key !== key && row.source_key !== legacyTruncatedKey) return undefined
    this.touchEntry.run(Date.now(), hash)
    return row.translated_text
  }

  set(key: string, value: string): void {
    this.upsertEntry.run(keyHash(key), key, value, Date.now())
    const row = this.countEntries.get() as { count: number }
    const overflow = Number(row.count) - this.maxEntries
    if (overflow > 0) this.deleteOldest.run(overflow)
  }

  close(): void {
    this.database.close()
  }
}

export function translationCacheUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const url = new URL(value.trim())
    const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])
    if (
      url.protocol !== 'http:' ||
      !localHosts.has(url.hostname) ||
      !url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.pathname !== '/' && url.pathname !== '')
    ) {
      return undefined
    }
    return url.origin
  } catch {
    return undefined
  }
}

export function defaultRemoteTranslationCacheUrl(
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  return platform === 'win32' ? 'http://localhost:4318' : undefined
}

export class RemoteTranslationCache implements TranslationCache {
  readonly required = true

  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async get(key: string): Promise<string | undefined> {
    const response = await this.request('/get', { key })
    const body = (await response.json()) as { value?: unknown }
    if (body.value === undefined) return undefined
    if (typeof body.value !== 'string') throw new Error('Invalid response from translation cache')
    return body.value
  }

  async set(key: string, value: string): Promise<void> {
    await this.request('/set', { key, value })
  }

  private async request(path: string, body: Record<string, string>): Promise<Response> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5_000),
    })
    if (!response.ok) {
      throw new Error(`Translation cache returned HTTP ${response.status}`)
    }
    return response
  }
}

export function createTranslationCache(remoteUrl?: string): TranslationCache {
  if (remoteUrl) return new RemoteTranslationCache(remoteUrl)
  try {
    return new PersistentTranslationCache()
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    process.stderr.write(
      `Cache persistente de tradução indisponível (${detail}); usando somente memória.\n`,
    )
    return new MemoryTranslationCache()
  }
}
