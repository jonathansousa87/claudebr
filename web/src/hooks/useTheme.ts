import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

export const THEME_STORAGE_KEY = 'claudebr:theme'
export const THEME_PENDING_STORAGE_KEY = `${THEME_STORAGE_KEY}:pending`
export const THEME_IDS = ['obsidian', 'apple', 'light', 'neon'] as const
export type ThemeId = (typeof THEME_IDS)[number]

export const THEME_OPTIONS: Array<{ id: ThemeId; label: string; description: string }> = [
  { id: 'obsidian', label: 'Atual', description: 'Instrumento escuro e preciso' },
  { id: 'apple', label: 'Vision', description: 'Escuro mais claro e azulado' },
  { id: 'light', label: 'Claro', description: 'Luminância invertida para ambientes claros' },
  { id: 'neon', label: 'Neon', description: 'Vidro escuro com acento neon' },
]

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value)
}

export function themeColorScheme(theme: ThemeId): 'dark' | 'light' {
  return theme === 'light' ? 'light' : 'dark'
}

export function applyTheme(theme: ThemeId): void {
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = themeColorScheme(theme)
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  if (meta) meta.content = themeColorScheme(theme)
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // A blocked localStorage must not prevent the server preference from saving.
  }
}

function removeStorage(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // The applied theme still works for this page even when storage is blocked.
  }
}

export function readStoredTheme(): ThemeId {
  const stored = readStorage(THEME_STORAGE_KEY)
  return isThemeId(stored) ? stored : 'obsidian'
}

function readPendingTheme(): ThemeId | undefined {
  const stored = readStorage(THEME_PENDING_STORAGE_KEY)
  if (!isThemeId(stored)) {
    if (stored !== null) removeStorage(THEME_PENDING_STORAGE_KEY)
    return undefined
  }
  return stored
}

type PreferencesResponse = { theme?: unknown }

export function useTheme(): {
  theme: ThemeId
  pending: boolean
  setTheme: (theme: ThemeId) => void
} {
  const [theme, setThemeState] = useState<ThemeId>(() => readStoredTheme())
  const [pending, setPending] = useState(() => readPendingTheme() !== undefined)
  const latestTheme = useRef(theme)
  const userChangeVersion = useRef(0)
  const mounted = useRef(true)

  const persistTheme = useCallback((next: ThemeId) => {
    writeStorage(THEME_PENDING_STORAGE_KEY, next)
    if (mounted.current) setPending(true)

    void fetch('/api/preferences', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ theme: next }),
    })
      .then(async response => {
        if (!response.ok) throw new Error('Não foi possível sincronizar o tema.')
        const body = await response.json() as PreferencesResponse
        if (!isThemeId(body.theme)) throw new Error('Resposta de tema inválida.')
        if (latestTheme.current !== next) return
        removeStorage(THEME_PENDING_STORAGE_KEY)
        if (mounted.current) setPending(false)
      })
      .catch(() => {
        // The local choice remains applied. The pending key makes the next
        // mount retry without pretending that the database was updated.
        if (mounted.current && latestTheme.current === next) setPending(true)
      })
  }, [])

  const setTheme = useCallback((next: ThemeId) => {
    if (!isThemeId(next)) return
    userChangeVersion.current += 1
    latestTheme.current = next
    setThemeState(next)
    writeStorage(THEME_STORAGE_KEY, next)
    applyTheme(next)
    persistTheme(next)
  }, [persistTheme])

  useLayoutEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    mounted.current = true
    const pendingTheme = readPendingTheme()
    const requestVersion = userChangeVersion.current
    let cancelled = false

    const applyAuthoritativeTheme = (next: ThemeId) => {
      if (cancelled || userChangeVersion.current !== requestVersion) return
      latestTheme.current = next
      setThemeState(next)
      writeStorage(THEME_STORAGE_KEY, next)
      applyTheme(next)
    }

    void fetch('/api/preferences')
      .then(async response => {
        if (!response.ok) throw new Error('Preferência indisponível.')
        const body = await response.json() as PreferencesResponse
        if (!isThemeId(body.theme)) throw new Error('Resposta de tema inválida.')
        applyAuthoritativeTheme(body.theme)
        if (cancelled || userChangeVersion.current !== requestVersion) return
        if (pendingTheme) {
          latestTheme.current = pendingTheme
          setThemeState(pendingTheme)
          writeStorage(THEME_STORAGE_KEY, pendingTheme)
          applyTheme(pendingTheme)
          persistTheme(pendingTheme)
        } else if (mounted.current) {
          setPending(false)
        }
      })
      .catch(() => {
        if (cancelled || userChangeVersion.current !== requestVersion) return
        if (pendingTheme) persistTheme(pendingTheme)
      })

    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY || !isThemeId(event.newValue)) return
      userChangeVersion.current += 1
      latestTheme.current = event.newValue
      setThemeState(event.newValue)
      applyTheme(event.newValue)
      if (readPendingTheme() === undefined) setPending(false)
    }
    window.addEventListener('storage', onStorage)

    return () => {
      cancelled = true
      mounted.current = false
      window.removeEventListener('storage', onStorage)
    }
  }, [persistTheme])

  return { theme, pending, setTheme }
}
