---
name: block-authoring
layer: stack
description: Author a layout block that fits ANY pane size and any amount of data — container queries, never the viewport; minWidth; its forms (button, widget, full view). Use when adding a croutonLayoutBlocks block or one overflows a narrow pane.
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

## Forms: smallest to biggest

Build a block from the smallest size to the biggest (owner, 31 Dec). A block has
up to three forms:

- **Button** — the smallest (the owner's "cog" and "button"). The layout draws
  it, not the block: a block named in a layout's `buttons` list at a width is
  drawn by `CroutonLayoutBlockButton`
  (`packages/crouton-layout/app/components/LayoutBlockButton.vue`) with the
  registry's `icon` and `name`, and a tap opens the block. The block's part: a
  clear `icon` and a short `name`. The button always shows both — there is no
  icon-only form today. Any registered block can be a button this way.
  `openable` is something else: it offers the block in a page button row (see
  above).
- **Widget** — a small summary: one number, or the few rows that matter most.
  It does not open its own full view; it may open one of its items, as the
  Bookings list widget does. A button opens the block in the form chosen in its
  settings, so a block set to Widget opens as a widget. A block that has one declares it **twice, with
  the same values**: in `variants` on its `CroutonLayoutBlockDefinition`
  (`packages/crouton-core/app/types/layout-block.ts`), and as a `configSchema`
  select named `variant` with a `default`:

  ```ts
  variants: ['full', 'widget'],
  configSchema: [
    { name: 'variant', type: 'select', label: 'Form', default: 'full', options: [
      { label: 'Full view', value: 'full' },
      { label: 'Widget', value: 'widget' }
    ] }
  ]
  ```

  Without the select, a saved `variant` setting is dropped and the block never
  gets the prop on a page. A block that already has several looks adds
  `widget` to that list. The component reads the `variant` prop and draws the
  full view when it is missing or unknown.
  Today the form is **one choice for all widths**, saved in the block's own
  settings. A breakpoint can store `variants`, but published pages and the page
  editor ignore them, so do not build on a widget at one width only. A button
  can be set per width.
- **Full view** — the default.

Not every block has all three. A block with nothing worth summarising has no
widget — say so by declaring no `variants`.

**Who picks the form.** The owner (in the block's settings; dragging a block
past its minimum makes it a button, never a widget) and the agent while it
builds or changes a page: a button through a breakpoint's `buttons`, a widget
through the block's `config.variant`. The owner's choice wins over the agent's.
**A block never switches form by itself.** Inside one form the block still
reflows with container queries (columns collapse, table becomes cards): that is
the same form at another width, not another form.

**Tell the agent what each form is for.** The agent reads `name` and
`description` (the page tools' `list_layout_blocks` returns them). So
`description` says in a few words what the full view shows and, when there is a
widget, what the widget shows — e.g. `'Live list of bookings; widget: the next
three and a count'`.

**`minWidth` stays one number** — the floor of the full view in its narrowest
container state, whatever form is chosen. Never lower it to the widget's width;
the widget must also fit at that width. The button plays no part in choosing the
number.

**Don't copy:** `bookings-filters` (Options) turns into a ⚙︎ by itself below a
width. That breaks the rule above; do not copy it in a new block (changing it is
separate work).

**Today:** of the bookings blocks only `bookings-list` declares `variants`; `list_layout_blocks` returns
the names of a block's settings (so `variant` shows up) but not their options,
which is why `description` must name the widget; published pages ignore a
widget chosen per width.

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

## Data: from nothing to far too much

- Build and check every form at four amounts: **0 rows, 1 row, about 25 rows,
  1000 rows** — and with one very long name or title. (The amounts are test
  sizes, not limits.)
- **Never draw an unbounded number of rows.** A block that loads its own rows
  asks the server for one page and offers more (generated collections:
  `useCollectionQuery` with `pagination`, which also gives the total). A block
  fed by a layout store loads nothing itself: the limit belongs in the store,
  and the block still draws a limited number and offers more.
  `CroutonLayoutCollection` and the bookings store load everything today; do
  not copy that in a new block.
- Long text is cut with `truncate` or `line-clamp-*`, never allowed to push the
  pane wider.
- A list widget shows a fixed small number of rows and the total, whatever the
  amount.
- A count or number stays readable at 1000 and above (no overflow out of its
  box).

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
5. Draw the block as a button (put its id in the layout's `buttons` at a
   width): the icon and name say what it is.
6. If it declares a widget: choose it in the block's settings, and check both
   the widget and the full view at the block's `minWidth`.
7. Load it with 0, 1, about 25 and 1000 rows and one very long name: no
   sideways scroll, no endless list, loading never shown as empty.
