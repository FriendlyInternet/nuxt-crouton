/**
 * Home path of the public site behind the login window (#4623).
 *
 * The login window's « Retour à l'accueil » should take a visitor back to the
 * home page of the site they were on, not the app's landing page. Takes the
 * resolved route (`useRouter().resolve(previousPath)`) of the page the window
 * opened over and returns that site's home, or `/` for any non-site page.
 *
 * crouton-auth must not import from crouton-pages, so these mirror:
 * - `PUBLIC_ROUTE_NAMES` in crouton-pages `app/utils/public-routes.ts`
 * - the reserved-prefix / file-like filter in crouton-pages'
 *   `[team]/[locale]/[...slug].vue` and `[team]/[...slug].vue` `validate`
 *   (which `router.resolve()` does not run).
 */
const TEAM_LOCALE_ROUTE = 'team-locale-slug'
const TEAM_ROUTE = 'team-slug'
const RESERVED_TEAMS = ['auth', 'api', 'admin', 'dashboard', '_nuxt', '__nuxt']

type Param = string | string[] | undefined | null

function first(value: Param): string {
  const v = Array.isArray(value) ? value[0] : value
  return typeof v === 'string' ? v : ''
}

function isSiteTeam(team: string): boolean {
  return !!team && !RESERVED_TEAMS.includes(team) && !team.includes('.')
}

/** Which params make up the site home, per public route name. */
const HOME_PARAMS: Record<string, string[]> = {
  [TEAM_LOCALE_ROUTE]: ['team', 'locale'],
  [TEAM_ROUTE]: ['team']
}

export function siteHomePath(route: {
  name?: string | symbol | null
  params?: Record<string, Param>
}): string {
  const keys = HOME_PARAMS[String(route.name)] ?? []
  const params = route.params ?? {}
  const parts = keys.map(key => first(params[key]))
  return isSiteHome(parts) ? `/${parts.map(encodeURIComponent).join('/')}` : '/'
}

function isSiteHome(parts: string[]): boolean {
  return isSiteTeam(parts[0] ?? '') && parts.every(Boolean)
}
