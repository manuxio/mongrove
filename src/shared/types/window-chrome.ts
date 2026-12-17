/**
 * Title bar of the desktop window (features/frameless-window.md): the app draws its own
 * title bar (the TopBar); on Windows and Linux the OS caption buttons are drawn over its
 * right end, in the colours the renderer reports.
 */

/** Colours and height of the caption-button overlay, as the renderer's TopBar shows them. */
export interface TitleBarColorsRequest {
  /** TopBar background: `#rgb`, `#rrggbb` or `rgb()` / opaque `rgba()`. */
  color: string
  /** Colour of the caption-button symbols (same formats). */
  symbolColor: string
  /** Height of the TopBar inside its bottom border, in CSS pixels. */
  height: number
}

/** Where to open the application menu, in CSS pixels from the window content's top-left. */
export interface AppMenuPopupRequest {
  x: number
  y: number
}
