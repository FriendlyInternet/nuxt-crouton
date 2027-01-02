// Live app list + PR login for the sign-in route, read from GitHub (app list cached ~5 min by ghFetch).
// The Apps list reads its stored copy (apps-write.ts, #6148). No build-time list.
import type { H3Event } from 'h3'
import { ghFetch } from './github'
import { decidePrLogin, loadLiveApps, type GhGet } from './live-apps-core'

const getter = (event: H3Event): GhGet => (path, opts) => ghFetch(event, path, opts)

export const listLiveApps = (event: H3Event) => loadLiveApps(getter(event))

/** A `pr<N>` login: that PR's own state + comments, so a busy repo can't hide its deploy comment. */
export const resolvePrLogin = (event: H3Event, app: string, key: string) => decidePrLogin(getter(event), app, key)
