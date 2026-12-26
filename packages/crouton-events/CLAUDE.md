# CLAUDE.md - @fyit/crouton-events

## Package Purpose

Audit trail for Nuxt Crouton collections. Server endpoints record every create/update/delete with `recordActivity` or the `crouton:activity` Nitro hook; the browser sends no entries (#4831).

## Key Files

| File | Purpose |
|------|---------|
| `app/composables/useCroutonEvents.ts` | Query enriched events with user data |
| `app/composables/useCroutonEventsExport.ts` | Export events as CSV/JSON |
| `app/components/CroutonActivityLog.vue` | Activity log (filters, UTimeline, pagination, export via the page navbar) |
| `app/components/CroutonActivityTimeline.vue` | UTimeline list, one item per event (label · title, who (+ "· ✧ via <app>" when `metadata.mutationSource === 'claude'`, #5100), relative time); `show-locales` adds a badge per `metadata.locales` entry (e.g. FR); optional `line-changes` (`(event) => { label, locale?, detail? }[]`): when it gives changes for a line, they replace the title (with their own language badge, `detail` under it) and the field count and `metadata.locales` badges are left out; otherwise the line is unchanged (#5798); optional scoped slot `item-actions` (`{ event }`) renders under each line's who-text, wrapped in `@click.stop` so it doesn't open the detail (#5070) |
| `app/components/CroutonActivityLineChanges.vue` | One timeline line's `changes` (`ActivityLineChange[]`): labels on one row separated by « · », a language badge per change locale, each `detail` on its own line under it; rendered by the timeline when `line-changes` gives changes (#5798) |
| `app/components/CroutonActivityItemHistory.vue` | One item's changes (`collectionName`, `itemId`): timeline + detail on tap; 403 → "can't see" empty state, not an error (no-op stub in crouton-core); used by Pages and core's edit-form History panel (#5037); passes the timeline's `item-actions` slot through (Pages uses it for « Restaurer cette version », #5070) and its optional `line-changes` prop (Pages names the saved fields, #5798) |
| `app/components/CroutonActivityFilters.vue` | Filter controls (collection, operation, person: USelectMenu; period: UTabs). Below `sm` the selects live in a bottom drawer (exposed `openDrawer()`, `activeFilterCount`) |
| `app/components/CroutonActivityHeaderActions.vue` | Header button group (Actualiser · Filtres (count badge) · Exporter): the Activité page on a phone and the activity sheet's header |
| `app/components/CroutonActivitySheet.vue` | Activity list over the current page: bottom sheet below `lg`, right side panel at `lg`+; opened only via `useActivitySheet().open()`, never mounted by hand (#5195) |
| `app/composables/useActivitySheet.ts` | Single lazy `useOverlay()` handle: `open`/`close`/`isOpen` |
| `app/plugins/activity-sheet.ts` | Provides `$croutonActivitySheet` (`{ open, isOpen }`) for crouton-auth's user pill "See all activity"; `/admin/<team>/activity` stays for direct links |
| `app/utils/event-display.ts` | Display helpers: record title, collection label, relative time, event query, `agentLabel` (the AI app's name for a Claude-saved row: `metadata.agent.name`, else `events.log.aiApp`; null otherwise, #5100), logged-value rule (`toEventValue`: `undefined` → `null`, JSON over 1,000 chars → `LONG_VALUE_MARKER`) |
| `app/components/CroutonEventDetail.vue` | Event detail modal; the Who line adds "· ✧ via <app>" for a Claude-saved row (#5100) |
| `app/components/CroutonEventChangesTable.vue` | Before/after diff table |
| `server/database/schema.ts` | Internal Drizzle schema for crouton_events table |
| `server/database/migrations/` | SQL migrations bundled with the package |
| `server/utils/record-activity.ts` | Server-side write: `recordActivity(event, input)`, never throws |
| `server/utils/activity-changes.ts` | Field diff + value rule for server writes (`buildActivityChanges`, `toEventValue`) |
| `server/plugins/activity-listener.ts` | `crouton:activity` hook → recordActivity; with a request the write finishes after the reply (`event.waitUntil`), without one it is awaited |
| `server/api/teams/[id]/crouton-events/index.get.ts` | Query endpoint (called by useCroutonEvents) |
| `server/api/teams/[id]/crouton-events/export.get.ts` | Export API endpoint |
| `events-schema.json` | Event collection schema |

## How It Works

```
save endpoint → crouton:activity hook → activity-listener plugin → recordActivity → crouton_events
```

Every logged value goes through `toEventValue`: empty (`undefined`) becomes `null`, and a value whose JSON is over 1,000 characters is stored as a short marker, shown on the Activité page as « contenu long modifié ». Change detection still compares the full values.

Guard: `scripts/lib/activity-guard.test.mjs` fails when a package list endpoint saves without recording (5 log/state tables allowlisted).

## Server-side recording

Saves that never pass through the browser (guest bookings, kassa orders, MCP tools, nightly tasks) write their Activité row on the server:

```typescript
import { recordActivity } from '@fyit/crouton-events/server/utils/record-activity'

await recordActivity(event /* or null */, {
  teamId, operation: 'create' | 'update' | 'delete', collection, itemId,
  before, after,          // records; the diff is built for you
  actor: { userId, name }, // optional: who did it when nobody is signed in
  source: 'kassa',         // optional: stored as metadata.mutationSource (default 'server')
  metadata: { locales: ['nl'] } // optional: extra details stored next to mutationSource (never overrides it)
})

// or, without importing the package:
await useNitroApp().hooks.callHook('crouton:activity', { event, teamId, operation, collection, itemId, before, after, source, metadata })
```

`metadata.agent = { consentId, clientId, name? }` is set by crouton-mcp-toolkit on rows an AI connection saved (`source: 'claude'`); the timeline and detail show it as "via <name>" (#5100).

- **Who did it**, in order: the signed-in user of `event` (then `actor` is ignored) → `actor` (`userId ?? ''`, `name ?? source ?? ''`) → `source` (`userId ''`, name `source ?? ''`). `userId ''` means "no account".
- `userName` for a session user follows `snapshotUserName` (name, email, `'Unknown User'`, or `''` when off).
- Diff: create logs every field (oldValue null), update only changed fields, delete every field (newValue null); `id`, `createdAt`, `updatedAt`, `createdBy`, `updatedBy`, `teamId`, `owner` are skipped. Values over 1000 JSON characters are stored as the long-content marker.
- `croutonEvents.enabled === false` writes nothing. Failures are logged with `console.error('[CroutonEvents] recordActivity failed', err)` and never thrown.
- Called with `event`, the hook returns before the row is written: the write is handed to `event.waitUntil`, so a save never waits for Activité (#4766). Generated create/update/delete endpoints call this hook (crouton-cli).
- The `crouton:activity` hook is declared in `server/crouton-hooks.d.ts`; a calling package adds its own local declaration (as for `crouton:operation`).

## Configuration

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-events'
  ],
  runtimeConfig: {
    public: {
      croutonEvents: {
        enabled: true,
        snapshotUserName: true,
        retention: {
          enabled: true,
          days: 90,
          maxEvents: 100000
        }
      }
    }
  }
})
```

## Event Schema

```typescript
interface CroutonEvent {
  id: string
  timestamp: Date
  operation: 'create' | 'update' | 'delete'
  collectionName: string
  itemId: string
  teamId: string
  userId: string
  userName: string              // Snapshot at time of event
  changes: {
    fieldName: string
    oldValue: string | null     // JSON stringified
    newValue: string | null
  }[]
  metadata?: {
    mutationSource: string      // 'server' by default; 'claude' for an AI connection's write
    agent?: { consentId: string, clientId: string, name?: string } // the AI app (#5100)
    ipAddress?: string
    userAgent?: string
    duration?: number
  }
}
```

## Usage

```typescript
// Query events (direct endpoint — no generated collection needed)
const { data: enriched } = useCroutonEvents({
  filters: { collectionName: 'users', operation: 'update' },
  pagination: { page: 1, pageSize: 50 }
})
// filters.itemId narrows to one item's changes (e.g. one page's history)

```

## Admin UI Components

Ready-to-use components for building an activity/audit interface:

```vue
<!-- Full activity log page with filters and pagination -->
<CroutonActivityLog />

<!-- Timeline visualization (embed in your own layout) -->
<CroutonActivityTimeline :events="events" @event-click="openDetail" />

<!-- Filter controls -->
<CroutonActivityFilters v-model="filters" :collections="collections" />

<!-- Event detail modal -->
<CroutonEventDetail v-model="isOpen" :event="selectedEvent" />

<!-- One record's history (e.g. the page editor's History panel) -->
<CroutonActivityItemHistory collection-name="pagesPages" :item-id="page.id" />

<!-- Before/after changes table -->
<CroutonEventChangesTable :changes="event.changes" :before-data="event.beforeData" />
```

### Export Functionality

```typescript
// Use the export composable
const { exportToCSV, exportToJSON, exporting } = useCroutonEventsExport()

// Download with current filters
await exportToCSV({ filters })
await exportToJSON({ filters })
```

## Common Tasks

### Disable tracking for specific collection
Don't call `crouton:activity` from that collection's endpoints (and add it to the guard's allowlist with a reason).

### Add custom metadata
Pass `metadata` to `recordActivity` / the `crouton:activity` hook; it is stored next to `mutationSource`, which always wins.

### Export audit trail
Query events with filters and export as JSON/CSV.

## Dependencies

- **Extends**: `@fyit/crouton-core` (required)
- **Peer deps**: `nuxt ^4.0.0`, `@nuxt/ui ^4.0.0`

## Storage Estimate

- CREATE: ~500 bytes
- UPDATE: ~200-400 bytes (changed fields only)
- DELETE: ~150 bytes
- **10,000 events ≈ 3-5 MB**

## Testing

```bash
pnpm typecheck && pnpm typecheck:packages  # from the repo root; see root CLAUDE.md "Post-change checks"
```
