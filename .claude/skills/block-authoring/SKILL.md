---
name: block-authoring
layer: stack
description: Author a layout block that fits ANY pane size — size to the pane with container queries, never the viewport, and declare the sizing contract (minWidth). Use when adding a croutonLayoutBlocks block or one overflows a narrow pane.
allowed-tools: Read, Grep, Glob, Edit, Write
---

# Author a block that looks good in any pane

A layout block doesn't live in a known screen — it lives in **whatever pane the
user dragged it to**. So it must respond to **its container, not the viewport**,
and it must **declare how small it's allowed to get**. This skill is the playbook;
the contract it fills in is read by the viability metric (`checkLayoutViability`,
#710) and the deterministic layout pass (#709).

Part of the layout engine (epic #703). A block is registered in
`croutonLayoutBlocks` (see `crouton-core` CLAUDE.md, #704) — this skill is about
how to *build the component* behind that registration.

## When to use

- Adding or converting a `croutonLayoutBlocks` block.
- A block overflows or breaks in a narrow pane.
- You need the list/form playbooks or the sizing contract (minWidth etc.) the viability metric reads.

## The one hard rule: container queries, not viewport media queries

A block's width ≠ the viewport width. A list in a 280px sidebar on a 4K monitor
is *narrow*, even though the viewport is huge. So:

- ✅ Use **`@container`** (Tailwind / Nuxt UI 4 container queries) keyed off a
  container on the block root. Put `@container` on the root element, then size
  children with the `@`-prefixed variants (`@sm:`, `@md:`, `@lg:` …).
- ❌ **Never** use viewport media queries (`sm:`/`md:`/`lg:`) or
  `useBreakpoints`/`window` width for a block's *internal* layout — those track
  the screen, not the pane. (Rejected in #710 for exactly this reason.)

```vue
<template>
  <!-- @container makes the @-variants below resolve against THIS element's width -->
  <div class="@container h-full overflow-auto">
    <div class="grid grid-cols-1 @md:grid-cols-2 gap-4">…</div>
  </div>
</template>
```

A block has no outer padding or margin; the layout gives the space around and
between blocks (`--ui-layout-gap`, 12 px by default, #5851). Keep the inside space
only. Use `ring-inset` for a ring, and for Nuxt UI's focus outline put
`[&_:focus-visible]:-outline-offset-3` on the block root (it insets every control inside).

Reference implementation in `packages/crouton-layout/app/components/`:
`LayoutSpikeStats.vue` (uses `@container`; a throwaway spike block, but the
responsiveness pattern is the model).

## Declare the sizing contract

On the block's `CroutonLayoutBlockDefinition` (in the package's `app.config.ts`
`croutonLayoutBlocks`), declare what it needs. All optional; undeclared ⇒ fully
fluid (`minWidth` 0).

| Field | Use it for |
|-------|------------|
| `minWidth` | **The viability floor (px).** Below this the block breaks → the pane refuses to shrink past it, and the viability check flags it. Set it to the smallest width where the block is still legible after its narrowest container-query state kicks in. |
| `minHeight` | Smallest usable height (px). |
| `maxWidth` | Don't stretch past this (px). |
| `defaultSize` | Preferred size (% of its pane group) when first placed. |
| `resize` | `'free'` (default) · `'fixed'` · `'aspect'`. |
| `aspect` | width/height ratio when `resize: 'aspect'`. |
| `density` | `'compact' \| 'comfortable' \| 'spacious'` hint for the block's own layout. |
| `source` | Layout store a newly placed block reads (e.g. `'bookings'`), when the block takes props from a store. Leaves that name their own source keep it (#5206). |

Pick `minWidth` *after* you've authored the narrowest container state — it's the
point past which even the collapsed layout stops working, not the desktop width.

**Openable (#5532).** Set `openable: true` only if the block shows something useful
alone, with its default settings and its default `source` — a page button row's
« Bloc » button then offers it and opens it in the side panel
(`CroutonLayoutBlockPanel`). A block that needs a collection or a sibling to be useful
leaves it out.

## List playbook

- **Column priority + collapse order:** decide which columns drop first as the
  container narrows; keep the identifying column (title) longest.
- **Table → cards threshold:** below a container width, switch a table to stacked
  cards (`@container` variant) — never a broken horizontal scrollbar.
- **Min column widths** so columns don't crush; **sticky header** on scroll.
- **Empty / loading / error states** all sized for the pane (no fixed-px blocks
  that overflow a narrow column) — and loading is never shown as empty (see
  [Data, loading and touch](#data-loading-and-touch)).

## Form playbook

- **Two-column ⇄ single-column** at a container threshold (`@md:grid-cols-2` →
  `grid-cols-1`), not a viewport one.
- **Label placement:** top labels survive narrow panes better than left labels.
- **Field grouping** stays intact across the collapse; **primary action** stays
  reachable (sticky footer or end of flow), full-width when narrow.

## General rules

- No fixed pixel widths that can overflow a pane — use intrinsic / fluid sizing.
- **Contain overflow:** `overflow-auto` on the scroll root; the block fills its
  pane (`h-full w-full`) and scrolls internally rather than pushing the pane.
- Honour your own `minWidth` — the declared floor and the narrowest CSS state
  should agree (don't declare 240 if the layout visibly breaks at 300).
- SSR-safe: no `window`/measurement on first render (container queries are pure
  CSS, so they work in SSR — that's another reason to prefer them).

## Data, loading and touch

- **Loading ≠ empty:** while data is pending show a loading state sized for the
  pane (`USkeleton` placeholders); show the empty state only after loading
  finished with no results. (#5303)

  ```vue
  <script setup lang="ts">
  const loading = computed(() => status.value === 'pending' || status.value === 'idle')
  </script>
  <template>
    <USkeleton v-if="loading" class="h-12 w-full" />
    <UEmpty v-else-if="!rows.length" … />
    <!-- the list -->
  </template>
  ```

  (pattern from `apps/velo/app/pages/admin/[team]/assistants.vue`: `idle`
  counts as loading → `USkeleton` → empty state.)
- **Load on the server too:** data a block draws on first paint should load on
  the server. If a fetch must stay client-only (`server: false`), its
  not-fetched-yet state counts as loading, so the server page shows the loading
  state too, never the empty state. Otherwise the page flashes and logs a
  hydration mismatch. (#5243; moving bookings to the server: #5253)
- **Don't trap the finger:** on touch, a one-finger swipe over a block that pans
  or zooms (a map) scrolls the page; panning takes two fingers or a held
  gesture. (owner report 16 Dec; #5256 / PR #5276)

## Check your work

1. Drop the block into a wide pane, then drag it narrow — it should reflow
   (columns collapse / table→cards / 2col→1col) via container queries, **not**
   scroll sideways or crush.
2. The pane should refuse to shrink the block below its `minWidth`.
3. Run the viability metric over a layout that puts the block in a too-small
   pane — `useCroutonLayoutBlocks().checkViability(tree, [1280, 768, 375])` (or
   the pure `checkLayoutViability`) should flag it. See `crouton-core` CLAUDE.md.
4. Reload the page with a slow network (DevTools throttling, or Playwright
   `page.route` delaying `/api/**`) — the block shows its loading state, never
   its empty state.
