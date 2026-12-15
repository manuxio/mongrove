import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AccessBadge } from './AccessBadge'

// Without an initialised i18n instance react-i18next returns the keys.
describe('AccessBadge', () => {
  it('renders nothing without a level (desktop app, admins)', () => {
    expect(renderToStaticMarkup(<AccessBadge level={null} />)).toBe('')
  })

  it('shows "read only" in the neutral tone', () => {
    const html = renderToStaticMarkup(<AccessBadge level="read" />)
    expect(html).toContain('access.read<')
    expect(html).toContain('title="access.readHint"')
    expect(html).toContain('bg-surface-muted')
  })

  it('shows "read & write" in the accent tone', () => {
    const html = renderToStaticMarkup(<AccessBadge level="readwrite" />)
    expect(html).toContain('access.readwrite<')
    expect(html).toContain('bg-accent-subtle')
  })
})
