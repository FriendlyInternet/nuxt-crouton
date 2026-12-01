// One place for the panel's URLs, shared by the module (routes + dock), the
// Nitro plugin (devframe base) and the request handler.
export const DEVFRAME_BASE = '/__crouton_df/'

/** The URL the DevTools dock iframe opens: the file itself, not the folder. */
export const DOCK_URL = `${DEVFRAME_BASE}index.html`

/**
 * Server routes for the handler. `/**` alone did not reliably catch the bare
 * folder (`/__crouton_df/` 404'd with Nitro's error page on the owner's
 * machine while `/index.html` worked), so the bare forms are routed too.
 */
export const DEVFRAME_ROUTES = ['/__crouton_df', DEVFRAME_BASE, `${DEVFRAME_BASE}**`]

/**
 * The bare panel folder (`/__crouton_df` or `/__crouton_df/`) is answered with
 * `index.html` directly, so it never depends on folder-index resolution.
 */
export function panelRequest(request: Request): Request {
  const url = new URL(request.url)
  if (url.pathname !== DEVFRAME_BASE && url.pathname !== DEVFRAME_BASE.slice(0, -1)) return request
  url.pathname = DOCK_URL
  return new Request(url, request)
}
