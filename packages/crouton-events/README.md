# @fyit/crouton-events

Event tracking and audit trail for Nuxt Crouton collections. Server endpoints record every CREATE, UPDATE and DELETE through the `crouton:activity` hook.

## Features

- **Automatic Tracking**: Recorded on the server, so saves from scripts and Claude show too
- **Smart Diff**: Stores only changed fields to minimize storage
- **User Attribution**: Captures user ID and username at time of event
- **Historical Accuracy**: Snapshots user data to preserve audit trail
- **Configurable Retention**: Auto-cleanup of old events
- **Standard Collection**: Uses Crouton's scaffolder for consistent UI/API

## Installation

```bash
pnpm add @fyit/crouton-events
```

## Setup

Add to your Nuxt layers:

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-events' // Add this
  ]
})
```

That's it! Events are now automatically tracked for all collection mutations.

## Configuration

Customize behavior in your `nuxt.config.ts`:

```typescript
export default defineNuxtConfig({
  runtimeConfig: {
    public: {
      croutonEvents: {
        enabled: true,                    // Enable/disable tracking
        snapshotUserName: true,           // Store username for audit trail
        retention: {
          enabled: true,                  // Auto-cleanup old events
          days: 90,                       // Keep events for 90 days
          maxEvents: 100000               // Or max number of events
        }
      }
    }
  }
})
```

## Event Schema

Each tracked event contains:

```typescript
interface CroutonEvent {
  id: string
  timestamp: Date
  operation: 'create' | 'update' | 'delete'
  collectionName: string
  itemId: string
  teamId: string
  userId: string
  userName: string
  changes: {
    fieldName: string
    oldValue: string | null    // JSON stringified
    newValue: string | null    // JSON stringified
  }[]
  metadata?: {
    ipAddress?: string
    userAgent?: string
    duration?: number
  }
}
```

## Usage

### Query Events

```typescript
// Get all events
const { data: events, pending } = await useCollectionQuery('collectionEvents', {
  teamId: currentTeam.id
})

// Filter by collection
const { data: userEvents } = await useCollectionQuery('collectionEvents', {
  teamId: currentTeam.id,
  filters: {
    collectionName: 'users'
  }
})

// Filter by operation
const { data: updates } = await useCollectionQuery('collectionEvents', {
  teamId: currentTeam.id,
  filters: {
    operation: 'update'
  }
})
```

### Enriched Queries (with User JOIN)

Get current user data alongside historical snapshot:

```typescript
const { data: enrichedEvents } = await useCroutonEvents({
  enrichUserData: true
})

// enrichedEvents[0].userName = "John Smith" (at time of event)
// enrichedEvents[0].user.currentName = "Jane Doe" (current)
// enrichedEvents[0].user.email = "jane@example.com"
```

### View Events in UI

The package generates a standard Crouton collection with List component:

```vue
<template>
  <CroutonEventsCollectionEventsList />
</template>
```

## Architecture

### How It Works

1. **Save endpoint**: a create/update/delete endpoint calls the `crouton:activity` Nitro hook
2. **Listener**: the `activity-listener` server plugin writes the row after the reply (`event.waitUntil`)
3. **Smart Diff**: Calculates field-level changes (old value → new value)
4. **Storage**: Events stored in same database as collections (NuxtHub D1/SQLite)

### Performance

- **Non-blocking**: Events tracked asynchronously after mutation completes
- **Minimal overhead**: Smart diff stores only changed fields
- **Indexed queries**: Fast filtering by collection, user, date
- **Auto-cleanup**: Configurable retention prevents database bloat

Storage estimate:
- CREATE: ~500 bytes (all fields)
- UPDATE: ~200-400 bytes (changed fields only)
- DELETE: ~150 bytes (minimal data)
- **10,000 events ≈ 3-5 MB**

## License

MIT
