/**
 * Classes of every drop-down and context menu (Radix DropdownMenu / ContextMenu): one
 * surface (`bg-popover`), one item style, no bold items.
 */
export const MENU_CONTENT =
  'z-50 min-w-44 overflow-y-auto rounded-panel border border-border bg-popover p-1 text-fg shadow-lg'

export const MENU_ITEM =
  'flex cursor-default items-center gap-2 rounded-chip px-2 py-1.5 text-fg outline-none select-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover'

export const MENU_SEPARATOR = 'my-1 h-px bg-border'

export const MENU_LABEL = 'px-2 py-1 text-ui-sm font-semibold text-fg-muted'
