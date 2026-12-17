/**
 * Page Path Helpers
 *
 * Single source of truth for building public page URLs. Pages are addressed
 * hierarchically — a child page lives at `/{team}/{locale}/{parent-slug}/{child-slug}`
 * — so a URL's slug path is the chain of ancestor slugs from root to leaf.
 *
 * Slugs are unique per team (UNIQUE (teamId, slug)), so the leaf segment alone
 * identifies a page; the ancestor prefix is what makes the URL canonical.
 *
 * Used by useNavigation (nav links), usePageLink (button picker + render), the
 * public render route (SEO/canonical), and the admin "open in public" button —
 * keep them all going through these helpers so the URL format never drifts.
 */

export interface MinimalPage {
  id: string
  slug: string
  parentId?: string | null
  /** Either an already-parsed map, a raw JSON string, or absent. */
  translations?: Record<string, { slug?: string }> | string | null
}

function parseTranslations(
  translations: MinimalPage['translations'],
): Record<string, { slug?: string }> | null {
  if (!translations) return null
  if (typeof translations === 'string') {
    try {
      return JSON.parse(translations)
    } catch {
      return null
    }
  }
  return translations
}

/**
 * Resolve a page's slug for a locale: the translated slug when present,
 * otherwise the base slug. Note that the navigation/pages list endpoint already
 * returns a locale-resolved `slug`, so passing such pages works without
 * translations present (the base slug is the localized one).
 */
export function localizedSlug(page: MinimalPage, locale: string): string {
  const translations = parseTranslations(page.translations)
  return translations?.[locale]?.slug || page.slug || ''
}

/**
 * Build the nested slug path for a page (e.g. "events/summer-fair") by walking
 * the parentId chain to the root. `pagesById` must contain the page's ancestors
 * — when an ancestor is missing the walk stops, yielding a shorter path.
 */
export function buildSlugPath(
  page: MinimalPage,
  pagesById: Map<string, MinimalPage>,
  locale: string,
): string {
  const segments: string[] = []
  const seen = new Set<string>()
  let current: MinimalPage | undefined = page

  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    const segment = localizedSlug(current, locale)
    if (segment) segments.unshift(segment)
    current = current.parentId ? pagesById.get(current.parentId) : undefined
  }

  return segments.join('/')
}

export interface BuildPagePathOptions {
  /** When true (custom domain / locale routing mode) the team slug is omitted. */
  hideTeamInUrl: boolean
  /**
   * When true (team mode, one-locale apps — `croutonPages.hideLocaleInUrl`) the
   * locale segment is omitted: `/acme/about`, home `/acme` (or `/` with
   * `hideTeamInUrl`). Off/undefined keeps today's `/{team}/{locale}/...`.
   */
  hideLocaleInUrl?: boolean
  team: string | null
  locale: string
  /** Nested slug path, e.g. "events/summer-fair" (no leading/trailing slash). */
  slugPath: string
}

/**
 * Build the full public path: `/{team?}/{locale?}/{slugPath}`.
 * Trailing slashes are trimmed; the locale prefix is present unless
 * `hideLocaleInUrl`. With both team and locale hidden, home is `/`.
 */
export function buildPagePath(opts: BuildPagePathOptions): string {
  const teamPrefix = opts.hideTeamInUrl ? '' : `/${opts.team}`
  const prefix = opts.hideLocaleInUrl ? teamPrefix : `${teamPrefix}/${opts.locale}`
  return `${prefix}/${opts.slugPath || ''}`.replace(/\/+$/, '') || prefix || '/'
}

/**
 * The team segment for a public address (SEO links, router links). Prefers the
 * address the visitor is on (`routeTeam`), then the team slug, then the id —
 * the same order useNavigation/usePageLink use. Never the bare team id while a
 * slug is known: a signed-in visitor's loaded team made SEO links read
 * `/<team-id>/...` (#4293).
 */
export function publicTeamSegment(opts: {
  routeTeam?: string | null
  teamSlug?: string | null
  teamId?: string | null
}): string | null {
  return opts.routeTeam || opts.teamSlug || opts.teamId || null
}

/**
 * Canonical / og:url / hreflang URL: `${siteUrl}/{team?}/{locale?}/{path}`,
 * trailing slashes trimmed. With team and locale hidden and an empty path it is
 * `siteUrl` (or `/` when no siteUrl is set).
 */
export function buildSeoUrl(opts: {
  siteUrl?: string
  hideTeamInUrl: boolean
  hideLocaleInUrl?: boolean
  team: string | null
  locale: string
  path: string
}): string {
  const pagePath = buildPagePath({
    hideTeamInUrl: opts.hideTeamInUrl,
    hideLocaleInUrl: opts.hideLocaleInUrl,
    team: opts.team,
    locale: opts.locale,
    slugPath: opts.path,
  })
  return `${opts.siteUrl || ''}${pagePath}`.replace(/\/+$/, '') || '/'
}

/**
 * The admin editor's fallback "open in public" link, used when the page isn't
 * in the link resolver's list yet. With the setting off it is exactly the
 * historic hand-built string — including the trailing slash for an empty slug
 * (`/acme/en/`), which `buildPagePath` would trim.
 */
export function buildEditorFallbackPath(opts: {
  team: string
  locale: string
  slug: string
  hideLocaleInUrl?: boolean
}): string {
  if (!opts.hideLocaleInUrl) {
    return opts.slug ? `/${opts.team}/${opts.locale}/${opts.slug}` : `/${opts.team}/${opts.locale}/`
  }
  return buildPagePath({
    hideTeamInUrl: false,
    hideLocaleInUrl: true,
    team: opts.team,
    locale: opts.locale,
    slugPath: opts.slug,
  })
}

/**
 * Base path for a collection binder's item links (e.g. `/acme/en/locations`).
 * With the setting off it is exactly the historic hand-built string (never
 * trimmed).
 */
export function buildBinderBasePath(opts: {
  hideTeamInUrl: boolean
  hideLocaleInUrl?: boolean
  team: string | null | undefined
  locale: string
  slug: string
}): string {
  if (!opts.hideLocaleInUrl) {
    if (opts.hideTeamInUrl) return `/${opts.locale}/${opts.slug}`
    return `/${opts.team}/${opts.locale}/${opts.slug}`
  }
  return buildPagePath({
    hideTeamInUrl: opts.hideTeamInUrl,
    hideLocaleInUrl: true,
    team: opts.team ?? null,
    locale: opts.locale,
    slugPath: opts.slug,
  })
}

/**
 * The slug a binder list builds its item and back links from: the binder's full
 * address (parents included) that the page route sends as `config.binderPath`
 * (#4425), else the page's own slug (admin preview, homepage binder).
 */
export function binderListSlug(page: { slug: string, config?: Record<string, unknown> | null }): string {
  const binderPath = page.config?.binderPath
  return typeof binderPath === 'string' && binderPath ? binderPath : page.slug
}

function asObject(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? value as Record<string, any> : {}
}

/**
 * A JSON column (a binder row's translations, a page's config) as an object: parsed
 * when stored as a JSON string; `{}` when absent or unreadable. Never throws.
 */
export function parseJsonObject(value: unknown): Record<string, any> {
  if (typeof value !== 'string') return asObject(value)
  try {
    return asObject(JSON.parse(value))
  } catch {
    return {}
  }
}

/** The first non-empty string among `values`. */
function firstNonEmpty(values: unknown[]): string | undefined {
  return values.find((v): v is string => typeof v === 'string' && v !== '')
}

/** `a/b`, leaving out an empty part. */
function joinPath(...parts: string[]): string {
  return parts.filter(Boolean).join('/')
}

/**
 * One binder item's address segment for a language — the ONE rule shared by the
 * browser links (`buildBinderItemPath`) and the server's `itemPathSegments`
 * (`meta.itemPaths`), so links and the redirect target never disagree (#5377).
 * Opted in (`slugAddresses`): its slug in that language, else its base slug, else
 * its id. Not opted in: its id — even when the row has a plain `slug` column.
 */
export function binderItemSegment(
  item: Record<string, unknown>,
  opts: { locale: string, slugAddresses: boolean },
): string {
  const slugs = opts.slugAddresses
    ? [parseJsonObject(item.translations)[opts.locale]?.slug, item.slug]
    : []
  return firstNonEmpty([...slugs, String(item.id)])!
}

/**
 * Link to one binder item under its binder's base path (`/acme/en/locations/abc`).
 * With `{ locale, slugAddresses: true }` the segment is the item's readable slug
 * for that language (`binderItemSegment`); without opts it is the id.
 * The page route answers 404 for an item that doesn't exist (#5296).
 * `id` is optional in the type only because binder rows are `Record<string, any>`.
 */
export function buildBinderItemPath(
  basePath: string,
  item: { id?: string | number, [key: string]: unknown },
  opts?: { locale?: string, slugAddresses?: boolean },
): string {
  return `${basePath}/${binderItemSegment(item, { locale: opts?.locale ?? '', slugAddresses: !!opts?.slugAddresses })}`
}

/**
 * Where a binder item page should redirect (#5377): the slug path
 * `${fullPath}/${itemPaths[locale]}`, or `null` when there is no item address for
 * this language or the address's last segment already is it (no redirect loop).
 */
export function binderItemRedirectPath(opts: {
  slugPath: string
  fullPath: string
  itemPaths?: Record<string, string> | null
  locale: string
}): string | null {
  const segment = firstNonEmpty([(opts.itemPaths ?? {})[opts.locale]])
  const current = String(opts.slugPath).split('/').filter(Boolean).pop()
  return segment && current !== segment ? joinPath(opts.fullPath, segment) : null
}

/**
 * Append a binder item's segment for `loc` (falling back to `fallbackLoc`) to a
 * page path — canonical / hreflang links of an item page (#5377). No `itemPaths`
 * (a plain page) → `path` unchanged.
 */
export function withItemSegment(
  path: string,
  itemPaths: Record<string, string> | null | undefined,
  loc: string,
  fallbackLoc: string,
): string {
  const paths = itemPaths ?? {}
  const segment = firstNonEmpty([paths[loc], paths[fallbackLoc]])
  return segment ? joinPath(path, segment) : path
}
