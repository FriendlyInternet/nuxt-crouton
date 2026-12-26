export default {
  // Feature flags - which crouton packages to enable
  features: {
    // Exercises @fyit/crouton-collab (realtime/Yjs). Spike fixture (#210): the
    // surface only asserts a collab UI component mounts single-client without
    // runtime errors — enough to catch boot/scaffolder regressions.
    collab: true,
    // #5639: the pages editor on a live co-editing site — the connection-drop
    // browser test (e2e/page-editor-offline.smoke.spec.ts) needs both packages.
    pages: true,
    // #5760: an activity log, so the page editor shows History — the browser tests check the
    // Reset/Restore questions opened from History land on top of it.
    events: true
  },

  // Minimal e2e fixture variant: one simple collection for generic list + CRUD,
  // plus the crouton-collab mount surface.
  collections: [
    { name: 'items', fieldsFile: './schemas/items.json' }
  ],

  targets: [
    { layer: 'main', collections: ['items'] }
  ],

  dialect: 'sqlite'
}
