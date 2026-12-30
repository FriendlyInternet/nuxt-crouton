# page-pictures

One private Cloudflare Worker that takes a phone and a laptop picture of a page in a site's page
editor preview (`/admin/<team>/pages-preview`), for every site (#6036, step 2 of epic #4121).

## Private by design

The Worker has **no public address**: no routes, `workers_dev: false`, `preview_urls: false`. A site
calls it through a Cloudflare **service binding** in the same account:

```jsonc
// in the site's wrangler.jsonc (step 3 of #4121)
"services": [{ "binding": "PAGE_PICTURES", "service": "page-pictures" }]
```

So the Worker holds no password or token that can leak. The browser is Cloudflare Browser Run,
reached through the `BROWSER` binding (no token either).

## In

`POST /pictures` with JSON:

```json
{
  "siteUrl": "https://velo.pmcp.dev",
  "team": "seed:org:test1",
  "page": { "id": "x", "pageType": "regular", "status": "draft", "content": { "type": "doc", "content": [] } },
  "locale": "en",
  "cookies": [{ "name": "better-auth.session_token", "value": "…" }]
}
```

- `siteUrl` must be https; only its origin is used.
- `team` must match `^[A-Za-z0-9][A-Za-z0-9:_-]{0,99}$`; it is not encoded.
- `locale` is required: the language the preview draws, and the language the empty check judges.
- `page` is the object the preview draws: a saved row, or an unsaved `{ id, pageType, status, content }`.
- `cookies` is `[{ name, value }]`. The Worker sets `domain` (the site's host), `path: '/'`, `secure`
  and `httpOnly` itself, and refuses a name or value holding `;`, a comma, white space or a line break.

Anything else than `POST /pictures` is a 404. Bad input is a 400 with `{ reason }`.

## Out

`200 { "pictures": [{ "width": 390, "png": "<base64>" }, { "width": 1280, "png": "<base64>" }] }`.
An entry is `{ width, reason }` when that picture failed.

## When is it a picture?

1. One plain request to the preview with the cookies (no redirects followed). A redirect, 401 or 403
   → **not signed in, or no right to edit**. Any other non-2xx → **error page**. The browser is not called.
2. An empty page (the renderer's own rule from `content-detector.ts`: a regular page whose content
   for the asked language is empty or only empty paragraphs) → **the page is empty**. The browser is not called.
3. Two snapshots at the same time, 390 x 844 and 1280 x 900, full page, waiting at most 20 s for the
   preview to draw. A 422 → **the page did not draw**; a 429 → **too busy, try again**; anything else,
   or a thrown error → **browser error**. No second call.
4. A 200 is a picture only when it holds a screenshot, its status and title do not look like an error
   page, and (when the answer names a final address) it landed on the preview. Otherwise → **error page**.

The page's text is never read: a page that says "You cannot get a refund" is a page, not an error.

## Known limits

1. **No blank-picture check.** Spotting a single flat colour needs a Playwright browser, and the
   caller (Claude) looks at the picture itself.
2. **Unknown page type comes back as a picture.** For a page type the site has not registered, the
   site's "Unknown Page Type" warning comes back as a picture; the service cannot tell it apart from a real page.
3. **An HTML page that cleans to nothing comes back as a picture.** An old HTML page whose text the
   site's safety cleaning removes (for example only a `<script>`) comes back as a picture of the
   site's "This page has no content yet." box.
4. **Whitespace or text-less paragraphs get "the page did not draw".** A block page whose paragraphs
   hold only spaces or no text (for example only a line break) is answered "the page did not draw",
   not "the page is empty".

## Logs

One line per width: host, width, seconds and the reason. Never the page, the cookies, the HTML or the pictures.

## Tests and deploy

- `node --test scripts/page-pictures.test.mjs` — the rules, with a faked `fetch` and browser binding (bare Node).
- `.github/workflows/deploy-page-pictures.yml` — on a merge, first runs `scripts/page-pictures-smoke.mjs`
  (the Worker under `wrangler dev` with the real browser, two pictures of a fixed page on velo
  staging), then deploys. The deploy key needs Account → Browser Run → Edit.
