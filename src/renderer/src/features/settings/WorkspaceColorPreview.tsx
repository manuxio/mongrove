import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspaceColorStyle } from '@shared/types/settings'
import { LogoIcon } from '../../components/ui/icons'
import { workspaceColorVars } from '../environment/tint'

interface WorkspaceColorPreviewProps {
  style: WorkspaceColorStyle
  /** Tint strength in percent (the setting's value, before the readability cap). */
  strength: number
  color: string
}

/** A placeholder line standing for text, in a text colour of the theme. */
function TextBar({ className }: { className: string }): React.JSX.Element {
  return <span className={`block h-[3px] shrink-0 rounded-full ${className}`} />
}

/**
 * A small mock of the window (top bar, sidebar, tab strip with an active tab, content,
 * status bar) drawn with the real chrome tokens and the same `data-workspace-color` /
 * `--tint*` scope as the workspace, so it shows exactly what the chosen style looks like in
 * the current theme. Decorative: the settings next to it carry the information.
 */
export function WorkspaceColorPreview({
  style,
  strength,
  color
}: WorkspaceColorPreviewProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const shown = style !== 'none'
  const vars = (shown ? workspaceColorVars(color, style, strength) : {}) as CSSProperties

  return (
    <div
      aria-hidden="true"
      data-workspace-color={shown ? style : undefined}
      style={vars}
      className="flex h-44 w-full max-w-md flex-col overflow-hidden rounded-md border border-border-strong bg-surface text-fg shadow-sm select-none"
    >
      <div
        data-workspace-part="top-bar"
        className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border bg-chrome px-2.5"
      >
        <LogoIcon className="text-xs text-accent" />
        <span className="text-[0.625rem] leading-none font-bold">{t('appName')}</span>
        <span className="ml-auto flex items-center gap-1.5">
          <span className="size-2 rounded-full border border-fg-muted" />
          <span className="size-2 rounded-full border border-fg-muted" />
        </span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-[28%] shrink-0 flex-col gap-1.5 border-r border-border bg-chrome px-2 py-2">
          <span className="truncate text-[0.5rem] leading-none font-semibold tracking-wider text-fg-muted uppercase">
            {t('sidebar.title')}
          </span>
          <TextBar className="mt-0.5 w-4/5 bg-fg" />
          <TextBar className="ml-2 w-3/5 bg-fg-muted" />
          <TextBar className="ml-2 w-2/3 bg-fg-muted" />
          <TextBar className="ml-2 w-1/2 bg-fg-muted" />
        </div>
        <div data-workspace-part="main" className="flex min-w-0 flex-1 flex-col bg-surface">
          <div className="flex h-6 shrink-0 items-end gap-0.5 border-b border-border bg-chrome px-1.5">
            <span
              style={{ borderTopColor: color }}
              className="-mb-px flex h-5 w-20 items-center rounded-t border-x border-t-2 border-x-border bg-surface px-2"
            >
              <TextBar className="w-full bg-fg" />
            </span>
            <span className="flex h-5 w-16 items-center border-t-2 border-transparent px-2">
              <TextBar className="w-full bg-fg-muted" />
            </span>
          </div>
          <div className="flex flex-1 flex-col gap-1.5 p-2.5">
            <TextBar className="w-3/4 bg-fg-muted" />
            <TextBar className="w-1/2 bg-fg-muted" />
            <TextBar className="w-2/3 bg-fg-muted" />
            <TextBar className="w-2/5 bg-fg-muted" />
          </div>
        </div>
      </div>
      <div className="flex h-4 shrink-0 items-center justify-between border-t border-border bg-chrome px-2 text-[0.5rem] leading-none text-fg-muted">
        <span>{t('statusBar.ready')}</span>
        <TextBar className="w-10 bg-fg-muted" />
      </div>
    </div>
  )
}
