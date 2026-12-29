# CLAUDE.md - @fyit/crouton-assets

## Package Purpose

Centralized asset management for Nuxt Crouton. Provides picker/uploader components and composables for a full-featured media library with team-based ownership, metadata tracking, and multi-file-type support.

## Key Files

| File | Purpose |
|------|---------|
| `app/components/Picker.vue` | Compact trigger button → library overlay (full-height UDrawer below 640px, UModal above) with a library step and an upload step; `v-model:open` + `initialStep` let callers open it on the upload step; emits `select(asset, { uploaded })`; while the upload step holds a file, closing (Esc, outside tap) and the back arrow ask via `useLeaveGuard`, the drawer gets `handleOnly` + `handle: false` (a vaul swipe would unmount it), and the overlay kind stays fixed (#5946, `__tests__/picker-upload-guard.test.ts`) |
| `app/components/PickerTrigger.vue` | The picker's compact form button (selected asset or empty state, clear button) |
| `app/components/PickerLibrary.vue` | The picker's library step (search, swipeable type filter, 3/4-column grid, footer buttons) |
| `app/components/Library.vue` | Full media browser using CroutonCollection (search, grid, CRUD for free) |
| `app/components/Card.vue` | Media card for CroutonCollection grid (image/icon, edit/delete) |
| `app/components/FormUpdate.vue` | Asset edit window (alt text, crop). Asks before ✕/Esc/outside tap drops a typed alt via `useRecordFormGuard` (baseline = alt + translations, retaken after a successful save; crop not counted); undo-crop keeps the window open when alt was typed (#5911, `__tests__/form-update-guard.test.ts`) |
| `app/components/Form.vue` | Create/update switch; for create it registers the uploader's guard (`useRecordFormGuard`, `auto: action === 'create'`, so FormUpdate's guard is never overwritten) (#5946, `__tests__/upload-window-guard.test.ts`); create shows the crop step unless a caller passes `:crop="false"` (`crop` defaults to `true` via `withDefaults`, #5958) |
| `app/components/AssetTile.vue` | Selection tile for Picker modal (selected state, checkmark) |
| `app/components/Uploader.vue` | Upload with optional crop step and metadata form; exposes `{ hasChanges, upload }` (upload never rejects, one at a time) and registers no guard itself: core keeps one guard per form, so a picker inside a record form would replace and then delete that form's guard (#5946) |
| `app/composables/useAssetUpload.ts` | Programmatic upload/delete helper with progress tracking; a failed upload request shows one error toast with the server's reason (`errorText`); a failed record save is left to core's toast (#5946) |
| `collections/assets/` | **The `croutonAssets` collection, owned end to end (#2278)** — `server/database/{schema,queries}.ts` (`crouton_assets`), CRUD routes `server/api/teams/[id]/crouton-assets/*`, `types.ts`, `app/composables/useCroutonAssets.ts`, `app/components/List.vue` (`CroutonAssetsList`). Extended by `nuxt.config.ts`; registered in `app/app.config.ts` (`container: 'modal'`, form = `CroutonAssetsForm`). Moved verbatim from velo's generated `crouton` layer; table, route path and registry key unchanged. Create/edit routes validate the body with hand-added zod schemas (#3377); `scripts/check-collection-body-validation.mjs` catches drift. POST / PATCH / DELETE record one Activité entry each after a successful save (`crouton:activity`, `collection: 'croutonAssets'`, row only, never file bytes; a hook failure is logged, never fails the save; nothing on a refusal, #4785; tests `test/asset-activity.test.ts`). Importable: `@fyit/crouton-assets/collections/assets/types` and `…/server/database/{schema,queries}` |
| `server/db/schema.ts` | Re-exports `croutonAssets` so each consuming app's `db:generate` picks up the table |
| `assets-schema.json` | Field description read by the manifest for AI hints. **Not** a generator input any more (#2278); the source of truth is `collections/assets/server/database/schema.ts`. Note it marks `alt` translatable, the table has no `translations` column (velo's shape) |

## Architecture

```
nuxt-crouton (base)
├── POST /api/upload-image      # Upload to blob
├── GET /images/[pathname]      # Serve from blob
├── CroutonImageUpload          # Simple file picker

nuxt-crouton-assets (this package)
├── CroutonAssetsPicker         # Browse/select UI
├── CroutonAssetsUploader       # Upload + metadata
├── useAssetUpload()            # Composable
├── assets-schema.json          # Schema template

Your Project
└── extends @fyit/crouton-assets — generates nothing for assets (#2278)
```

## Setup

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-assets'
  ],
  hub: {
    blob: true  // Required: Enable NuxtHub blob storage
  }
})
```

## The Assets Collection Ships With the Package (#2278)

Extending the package gives the app the `croutonAssets` collection (table `crouton_assets`,
routes `/api/teams/[id]/crouton-assets`). Run `pnpm db:generate` to add the table to the app's
migrations. The manifest sets `ownsCollections: true` with layer `crouton` / collection `asset`,
so `crouton config` refuses `crouton/assets`. Changing a column = edit
`collections/assets/server/database/schema.ts` here, then `db:generate` in each app.

An app collection may reference the library: `"imageId": { "type": "string", "refTarget": "assets" }`
generates a query that joins `croutonAssets` (imported from this package's
`./collections/assets/server/database/schema` export) and a form picker / list cell bound to the
`croutonAssets` collection key (#2311). `image`/`file` fields still work for a plain asset id.

`server/plugins/query-registry.ts` registers `croutonAssets` in the process-wide query registry so
crouton-pages' public collection endpoints can serve it without the app generating anything (#2309).

## Usage

### In Schema (Asset Picker)

```json
{
  "imageId": {
    "type": "string",
    "refTarget": "assets",
    "meta": {
      "component": "CroutonAssetsPicker",
      "label": "Featured Image"
    }
  }
}
```

### Direct Upload (Simple)

```vue
<CroutonImageUpload
  v-model="imageUrl"
  @file-selected="handleUpload"
/>
```

### Asset Picker (Full Library)

```vue
<CroutonAssetsPicker v-model="selectedAssetId" />
<!-- Opened from outside, straight on the upload step (crop → alt text → upload) -->
<CroutonAssetsPicker v-model:open="open" initial-step="upload" :crop="{ aspectRatio: 1 }" @select="(asset, { uploaded }) => …" />
```

## Component Naming

Components auto-import with `CroutonAssets` prefix:
- `Picker.vue` → `<CroutonAssetsPicker />`
- `Uploader.vue` → `<CroutonAssetsUploader />`
- `Library.vue` → `<CroutonAssetsLibrary />`
- `Card.vue` → `<CroutonAssetsCard />` (used by CroutonCollection grid via `:card-component`)
- `AssetTile.vue` → `<CroutonAssetsAssetTile />` (used by Picker modal)

## Asset Schema

```typescript
{
  id: string              // Primary key
  teamId: string          // Team ownership
  userId: string          // Uploader
  filename: string        // Original filename
  pathname: string        // Blob storage path
  contentType: string     // MIME type
  size: number            // Bytes
  category: string        // 'image' | 'video' | 'audio' | 'document' | 'other'
  width: number           // Image width in px (0 for non-images)
  height: number          // Image height in px (0 for non-images)
  alt: string             // Alt text (translatable)
  uploadedAt: Date
}
```

## Common Tasks

### Add custom metadata field
1. Add the column in `collections/assets/server/database/schema.ts` (+ `types.ts`, the composable, `assets-schema.json`)
2. `pnpm db:generate` in every app that extends this package
3. Update uploader component if needed

### Filter assets by type
Query with `contentType` filter (e.g., `image/*`).

## Dependencies

- **Extends**: `@fyit/crouton-core` (required)
- **Requires**: `@nuxthub/core` with `hub.blob: true`
- **Peer deps**: `@vueuse/core ^11.0.0`

## Testing

```bash
pnpm typecheck && pnpm typecheck:packages  # from the repo root; see root CLAUDE.md "Post-change checks"
```
