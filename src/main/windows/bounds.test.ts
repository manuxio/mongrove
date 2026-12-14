import { describe, expect, it } from 'vitest'
import {
  boundsAtCursor,
  cascadeFrom,
  centerIn,
  clampIntoArea,
  fitSize,
  isVisibleOnAny,
  MIN_WINDOW_SIZE,
  restoredBounds,
  TAB_GRAB_OFFSET,
  type Rect
} from './bounds'
import { keepClosedWindowInSession, shouldRestoreSavedWindows } from './window-rules'

const primary: Rect = { x: 0, y: 0, width: 1920, height: 1040 }
const right: Rect = { x: 1920, y: 0, width: 2560, height: 1400 }

describe('window bounds', () => {
  it('detects visibility on any display', () => {
    expect(isVisibleOnAny({ x: 100, y: 100, width: 1280, height: 800 }, [primary])).toBe(true)
    expect(isVisibleOnAny({ x: 2000, y: 100, width: 1280, height: 800 }, [primary, right])).toBe(
      true
    )
    // Only a 20 px sliver on screen: not grabbable.
    expect(isVisibleOnAny({ x: 1900, y: 100, width: 1280, height: 800 }, [primary])).toBe(false)
    expect(isVisibleOnAny({ x: 5000, y: 5000, width: 800, height: 600 }, [primary, right])).toBe(
      false
    )
  })

  it('keeps visible saved bounds and centres lost ones on the primary display', () => {
    const saved = { x: 2100, y: 50, width: 1400, height: 900 }
    expect(restoredBounds(saved, [primary, right], primary)).toEqual(saved)
    // The right display was unplugged.
    expect(restoredBounds(saved, [primary], primary)).toEqual({
      x: 260,
      y: 70,
      width: 1400,
      height: 900
    })
  })

  it('fits sizes into the work area, never below the minimum when there is room', () => {
    expect(fitSize({ width: 5000, height: 5000 }, primary)).toEqual({ width: 1920, height: 1040 })
    expect(fitSize({ width: 10, height: 10 }, primary)).toEqual(MIN_WINDOW_SIZE)
    expect(fitSize({ width: 1000, height: 700 }, { x: 0, y: 0, width: 800, height: 500 })).toEqual({
      width: 800,
      height: 500
    })
  })

  it('clamps and centres inside the work area', () => {
    expect(clampIntoArea({ x: 1800, y: -50, width: 1000, height: 700 }, primary)).toEqual({
      x: 920,
      y: 0,
      width: 1000,
      height: 700
    })
    expect(centerIn({ width: 1280, height: 800 }, right)).toEqual({
      x: 1920 + 640,
      y: 300,
      width: 1280,
      height: 800
    })
  })

  it('cascades new windows and wraps at the edge of the work area', () => {
    expect(cascadeFrom({ x: 100, y: 100, width: 1280, height: 800 }, primary)).toEqual({
      x: 130,
      y: 130,
      width: 1280,
      height: 800
    })
    expect(cascadeFrom({ x: 600, y: 230, width: 1280, height: 800 }, primary)).toEqual({
      x: 0,
      y: 0,
      width: 1280,
      height: 800
    })
  })

  it('puts the tab strip under the cursor, inside the display', () => {
    const size = { width: 1280, height: 800 }
    expect(boundsAtCursor({ x: 500, y: 200 }, size, primary)).toEqual({
      x: 500 - TAB_GRAB_OFFSET.x,
      y: 200 - TAB_GRAB_OFFSET.y,
      ...size
    })
    expect(boundsAtCursor({ x: 1900, y: 1030 }, size, primary)).toEqual({
      x: 640,
      y: 240,
      ...size
    })
  })
})

describe('window rules', () => {
  it('forgets a window closed by the user only while others stay open', () => {
    expect(keepClosedWindowInSession({ quitting: false, otherOpenWindows: 2 })).toBe(false)
    expect(keepClosedWindowInSession({ quitting: false, otherOpenWindows: 0 })).toBe(true)
    expect(keepClosedWindowInSession({ quitting: true, otherOpenWindows: 2 })).toBe(true)
  })

  it('restores saved windows only when none is open', () => {
    expect(shouldRestoreSavedWindows(0)).toBe(true)
    expect(shouldRestoreSavedWindows(1)).toBe(false)
  })
})
