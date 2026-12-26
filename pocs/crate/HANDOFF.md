# Crate v2 — handoff

Step 1 of epic #5801, ticket #5804. Crate starts again as a fresh crouton POC
(`crouton init crate --poc --domain pmcp.dev`) with **one public page** that
tests one thing: when a thumb slides from track to track, does each real audio
file start fast enough to feel alive (target: ≤ ~250 ms, 4 of 5 starts, on the
owner's phone)?

## The page (`/`, no sign-in)

- **Player** — tap = play/pause; slide = move through the current track.
- **Pile** — five segments, one per track; entering a segment starts that track
  30% in and times the start.
- **Track** — one track (Funin and Sunin); slide = move through it, tap = keep playing.
- **Start times** — `Last start: N ms · slowest of last 10: M ms`, timed from the
  thumb entering a segment to audio actually playing (`playing` event in A, the
  `AudioContext` clock moving in B — never the `play()` call).
- **Sound refused** (iOS before the first tap) → "Tap once to turn the sound on";
  the next tap anywhere resumes/retries. Load errors are shown, never silent.

Code: `app/utils/slide-gesture.ts` (the rule, pure TS, unit-tested),
`app/components/SlideButton.vue`, `app/composables/useCrateAudio.ts`,
`app/utils/tracks.ts`, `app/pages/index.vue`.

VueUse `usePointerSwipe` was checked first: its 50 px default threshold, no
across-the-button position and no tap suppression don't fit, so pointer events
are wired with `useEventListener` + `setPointerCapture`.

## Two start strategies (`?mode=a` / `?mode=b`)

| | A — warm `<audio>` per track | B — Web Audio clips (default) |
|---|---|---|
| How | `preload="auto"`, primed at 30% | `Range: bytes=…` ~20 s around 30% (~640 KB), `decodeAudioData`, `AudioBufferSourceNode.start()` |
| Desktop Chromium (CI, headless) | 2–3 ms for the 3 tracks that loaded; 2 of 5 never loaded (429) | ≤ 17 ms for 5 of 5 (one animation frame — B is timed per frame, A by event) |
| Requests to the music host | ~3 range requests per track, ~37 MB | 5 requests, ~3.2 MB |

B is the default: it started every track, and it is far lighter on the host
(see the rate-limit risk below). Seeking inside a track in B hands over to that
track's `<audio>` element (a clip only covers ~20 s). The real verdict is the
owner's phone (ticket "How to test").

## Tracks — played by URL, never committed

All Kevin MacLeod, **CC BY 3.0**, hosted on Wikimedia Commons. Each URL answered
a GET range request with `206` and `access-control-allow-origin: *` (checked
26 Dec 2026). They are ~256 kbps originals (Commons keeps no 128 kbps copies).
The page shows the credit line `Music: Kevin MacLeod (incompetech.com), CC BY 3.0`.

| Title | Length | Source page |
|---|---|---|
| Delightful D | 3:04 | https://commons.wikimedia.org/wiki/File:Delightful_D_(ISRC_USUAN1600057).mp3 |
| Lobby Time | 3:13 | https://commons.wikimedia.org/wiki/File:Lobby_Time_(ISRC_USUAN1600054).mp3 |
| Funin and Sunin | 3:39 | https://commons.wikimedia.org/wiki/File:Funin_and_Sunin_(ISRC_USUAN1700011).mp3 |
| Crinoline Dreams | 4:06 | https://commons.wikimedia.org/wiki/File:Crinoline_Dreams_(ISRC_USUAN1700073).mp3 |
| Wagon Wheel | 5:04 | https://commons.wikimedia.org/wiki/File:Wagon_Wheel_(ISRC_USUAN1500051).mp3 |

### ⚠️ Risk: Wikimedia rate-limits media downloads

From the CI runner (a cloud IP), `upload.wikimedia.org` answered `429 Too many
requests` with `retry-after: 600` after roughly ten media requests in a minute
or two ("please contact noc@wikimedia.org to discuss a less disruptive
approach"). Whether a phone on a home/mobile network hits that is unknown. To
stay gentle, A staggers its preloads 400 ms apart and B fetches its five clips
one after another. If the owner's phone shows "Could not load … rate-limiting",
the next move is another public host (e.g. the Internet Archive) — still by URL,
still never committed.

## Rules for later steps — the old crate is never touched

- Databases are **`crate-v2-db`** / **`crate-v2-staging-db`** (id-less until the
  first deploy). Never `crate-db`, `crate-staging-db`, or the old staging ids
  `2381e2df-be6b-4b79-bdf4-5fb34e1745dd` (D1) / `76d7981aca854f5d96659e2441ce8e38` (KV).
- **No KV and no R2 in this step.** The app's `scripts/sync-wrangler-ids.mjs`
  finds KV by the title `<worker>-KV`, i.e. `crate-KV` / `crate-staging-KV` —
  the OLD crate's stores. A step that needs KV or storage gives it a new name,
  never `crate-KV`, `crate-staging-KV`, `crate-blob` or `crate-staging-blob`.
- `tests/old-crate-isolation.test.ts` and `tests/sync-ids-isolation.test.ts`
  enforce this; keep them green.
- Addresses stay: production `crate.pmcp.dev`, staging `crate-staging.pmcp.dev`.
- `cf:staging` / `cf:deploy` go through `../../scripts/deploy-order.mjs`;
  `cf:version` uploads a side-by-side version.

## Tests

`pnpm --filter crate test` — gesture rule, "sliding changes nothing else",
old-crate isolation, sync-ids isolation.
