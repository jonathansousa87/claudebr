import { describe, expect, it } from 'vitest'

import { nestedFenceFixture } from '@/test/fixtures/markdown-fixtures'
import { splitCodeBlocks, type MarkdownSegment } from './segments'

function codeSegments(segments: MarkdownSegment[]) {
  return segments.filter((segment): segment is Extract<MarkdownSegment, { kind: 'code' }> => segment.kind === 'code')
}

describe('splitCodeBlocks', () => {
  it('separa um fence de crases com linguagem e preserva o markdown ao redor', () => {
    const segments = splitCodeBlocks('Antes.\n\n```typescript\nconst answer = 42;\n```\n\nDepois.')

    expect(segments).toEqual([
      { kind: 'markdown', text: 'Antes.\n\n' },
      { kind: 'code', lang: 'typescript', text: 'const answer = 42;' },
      { kind: 'markdown', text: '\nDepois.' },
    ])
  })

  it('reconhece fences de til e a linguagem do primeiro token de informação', () => {
    expect(splitCodeBlocks('~~~shell title=saudacao\nprintf olá\n~~~')).toEqual([
      { kind: 'code', lang: 'shell', text: 'printf olá' },
    ])
  })

  it('não encerra um fence maior ao encontrar crases triplas aninhadas em um blockquote', () => {
    const segments = splitCodeBlocks(nestedFenceFixture)
    const codes = codeSegments(segments)

    expect(codes).toHaveLength(1)
    expect(codes[0]).toEqual({
      kind: 'code',
      lang: 'markdown',
      text: '> ```ts\n> const texto = "crases internas";\n> ```',
    })
    expect(segments.at(-1)).toEqual({ kind: 'markdown', text: '\nDepois.' })
  })

  it('separa fence sem linguagem com texto vazio ou multilinha', () => {
    expect(splitCodeBlocks('```\nlinha 1\nlinha 2\n```')).toEqual([
      { kind: 'code', lang: '', text: 'linha 1\nlinha 2' },
    ])
  })

  it('retorna um único segmento markdown quando não há fence', () => {
    expect(splitCodeBlocks('Texto sem código.')).toEqual([{ kind: 'markdown', text: 'Texto sem código.' }])
  })
})
