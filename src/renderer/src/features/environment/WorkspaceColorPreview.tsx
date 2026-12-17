import { useRef, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspaceColorStyle } from '@shared/types/connection'
import { BrandLogo } from '../../components/ui/BrandLogo'
import { effectiveWorkspaceStyle, workspaceColorVars } from '../environment/tint'
import { useShellAlignedVeil } from './useShellAlignedVeil'

export interface PreviewWarningBar {
  background: string
  foreground: string
  /** Already rendered (variables replaced). */
  title: string
  message: string
}

interface WorkspaceColorPreviewProps {
  style: WorkspaceColorStyle
  /** Tint strength in percent (the connection's value, before the readability cap). */
  strength: number
  /** The connection colour; null shows the plain workspace. */
  color: string | null
  /** The warning bar under the top bar, when the connection shows one. */
  warningBar?: PreviewWarningBar | null
}

/** A placeholder line standing for text, in a text colour of the theme. */
function TextBar({ className }: { className: string }): React.JSX.Element {
  return <span className={`block h-[3px] shrink-0 rounded-full ${className}`} />
}

/**
 * A small mock of the window (top bar, warning bar, sidebar, tab strip with an active tab,
 * content, status bar) drawn with the real chrome tokens, the same `data-workspace-color` /
 * `--tint*` scope and the same `data-workspace-part` markers as the workspace, so it shows
 * exactly what the connection will look like in the current theme. Decorative: the
 * controls next to it carry the information.
 */
export function WorkspaceColorPreview({
  style,
  strength,
  color,
  warningBar
}: WorkspaceColorPreviewProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const drawn = effectiveWorkspaceStyle(style, warningBar !== null && warningBar !== undefined)
  const shown = drawn !== 'none' && color !== null
  const vars = (shown ? workspaceColorVars(color, drawn, strength) : {}) as CSSProperties
  const content = useRef<HTMLDivElement>(null)
  useShellAlignedVeil(content)

  return (
    <div
      aria-hidden="true"
      data-workspace-color={shown ? drawn : undefined}
      data-workspace-part="shell"
      style={vars}
      className="flex h-44 w-full max-w-md flex-col overflow-hidden rounded-md border border-border-strong bg-surface text-fg shadow-sm select-none"
    >
      <div
        data-workspace-part="top-bar"
        className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border bg-chrome px-2.5"
      >
        <BrandLogo variant="horizontal" decorative className="h-4" />
        <span className="ml-auto flex items-center gap-1.5">
          <span className="size-2 rounded-full border border-fg-muted" />
          <span className="size-2 rounded-full border border-fg-muted" />
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div
          data-workspace-part="sidebar"
          className="flex w-[28%] shrink-0 flex-col gap-1.5 border-r border-border bg-chrome px-2 py-2"
        >
          <span className="truncate text-[0.5rem] leading-none font-semibold tracking-wider text-fg-muted uppercase">
            {t('sidebar.title')}
          </span>
          <TextBar className="mt-0.5 w-4/5 bg-fg" />
          <TextBar className="ml-2 w-3/5 bg-fg-muted" />
          <TextBar className="ml-2 w-2/3 bg-fg-muted" />
          <TextBar className="ml-2 w-1/2 bg-fg-muted" />
        </div>
        <div data-workspace-part="main" className="flex min-w-0 flex-1 flex-col bg-surface">
          <div
            data-workspace-part="tab-strip"
            className="flex h-6 shrink-0 items-end gap-0.5 border-b border-border bg-chrome px-1.5"
          >
            <span
              style={{ borderTopColor: color ?? 'transparent' }}
              className="-mb-px flex h-5 w-20 items-center rounded-t border-x border-t-2 border-x-border bg-surface px-2"
            >
              <TextBar className="w-full bg-fg" />
            </span>
            <span className="flex h-5 w-16 items-center border-t-2 border-transparent px-2">
              <TextBar className="w-full bg-fg-muted" />
            </span>
          </div>
          {warningBar && (
            <div
              style={{ backgroundColor: warningBar.background, color: warningBar.foreground }}
              className="flex h-4 shrink-0 items-center gap-1.5 overflow-hidden px-2.5 text-[0.5rem] leading-none whitespace-nowrap"
            >
              {warningBar.title && (
                <span className="font-bold tracking-wider uppercase">{warningBar.title}</span>
              )}
              <span className="truncate">{warningBar.message}</span>
            </div>
          )}
          <div
            ref={content}
            data-workspace-part="content"
            className="flex flex-1 flex-col gap-1.5 bg-surface p-2.5"
          >
            <TextBar className="w-3/4 bg-fg-muted" />
            <TextBar className="w-1/2 bg-fg-muted" />
            <TextBar className="w-2/3 bg-fg-muted" />
            <TextBar className="w-2/5 bg-fg-muted" />
          </div>
        </div>
      </div>
      <div
        data-workspace-part="status-bar"
        className="flex h-4 shrink-0 items-center justify-between border-t border-border bg-chrome px-2 text-[0.5rem] leading-none text-fg-muted"
      >
        <span>{t('statusBar.ready')}</span>
        <TextBar className="w-10 bg-fg-muted" />
      </div>
    </div>
  )
}
