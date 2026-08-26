import MarkdownIt from 'markdown-it'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import ini from 'highlight.js/lib/languages/ini'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

import { splitCodeBlocks, type MarkdownSegment } from './segments'

export type RenderedMarkdownSegment =
  | (Extract<MarkdownSegment, { kind: 'markdown' }> & { html: string })
  | (Extract<MarkdownSegment, { kind: 'code' }> & {
      html: string
      language?: string
    })

type LanguageDefinition = Parameters<typeof hljs.registerLanguage>[1]

function registerLanguage(name: string, definition: LanguageDefinition, aliases: string[] = []) {
  hljs.registerLanguage(name, definition)
  if (aliases.length) hljs.registerAliases(aliases, { languageName: name })
}

registerLanguage('bash', bash, ['shell', 'sh', 'zsh', 'console'])
registerLanguage('css', css)
registerLanguage('diff', diff, ['patch'])
registerLanguage('go', go, ['golang'])
// Highlight.js does not ship a TOML grammar in this build. INI is the closest
// safe, dependency-free fallback and still gives TOML-like key/value files a
// useful presentation without pretending to execute or parse them.
registerLanguage('ini', ini, ['toml'])
registerLanguage('javascript', javascript, ['js', 'jsx', 'mjs', 'cjs'])
registerLanguage('json', json, ['jsonc'])
registerLanguage('markdown', markdown, ['md', 'mkdown', 'mkd'])
registerLanguage('python', python, ['py', 'gyp', 'ipython'])
registerLanguage('rust', rust, ['rs'])
registerLanguage('sql', sql)
registerLanguage('typescript', typescript, ['ts', 'tsx'])
registerLanguage('xml', xml, ['html', 'xhtml', 'rss', 'atom', 'xjb', 'xsd', 'xsl', 'plist', 'wsf'])
registerLanguage('yaml', yaml, ['yml'])

const markdownIt = new MarkdownIt({
  html: false,
  breaks: true,
  linkify: true,
  highlight: (code, language) => {
    const result = highlightCode(code, language)
    return result.language ? result.html : ''
  },
})

function highlightCode(code: string, language: string): { html: string; language?: string } {
  const requested = language.trim().toLowerCase()
  if (!requested || !hljs.getLanguage(requested)) {
    return { html: markdownIt.utils.escapeHtml(code) }
  }

  try {
    return {
      html: hljs.highlight(code, { language: requested, ignoreIllegals: true }).value,
      language: requested,
    }
  } catch {
    return { html: markdownIt.utils.escapeHtml(code) }
  }
}

/** Render each safe prose/code segment while retaining the original source. */
export function renderMarkdownSegments(source: string): RenderedMarkdownSegment[] {
  return splitCodeBlocks(source).map(segment => {
    if (segment.kind === 'markdown') {
      return { ...segment, html: markdownIt.render(segment.text) }
    }

    const highlighted = highlightCode(segment.text, segment.lang)
    return {
      ...segment,
      html: highlighted.html,
      ...(highlighted.language ? { language: highlighted.language } : {}),
    }
  })
}
