/** Formatação de números e textos — portado de `web/app.js` sem mudanças. */

export function formatFileSize(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatUsd(value: unknown): string {
  const amount = typeof value === 'number' && Number.isFinite(value) ? value : 0
  if (amount > 0 && amount < 0.005) return 'US$ <0,01'
  return `US$ ${amount.toFixed(2).replace('.', ',')}`
}

export function formatDurationMs(ms: number): string {
  if (!ms || ms < 0) return '0s'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const remainingSecs = seconds % 60
  return `${minutes}m ${remainingSecs}s`
}

// O prefixo de um caminho é igual em todos os projetos do usuário; o que
// identifica está no fim. O caminho completo permanece no `title`.
export function shortenPath(path: unknown): string {
  const value = String(path ?? '')
  const separator = value.includes('\\') ? '\\' : '/'
  const parts = value.split(/[\\/]/).filter(Boolean)
  return parts.length > 2 ? `…${separator}${parts.slice(-2).join(separator)}` : value
}
