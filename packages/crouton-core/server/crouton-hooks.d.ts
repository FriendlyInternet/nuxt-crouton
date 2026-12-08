// The root `crouton-hooks.d.ts` sits outside the `server/**/*` include of a
// consumer's generated `.nuxt/tsconfig.server.json`, so packages that extend
// crouton-core without crouton-events/bookings never saw `crouton:activity`
// in the Nitro type check (TS2345 in server/utils/redirectActivity.ts, #4916).
// This file only pulls the root declarations in — it re-declares nothing.
/// <reference path="../crouton-hooks.d.ts" />
export {}
