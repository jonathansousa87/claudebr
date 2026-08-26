export type MarkdownSegment =
  | { kind: 'markdown'; text: string }
  | { kind: 'code'; lang: string; text: string }

type SourceLine = {
  start: number
  content: string
  end: number
}

type Fence = {
  marker: '`' | '~'
  size: number
  lang: string
}

function sourceLines(source: string): SourceLine[] {
  const lines: SourceLine[] = []
  let start = 0

  while (start < source.length) {
    const newline = source.indexOf('\n', start)
    const end = newline < 0 ? source.length : newline + 1
    const contentEnd = newline < 0 ? source.length : newline - (source[newline - 1] === '\r' ? 1 : 0)
    lines.push({ start, content: source.slice(start, contentEnd), end })
    start = end
  }

  return lines
}

function openingFence(line: string): Fence | undefined {
  const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
  if (!match) return undefined

  const marker = match[1]![0] as '`' | '~'
  const info = match[2]!
  // CommonMark does not allow a backtick in the info string of a backtick
  // fence. Rejecting it also prevents an inline code span from becoming a
  // block by accident.
  if (marker === '`' && info.includes('`')) return undefined

  const language = info.trim().split(/[ \t]+/, 1)[0] ?? ''
  return { marker, size: match[1]!.length, lang: language.toLowerCase() }
}

function isClosingFence(line: string, fence: Fence): boolean {
  const match = line.match(/^ {0,3}([`~]+)[ \t]*$/)
  if (!match) return false
  const marker = match[1]!
  return marker[0] === fence.marker && marker.length >= fence.size
}

function withoutTrailingLineBreak(value: string): string {
  return value.replace(/\r?\n$/, '')
}

/**
 * Split markdown into prose and fenced-code segments without interpreting or
 * executing the content. A longer opening fence deliberately owns shorter
 * fences in its body, which keeps examples containing nested triple backticks
 * intact.
 */
export function splitCodeBlocks(source: string): MarkdownSegment[] {
  const lines = sourceLines(source)
  if (lines.length === 0) return source ? [{ kind: 'markdown', text: source }] : []

  const segments: MarkdownSegment[] = []
  let markdownStart = 0

  const appendMarkdown = (text: string) => {
    if (text) segments.push({ kind: 'markdown', text })
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const fence = openingFence(line.content)
    if (!fence) continue

    let closingIndex = -1
    for (let candidate = index + 1; candidate < lines.length; candidate += 1) {
      if (isClosingFence(lines[candidate]!.content, fence)) {
        closingIndex = candidate
        break
      }
    }

    // An unfinished fence is left for markdown-it to handle as one prose
    // segment; splitting it would lose the parser's normal fallback behavior.
    if (closingIndex < 0) break

    const closing = lines[closingIndex]!
    appendMarkdown(source.slice(markdownStart, line.start))
    segments.push({
      kind: 'code',
      lang: fence.lang,
      text: withoutTrailingLineBreak(source.slice(line.end, closing.start)),
    })
    markdownStart = closing.end
    index = closingIndex
  }

  appendMarkdown(source.slice(markdownStart))
  return segments
}
