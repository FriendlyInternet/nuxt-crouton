# Loop Station — the observatory view (WS3)

The read-only viewer for the Loop Station observatory (epic #926, sub-issue #931).
It **only renders** — all compute lives in the WS1/WS2 scripts under
`.claude/skills/loop-station/`. This app stages their output and draws it.

## What it shows

- **Context budget · CLAUDE.md** — always-on token trend per merge (`nuxt-charts` LineChart).
- **Scorecard** — length / redundancy / drift-risk bands as coloured badges (green/amber/red).
- **Biggest skills · size** — the largest skills by tokens. Size only: usage isn't
  counted for chats or for skills read with the shell, so no usage is shown (#5480).
- **Tokens per run** — for the newest saved week, the typical (median) tokens of one run of
  each kind, heaviest first, plus how many runs saved their tokens (from `run-tokens.json`, #5667, #5668).
- **Approved at the first build review** — share of PRs whose first build review said go,
  per full week (from `first-reviews.json`, #5559).
- **What the reviewers caught** — PRs with a serious problem / with clean-ups, per
  reviewer, counted once per PR at merge (#5572).

## Stack (ecosystem reuse, no crouton-core)

A standalone Nuxt app — **no DB, no auth, no crouton-core** (it's a static viewer):

- **`@nuxt/ui`** — plain Nuxt UI parts (`UCard`, `UBadge`, `UTable`, `UProgress`), in the
  same style as the status app, so the panels can later move there unchanged (#5601).
- **`nuxt-charts`** — the charting module `crouton-charts` wraps; used directly
  here since there's no collection to bind to.
> We deliberately avoid the `crouton-charts` *wrapper* — it extends `crouton-core`
> (collections, auth) for *authoring* collection data. The observatory only
> *observes*, so it adopts the underlying library.

## Data seam

`scripts/prepare-data.mjs` runs before `dev`/`build` and stages into `public/data/`:

- `history.jsonl` ← the committed WS1 inventory (`writeups/loop-station/history.jsonl`).
- `first-reviews.json` ← `weeklyFirstReviews` over `writeups/loop-station/first-reviews.json`.
- `run-tokens.json` ← `writeups/loop-station/run-tokens.json` as saved by `scripts/run-tokens.mjs`
  (empty list when missing).
- `accountability.json` ← `writeups/loop-station/findings.jsonl`, counted per reviewer
  (no eval ledger).
- `sources.json` ← where the accountability data came from and when it was staged;
  the page itself doesn't read it.

`public/data/` is gitignored (build artifact); the sources of truth are committed.

## Run

```bash
pnpm --filter loop-station dev        # http://localhost:3021
pnpm --filter loop-station build
pnpm --filter loop-station cf:staging # via /poc-deploy for a staging URL
```

## Handoff — compose this with the layout builder (future direction)

This dashboard is a **prime candidate for the crouton layout builder.** The page
is deliberately built from independent, self-contained panels — `BudgetTrend`,
`Scorecard`, `InventoryTable`, `RunTokensPanel`, `FirstReviewPanel` and `ReviewCatches` — currently arranged by
hand in `app/pages/index.vue`.

The next iteration should **register these panels as placeable layout blocks**
(`croutonLayoutBlocks`, see the `block-authoring` skill) and let the **layout
builder** compose the dashboard into a `layout_configs` tree, instead of a
hardcoded page. Each panel already sizes to its container, so the main work is
the block registration + sizing contract, not a rewrite.

**Intended authoring flow (the nesting model).** The builder composes *bottom-up
and recursively* — pair panels into a small layout, pair layouts into a bigger
one, and so on:

1. Click a **graph** + a **list** together → that pair becomes **layout A**.
2. Click another **graph** + **list** together → **layout B**.
3. Click **A + B** together → a larger composed layout.
4. Under that, drop the **next panel**, then the next block… and so on.

So a "layout" is itself a placeable unit (a node in the `layout_configs` tree),
and bigger layouts are layouts-of-layouts — exactly the recursive container tree
the layout engine already models. The Loop Station's six panels are a clean first
real test case for that compose-and-nest interaction.

> Note the boundary: this is the **layout** builder arranging *view panels* — not
> a loop builder. Epic #926's "observatory, not a loop builder" line still holds;
> composing the observatory's own panels is a presentation concern.
