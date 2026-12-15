// Bound to `#crouton-feedback/server-auth` when the app has no crouton-auth (#4895):
// the reviewer guard catches this and refuses (fails closed), and the build never
// links crouton-auth (or NuxtHub's `hub:db`) into an app that lacks them.
export async function getServerSession(_event?: unknown): Promise<never> {
  throw new Error('crouton-auth not installed')
}
