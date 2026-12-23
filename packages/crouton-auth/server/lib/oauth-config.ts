/**
 * OAuth config split (#5457)
 *
 * The module's merged config used to land whole in `runtimeConfig.public.crouton.auth`,
 * so every OAuth `clientSecret` shipped to the browser in `__NUXT__.config`.
 * These pure helpers split it:
 * - `toPublicAuthConfig` — the public copy keeps only the provider NAMES
 *   (`methods.oauth = { github: {} }`); the browser only needs `Object.keys`.
 * - `toServerOAuthConfig` — the full provider settings, written to the server-only
 *   `runtimeConfig.auth.oauth`. `clientId`/`clientSecret` always exist (default `''`)
 *   so `NUXT_AUTH_OAUTH_<PROVIDER>_CLIENT_SECRET` can fill them at run time
 *   (Nuxt only overrides keys that already exist).
 * - `mergeServerOAuth` — on the server, rebuild the full config for `createAuth`.
 *
 * No Nuxt imports: `module.ts` bundles this file and the server imports it directly.
 * Lives in `server/lib` (not `shared/utils`) so it is not auto-imported into apps.
 */
import type {
  CroutonAuthConfig,
  OAuthConfig,
  PublicCroutonAuthConfig,
  ServerOAuthProviderConfig
} from '../../types/config.ts'

type ProviderMap = Record<string, object | undefined>

/** `{ a: x, b: y }` → `{ a: fn(x, 'a'), b: fn(y, 'b') }` */
function mapProviders<T>(providers: ProviderMap, fn: (settings: object, name: string) => T): Record<string, T> {
  return Object.fromEntries(
    Object.entries(providers).map(([name, settings]) => [name, fn(settings ?? {}, name)])
  )
}

/** A copy of `config` whose `methods.oauth` is replaced (only when it had one). */
function withOAuth<C extends { methods?: object }>(config: C, oauth: unknown): C {
  if (!config.methods || !oauth) return { ...config }
  return { ...config, methods: { ...config.methods, oauth } }
}

/**
 * The browser-safe copy of the auth config: OAuth providers by name only.
 * Returns a new object; never mutates the input.
 */
export function toPublicAuthConfig(config: CroutonAuthConfig): PublicCroutonAuthConfig {
  const copy = structuredClone(config)
  const oauth = copy.methods?.oauth
  const names = oauth && mapProviders(oauth, () => ({}))
  return withOAuth(copy, names) as PublicCroutonAuthConfig
}

/**
 * The server-only OAuth settings, one entry per provider. `clientId` and
 * `clientSecret` are always present (empty string when not set at build time).
 */
function toServerOAuthConfig(oauth: OAuthConfig = {}): Record<string, ServerOAuthProviderConfig> {
  return mapProviders(oauth, (settings) => {
    const s = structuredClone(settings) as Partial<ServerOAuthProviderConfig>
    return { ...s, clientId: s.clientId ?? '', clientSecret: s.clientSecret ?? '' }
  })
}

/**
 * The `oauth` entry for server-only `runtimeConfig.auth` — `{}` when the app
 * configures no OAuth provider (so no empty `oauth` key is added).
 */
export function serverOAuthRuntimeConfig(config: CroutonAuthConfig): { oauth?: Record<string, ServerOAuthProviderConfig> } {
  const oauth = toServerOAuthConfig(config.methods?.oauth)
  return Object.keys(oauth).length > 0 ? { oauth } : {}
}

/**
 * Rebuild the full config on the server: the names-only public copy plus the
 * server-only OAuth settings. Returns a new object (the Nitro runtime config is
 * frozen — never mutate it).
 */
export function mergeServerOAuth(
  publicAuth: PublicCroutonAuthConfig | CroutonAuthConfig,
  serverOAuth: ProviderMap = {}
): CroutonAuthConfig {
  const publicOAuth: ProviderMap = publicAuth.methods?.oauth ?? {}
  const union = { ...publicOAuth, ...serverOAuth }
  const merged = mapProviders(union, (_, name) => ({ ...publicOAuth[name], ...serverOAuth[name] }))
  const hasProviders = Object.keys(merged).length > 0
  return withOAuth(publicAuth, hasProviders && merged) as CroutonAuthConfig
}
