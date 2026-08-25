import { useEffect, useState } from 'react'

/**
 * Flag de UI lembrada entre recargas (colapso das laterais na U2).
 * Persistida em localStorage sob a chave dada.
 */
export function usePersistentFlag(key: string) {
  const [value, setValue] = useState(() => localStorage.getItem(key) === '1')
  useEffect(() => {
    localStorage.setItem(key, value ? '1' : '0')
  }, [key, value])
  return [value, setValue] as const
}
