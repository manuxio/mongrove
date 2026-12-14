/**
 * Window placement math. Pure (no Electron): the window manager passes in the displays'
 * work areas obtained from Electron's `screen` module.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export const DEFAULT_WINDOW_SIZE: Size = { width: 1280, height: 800 }
export const MIN_WINDOW_SIZE: Size = { width: 900, height: 600 }

/** Offset between a window and the next one opened from it. */
export const CASCADE_OFFSET = 30

/**
 * Where the cursor sits inside a window opened by dropping a tab outside any window: roughly
 * over the first tab of the tab strip (below the native title bar and the app header).
 */
export const TAB_GRAB_OFFSET: Point = { x: 80, y: 48 }

/** A window counts as visible if at least this much of it overlaps a display's work area. */
export const MIN_VISIBLE: Size = { width: 100, height: 50 }

function overlap(a: Rect, b: Rect): Size {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return { width: Math.max(0, width), height: Math.max(0, height) }
}

/** True if enough of `rect` is inside one of the work areas for the user to grab it. */
export function isVisibleOnAny(rect: Rect, workAreas: readonly Rect[]): boolean {
  return workAreas.some((area) => {
    const { width, height } = overlap(rect, area)
    return (
      width >= Math.min(MIN_VISIBLE.width, rect.width) &&
      height >= Math.min(MIN_VISIBLE.height, rect.height)
    )
  })
}

/** `size` shrunk to fit the work area (never below the minimum unless the area is smaller). */
export function fitSize(size: Size, area: Rect): Size {
  return {
    width: Math.round(Math.min(Math.max(size.width, MIN_WINDOW_SIZE.width), area.width)),
    height: Math.round(Math.min(Math.max(size.height, MIN_WINDOW_SIZE.height), area.height))
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

/** Moves (and shrinks if needed) `rect` so it lies entirely inside the work area. */
export function clampIntoArea(rect: Rect, area: Rect): Rect {
  const size = fitSize(rect, area)
  return {
    x: Math.round(clamp(rect.x, area.x, area.x + area.width - size.width)),
    y: Math.round(clamp(rect.y, area.y, area.y + area.height - size.height)),
    ...size
  }
}

/** A window of `size` centred in the work area. */
export function centerIn(size: Size, area: Rect): Rect {
  const fitted = fitSize(size, area)
  return {
    x: Math.round(area.x + (area.width - fitted.width) / 2),
    y: Math.round(area.y + (area.height - fitted.height) / 2),
    ...fitted
  }
}

/**
 * Bounds for a restored window: the saved bounds if they are still visible on a current
 * display, otherwise the saved size centred on the primary display.
 */
export function restoredBounds(saved: Rect, workAreas: readonly Rect[], primary: Rect): Rect {
  if (isVisibleOnAny(saved, workAreas)) {
    return {
      x: Math.round(saved.x),
      y: Math.round(saved.y),
      width: Math.round(saved.width),
      height: Math.round(saved.height)
    }
  }
  return centerIn(saved, primary)
}

/**
 * Bounds for a new window opened from `reference`: same size, shifted down-right. If that
 * would leave the work area, it starts again from the area's top-left corner.
 */
export function cascadeFrom(reference: Rect, area: Rect, offset = CASCADE_OFFSET): Rect {
  const size = fitSize(reference, area)
  let x = reference.x + offset
  let y = reference.y + offset
  if (x + size.width > area.x + area.width || y + size.height > area.y + area.height) {
    x = area.x
    y = area.y
  }
  return clampIntoArea({ x, y, ...size }, area)
}

/** Bounds for a window created by dropping a tab at `cursor`: the tab strip under the cursor. */
export function boundsAtCursor(cursor: Point, size: Size, area: Rect): Rect {
  return clampIntoArea(
    { x: cursor.x - TAB_GRAB_OFFSET.x, y: cursor.y - TAB_GRAB_OFFSET.y, ...size },
    area
  )
}
