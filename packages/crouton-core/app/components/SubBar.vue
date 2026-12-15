<script setup lang="ts">
/**
 * CroutonSubBar — a thin, presentational secondary bar that sits under a primary
 * toolbar / header. It's a bordered, padded horizontal strip with leading /
 * default / trailing slots, optionally sticky over a scrolling container.
 *
 * It owns ONLY layout: spacing, the divider, background, (opt-in) sticky
 * pinning, and (opt-in) auto-hide on scroll. It
 * deliberately hosts NO tabs / filter / dropdown logic — that's slot content. If
 * you ever reach for a `mode="tabs|filters"` prop, stop: the content belongs in
 * a slot.
 *
 * Tabs on a SubBar: use `CroutonTabs`, which scrolls sideways itself (#5058).
 *
 * Consumers (epic #307): the pages editor language bar (leading = language
 * dropdown, trailing = Preview), sales settings tabs (default = tab strip,
 * sticky + auto-hide), the sales orders filter bar (default = filters, sticky +
 * auto-hide), and `CroutonTabs` (record-form tabs via `CroutonFormLayout`).
 *
 * @example
 * <CroutonSubBar sticky auto-hide>
 *   <template #leading><LanguageDropdown /></template>
 *   <template #trailing><UButton icon="i-lucide-eye" /></template>
 * </CroutonSubBar>
 */
interface Props {
  /** Pin to the top of the nearest scroll container while content scrolls under it. */
  sticky?: boolean
  /** Draw the bottom divider (default true). */
  bordered?: boolean
  /**
   * Hide the bar while scrolling DOWN and reveal it once the user has scrolled
   * UP at least 48px in one go (the mobile-toolbar behaviour). Implies sticky — a non-pinned bar has
   * nothing to hide. No-op on the server.
   */
  autoHide?: boolean
  /**
   * Bleed out of a padded host so the bar spans the FULL width edge-to-edge —
   * content stays inset to line up with the padded siblings. The amount is
   * `--crouton-panel-pad`, set by `CroutonPanel` and the record-form modal body;
   * with no variable set it does nothing.
   */
  flush?: boolean
  /**
   * With `flush`: inset the slot content by `--crouton-panel-pad` (default true).
   * `false` lets the default slot handle its own inset — `CroutonTabs` pads its
   * scrolling list instead, so swiped tabs run under both screen edges.
   */
  contentInset?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  sticky: false,
  bordered: true,
  autoHide: false,
  flush: false,
  contentInset: true,
})

const root = ref<HTMLElement | null>(null)
// The "headroom" pattern for `auto-hide`, with NO layout shift of the content:
//  - `pinned = false` → the bar sits in normal document flow. Scrolling DOWN
//    just carries it off the top like any other content (no reserved gap, the
//    list never moves).
//  - `pinned = true` → a scroll UP re-introduces it as a sticky overlay pinned
//    at the top; `shown` drives the slide (-100% → 0). Content scrolls under it.
// Releasing pinned→flow only happens back at the very top (slot aligns) or after
// the hide-slide finishes, so neither transition jumps.
const pinned = ref(false)
const shown = ref(false)
// Which way the slide is going, so each direction gets its own timing (#5065):
//  - 'enter'  → just pinned, parked at -100% with NO transition (the bar must not
//               visibly slide UP into its start position);
//  - 'reveal' → sliding in: slower, softer curve;
//  - 'hide'   → sliding out: quick ease-out.
const slide = ref<'enter' | 'reveal' | 'hide'>('hide')
// How far the user must scroll UP in one go before a hidden bar comes back —
// small jiggles while reading shouldn't pop it in (#5065).
const REVEAL_UP_DISTANCE = 48
let prevY = 0
let upDistance = 0
let raf = 0
let cleanup: () => void = () => {}

onMounted(() => {
  if (!props.autoHide) return
  // Capture-phase so we catch the scroll of WHATEVER ancestor actually scrolls
  // (a pane body, a slideover, the document) without having to guess which
  // element it is — no `useScroll(ref)` timing games.
  const onScroll = (e: Event) => {
    const target = e.target as HTMLElement | Document | null
    if (!target || !root.value) return
    const el = (target === document ? document.scrollingElement : target) as HTMLElement | null
    if (!el || !el.contains?.(root.value)) return // only the scroller we live inside
    const newY = el.scrollTop
    if (newY <= 4) {
      // Parked at the top: release into flow, fully visible.
      pinned.value = false
      shown.value = false
      upDistance = 0
    }
    else if (newY > prevY + 2) {
      upDistance = 0
      // Scrolling down: let the bar ride away in flow. If it's currently a
      // pinned overlay, slide it up first — it drops back to flow on transitionend.
      if (pinned.value && shown.value) {
        slide.value = 'hide'
        shown.value = false
      }
    }
    else if (newY < prevY - 2) {
      // Scrolling up: once the user has gone up far enough in one go, reveal
      // as a sticky overlay sliding in from the top.
      upDistance += prevY - newY
      if (upDistance < REVEAL_UP_DISTANCE) {
        // not yet — keep counting
      }
      else if (!pinned.value) {
        slide.value = 'enter'
        pinned.value = true // becomes sticky, parked hidden (-100%) without animating…
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(() => {
          // Make sure the browser has the -100% start position before we move,
          // otherwise it only ever sees the end state and the bar pops in.
          void root.value?.offsetHeight
          slide.value = 'reveal'
          shown.value = true // …then slides in
        })
      }
      else if (!shown.value) {
        slide.value = 'reveal'
        shown.value = true
      }
    }
    prevY = newY
  }
  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  cleanup = () => {
    document.removeEventListener('scroll', onScroll, { capture: true })
    cancelAnimationFrame(raf)
  }
})

// After the hide-slide completes, drop the overlay back into normal flow.
function onSlideEnd() {
  if (pinned.value && !shown.value) pinned.value = false
}

// Pinned (sticky) right now? A plain `sticky` bar always is; an auto-hide bar
// only after a scroll-up reveal.
const isPinned = computed(() => props.autoHide ? pinned.value : props.sticky)

// Transition classes per direction (#5065). Reveal is slower and softer than hide.
const transitionClass = computed(() => {
  if (props.autoHide && slide.value === 'enter') return 'transition-none'
  if (props.autoHide && slide.value === 'reveal') return 'transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
  return 'transition-transform duration-200 ease-out'
})

// `flush` also bleeds out of the host's TOP padding so there's no gap above the
// bar, and while pinned it sticks at that same negative offset — right under the
// panel header with nothing showing through above it. Unset variable → 0.
const rootStyle = computed(() => {
  if (!props.flush) return undefined
  const pad = 'var(--crouton-panel-pad, 0px)'
  return {
    marginInline: `calc(${pad} * -1)`,
    marginTop: `calc(${pad} * -1)`,
    ...(isPinned.value ? { top: `calc(${pad} * -1)` } : {}),
  }
})

// The inset lives on the inner wrapper, not the root: padding on the root would
// sit outside a scrolling tab list and cut swiped labels short of the edge.
const innerStyle = computed(() =>
  props.flush && props.contentInset ? { paddingInline: 'var(--crouton-panel-pad, 0px)' } : undefined,
)

onBeforeUnmount(() => cleanup())
</script>

<template>
  <div
    ref="root"
    class="min-h-8 flex items-center bg-default motion-reduce:transition-none"
    :class="[
      transitionClass,
      bordered ? 'border-b border-default' : '',
      // auto-hide: sticky ONLY while pinned (a scroll-up reveal); otherwise the
      // bar lives in flow. A plain `sticky` bar (no auto-hide) always pins.
      isPinned ? (flush ? 'sticky z-10' : 'sticky top-0 z-10') : '',
      (autoHide && pinned && !shown) ? '-translate-y-full' : 'translate-y-0',
    ]"
    :style="rootStyle"
    @transitionend="onSlideEnd"
  >
    <div
      data-subbar-inner
      class="flex min-w-0 flex-1 items-center self-stretch"
      :style="innerStyle"
    >
      <slot name="leading" />
      <div class="min-w-0 flex-1">
        <slot />
      </div>
      <slot name="trailing" />
    </div>
  </div>
</template>
