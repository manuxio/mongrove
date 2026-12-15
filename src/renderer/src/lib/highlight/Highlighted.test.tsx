import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { CodeEditor } from '@renderer/components/ui/CodeEditor'
import { Highlighted, MAX_HIGHLIGHT_LENGTH } from './Highlighted'

describe('Highlighted', () => {
  it('wraps coloured tokens in spans with the tree view colours', () => {
    const html = renderToStaticMarkup(
      <Highlighted code={'{ _id: ObjectId("1"), n: 2 }'} language="shell" />
    )
    expect(html).toContain('<span class="text-accent-text">_id</span>')
    expect(html).toContain('<span class="text-syntax-objectid">ObjectId</span>')
    expect(html).toContain('<span class="text-syntax-string">&quot;1&quot;</span>')
    expect(html).toContain('<span class="text-syntax-number">2</span>')
  })

  it('escapes the code and shows very long text without colours', () => {
    expect(renderToStaticMarkup(<Highlighted code="<b>" language="php" />)).toBe('&lt;b&gt;')
    const long = 'a'.repeat(MAX_HIGHLIGHT_LENGTH + 1)
    expect(renderToStaticMarkup(<Highlighted code={long} language="shell" />)).toBe(long)
  })
})

describe('CodeBlock', () => {
  it('highlights string children only when a language is given', () => {
    expect(renderToStaticMarkup(<CodeBlock language="shell">{'true'}</CodeBlock>)).toContain(
      '<span class="text-syntax-boolean">true</span>'
    )
    expect(renderToStaticMarkup(<CodeBlock>{'true'}</CodeBlock>)).not.toContain('<span')
  })
})

describe('CodeEditor', () => {
  it('renders the text in the textarea and highlighted in a hidden layer', () => {
    const html = renderToStaticMarkup(
      <CodeEditor value={'{ a: 1 }'} onChange={() => {}} language="shell" invalid />
    )
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('<span class="text-accent-text">a</span>')
    expect(html).toMatch(/<textarea[^>]*aria-invalid="true"[^>]*>\{ a: 1 \}<\/textarea>/)
  })
})
