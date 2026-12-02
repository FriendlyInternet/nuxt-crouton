# CLAUDE.md - @fyit/crouton-events

## Package Purpose

Automatic event tracking and audit trail for Nuxt Crouton collections. Hooks into `crouton:mutation` events to log all CREATE, UPDATE, DELETE operations with smart diff and user attribution; server code can also record directly with `recordActivity` or the `crouton:activity` Nitro hook.

## Key Files

| File | Purpose |
|------|---------|
| `app/composables/useCroutonEvents.ts` | Query enriched events with user data |
| `app/composables/useCroutonEventsExport.ts` | Export events as CSV/JSON |
| `app/components/CroutonActivityLog.vue` | Activity log (filters, UTimeline, pagination, export via the page navbar) |
| `app/components/CroutonActivityTimeline.vue` | UTimeline list, one item per event (label · title, who, relative time) |
| `app/components/CroutonActivityFilters.vue` | Filter controls (collection, operation, person: USelectMenu; period: UTabs). Below `sm` the selects live in a bottom drawer (exposed `openDrawer()`, `activeFilterCount`) |
| `app/components/CroutonActivityHeaderActions.vue` | Phone header button group for the Activité page: Actualiser · Filtres (count badge) · Exporter |
| `app/utils/event-display.ts` | Display helpers: record title, collection label, relative time, event query |
| `app/components/CroutonEventDetail.vue` | Event detail modal |
| `app/components/CroutonEventChangesTable.vue` | Before/after diff table |
| `server/database/schema.ts` | Internal Drizzle schema for crouton_events table |
| `server/database/migrations/` | SQL migrations bundled with the package |
| `server/api/teams/[id]/crouton-collection-events/index.post.ts` | Write endpoint (called by tracker) |
| `server/utils/record-activity.ts` | Server-side write: `recordActivity(event, input)`, never throws |
| `server/utils/activity-changes.ts` | Field diff + value rule for server writes (`buildActivityChanges`, `toEventValue`) |
| `server/plugins/activity-listener.ts` | `crouton:activity` hook → recordActivity; with a request the write finishes after the reply (`event.waitUntil`), without one it is awaited |
| `server/api/teams/[id]/crouton-events/index.get.ts` | Query endpoint (called by useCroutonEvents) |
| `server/api/teams/[id]/crouton-events/export.get.ts` | Export API endpoint |
| `events-schema.json` | Event collection schema |

## How It Works

```
User Action → nuxt-crouton mutation → crouton:mutation hook
                                            ↓
                                    Event Listener Plugin
                                            ↓
                                    Smart Diff (old → new)
                                            ↓
                                    Async Tracking (non-blocking)
                                            ↓
                                    crouton_events table
```

## Server-side recording

Saves that never pass through the browser (guest bookings, kassa orders, MCP tools, nightly tasks) write their Activité row on the server:

```typescript
import { recordActivity } from '@fyit/crouton-events/server/utils/record-activity'

await recordActivity(event /* or null */, {
  teamId, operation: 'create' | 'update' | 'delete', collection, itemId,
  before, after,          // records; the diff is built for you
  actor: { userId, name }, // optional: who did it when nobody is signed in
  source: 'kassa'          // optional: stored as metadata.mutationSource (default 'server')
})

// or, without importing the package:
await useNitroApp().hooks.callHook('crouton:activity', { event, teamId, operation, collection, itemId, before, after, source })
```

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
        errorHandling: {
          mode: 'toast',        // 'silent' | 'toast' | 'throw'
          logToConsole: true
        },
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
<CroutonEventDetail v-model:open="isOpen" :event="selectedEvent" />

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
Modify the event listener plugin to filter by collection name.

### Add custom metadata
Extend the event schema to include additional fields.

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
