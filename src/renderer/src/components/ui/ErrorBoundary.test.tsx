import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

describe('ErrorBoundary', () => {
  it('renders its children while nothing fails', () => {
    const html = renderToStaticMarkup(
      <ErrorBoundary>
        <p>content</p>
      </ErrorBoundary>
    )
    expect(html).toBe('<p>content</p>')
  })

  it('turns any thrown value into an Error', () => {
    expect(ErrorBoundary.getDerivedStateFromError(new TypeError('boom')).error?.message).toBe(
      'boom'
    )
    expect(ErrorBoundary.getDerivedStateFromError('text').error).toBeInstanceOf(Error)
  })

  it('shows the panel message with Retry and the error in selectable details', () => {
    const boundary = new ErrorBoundary({ children: <p>content</p> })
    boundary.state = ErrorBoundary.getDerivedStateFromError(new Error('style is undefined'))
    const html = renderToStaticMarkup(<>{boundary.render()}</>)
    expect(html).toContain('role="alert"')
    expect(html).toContain('errorBoundary.panelTitle')
    expect(html).toContain('actions.retry')
    expect(html).toMatch(/<details[^>]*>.*style is undefined.*<\/details>/s)
    expect(html).toContain('select-text')
    expect(html).not.toContain('content')
  })

  it('shows the full-window message with Reload for the app variant', () => {
    const boundary = new ErrorBoundary({ variant: 'app', children: null })
    boundary.state = ErrorBoundary.getDerivedStateFromError(new Error('boom'))
    const html = renderToStaticMarkup(<>{boundary.render()}</>)
    expect(html).toContain('errorBoundary.appTitle')
    expect(html).toContain('errorBoundary.reload')
  })

  it('clears the error on retry and when the reset key changes', () => {
    const boundary = new ErrorBoundary({ resetKey: 'a', children: null })
    let state = ErrorBoundary.getDerivedStateFromError(new Error('boom'))
    boundary.state = state
    boundary.setState = (next) => {
      state = { ...state, ...(next as typeof state) }
    }
    boundary.reset()
    expect(state.error).toBeNull()

    state = ErrorBoundary.getDerivedStateFromError(new Error('again'))
    boundary.state = state
    Object.assign(boundary, { props: { resetKey: 'b', children: null } })
    boundary.componentDidUpdate({ resetKey: 'a', children: null })
    expect(state.error).toBeNull()
  })
})
