<script setup lang="ts">
/**
 * booking-demo POC — the #924 "bookings-from-blocks" compose target (Phase 2).
 *
 * Where `layout.vue` boots the deterministic generated tree (`crouton.layout.json`,
 * composed from the `bookings-calendar` COMPOUND block), this page hand-assembles
 * the native calendar-primary arrangement out of the ATOMIC blocks extracted in
 * Phase 1 — `bookings-calendar-only` / `bookings-filters` / `bookings-locations` /
 * `bookings-map` / `bookings-chart` / `bookings-create` / `bookings-list` — and renders it straight through the read-only
 * `CroutonLayoutRenderer`. It's the side-by-side reference for the gap report:
 * this is "can a bookings-package consumer reassemble the module from blocks?".
 *
 * Arrangement (mirrors `CroutonBookingsPanel` — calendar primary, controls rail):
 *
 *   horizontal split
 *   ├─ bookings-calendar-only        ~62%   (primary surface)
 *   └─ vertical split                ~38%   (the controls/list rail)
 *      ├─ bookings-filters           ~30%
 *      ├─ bookings-locations         ~30%
 *      ├─ bookings-map               ~30%   (pins; a tap filters, #4948)
 *      ├─ bookings-chart             ~30%   (follows the filters, #2604)
 *      ├─ bookings-create            ~25%   (New booking card, #2562)
 *      └─ bookings-list              ~40%
 *
 * Test switches (#2562), read once when the page opens:
 *   ?tap=create  the calendar's "When a date is tapped" = Open the new-booking form
 *   ?create=0    no New booking card
 *   ?list=0      no list
 *   ?map=0       no map
 *   ?chart=0     no chart
 *   ?cal2=1      two calendars stacked; the second one's taps do nothing
 *
 * Cross-pane coordination (filters/locations → list) runs through the `bookings`
 * layout store (#3651, #3652): every leaf names `source: 'bookings'`, and
 * one copy — created by the `CroutonLayoutStoreScope` below — loads the data once
 * and feeds them all. The renderer's intrinsic `@container` reflow + min-width auto-stacking handle the
 * responsive collapse to a single column on a phone-width pane (no authored
 * breakpoint needed) — that's what Phase 3 screenshots verify.
 */
import type { LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'

definePageMeta({ layout: 'admin', middleware: ['auth'] })

useBookingCart()

// Static compose — the whole point of the test is that the arrangement is plain
// data (a `LayoutTree`), not a bespoke Vue template. Reproduces the native
// calendar-primary layout from the registered atomic blocks.
const route = useRoute()
const tree = computed<LayoutTree>(() => {
  const q = route.query
  const calendar: LayoutNode = {
    type: 'leaf',
    blockId: 'bookings-calendar-only',
    source: 'bookings',
    defaultSize: 62,
    ...(q.tap === 'create' ? { config: { dateTap: 'create' } } : {}),
  }
  const left: LayoutNode = q.cal2 === '1'
    ? {
        type: 'split',
        direction: 'vertical',
        defaultSize: 62,
        children: [
          { ...calendar, defaultSize: 50 },
          { type: 'leaf', blockId: 'bookings-calendar-only', source: 'bookings', defaultSize: 50, config: { dateTap: 'none' } },
        ],
      }
    : calendar
  const rail: LayoutNode[] = [
    { type: 'leaf', blockId: 'bookings-filters', source: 'bookings', defaultSize: 30 },
    { type: 'leaf', blockId: 'bookings-locations', source: 'bookings', defaultSize: 30 },
  ]
  if (q.map !== '0') rail.push({ type: 'leaf', blockId: 'bookings-map', source: 'bookings', defaultSize: 30 })
  if (q.chart !== '0') rail.push({ type: 'leaf', blockId: 'bookings-chart', source: 'bookings', defaultSize: 30 })
  if (q.create !== '0') rail.push({ type: 'leaf', blockId: 'bookings-create', source: 'bookings', defaultSize: 25 })
  if (q.list !== '0') rail.push({ type: 'leaf', blockId: 'bookings-list', source: 'bookings', defaultSize: 40 })
  return {
    renderer: 'panes',
    root: {
      type: 'split',
      direction: 'horizontal',
      children: [left, { type: 'split', direction: 'vertical', defaultSize: 38, children: rail }],
    },
    sources: { bookings: { options: { scope: 'team' } } },
  }
})
// The store copy belongs to the scope wrapper, which never remounts when the split
// stacks on a phone — so its fetches are never left ownerless and aborted (#3789).
// Collected once: every switch keeps the filters + locations leaves, so it is always
// the one `bookings` copy, never re-created when a switch changes.
const stores = collectLayoutStores(tree.value)
// `?render=page` draws the same tree the way a served page does (content height,
// one scroll) instead of the admin fill — to check both modes side by side (#2560).
const pageRender = computed(() => route.query.render === 'page')
</script>

<template>
  <UDashboardPanel id="booking-demo-blocks">
    <template #header>
      <UDashboardNavbar title="Bookings from blocks">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <span class="text-xs text-muted">#924 · atomic-block compose</span>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div :class="pageRender ? 'w-full' : 'h-full w-full'" data-handoff="blocks-layout">
        <CroutonLayoutStoreScope :stores="stores">
          <CroutonLayoutRenderer :node="tree.root" :interactive="!pageRender" />
        </CroutonLayoutStoreScope>
      </div>
    </template>
  </UDashboardPanel>
</template>
