import { useEffect, useState } from 'react'

/**
 * Flag de UI lembrada entre recargas (colapso das laterais na U2).
 * Persistida em localStorage sob a chave dada.
 */
export function usePersistentFlag(key: string, initialValue = false) {
  const [value, setValue] = useState(() => {
    const saved = localStorage.getItem(key)
    return saved === null ? initialValue : saved === '1'
  })
  useEffect(() => {
    localStorage.setItem(key, value ? '1' : '0')
  }, [key, value])
  return [value, setValue] as const
}
