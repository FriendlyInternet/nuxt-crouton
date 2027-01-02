# CLAUDE.md - @fyit/crouton-mcp-toolkit

## Package Purpose

MCP Toolkit integration that automatically exposes all Crouton collections as MCP tools, resources, and prompts. Any AI assistant (Claude Desktop, Cursor, etc.) can discover and perform CRUD operations on your app's data via the Model Context Protocol.

**Key insight**: Uses generic tools + collection registry pattern. Add a collection, MCP works immediately — zero config.

## Key Files

| File | Purpose |
|------|---------|
| `module.ts` | Nuxt module — installs @nuxtjs/mcp-toolkit, enables asyncContext |
| `nuxt.config.ts` | Layer configuration |
| `server/utils/mcp-collections.ts` | Read collection registry from `appConfig.croutonCollections` |
| `server/utils/mcp-auth.ts` | Auth helper — delegates to crouton-auth's team resolution |
| `server/mcp/tools/list-collections.ts` | List all registered collections with metadata |
| `server/mcp/tools/list-items.ts` | List items from a collection (paginated) |
| `server/mcp/tools/get-item.ts` | Get single item by ID |
| `server/mcp/tools/create-item.ts` | Create a new item |
| `server/mcp/tools/update-item.ts` | Update an existing item |
| `server/mcp/tools/delete-item.ts` | Delete an item |
| `server/mcp/resources/collections-registry.ts` | All collections metadata as MCP resource |
| `server/mcp/resources/collection-schema.ts` | Per-collection field info (template resource) |
| `server/mcp/prompts/data-entry.ts` | Guided data creation prompt |
| `lib/pages-handler.ts` | `resolvePagesHandler` (the `pages` opt-in decision), `resolveToolkitSetup` (with `croutonAuth.mcpOAuth` → `pagesAtRoot` or `appToolsAtRoot`), `layerPackageNames`, `PAGES_MCP_DIR` |
| `server/utils/mcp-sign-in.ts` | `defineSignedInMcpHandler(scope, def)`: an app's own `/mcp` handler behind the sign-in (#4698) |
| `server/handlers/mcp-generic-gate.ts` | `isBlockedGenericMcpPath` + the 404 middleware registered when `genericTools: false` |
| `server/mcp-pages/index.ts` | The `/mcp` default handler: the sign-in check (middleware), the eleven page tools and the core-settings tools `update_team`, `read_theme`, `update_theme`, `read_site_info`, `update_site_info`, `list_redirects`, `add_redirect`, `update_redirect`, and the translation tools `list_translations`, `set_translation` |
| `server/mcp-pages/tools/` | The eleven page tools, incl. `list_teams`, `create_page`, `update_page_settings`, `move_page`, `list_page_options` and `set_home_page` (thin glue over `lib/tools.ts`), plus `update_team`, `read_theme`, `update_theme`, `read_site_info`, `update_site_info`, `list_redirects`, `add_redirect` and `update_redirect` (glue over `lib/core-settings.ts`), and `list_translations`, `set_translation` (glue over `lib/translations.ts`) |
| `server/mcp-pages/lib/translations.ts` | Translation tool logic (#5042, injected deps, tested): `listTranslationsTool` / `setTranslationTool` under `translations:manage` (gate before any argument check or read); this team's overrides only, by key; only `supportedLocales()`; a locked default (`isOverrideable: false`) refused; merges languages into an existing override (the endpoint's PATCH replaces); a unique-index race re-reads and merges once; `crouton:operation` best-effort; no delete; `search` merges the default texts in (`mergeDefaultTexts`, site changes first); `list_translations` refuses an unknown locale (#5085) |
| `server/mcp-pages/lib/translations-deps.ts` | The real translation deps: `findTeam` / `can` from `coreSettingsDeps()`, `croutonI18n.supportedLocales`, and crouton-i18n's `translationsQueries` helpers reached as Nitro auto-imports (crouton-i18n is not a toolkit dependency); `findTeamOverride` reads `getTeamTranslations(teamId)` so it is team-scoped; no delete; `defaultTexts` = crouton-i18n `loadDefaultTexts(useEvent(), locale)` (#5085) |
| `server/mcp-pages/lib/core-settings.ts` | Core-settings tool logic (#4609, injected deps, tested): `updateTeamTool` (name/slug/logo under `team:manage` + the Team settings screen's checks, `TEAM_NAME_RULES` / `TEAM_SLUG_RULES` / `TEAM_LOGO_RULES`; `isUniqueViolation` walks drizzle's `cause` chain); `readThemeTool` / `updateThemeTool` (#4983: `site:manage`, theme.patch.ts's values copied, preset only from `shippedThemePresets`, colours/radius only on custom, merges into the stored themeSettings); `readSiteInfoTool` / `updateSiteInfoTool` (#5005: `site:manage`, site.patch.ts's email/URL rules copied, socialLinks merged per key, `favicon` only `''`, `publicSiteEnabled` refused); `listRedirectsTool` / `addRedirectTool` / `updateRedirectTool` (#5023: `site:manage`, redirectValidation.ts's rules copied, one redirect per old address incl. the unique-index race, cache cleared after each write, never deletes) |
| `server/mcp-pages/lib/core-settings-deps.ts` | The real core-settings deps: crouton-auth `can()`, the team lookup, `updateTeam` (writes only the given name/slug/logo keys), `slugTaken`, and `defaultTeamSlug` (from crouton-auth's runtime config); `readThemeSettings` / `writeThemeSettings` (teamSettings row, inserted if missing); `readSiteSettings` / `writeSiteSettings` (the same, on `siteSettings`) and `availablePresets` (crouton-themes `THEME_PRESET_REGISTRY` filtered by the app config's button variants); `redirectDeps()` (crouton-core's `croutonRedirects` table, team-scoped queries, crouton-core's `invalidateRedirectCache()`, Activité via `pagesActivityDeps('croutonRedirects')`; no delete) |
| `server/mcp-pages/lib/{auth,tools,deps,team-lookup,activity,page-types,markdown}.ts` | Sign-in token check (JWT + consent), the tool logic (injected deps, tested), the real deps, the real team lookups, the Activité recorder (name lookup + connection lookup + `crouton:activity`), the page types `create_page` accepts, `markdownToBlocks` (markdown → the editor's TipTap nodes, no dependency) |
| `server/mcp-pages/lib/page-catalog.ts` | `buildPageCatalog`: the site's page types + editor blocks (name, description, fields, example node) for `list_page_options` |
| `server/mcp-pages/lib/page-catalog-virtual.d.ts` | Types for the Nitro virtual `#crouton-mcp-toolkit/page-catalog` (module.ts: crouton-pages' core `blockRegistry` + the layers' English page-type strings). Lives in `lib/`: every top-level file in `server/mcp-pages/` is loaded as an MCP handler, so a `.d.ts` there breaks the build |

## Architecture

```
AI Client (Claude Desktop, Cursor, etc.)
    │
    ▼  MCP Protocol (HTTP at /mcp)
@nuxtjs/mcp-toolkit
    │
    ▼  Auto-discovered from server/mcp/
crouton-mcp-toolkit tools
    │
    ▼  appConfig.croutonCollections
Collection Registry → $fetch → Existing API endpoints
    │
    ▼  resolveTeamAndCheckMembership
crouton-auth (team auth)
```

The generic collection tools accept `collection` (string) and `teamId` (string) params. They call existing API endpoints via `$fetch`, which respects all auth, validation, and business logic. Those endpoints record the Activité entry themselves; the tools have no tracker of their own (#4831).

## Configuration

```typescript
// nuxt.config.ts — opt in by extending the layer
export default defineNuxtConfig({
  extends: ['@fyit/crouton-core', '@fyit/crouton-mcp-toolkit'],
  croutonMcpToolkit: {
    enabled: true  // default: on in dev, off in production
  }
})
```

### Module Options

| Option | Default | Description |
|--------|---------|-------------|
| `name` | `'crouton'` | MCP server name shown to clients |
| `enabled` | auto-detect | `true` in dev, `false` in prod (unless set) |
| `genericTools` | `true` | `false` answers 404 on `/mcp/*`; `/mcp` itself serves the page tools (`pages`) or the app's tools (`appTools`), only with `croutonAuth.mcpOAuth` on. `true` cannot be combined with `croutonAuth.mcpOAuth` (build error) |
| `pages` | `false` | `true` serves the live page tools at `/mcp` when `croutonAuth.mcpOAuth` is on (else a build warning, no page tools); the build fails if crouton-pages or crouton-collab is not extended |
| `appTools` | — | `{ dir, scope }`: the app's `server/<dir>/index.ts` served at `/mcp` behind the sign-in with `scope`; needs `croutonAuth.mcpOAuth` (else a warning), not with `pages: true`, `scope` must be in `croutonAuth.mcpScopes` (build errors) |

## Page tools at `/mcp`

Lets Claude edit a page **live** (#3982): changes go into the page's live collab document, so they appear in the open editor without a reload. **The edit tools never save by themselves**; `save_page` saves the live text when the person asked (content only, never publishes, #5108). The owner can also throw away unsaved live edits from the editor (crouton-pages, #4743); the instructions say so, so Claude re-reads the page afterwards. `create_page` adds a new page as a **draft** (never published, never deletes, #4193); the owner publishes it in the Pages admin. Five writes are allowed: `save_page` saves the live text of languages that have it (via crouton-pages' `savePageContentForMcp`), `create_page` saves a new draft, `update_page_settings` saves settings and per-locale title/slug/SEO (never status, publishedAt or content), `move_page` saves parent/order (with the subtree's paths), and `set_home_page` changes only the top-level order (#4613, #4194). After `create_page` and `set_home_page` the tool signals the team's `pagesPages` sync room (crouton-collab `signalCollectionChange`, via the optional `deps.sync`, #4746), so an open Pages list refreshes on collab sites; a failed signal never fails the write. All four writes also record one Activité entry under the connection's person (#4843): a `create` for the new page; an `update` with `order` for the page that became home (none if it already was); an `update` with the old → new value of each changed setting / `translations.<locale>` field; an `update` with the old → new `parentId`/`order` for a moved page (none if it stayed put) — never one per renumbered page; an `update` for a text save carrying `metadata.locales`/`itemTitle`/`versions` (merged with `agent`), so History shows the language badge and «Restaurer cette version» (none when nothing changed). They go through the optional `deps.activity` (`lib/activity.ts`: looks up the user's name and the connection (`access.tokenId` → consent → the app's registered name), calls `crouton:activity` with `source: 'claude'` and `metadata.agent = { consentId, clientId, name }` (#5100; left out if the lookup fails), never fails the write; the redirect tools pass `ctx.tokenId` the same way); `tests/mcpPagesActivity.test.ts` fails if a new page-source write is added without it. A new tool that changes the page list calls `signalPagesChanged(deps, teamId)` after its write (`update_page_settings` and `move_page` don't yet — follow-up). An editor opened before such a write puts the old settings back on Save, so those tools tell the owner to reload it first. The tool descriptions and the connection instructions say this, so Claude tells the owner to click Save after `edit_page`, or calls `save_page` when they asked it to save. `imageBlock.src` may be an external URL (a link, not a copy). Rule: everything Claude needs is in the tools' own text (descriptions, instructions, `list_page_options`) — `tests/mcpPagesDescriptions.test.ts` holds it and checks the named blocks against crouton-pages' `blockRegistry`.

- **Opt-in:** `croutonMcpToolkit: { enabled: true, genericTools: false, pages: true }` plus `croutonAuth: { mcpOAuth: true }`. Needs `@fyit/crouton-pages` and `@fyit/crouton-collab` extended (optional peers, plus `@fyit/crouton-layout` for `add_layout`) and `@fyit/crouton-core` (redirect tools).
- **Auth:** OAuth sign-in only (crouton-auth's MCP OAuth, #4096); paste `<origin>/mcp` into the Claude app. Every request needs `Authorization: Bearer` with a JWT for `<origin>/mcp` carrying the `pages` scope; no token → 401 with a `WWW-Authenticate` challenge. The team is a tool argument, checked with `canEditPages(teamId, userId)` (today: admin or owner) for the page tools and with `can(teamId, userId, 'team:manage')` for `update_team` (the Team settings screen's rule; same `pages` scope, no extra consent), and `can(teamId, userId, 'site:manage')` for `read_theme`/`update_theme` (the Look and feel screen's rule) and `read_site_info`/`update_site_info` (the Site info screen's rule) and `list_redirects`/`add_redirect`/`update_redirect` (the Redirects screen's rule), and `can(teamId, userId, 'translations:manage')` for `list_translations`/`set_translation` (the Translations screen's rule); a revoked connection gets 401 on its next request (its consent row is gone).
- **Separation:** sign-in tokens only open the page tools; `requireMcpAuth` (generic tools) accepts only `mcp-toolkit` member tokens, and the two cannot be on together.
- **Tools:** `list_teams` · `list_page_options` (page types + editor blocks, see below) · `list_pages { team }` · `read_page { team, pageId, locale }` (live doc if any, else stored; a page stored as HTML with no live copy gives no blocks and a note to open and save it in the editor first — `edit_page` / `add_layout` refuse it, #5729) · `edit_page { team, pageId, locale, action: insert|replace|delete, index, count?, blocks?, markdown? }` (a `paneBlock` layout is checked like `add_layout`; a layout already on the page is changed with `read_page` then `replace`; on `replace` the old top-level layout (the live one, read before the edit) is compared with the new one (crouton-layout `newlyStacked`, paired by `attrs.blockId`, else the one old and one new layout) and `warnings` gets a line when the change makes blocks go below each other that sat side by side before, #6149) · `list_layout_blocks` · `add_layout { team, pageId, locale, index, layout, height? }` (checked by crouton-layout's `checkLayoutForPageTools` (`checkLayoutForPlacement`, then a block declaring `joinsStore` joins that store's first group in the tree, #6011): refused only for a non-layout or unknown blocks; `warnings` = what the page ignores (always present), `notes` = rows below each other at 1280 / 768 / 375 (absent when none; the texts: nothing to fix for a new layout), #5821; the texts teach `buttons` / `exactBreakpoints` with `LAYOUT_BREAKPOINT_EXAMPLE` from `lib/tools.ts`) · `create_page { team, locale, title, slug, parentId?, blocks?, markdown?, pageType?, visibility?, showInNavigation?, layout?, seoTitle?, seoDescription?, ogImage?, robots?, config? }` (draft only; default locale only; refuses `status` / `publishedAt`, an unknown parent or pageType, a slug already used in the team, and a `paneBlock` layout `checkLayoutForPageTools` refuses; returns `warnings` / `notes` when a layout has any; writes through crouton-pages' `createPageForMcp`) · `set_home_page { team, pageId }` (top-level page only; renumbers the team's top-level `order` so it comes first, which makes it `/` once published; never publishes; via crouton-pages' `setHomePageForMcp`) · `update_page_settings { team, pageId, <create_page settings>, translations?: { [locale]: { title?, slug?, seoTitle?, seoDescription? } } }` (refuses status/publishedAt/content and a slug already used by a sibling in that locale; via crouton-pages' `updatePageSettingsForMcp`) · `move_page { team, pageId, parentId | null, order }` (refuses moving under itself or a subpage and an unknown parent; renumbers the new siblings; via `movePageForMcp`) · `save_page { team, pageId, locales? }` (#5108: saves the live text of the given languages, else every page/site language (`croutonI18n.supportedLocales`) with live text; skips languages without live text or unchanged; content and the main language's flat `content` only; keeps version copies; returns the reload note; via `savePageContentForMcp`) · `update_team { team, name?, slug?, logo? }` (core settings, #4609/#4932: needs `team:manage`; at least one field; the Team settings screen's checks in its order — name 2–50, slug `a–z0–9-` not starting/ending with `-`, logo `/images/…` or http(s); an empty logo means unchanged (the screen also can't clear it); a slug used by another team is refused; the app's `defaultTeamSlug` team's slug is refused (else sign-in would recreate an empty default team); a changed slug returns a note that old links break; unknown team and not-allowed get the same refusal; never deletes or publishes) · `read_theme { team }` · `update_theme { team, preset?, primary?, neutral?, radius?, allowUserThemes? }` (#4983: `site:manage`; preset only the themes this app ships; colours/radius only with preset custom; merges, never replaces; caveat: the Look and feel screen's Save does not keep `allowUserThemes`, so its next Save resets it — the tool says so) · `read_site_info { team }` · `update_site_info { team, contactEmail?, newsletterUrl?, calendarUrl?, registrationUrl?, socialLinks?, favicon? }` (#5005: `site:manage`; email/URL or `''` to clear; socialLinks merged per key, `''` removes one; `favicon` only `''` (removes the custom one, a new one is uploaded in the admin); `publicSiteEnabled` is refused with a pointer to the admin — never publishes) · `list_redirects { team }` · `add_redirect { team, fromPath, toPath, statusCode?, isActive? }` · `update_redirect { team, id, fromPath?, toPath?, statusCode?, isActive? }` (#5023: `site:manage`; same-site paths only; status 301/302/307/308, default 301; one redirect per old address; takes effect at once; never deletes — switch off with isActive: false) · `list_translations { team, search?, category?, locale? }` · `set_translation { team, keyPath, values, namespace? }` (#5042: `translations:manage`; this team's overrides only, by key; `search` also looks through the default texts (language files, via crouton-i18n `loadDefaultTexts`) for the given language or every site language; without `search` only database rows are listed; an unknown `locale` is refused; when several keys match Claude asks the owner which one (#5085); max 100 rows plus a count; only the app's `croutonI18n.supportedLocales`; a locked system text is refused; merges locales into an existing override; never deletes — set the text back instead).
- **Content input (#4613):** `create_page` / `edit_page` take `blocks` or `markdown`, not both. `markdown` is converted server-side by `lib/markdown.ts` (headings, nested lists, bold/italic/links incl. `mailto:`, hard breaks, quotes, code, `---`; an image becomes a block-level `imageBlock`, splitting the paragraph). Every top-level block type is checked against the site's catalog (`list_page_options`): an unknown type is refused, naming the types the site has. A `paneBlock` layout at any depth is checked with crouton-layout's `checkLayoutForPageTools`, as `add_layout` checks it (the stored tree has the groups filled, #6011) (refused → `layout refused: …`, the cleaned tree is stored, `warnings` and `notes` returned when any; an `edit_page replace` of a layout also warns for newly stacked blocks, #6149); an empty `paneBlock` (`layout: null`) is allowed (#5617).
- **What a page can hold (`list_page_options`, #4606):** page types from `croutonApps[*].pageTypes` + publishable collections (ids = what `create_page` accepts, names translated from the layers' `i18n/locales/en.json`), and editor blocks: TipTap's text nodes, crouton-pages' core `blockRegistry` (image, embed, video, hero, …) and every package block in `appConfig.croutonBlocks`. Each block has `fields` and an `example` node to put in `blocks`; `paneBlock` says `useTool: add_layout` (for a new layout; to change one already on the page, `edit_page` replace). A package that registers a block in `croutonBlocks` is listed automatically.
- A first edit on a page whose live document is empty seeds it from the stored content with the editor's deterministic seed, so the two merge.
- Live edits need collab (`"collab": true`): in production the server pushes through the collab worker's `POST /update`; velo's `wrangler.jsonc` sets `global_fetch_strictly_public` so the app Worker can reach it.

## An app's own tools

An app can serve its OWN tools at `/mcp` instead of the page tools, behind the same Claude sign-in (#4698). One tool set per address: not with `pages: true`.

```ts
// nuxt.config.ts
croutonAuth: { mcpOAuth: true, mcpScopes: ['logs'] },
croutonMcpToolkit: { enabled: true, genericTools: false, appTools: { dir: 'mcp-logs', scope: 'logs' } }
```

```ts
// server/mcp-logs/index.ts (only index.ts + subfolders like tools/ at this folder's top level)
import listLogs from './tools/list-logs'
export default defineSignedInMcpHandler('logs', { description: 'Read the app logs', tools: [listLogs] })
// in a tool: const { userId } = useEvent().context.croutonMcpSignIn  — the token names a user, never a team
```

Ship `auth.consent.scopes.logs` in the app's locale files so the consent page names the scope. `resources` / `prompts` are always empty (no shared-pool fallback).

## Tools Reference

| Tool | Input | Description |
|------|-------|-------------|
| `list_app_collections` | (none) | Lists all collections with fields, apiPath, defaults |
| `list_items` | collection, teamId, locale?, page?, pageSize? | Paginated list |
| `get_item` | collection, teamId, itemId | Single item by ID |
| `create_item` | collection, teamId, data | Create new item |
| `update_item` | collection, teamId, itemId, data | Partial update |
| `delete_item` | collection, teamId, itemId | Permanent delete |

## Resources Reference

| Resource | URI | Description |
|----------|-----|-------------|
| `collections-registry` | `crouton://collections` | All collections metadata |
| `collection-schema` | `crouton://schema/{collection}` | Per-collection field info |

## Prompts Reference

| Prompt | Arguments | Description |
|--------|-----------|-------------|
| `data-entry` | collection, teamId | Guided item creation workflow |

## How MCP Toolkit Discovery Works

The `@nuxtjs/mcp-toolkit` module uses `getLayerDirectories()` from `@nuxt/kit` to scan ALL Nuxt layers for `server/mcp/{tools,resources,prompts}/` directories. Since `crouton-mcp-toolkit` is a layer, its definitions are automatically discovered without specifying absolute paths. The pages handler is deliberately outside that folder (`server/mcp-pages/`); the module adds it through the `mcp:definitions:paths` hook only when `pages: true` **and** `croutonAuth.mcpOAuth` are both on; it then serves the page tools at `/mcp` as the default handler (`server/mcp-pages/index.ts`). With `appTools`, the app's own `server/<dir>/` goes through the same hook (the toolkit finds an index that only the app has; proven while planning #4698). Keep only `index.ts` + subfolders at its top level: every other top-level file loads as a named handler.

## Common Tasks

### Test with MCP Inspector
```bash
# Start your app
pnpm dev

# Use MCP Inspector to test
npx @modelcontextprotocol/inspector http://localhost:3000/mcp
```

### Add a new tool
1. Create file in `server/mcp/tools/{tool-name}.ts`
2. Use `defineMcpTool()` with `inputSchema` and `handler`
3. Auto-discovered — no registration needed

### Add a new resource
1. Create file in `server/mcp/resources/{resource-name}.ts`
2. Use `defineMcpResource()` with `uri` and `handler`

## Dependencies

- **Requires**: `@nuxtjs/mcp-toolkit` (peer dep)
- **Uses**: `@fyit/crouton-auth` (for team auth, dynamic import)
- **Reads**: `appConfig.croutonCollections` (from crouton-core)
- **Enabled by**: extending the layer (`extends`); options under the `croutonMcpToolkit` config key

## Testing

```bash
pnpm typecheck && pnpm typecheck:packages  # from the repo root; see root CLAUDE.md "Post-change checks"
pnpm test           # vitest: pages opt-in, /mcp gate, sign-in tokens, tools, import boundary
pnpm build          # Build module
```
