export type LocalAttachment = {
  id: string
  file: File
  mediaType: string
  previewUrl?: string
  /**
   * Número do marcador `[Image #N]` inserido no texto (só imagens), no padrão
   * do Claude Code/Codex CLI: a imagem fica na ordem em que o marcador está
   * no texto, não empilhada antes dele.
   */
  marker?: number
}

/** `crypto.randomUUID` só existe em contexto seguro (https/localhost). */
export function safeRandomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Marcador textual de uma imagem no prompt, no padrão `[Image #N]`. */
export function imageMarker(marker: number): string {
  return `[Image #${marker}]`
}

export const SUPPORTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const IMAGE_TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PDF_BYTES = 20 * 1024 * 1024
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_ATTACHMENTS = 10
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonl', 'yaml', 'yml', 'xml', 'csv', 'tsv',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'kt', 'kts', 'go', 'rs',
  'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'rb', 'swift', 'scala', 'sh', 'bash', 'zsh',
  'ps1', 'bat', 'cmd', 'sql', 'html', 'htm', 'css', 'scss', 'less', 'vue', 'svelte',
  'toml', 'ini', 'cfg', 'conf', 'properties', 'gradle', 'graphql', 'gql', 'proto',
  'log', 'diff', 'patch', 'env', 'gitignore', 'dockerignore', 'editorconfig',
])

/** Validação de anexos — portada de `addFiles` em `web/app.js`. */
function mediaTypeOf(file: File): string | undefined {
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (SUPPORTED_IMAGE_TYPES.has(file.type)) return file.type
  const imageType = extension ? IMAGE_TYPE_BY_EXTENSION[extension] : undefined
  if (imageType) return imageType
  if (file.type === 'application/pdf' || extension === 'pdf') return 'application/pdf'
  if (file.type.startsWith('text/') || (extension ? TEXT_EXTENSIONS.has(extension) : false))
    return 'text/plain'
  return undefined
}

export function validateFile(file: File, attachmentCount: number): { mediaType?: string; error?: string } {
  if (attachmentCount >= MAX_ATTACHMENTS) {
    return { error: `Você pode anexar no máximo ${MAX_ATTACHMENTS} arquivos por mensagem.` }
  }
  const mediaType = mediaTypeOf(file)
  if (!mediaType) {
    return {
      error: `${file.name || 'O arquivo'} não é uma imagem, PDF ou arquivo de texto/código suportado.`,
    }
  }
  const maxBytes =
    mediaType === 'application/pdf'
      ? MAX_PDF_BYTES
      : mediaType === 'text/plain'
        ? MAX_TEXT_BYTES
        : MAX_IMAGE_BYTES
  if (!file.size || file.size > maxBytes) {
    return {
      error: `${file.name || 'O arquivo'} deve ter no máximo ${maxBytes / 1024 / 1024} MB.`,
    }
  }
  return { mediaType }
}

export function fileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      const result = String(reader.result)
      const separator = result.indexOf(',')
      if (separator < 0) reject(new Error(`Não foi possível ler ${file.name}.`))
      else resolve(result.slice(separator + 1))
    })
    reader.addEventListener('error', () => reject(new Error(`Não foi possível ler ${file.name}.`)))
    reader.readAsDataURL(file)
  })
}
