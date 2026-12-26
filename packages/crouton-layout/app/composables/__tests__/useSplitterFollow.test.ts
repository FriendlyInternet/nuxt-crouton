/**
 * #5627 — `useSplitterFollow`'s decisions, with fake panel `resize` functions that behave like
 * reka's (each call moves panel i against i+1 and reports the new layout synchronously).
 * The real splitter is covered live in Chrome by the `*.follow.browser.test.ts` files; this
 * file pins the rules: when it follows, when it does not, and that its own layouts are swallowed.
 */
import { describe, it, expect } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useSplitterFollow, splitterSameSizes, splitterShownSizes } from '../useSplitterFollow'

/** A fake splitter at `start`: `resize(i)` moves panel i against i+1, clamped at `min`, and reports. */
function fakeSplitter(start: number[], min = 0) {
  const sizes = [...start]
  const seen: { sizes: number[], swallowed: boolean }[] = []
  let report: (s: number[]) => boolean = () => false
  const resize = (i: number) => (size: number) => {
    const total = sizes[i]! + sizes[i + 1]!
    const next = Math.min(Math.max(size, min), total - min)
    sizes[i] = next
    sizes[i + 1] = total - next
    seen.push({ sizes: [...sizes], swallowed: report([...sizes]) })
  }
  const connect = (fn: (s: number[]) => boolean) => {
    report = fn
  }
  return { sizes, seen, resize, connect }
}

function setup(start: number[], opts: { enabled?: boolean, min?: number, register?: number } = {}) {
  const shown = ref<number[] | null>([...start])
  const enabled = ref(opts.enabled ?? true)
  const scope = effectScope()
  const follow = scope.run(() => useSplitterFollow({ shown: () => shown.value, enabled: () => enabled.value }))!
  const split = fakeSplitter(start, opts.min)
  split.connect(follow.onLayout)
  for (let i = 0; i < (opts.register ?? start.length); i++) follow.register(i, split.resize(i))
  return { shown, enabled, follow, split, stop: () => scope.stop() }
}

describe('useSplitterFollow (#5627)', () => {
  it('a row of three moves 30/30/40 → 40/30/30, and every layout it causes is swallowed (incl. 40/20/40)', async () => {
    const t = setup([30, 30, 40])
    t.shown.value = [40, 30, 30]
    await nextTick()
    await nextTick()
    expect(t.split.sizes).toEqual([40, 30, 30])
    expect(t.split.seen).toEqual([
      { sizes: [40, 20, 40], swallowed: true },
      { sizes: [40, 30, 30], swallowed: true }
    ])
    expect(t.follow.onLayout([40, 30, 30])).toBe(false)
    t.stop()
  })

  it('does not move when the shown sizes are what the splitter last laid out (a drag coming back)', () => {
    const t = setup([50, 50])
    t.follow.onLayout([56, 44])
    t.shown.value = [56, 44]
    t.follow.follow()
    expect(t.split.seen).toEqual([])
    t.stop()
  })

  it('does nothing when disabled, or when a panel has not handed over its resize', () => {
    const off = setup([60, 40], { enabled: false })
    off.shown.value = [30, 70]
    off.follow.follow()
    expect(off.split.seen).toEqual([])
    off.stop()
    const missing = setup([30, 30, 40], { register: 1 })
    missing.shown.value = [40, 30, 30]
    missing.follow.follow()
    expect(missing.split.seen).toEqual([])
    missing.stop()
  })

  it('unregister drops a panel\'s resize, so the follow does nothing', () => {
    const t = setup([60, 40])
    t.follow.unregister(0)
    t.shown.value = [30, 70]
    t.follow.follow()
    expect(t.split.seen).toEqual([])
    t.stop()
  })

  it('runs the pass once more when a minimum blocked a step part-way', () => {
    // 10/10/80 → 40/40/20: the first call can only reach 15 of 20 (min 5), the second pass finishes it.
    const t = setup([10, 10, 80], { min: 5 })
    t.shown.value = [40, 40, 20]
    t.follow.follow()
    expect(t.split.sizes).toEqual([40, 40, 20])
    expect(t.split.seen.length).toBe(4)
    expect(t.split.seen.every(s => s.swallowed)).toBe(true)
    t.stop()
  })

  // #5795: a new constraint makes reka lay out again on its own; that is never an edit.
  it('a constraint change swallows layouts until the next tick, then always follows to the shown sizes', async () => {
    const shown = ref<number[] | null>([50, 50])
    const min = ref(10)
    const scope = effectScope()
    const follow = scope.run(() => useSplitterFollow({ shown: () => shown.value, enabled: () => true, constraints: () => [min.value] }))!
    const split = fakeSplitter([50, 50])
    split.connect(follow.onLayout)
    follow.register(0, split.resize(0))
    follow.register(1, split.resize(1))
    // The splitter already drew 50/50 (as the shown sizes).
    expect(follow.onLayout([50, 50])).toBe(false)

    min.value = 30
    // reka re-sizes in that render: swallowed.
    expect(follow.onLayout([30, 70])).toBe(true)
    split.sizes.splice(0, 2, 30, 70)
    await nextTick()
    await nextTick()
    // The follow pass ran even though the shown sizes did not change, and put the line back.
    expect(split.sizes).toEqual([50, 50])
    expect(split.seen.every(s => s.swallowed)).toBe(true)
    // After it, a layout is an edit again.
    expect(follow.onLayout([60, 40])).toBe(false)
    scope.stop()
  })

  it('splitterShownSizes scales to 100 and fills a missing size with 100 / n', () => {
    expect(splitterShownSizes([{ defaultSize: 30 }, { defaultSize: 30 }])).toEqual([50, 50])
    expect(splitterShownSizes([{ defaultSize: 150 }, {}])).toEqual([75, 25])
    expect(splitterShownSizes([])).toEqual([])
  })

  it('splitterSameSizes is within 0.1, same length', () => {
    expect(splitterSameSizes([60, 40], [60.05, 39.95])).toBe(true)
    expect(splitterSameSizes([60, 40], [60.2, 39.8])).toBe(false)
    expect(splitterSameSizes([60, 40], [60, 20, 20])).toBe(false)
    expect(splitterSameSizes(null, [60, 40])).toBe(false)
  })
})
