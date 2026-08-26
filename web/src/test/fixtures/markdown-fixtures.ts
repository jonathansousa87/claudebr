export const markdownFixture = `# Título principal

## Seção em português

Texto com **ênfase**, \`inline code\`, [um link](https://example.com) e https://consenso.local.

- primeiro item
  - item aninhado
  - outro item
- último item

1. passo um
2. passo dois

| Coluna | Valor |
| --- | --- |
| café | 42 |

> Uma decisão importante para o time.

---

\`\`\`typescript
const resposta: number = 42
\`\`\`

~~~bash
printf '%s\\n' "olá"
~~~
`

export const nestedFenceFixture = `Antes.

\`\`\`\`markdown
> \`\`\`ts
> const texto = "crases internas";
> \`\`\`
\`\`\`\`

Depois.`

export const plainMarkdownFixture = `Sem bloco de código.

Apenas texto em PT-BR.`
