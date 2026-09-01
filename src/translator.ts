const ENDPOINT = 'https://translate.googleapis.com/translate_a/single'
// Keep requests comfortably below the service's 5K-code-point recommendation.
// Counting UTF-8 bytes also prevents accented text and emoji from producing
// unexpectedly large HTTP payloads.
const MAX_CHUNK_BYTES = 3_500
const REQUEST_TIMEOUT_MS = 15_000
const RETRY_DELAYS_MS = [300, 900] as const
const RATE_LIMIT_RETRY_DELAYS_MS = [2_000, 8_000] as const
const MAX_INLINE_RETRY_AFTER_MS = 15_000
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000

export type Language = 'pt' | 'en' | 'auto'
export type FetchLike = typeof fetch
export type SleepLike = (milliseconds: number) => Promise<void>

export type TranslationFailure = {
  from: Language
  to: Language
  message: string
  status?: number
  retryAfterMs?: number
}

export const PORTUGUESE_RESPONSE_INSTRUCTIONS =
  'Always respond in natural Brazilian Portuguese, regardless of the language of the user prompt. Write every user-facing response, progress update, plan, question, option label, permission description, explanation, and summary in Brazilian Portuguese. Never switch to English unless the user explicitly asks for English. Preserve code, commands, paths, identifiers, error messages, logs, and quoted source text exactly when appropriate.'

export type InputTranslator = {
  translate(input: string, from: Language, to: Language): Promise<string>
}

export async function translateUserInput(
  translator: InputTranslator,
  input: string,
  translate = false,
): Promise<string> {
  if (!translate) return input
  if (!input.startsWith('/')) return translator.translate(input, 'pt', 'en')
  const match = /^(\/\S+)(?:\s+([\s\S]+))?$/.exec(input)
  if (!match?.[2]) return input
  return `${match[1]} ${await translator.translate(match[2], 'pt', 'en')}`
}

type ProtectedText = {
  text: string
  values: string[]
}

class TranslationRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message)
  }
}

function responseRetryAfterMs(response: Response): number | undefined {
  const value = response.headers.get('retry-after')?.trim()
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000
  const date = Date.parse(value)
  if (!Number.isFinite(date)) return undefined
  return Math.max(0, date - Date.now())
}

function retryableTranslationError(error: unknown): boolean {
  if (!(error instanceof TranslationRequestError) || error.status === undefined) return true
  return error.status === 408 || error.status === 429 || error.status >= 500
}

// Order matters: larger constructs must be claimed before their contents.
const PROTECTED_PATTERN =
  /```[\s\S]*?```|`[^`\n]+`|^(?:#{1,6}|>|[-*+]|\d+\.)\s+|https?:\/\/[^\s)\]}]+|(?:^|\s)(?:\.\.\/|\.\/|\/)?(?:[\w.-]+\/)+[\w.-]+|(?:^|\s)\/[a-zA-Z][\w:-]*|--?[a-zA-Z][\w-]*(?:=[^\s]+)?|\b[A-Za-z][\w-]*(?::[A-Za-z][\w-]*)+\b|\b[A-Za-z][A-Za-z0-9]*(?:[-_]{1,2}[A-Za-z0-9]+)+\b|\b[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+\b|\b[a-z]+[A-Z][A-Za-z0-9]*\b|\b[A-Z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*\b|\b[A-Z][A-Z0-9_]{1,}\b/gm

export function protectTechnicalText(input: string): ProtectedText {
  const values: string[] = []
  const text = input.replace(PROTECTED_PATTERN, value => {
    const leading = value.match(/^\s/)?.[0] ?? ''
    const protectedValue = leading ? value.slice(1) : value
    const marker = `ZXQPH${values.length}QXZ`
    values.push(protectedValue)
    return `${leading}${marker}`
  })
  return { text, values }
}

export function restoreTechnicalText(input: string, values: readonly string[]): string {
  return input.replace(/ZXQPH\s*(\d+)\s*QXZ/gi, (marker, rawIndex: string) => {
    return values[Number(rawIndex)] ?? marker
  })
}

function codePointBytes(codePoint: number): number {
  if (codePoint <= 0x7f) return 1
  if (codePoint <= 0x7ff) return 2
  if (codePoint <= 0xffff) return 3
  return 4
}

export function utf8ByteLength(input: string): number {
  return new TextEncoder().encode(input).byteLength
}

export function splitForTranslation(input: string, limit = MAX_CHUNK_BYTES): string[] {
  if (limit < 4) throw new Error('Translation chunk limit must be at least 4 bytes')
  if (utf8ByteLength(input) <= limit) return [input]

  const chunks: string[] = []
  let start = 0
  let cursor = 0
  let bytes = 0
  let preferredCut = -1

  while (cursor < input.length) {
    const codePoint = input.codePointAt(cursor)!
    const width = codePoint > 0xffff ? 2 : 1
    const nextBytes = codePointBytes(codePoint)

    if (bytes + nextBytes > limit) {
      // Prefer whitespace so words and placeholder markers stay intact. If a
      // single token is larger than the limit, split only at a code-point edge.
      const cut = preferredCut > start ? preferredCut : cursor
      chunks.push(input.slice(start, cut))
      start = cut
      cursor = cut
      bytes = 0
      preferredCut = -1
      continue
    }

    bytes += nextBytes
    cursor += width
    if (/\s/u.test(String.fromCodePoint(codePoint))) preferredCut = cursor
  }

  if (start < input.length) chunks.push(input.slice(start))
  return chunks
}

export class Translator {
  private requestQueue: Promise<void> = Promise.resolve()
  private blockedUntil = 0
  private failureHandler?: (failure: TranslationFailure) => void

  constructor(
    private readonly fetchImpl: FetchLike = fetch,
    private readonly enabled = true,
    private readonly sleepImpl: SleepLike = milliseconds =>
      new Promise(resolve => setTimeout(resolve, milliseconds)),
  ) {}

  setFailureHandler(handler?: (failure: TranslationFailure) => void): void {
    this.failureHandler = handler
  }

  async translate(input: string, from: Language, to: Language): Promise<string> {
    if (!this.enabled || from === to || !input.trim()) return input

    const protectedText = protectTechnicalText(input)
    const translated: string[] = []
    let firstFailure: unknown
    for (const chunk of splitForTranslation(protectedText.text)) {
      try {
        translated.push(await this.translateChunk(chunk, from, to))
      } catch (error) {
        firstFailure ??= error
        // Keep only the failed block in its original language. A temporary
        // failure must not discard blocks that were already translated.
        translated.push(chunk)
      }
    }
    if (firstFailure) {
      const error = firstFailure as TranslationRequestError
      this.failureHandler?.({
        from,
        to,
        message: error instanceof Error ? error.message : String(error),
        status: error.status,
        retryAfterMs: error.retryAfterMs,
      })
    }
    return restoreTechnicalText(translated.join(''), protectedText.values)
  }

  private async translateChunk(input: string, from: Language, to: Language): Promise<string> {
    const run = this.requestQueue.then(
      () => this.translateChunkQueued(input, from, to),
      () => this.translateChunkQueued(input, from, to),
    )
    this.requestQueue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private async translateChunkQueued(
    input: string,
    from: Language,
    to: Language,
  ): Promise<string> {
    if (Date.now() < this.blockedUntil) {
      throw new TranslationRequestError(
        'Translation is temporarily paused after an HTTP 429 response.',
        429,
        this.blockedUntil - Date.now(),
      )
    }

    let lastError: unknown
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await this.translateChunkOnce(input, from, to)
      } catch (error) {
        lastError = error
        if (!retryableTranslationError(error)) break
        if (attempt >= RETRY_DELAYS_MS.length) break
        const requestError = error as TranslationRequestError
        const retryAfterMs = requestError.retryAfterMs
        if (requestError.status === 429 && retryAfterMs && retryAfterMs > MAX_INLINE_RETRY_AFTER_MS) {
          this.blockedUntil = Date.now() + retryAfterMs
          break
        }
        const delay =
          requestError.status === 429
            ? Math.max(RATE_LIMIT_RETRY_DELAYS_MS[attempt] ?? 0, retryAfterMs ?? 0)
            : RETRY_DELAYS_MS[attempt]
        if (delay === undefined) break
        await this.sleepImpl(delay)
      }
    }
    if (lastError instanceof TranslationRequestError && lastError.status === 429) {
      const cooldown = Math.max(
        lastError.retryAfterMs ?? 0,
        DEFAULT_RATE_LIMIT_COOLDOWN_MS,
      )
      this.blockedUntil = Math.max(this.blockedUntil, Date.now() + cooldown)
      throw new TranslationRequestError(lastError.message, lastError.status, cooldown)
    }
    throw lastError
  }

  private async translateChunkOnce(input: string, from: Language, to: Language): Promise<string> {
    // POST avoids browser/proxy URL-length limits. With GET, percent-encoding
    // made Portuguese text considerably larger than the nominal chunk size.
    const body = new URLSearchParams({ client: 'gtx', sl: from, tl: to, dt: 't', q: input })
    const response = await this.fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new TranslationRequestError(
        `Translation failed with HTTP ${response.status}`,
        response.status,
        responseRetryAfterMs(response),
      )
    }

    const data = (await response.json()) as [Array<[string, ...unknown[]]>, ...unknown[]]
    return data[0].map(segment => segment[0]).join('')
  }
}
