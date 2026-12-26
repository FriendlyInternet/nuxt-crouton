// Slide-over button gesture rule (#5804) — pure TypeScript, no Vue, no DOM.
//
// A press that moves more than `threshold` px sideways, and more sideways than
// vertically, becomes a slide; while sliding the position across the button
// (0..1, clamped) is reported. If vertical movement wins first, the press is a
// page scroll for the rest of the gesture (no events, no tap). The release that
// ends a slide is never a tap; a release with no slide and no scroll is a tap.
//
// These functions only RETURN events: no fetch, no storage, no side effects.

export type SlideEvent =
  | { type: 'slide-start' }
  | { type: 'position', value: number }
  | { type: 'slide-end' }
  | { type: 'tap' }

export interface SlideGesture {
  down: (x: number, y: number, width: number, left: number) => SlideEvent[]
  move: (x: number, y: number) => SlideEvent[]
  up: () => SlideEvent[]
  cancel: () => SlideEvent[]
}

type State = 'idle' | 'pressed' | 'sliding' | 'scrolling'

export function createSlideGesture({ threshold = 10 }: { threshold?: number } = {}): SlideGesture {
  let state: State = 'idle'
  let startX = 0
  let startY = 0
  let width = 1
  let left = 0

  const position = (x: number): SlideEvent => ({
    type: 'position',
    value: Math.min(1, Math.max(0, (x - left) / width))
  })

  return {
    down(x, y, w, l) {
      state = 'pressed'
      startX = x
      startY = y
      width = w > 0 ? w : 1
      left = l
      return []
    },
    move(x, y) {
      if (state === 'sliding') return [position(x)]
      if (state !== 'pressed') return []
      const dx = Math.abs(x - startX)
      const dy = Math.abs(y - startY)
      if (dx > threshold && dx > dy) {
        state = 'sliding'
        return [{ type: 'slide-start' }, position(x)]
      }
      if (dy > threshold && dy >= dx) state = 'scrolling'
      return []
    },
    up() {
      const was = state
      state = 'idle'
      if (was === 'sliding') return [{ type: 'slide-end' }]
      if (was === 'pressed') return [{ type: 'tap' }]
      return []
    },
    cancel() {
      const was = state
      state = 'idle'
      return was === 'sliding' ? [{ type: 'slide-end' }] : []
    }
  }
}
