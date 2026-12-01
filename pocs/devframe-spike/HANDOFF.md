# devframe-spike — HANDOFF

Spike for epic #3109 / issue #3111. A throwaway crouton app that mounts a Devframe-based
"Crouton (Devframe)" panel in Nuxt DevTools v4 and answers `list-collections` over MCP.
`packages/*` is untouched.

## What it proves (observed, `nuxt dev`)
- DevTools **4.1.0** loads (`DevTools: … (v4.1.0)` in the dev log). This needs scoped pnpm overrides in the
  root `package.json` (the workspace pins `@nuxt/devtools[-kit]` to ^3.4.2): `devframe-spike>@nuxt/devtools[-kit]`
  AND `@nuxt/devtools@4>@nuxt/devtools-kit`. Without the latter, devtools 4 gets kit 3 and Nuxt fails with
  `does not provide an export named 'NUXT_DEVTOOLS_GROUP_ID'`.
- `/__crouton_df/` serves the Vite-built client; `__connection.json` advertises the side-car WebSocket (port 9999).
- `POST /__crouton_df/mcp` `tools/call crouton-df_list-collections` returns the package's
  `/__nuxt_crouton_devtools/api/collections` payload.
- Tool naming: `ctx.rpc.register` adds no namespace; MCP turns `:` into `_` → `crouton-df_list-collections`.
  `list-operations` has no `agent` field, so it is not an MCP tool. The built-in `devframe_state_read` is also listed.
- MCP is stateless (no `initialize` needed) and origin-gated: a foreign `Origin` gets 403.
- `pnpm check:prod-build` (nuxt build, then grep `.output/server` for `__crouton_df|crouton-df`) exits 0:
  no devframe code ships in a production build.
- The old package tab did **not** log `NDT_DEP_0005`; only `NDT_DEP_0003` (`extendServerRpc`) appeared.
  Likely because `@fyit/crouton-devtools` carries its own kit ^3. Not worked around.

- Real browser (headless Chromium via Playwright, PR #4530, 30 Nov): `pnpm --filter devframe-spike dev` in a
  real terminal prints `Authorize with code NNNNNN` (DevTools 4.2.2 → `useTerminal().notify` → `@nuxt/cli` 4.0.3's
  terminal UI; without the UI, e.g. `CI=true`, kit falls back to a boxed log line with the same code). Opening
  `/__devtools/`, typing that code, then clicking the "Crouton (Devframe)" dock shows the collections table
  (croutonRedirects, translationsUi, spikeTasks), loaded over the browser's WebSocket RPC.
- A "Permissions required … check your terminal for the instructions" screen is the DevTools **3** client
  (`@nuxt/devtools@3.4.3`); v4.2.2 shows "Authorize Nuxt DevTools — find the 6-digit code". If you see the v3
  screen, the browser is talking to another (DevTools 3) dev server or a stale tab on that port, whose code goes to
  *that* server's terminal.

- Dock URL (PR #4530 review, 1 Dec): on the owner's machine `GET /__crouton_df/` returned **404 with
  `x-frame-options: DENY`** while `/__crouton_df/index.html` returned 200, so the dock iframe showed an error. That
  header comes from Nitro's error handler, not from devframe (devframe's own 404 has no body and no such header), so
  the bare folder never reached our handler. It did not reproduce on Linux CI, which is why the earlier Playwright
  screenshot worked. Fix: the dock now opens `/__crouton_df/index.html` (`DOCK_URL` in `server/devframe/paths.ts`),
  the bare `/__crouton_df` and `/__crouton_df/` are routed explicitly, and the handler answers them with
  `index.html`. `test/dock-url.test.ts` drives the real handler through Nitro's h3 v1.

## What it does NOT prove
- The in-page dock (Shift+Alt+D) is not drawn by headless Chromium; the browser check used the standalone
  `/__devtools/` page, which is the same DevTools hub and the same authorization.

## Design rules
- Everything is dev-only: `modules/crouton-devframe.ts` returns early unless `nuxt.options.dev`.
- No devframe file lives in a Nitro auto-scanned dir (`server/plugins|api|routes|middleware|tasks`); the plugin is
  `server/devframe/plugin.ts`, added through the `nitro:config` hook. `test/no-autoscan.test.ts` guards this.
- `auth: false` is acceptable only because of the dev-only guard.
- The client is built by `pnpm build:df-client` (runs in `predev`) into the gitignored `devframe-client-dist/`.
