import { describe, expect, it } from 'vitest'

import { renderMarkdownSegments } from './render'

describe('renderMarkdownSegments', () => {
  it('escapa HTML cru antes de entregá-lo ao componente', () => {
    const [segment] = renderMarkdownSegments('<script>alert(1)</script>')

    expect(segment?.kind).toBe('markdown')
    if (segment?.kind === 'markdown') {
      expect(segment.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
      expect(segment.html).not.toContain('<script>')
    }
  })

  it('transforma URLs simples em links', () => {
    const [segment] = renderMarkdownSegments('Consulte https://example.com/docs.')

    expect(segment?.kind).toBe('markdown')
    if (segment?.kind === 'markdown') {
      expect(segment.html).toContain('<a href="https://example.com/docs">https://example.com/docs</a>')
    }
  })

  it('renderiza tabelas pelo pipeline markdown-it', () => {
    const [segment] = renderMarkdownSegments('| Campo | Valor |\n| --- | --- |\n| modo | chat |')

    expect(segment?.kind).toBe('markdown')
    if (segment?.kind === 'markdown') {
      expect(segment.html).toContain('<table>')
      expect(segment.html).toContain('<th>Campo</th>')
      expect(segment.html).toContain('<td>chat</td>')
    }
  })

  it('destaca linguagem registrada e escapa código de linguagem desconhecida', () => {
    const segments = renderMarkdownSegments('```typescript\nconst answer = 42\n```\n\n```linguagem-inexistente\n<literal>\n```')
    const codeSegments = segments.filter(
      (segment): segment is Extract<(typeof segments)[number], { kind: 'code' }> => segment.kind === 'code',
    )

    expect(codeSegments[0]?.language).toBe('typescript')
    expect(codeSegments[0]?.html).toContain('hljs-keyword')
    expect(codeSegments[1]?.language).toBeUndefined()
    expect(codeSegments[1]?.html).toContain('&lt;literal&gt;')
    expect(codeSegments[1]?.html).not.toContain('<literal>')
  })
})
