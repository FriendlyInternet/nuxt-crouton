/**
 * useSplitterFollow — keep a mounted `USplitter` on the sizes it is SHOWN (#5627).
 *
 * reka's `SplitterPanel` reads `defaultSize` once, when it registers; a new `defaultSize`
 * later does not move the line (it only lays out again when the panel count, a constraint or
 * the group size changes). So a split whose shown sizes change from outside — a removed or
 * moved breakpoint, another width, a new `modelValue` / `node` — would keep drawing the old
 * line, and the next drag would save from there.
 *
 * One follow pass per split, run by the split's component:
 *  - each pane slot hands its panel's `resize` to the split through the renderless
 *    `PaneResize` (same shape as `PaneCollapseSync` in `LayoutRenderer.vue`);
 *  - when the shown sizes change and they are not what this splitter last laid out (a drag
 *    that went round through v-model), the pass calls `resize` for panels `0 … n-2` in order;
 *  - reka emits `layout` synchronously inside each `resize` call — a row of three sends an
 *    in-between layout (30/30/40 → 40/20/40 → 40/30/30) — so a plain `following` flag around
 *    the loop covers every one: the host's `@layout` handler asks `onLayout(sizes)` first and
 *    does nothing while it returns `true`. Following is never an edit.
 *
 * A new constraint (`constraints`, #5795: a panel's min / max / collapsed size) makes reka lay the
 * panels out again on its own, taking the room from one neighbour. That `layout` is never an
 * edit: from the change until the next follow pass (on the next tick, after reka re-sized)
 * `onLayout` returns `true`, and that pass always runs, so the panes end on the shown sizes.
 *
 * Without a `resize` from the slot (a stub `USplitter` in a unit test) nothing registers and
 * the follow does nothing. Checked live in real Chrome by the `*.follow.browser.test.ts` files
 * (harness: `app/components/__tests__/live/harness.ts`).
 */
import { defineComponent, nextTick, onBeforeUnmount, watch, type PropType } from 'vue'

type Resize = (size: number) => void

/** Sizes within this many percent of each other are the same line. */
const SAME = 0.1

/** Two layouts are the same line: same length, every entry within 0.1. */
export function splitterSameSizes(a: readonly number[] | null | undefined, b: readonly number[] | null | undefined): boolean {
  return !!a && !!b && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= SAME)
}

/** A split's shown sizes: each child's `defaultSize ?? 100 / n`, scaled to add up to 100. */
export function splitterShownSizes(children: readonly { defaultSize?: number }[]): number[] {
  const n = children.length
  if (!n) return []
  const raw = children.map(c => c.defaultSize ?? 100 / n)
  const sum = raw.reduce((s, v) => s + v, 0)
  return sum > 0 ? raw.map(v => (v * 100) / sum) : raw.map(() => 100 / n)
}

export function useSplitterFollow(opts: {
  /** The drawn children's sizes (scaled to 100), or null when this is not a split. */
  shown: () => number[] | null
  /** Whether this splitter follows at all (off for folded-in-place, stacked, hug…). */
  enabled: () => boolean
  /** The panels' constraints (compared as JSON); a change re-lays the panels out, never an edit. */
  constraints?: () => unknown
}) {
  // Plain, non-reactive state: nothing here should re-render anything.
  const resizers: (Resize | undefined)[] = []
  let following = false
  let settling = false
  let lastLayout: number[] | null = null

  function register(i: number, fn: Resize) {
    resizers[i] = fn
  }
  function unregister(i: number, fn?: Resize) {
    if (!fn || resizers[i] === fn) resizers[i] = undefined
  }

  /** Record the splitter's layout; `true` = it came from the follow pass, swallow it. */
  function onLayout(sizes: number[]): boolean {
    lastLayout = [...sizes]
    return following || settling
  }

  function pass(target: number[]) {
    following = true
    try {
      for (let i = 0; i < target.length - 1; i++) resizers[i]!(target[i]!)
    } finally {
      following = false
    }
  }

  /** Every panel but the last has handed over its `resize`. */
  const ready = (n: number) => resizers.slice(0, n - 1).filter(Boolean).length === n - 1

  /** The shown sizes of an enabled split with a line to move (two panes or more), else []. */
  const shownNow = (): number[] => (opts.enabled() && opts.shown()) || []

  /** The sizes to move to, or null when there is nothing to follow. */
  function targetToFollow(): number[] | null {
    const target = shownNow()
    // Also skip what the splitter already draws (a drag that came back through v-model): never fight a finger.
    const moves = target.length > 1 && ready(target.length) && !splitterSameSizes(lastLayout, target)
    return moves ? target : null
  }

  function follow(force = false) {
    const target = force ? forcedTarget() : targetToFollow()
    if (!target) return
    pass(target)
    // A minimum size blocked a step part-way: once more.
    if (!splitterSameSizes(lastLayout, target)) pass(target)
  }

  /** After a constraint change: the shown sizes, even when the last layout already looks like them. */
  function forcedTarget(): number[] | null {
    const target = shownNow()
    return target.length > 1 && ready(target.length) ? target : null
  }

  // After the render, then a tick so panes that just mounted have registered with the group.
  watch(opts.shown, () => {
    nextTick(() => follow())
  }, { flush: 'post' })

  if (opts.constraints) {
    const key = () => JSON.stringify(opts.constraints!())
    // `sync`: swallow from the very change on — reka re-sizes inside the same render.
    watch(key, () => {
      settling = true
    }, { flush: 'sync' })
    // After that render (reka has re-sized), one tick on: stop swallowing and follow.
    watch(key, () => {
      nextTick(() => {
        settling = false
        follow(true)
      })
    }, { flush: 'post' })
  }

  /** Renderless child of a `#pane` slot: registers that panel's `resize` by index. */
  const PaneResize = defineComponent({
    name: 'PaneResize',
    props: {
      index: { type: Number, required: true },
      resize: { type: Function as PropType<Resize>, default: undefined }
    },
    setup(p) {
      let at: { i: number, fn: Resize } | null = null
      watch(() => [p.index, p.resize] as const, ([i, fn]) => {
        if (at) unregister(at.i, at.fn)
        at = fn ? { i, fn } : null
        if (at) register(at.i, at.fn)
      }, { immediate: true })
      onBeforeUnmount(() => {
        if (at) unregister(at.i, at.fn)
        at = null
      })
      return () => null
    }
  })

  return { register, unregister, onLayout, PaneResize, follow }
}
