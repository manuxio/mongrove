import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { SHELL_ERROR_CODES } from '@shared/types/shell'
import type { ConsoleEntry, ConsoleError, ShellSessionInfo } from './state'

const LINE = 'm-0 font-mono [font-variant-ligatures:none] break-words whitespace-pre-wrap'

/**
 * The Console output tab: everything printed, in order, as mongosh shows it. The run code is
 * echoed muted, errors are in the error colour with their name, notices are muted. Follows
 * the end while new lines arrive (unless scrolled up).
 */
export function ShellConsole({
  entries,
  droppedLines,
  session
}: {
  entries: readonly ConsoleEntry[]
  droppedLines: number
  session: ShellSessionInfo | null
}): React.JSX.Element {
  const { t } = useTranslation('shell')
  const scrollRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (element && stick.current) element.scrollTop = element.scrollHeight
  }, [entries])

  return (
    <div
      ref={scrollRef}
      role="log"
      aria-label={t('output.console')}
      tabIndex={0}
      onScroll={(event) => {
        const el = event.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
      className="h-full overflow-auto px-3 py-2 text-ui select-text focus-visible:outline-offset-[-2px]"
    >
      {droppedLines > 0 && (
        <p className="mb-1 text-fg-muted italic">{t('console.dropped', { count: droppedLines })}</p>
      )}
      {entries.length === 0 && droppedLines === 0 && (
        <p className="text-fg-muted">{t('console.empty')}</p>
      )}
      {entries.map((entry) => (
        <ConsoleLine key={entry.id} entry={entry} session={session} />
      ))}
    </div>
  )
}

function ConsoleLine({
  entry,
  session
}: {
  entry: ConsoleEntry
  session: ShellSessionInfo | null
}): React.JSX.Element {
  const { t } = useTranslation('shell')
  switch (entry.kind) {
    case 'input':
      return (
        <pre className={`${LINE} mt-2 text-fg-muted first:mt-0`}>
          {t('console.prompt', { code: entry.text })}
        </pre>
      )
    case 'notice':
      return (
        <p className="text-fg-muted italic">{t(entry.notice.key, entry.notice.values ?? {})}</p>
      )
    case 'error':
      return <ConsoleErrorLine error={entry.error} session={session} />
    default:
      return <pre className={`${LINE} text-fg`}>{entry.text}</pre>
  }
}

/** Mongrove's own errors are translated; the runtime's and the server's are kept as sent. */
function ConsoleErrorLine({
  error,
  session
}: {
  error: ConsoleError
  session: ShellSessionInfo | null
}): React.JSX.Element {
  const { t, i18n } = useTranslation('shell')
  let text: string
  if (error.key === SHELL_ERROR_CODES.timeLimit && session && session.timeLimitMs > 0) {
    text = t('console.timeLimit', { seconds: session.timeLimitMs / 1000 })
  } else if (error.key && i18n.exists(error.key)) {
    text = t(error.key)
  } else if (error.name) {
    text = `${error.name}: ${error.message}`
  } else {
    text = error.message || t('console.unknownError')
  }
  return <pre className={`${LINE} text-danger`}>{text}</pre>
}
