/// <reference path="../crouton-hooks.d.ts" />
/**
 * Better Auth Instance Factory
 *
 * Creates and configures a Better Auth instance based on @crouton/auth configuration.
 * Supports SQLite (NuxtHub D1) with Drizzle adapter.
 *
 * @example
 * ```typescript
 * // In a Nitro plugin
 * import { createAuth } from '../lib/auth'
 *
 * const auth = createAuth(config, db)
 * ```
 */
import { betterAuth } from 'better-auth'
import { APIError } from 'better-auth/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { organization, twoFactor, magicLink, admin, haveIBeenPwned, jwt, type TwoFactorOptions } from 'better-auth/plugins'
import { i18n } from '@better-auth/i18n'
import { mcp } from '@better-auth/mcp'
import { mcpScopes } from './mcp-scopes'
import { resolveMcpScopes } from '../../shared/utils/mcp-scopes'
import { mcpClientCleanup } from './mcp-oauth'
import { passkey } from '@better-auth/passkey'
import { sql } from 'drizzle-orm'
import { useNitroApp, useEvent } from 'nitropack/runtime'
import { isSuperAdminUser } from '../../shared/utils/auth'
import { resolveInitialOrgId, getOrgBySlug } from './session-org'
import { buildAccessControl, setAccessControl, type CroutonAccessControl } from './access'
import { buildAuthHooks, seedTeamAdminRole } from './team-admin-role'
import { getOwnerEmail, isOwnerEmail, defaultTeamRole, mayWarnNoOwner, markWarnedNoOwner } from './owner-email'
import type { BetterAuthOptions } from 'better-auth'
import type { DrizzleD1Database } from 'drizzle-orm/d1'
import type {
  CroutonAuthConfig,
  SessionConfig,
  PasswordConfig,
  PasskeyConfig,
  TwoFactorConfig,
  OAuthConfig,
  GitHubOAuthConfig,
  GoogleOAuthConfig,
  DiscordOAuthConfig,
  OAuthProviderConfig
} from '../../types/config'

// Type declarations for browser APIs used in WebAuthn helper functions
// These helpers are intended for client-side use only
declare const window: Window | undefined
declare const PublicKeyCredential: {
  isConditionalMediationAvailable?: () => Promise<boolean>
} | undefined
interface WebAuthnNavigator {
  credentials?: unknown
}
declare const navigator: WebAuthnNavigator | undefined

/**
 * Database provider type
 */
export type DatabaseProvider = 'sqlite' | 'pg' | 'mysql'

/**
 * Options for creating the auth instance
 */
export interface CreateAuthOptions {
  /** @crouton/auth configuration */
  config: CroutonAuthConfig
  /** Drizzle database instance */
  db: DrizzleD1Database<Record<string, unknown>>
  /** Database provider (default: 'sqlite') */
  provider?: DatabaseProvider
  /** Better Auth secret for session encryption */
  secret: string
  /** Application base URL */
  baseURL: string
  /** Optional Drizzle schema for custom table names */
  schema?: Record<string, unknown>
  /**
   * Require a verified e-mail before password sign-in, and send the
   * verification e-mail on sign-up (#3141). Default `false`. `useServerAuth`
   * sets it from `isEmailVerificationRequired(runtimeConfig)` — on exactly when
   * the app can send e-mail (crouton-email installed).
   */
  requireEmailVerification?: boolean
  /**
   * Crouton actions → Better Auth access control (#4104). `useServerAuth`
   * builds it from every layer's `croutonActions` + `teams.roles`. When left
   * out, it is built from `config.teams.roles` and the built-in actions.
   */
  access?: CroutonAccessControl
}

/**
 * Can this app send e-mail? True only when the crouton-email layer is installed —
 * it is the only package that defines `runtimeConfig.public.crouton.email` (#3141).
 * Apps without it keep instant sign-up, since a verification e-mail could never
 * arrive there.
 */
export function isEmailVerificationRequired(runtimeConfig: unknown): boolean {
  return !!(runtimeConfig as { public?: { crouton?: { email?: unknown } } } | undefined)?.public?.crouton?.email
}

/**
 * Create a Better Auth instance configured for @crouton/auth
 *
 * This factory function creates a Better Auth instance with:
 * - Drizzle adapter for database operations
 * - Session configuration from @crouton/auth config
 * - Email/password authentication (configurable); a password reset signs out
 *   every session, and with `requireEmailVerification` sign-up needs a
 *   verified e-mail before password sign-in (#3141)
 * - Base configuration that can be extended with plugins
 *
 * @param options - Configuration options
 * @returns Configured Better Auth instance
 */
export function createAuth(options: CreateAuthOptions) {
  const {
    config,
    db,
    provider = 'sqlite',
    secret,
    baseURL,
    schema,
    requireEmailVerification = false
  } = options

  // One access-control definition for the organization plugin and can() (#4104).
  const access = options.access ?? buildAccessControl({ roles: config.teams?.roles })
  setAccessControl(access)

  // Build Better Auth configuration
  const authConfig: BetterAuthOptions = {
    // Database adapter
    database: drizzleAdapter(db, {
      provider,
      ...(schema && { schema })
    }),

    // Base URL for callbacks
    baseURL,

    // Secret for session encryption
    secret,

    // Email and password configuration
    emailAndPassword: buildEmailPasswordConfig(config, requireEmailVerification),

    // Email verification (changeEmail; and, with crouton-email, sign-up — #3141)
    emailVerification: {
      sendVerificationEmail: (args: AuthEmailArgs) => sendAuthEmail(config, 'verification', args),
      // Must follow the signal: better-auth uses `sendOnSignUp ?? requireEmailVerification`,
      // so a hard-coded `false` would require verification but never send the e-mail.
      sendOnSignUp: requireEmailVerification,
      // An unverified user who tries to sign in gets a fresh link — the resend
      // button on /auth/verify-email needs a session they cannot get.
      sendOnSignIn: requireEmailVerification,
      // The link signs them in and lands on the sign-up callbackURL (e.g. an invite page).
      autoSignInAfterVerification: true
    },

    // User configuration (changeEmail)
    user: buildUserConfig(config),

    // OAuth/Social providers configuration
    socialProviders: buildSocialProvidersConfig(config.methods?.oauth, baseURL),

    // Session configuration
    session: buildSessionConfig(config.session),

    // Rate limiting (#3142): one counter per client IP in the shared D1 table, so
    // every Worker isolate sees the same count. better-auth's built-in limits are
    // returned unchanged.
    // - The three session/org READS the app makes on every page (SSR + client) are
    //   not counted: each counted request costs a D1 read + write, and a 429 there
    //   turns into a null session (the user looks signed out). They carry no
    //   credentials, so they aren't a password-guessing target.
    // - A request without cf-connecting-ip (local dev, e2e, self-hosted without
    //   Cloudflare) is never limited, so those requests don't all share one counter.
    // Order matters: better-auth uses the FIRST key that matches, so the exact
    // read paths must come before '/**'.
    rateLimit: {
      enabled: true,
      storage: 'database',
      customRules: {
        '/get-session': false,
        '/organization/get-full-organization': false,
        '/organization/list': false,
        '/**': (request: Request, current: { window: number, max: number }) =>
          request.headers.get('cf-connecting-ip') ? current : false
      }
    },

    // Advanced options
    advanced: {
      // Generate secure IDs - moved to database config in Better Auth 1.4.x
      database: {
        generateId: () => crypto.randomUUID()
      },
      // Real client IP (#3142): Cloudflare sets cf-connecting-ip and a client
      // can't forge it. x-forwarded-for is deliberately not trusted.
      ipAddress: {
        ipAddressHeaders: ['cf-connecting-ip']
      },
      // Auth e-mails send after the answer (#5419), so a reset takes the same
      // time whether or not the address has an account (no timing leak).
      backgroundTasks: {
        handler: runAuthTaskInBackground
      }
    },

    // Trusted origins for CORS/CSRF protection.
    // Passed as a function so the static list (baseURL origin, dev localhost,
    // BETTER_AUTH_TRUSTED_ORIGINS) is always joined by the origin the request
    // was actually served from. A browser login is same-origin, so it works on
    // any host the app runs on — the custom domain (kassa.friendlyinter.net),
    // *.pages.dev preview URLs, the kassa.local venue host — with no dependency
    // on BETTER_AUTH_URL / a dashboard env var being set, and without the cached
    // auth instance locking the list to whichever host initialized it first.
    // Still CSRF-safe: a cross-site attack carries a foreign Origin header that
    // won't match the request's own host (same guarantee as Better Auth's own
    // request-derived baseURL trust).
    trustedOrigins: (request?: Request) => {
      const origins = buildTrustedOrigins(baseURL)
      if (request) {
        try {
          origins.push(new URL(request.url).origin)
        } catch {
          // Malformed request URL — fall back to the static list.
        }
      }
      return origins
    },

    // Plugins - Organization (Teams), Passkey, and 2FA support
    plugins: buildPlugins(config, baseURL, config.debug, db, access),

    // The team's admin row (#4130): seeded on first use, only the owner edits it,
    // nobody renames or deletes it (server/lib/team-admin-role.ts).
    hooks: buildAuthHooks(access, db),

    // Database hooks for single-tenant mode (auto-add users to default org)
    databaseHooks: buildDatabaseHooks(config, db, access)
  }

  // Create and return the Better Auth instance
  return betterAuth(authConfig)
}

/**
 * Build email/password configuration from @crouton/auth config
 */
function buildEmailPasswordConfig(
  config: CroutonAuthConfig,
  requireEmailVerification = false
): BetterAuthOptions['emailAndPassword'] {
  const passwordConfig = config.methods?.password

  // Check if password auth is enabled
  if (passwordConfig === false) {
    return { enabled: false }
  }

  // Default to enabled
  if (passwordConfig === undefined || passwordConfig === true) {
    return {
      enabled: true,
      autoSignIn: true,
      minPasswordLength: 8,
      requireEmailVerification,
      // A reset signs out every session, everywhere (#3141).
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: (args: AuthEmailArgs) => sendAuthEmail(config, 'password-reset', args)
    }
  }

  // Custom password configuration
  const customConfig = passwordConfig as PasswordConfig
  return {
    enabled: customConfig.enabled !== false,
    autoSignIn: true,
    minPasswordLength: customConfig.minLength ?? 8,
    requireEmailVerification,
    // A reset signs out every session, everywhere (#3141).
    revokeSessionsOnPasswordReset: true,
    // Password reset
    sendResetPassword: customConfig.resetEnabled !== false
      ? (args: AuthEmailArgs) => sendAuthEmail(config, 'password-reset', args)
      : undefined
  }
}

/**
 * Better Auth's background-task handler (#5419): the auth request answers at once
 * and the e-mail send finishes after it, so a reset or verification answer takes
 * the same time whether or not the address has an account.
 * Better Auth has already attached a .catch that logs, so the promise never rejects.
 */
function runAuthTaskInBackground(promise: Promise<unknown>): void {
  let event: { waitUntil?: (p: Promise<unknown>) => void } | undefined
  try { event = useEvent() as typeof event } catch {}
  if (event?.waitUntil) {
    // Worker: keep the send alive after the answer
    event.waitUntil(promise)
    return
  }
  // No request (a script, a test): nothing to hand it to. In Node a pending
  // promise still runs to the end, and there is no Worker to stop it.
}

interface AuthEmailArgs { user: { email: string, name?: string }, url: string }

/**
 * Hand a verification / password-reset e-mail to the `crouton:auth:email` hook (crouton-email
 * sends it). Logs the link in debug mode; a failed send never fails the auth flow.
 */
async function sendAuthEmail(
  config: CroutonAuthConfig,
  type: 'verification' | 'password-reset',
  { user, url }: AuthEmailArgs
): Promise<void> {
  if (config.debug) {
    console.log(`[crouton/auth] ${type === 'verification' ? 'Verification' : 'Password reset'} email for ${user.email}: ${url}`)
  }
  let _event: any; try { _event = useEvent() } catch {}
  await useNitroApp().hooks.callHook('crouton:auth:email', {
    _event,
    type,
    to: user.email,
    url,
    userName: user.name
  }).catch(() => {})
}

/**
 * Build user configuration including changeEmail support
 */
function buildUserConfig(_config: CroutonAuthConfig): BetterAuthOptions['user'] {
  return {
    changeEmail: {
      enabled: true
    },
    additionalFields: {
      superAdmin: {
        type: 'boolean',
        required: false,
        defaultValue: false,
        input: false
      },
      banned: {
        type: 'boolean',
        required: false,
        defaultValue: false,
        input: false
      },
      bannedReason: {
        type: 'string',
        required: false,
        input: false
      },
      bannedUntil: {
        type: 'date',
        required: false,
        input: false
      }
    }
  }
}

/**
 * Build trusted origins for CORS/CSRF protection
 *
 * Better Auth validates the Origin header against trusted origins.
 * This function generates the list based on the baseURL and
 * includes localhost variants for development.
 *
 * @param baseURL - Application base URL
 * @returns Array of trusted origin URLs
 */
function buildTrustedOrigins(baseURL: string): string[] {
  const origins: Set<string> = new Set()

  // Add the configured baseURL origin
  try {
    const url = new URL(baseURL)
    origins.add(url.origin)

    // For Cloudflare Pages, add wildcard to cover preview deployment URLs
    // e.g., https://bike-sheds.pages.dev → https://*.bike-sheds.pages.dev
    if (url.hostname.endsWith('.pages.dev')) {
      origins.add(`https://*.${url.hostname}`)
    }
  } catch {
    // If baseURL is invalid, just add it as-is
    origins.add(baseURL)
  }

  // In development, add common localhost variants
  if (process.env.NODE_ENV !== 'production') {
    // Add localhost with development ports (3000-3020 for dynamic port assignment)
    for (let port = 3000; port <= 3020; port++) {
      origins.add(`http://localhost:${port}`)
      origins.add(`http://127.0.0.1:${port}`)
    }
    // Also add other common dev ports
    for (const port of ['4000', '5000', '8080']) {
      origins.add(`http://localhost:${port}`)
      origins.add(`http://127.0.0.1:${port}`)
    }

    // Add local network IPs for Pi worker / device testing
    for (let port = 3000; port <= 3010; port++) {
      origins.add(`http://192.168.0.157:${port}`)
    }
  }

  // Add custom trusted origins from env (comma-separated). Applies in
  // production too — required when a custom domain fronts a Pages project
  // (e.g. kassa.friendlyinter.net alongside fanfare.pages.dev): the
  // baseURL-derived origin only covers the host the auth instance was
  // created with.
  const extraOrigins = process.env.BETTER_AUTH_TRUSTED_ORIGINS
  if (extraOrigins) {
    for (const origin of extraOrigins.split(',')) {
      origins.add(origin.trim())
    }
  }

  return Array.from(origins)
}

/**
 * Build session configuration from @crouton/auth config
 */
function buildSessionConfig(sessionConfig?: SessionConfig): BetterAuthOptions['session'] {
  const defaults = {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // 1 day
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60 // 5 minutes
    }
  }

  if (!sessionConfig) {
    return defaults
  }

  return {
    expiresIn: sessionConfig.expiresIn ?? defaults.expiresIn,
    updateAge: sessionConfig.updateAge ?? defaults.updateAge,
    cookieCache: defaults.cookieCache
  }
}

// ============================================================================
// Database Hooks for Automatic Team Creation
// ============================================================================

/**
 * Build database hooks for automatic team creation
 *
 * These hooks automatically:
 *
 * **defaultTeamSlug (company app pattern):**
 * 1. Create the default organization on the first sign-up or sign-in (lazy creation)
 * 2. Add every user to it on sign-up and on every sign-in (`session.create.before`, #3786)
 * 3. Set the default organization as active for new sessions
 *
 * **autoCreateOnSignup (personal workspace pattern):**
 * 1. Create a personal organization for each new user on signup
 * 2. Make the user the owner of their personal organization
 * 3. Set the personal organization as active for new sessions
 *
 * **Always (no `teams` config required, #1703):**
 * Every new session gets an `activeOrganizationId` via `session.create.before`
 * — falling back to the user's first membership. Previously this whole block
 * was skipped unless `defaultTeamSlug` or `autoCreateOnSignup` was set, which
 * meant no app in the repo ever got it and every session started org-less.
 *
 * Side effect of always registering: `user.create.after` now fires for apps
 * with no `teams` config too, so they start emitting the
 * `crouton:operation` / `auth:user:registered` event on signup where they
 * previously emitted nothing. Its two team-creation branches still no-op
 * without the flags, so the only new behaviour is that event.
 *
 * @param config - @crouton/auth configuration
 * @param db - Drizzle database instance
 * @returns Database hooks configuration
 */
/**
 * Invite-only sign-up gate (#3340) — the `user.create.before` hook.
 *
 * better-auth runs `user.create.before` for EVERY user creation (email +
 * password, magic link, OAuth first sign-in — they all go through its shared
 * `createWithHooks`), so this one hook closes every sign-up path.
 *
 * - `signup !== 'invite'` → allowed (the default; other apps unchanged).
 * - No `ctx.request` → allowed: a trusted server-side `auth.api.*` call that
 *   didn't come through the HTTP handler (e.g. crouton-admin's super-admin
 *   "create user" route calls `auth.api.signUpEmail` with no headers).
 * - The site owner's e-mail (`CROUTON_OWNER_EMAIL`, server-only env, read per
 *   request — #5192) → allowed without an invitation.
 * - Otherwise the email must have a pending, unexpired invitation, else
 *   403 `SIGNUP_INVITE_ONLY`. On that refusal, when no owner e-mail is set and
 *   the default team has no owner yet, a one-time warning says nobody can
 *   create the first account.
 *
 * The lookup goes through better-auth's adapter (not raw SQL) because
 * `invitation.expiresAt` is stored in unix SECONDS; the adapter hands back a
 * Date, so the comparison is unit-safe (same lookup as better-auth's own
 * `findPendingInvitation`).
 *
 * Known gap: a pending invitation doesn't prove the person owns the mailbox —
 * whoever knows an invited address can register it first (#3138). With
 * crouton-email installed (e-mail verification on, #3141) that pre-registered
 * account can't sign in until the mailbox owner verifies it.
 */
export function signupGate(config: Pick<CroutonAuthConfig, 'signup' | 'teams'>) {
  return async (user: { email: string }, ctx?: any): Promise<void> => {
    if (!gateApplies(config, ctx)) return

    const email = normalizeEmail(user.email)
    const ownerEmail = getOwnerEmail()
    if (await mayCreateAccount(email, ownerEmail, ctx)) return

    await warnIfNoOwner(config, ctx, ownerEmail)
    throw new APIError('FORBIDDEN', {
      message: 'Sign-up is by invitation only',
      code: 'SIGNUP_INVITE_ONLY'
    })
  }
}

/** Invite-only, and the creation came through the HTTP handler (not a trusted server call). */
function gateApplies(config: Pick<CroutonAuthConfig, 'signup'>, ctx?: any): boolean {
  return config.signup === 'invite' && !!ctx?.request
}

function normalizeEmail(email: unknown): string {
  return String(email ?? '').toLowerCase()
}

/** The owner e-mail (#5192), or an e-mail with a pending, unexpired invitation. */
async function mayCreateAccount(email: string, ownerEmail: string | undefined, ctx: any): Promise<boolean> {
  return isOwnerEmail(email, ownerEmail) || await hasValidInvitation(email, ctx)
}

async function hasValidInvitation(email: string, ctx: any): Promise<boolean> {
  const rows: Array<{ expiresAt: Date | string | number }> = await ctx.context.adapter.findMany({
    model: 'invitation',
    where: [
      { field: 'email', value: email },
      { field: 'status', value: 'pending' }
    ]
  })
  const now = new Date()
  return rows.some(r => new Date(r.expiresAt) > now)
}

/**
 * Invite-only + default team + no owner yet + no CROUTON_OWNER_EMAIL → nobody
 * can ever create the first account. Say so once (#5192). Runs only on the
 * refusal path, so the normal sign-up path pays nothing.
 */
async function warnIfNoOwner(config: Pick<CroutonAuthConfig, 'teams'>, ctx: any, ownerEmail: string | undefined): Promise<void> {
  const slug = config.teams?.defaultTeamSlug
  if (!mayWarnNoOwner(ownerEmail, slug)) return
  // A diagnostic must never change the refusal itself — a failed lookup counts as "has an owner"
  const hasOwner = await teamHasOwner(ctx, slug!).catch(() => true)
  if (hasOwner) return
  markWarnedNoOwner()
  console.warn('[crouton/auth] CROUTON_OWNER_EMAIL is not set: nobody can create the first account')
}

/** The team with this slug exists and has an `owner` member (a missing team has none). */
async function teamHasOwner(ctx: any, slug: string): Promise<boolean> {
  const org = await ctx.context.adapter.findOne({
    model: 'organization',
    where: [{ field: 'slug', value: slug }]
  })
  if (!org) return false
  const owners: unknown[] = await ctx.context.adapter.findMany({
    model: 'member',
    where: [
      { field: 'organizationId', value: org.id },
      { field: 'role', value: 'owner' }
    ]
  })
  return owners.length > 0
}

function buildDatabaseHooks(
  config: CroutonAuthConfig,
  db: DrizzleD1Database<Record<string, unknown>>,
  access?: CroutonAccessControl
): BetterAuthOptions['databaseHooks'] {
  const teams = config.teams ?? {}
  const hasDefaultTeam = !!teams.defaultTeamSlug
  const hasAutoCreate = !!teams.autoCreateOnSignup

  const appName = config.appName ?? 'Default Workspace'

  return {
    user: {
      create: {
        // Invite-only sign-up (#3340) — no-op unless `signup: 'invite'`.
        before: signupGate(config),
        after: async (user) => {
          // Emit operation event for new user registration
          useNitroApp().hooks.callHook('crouton:operation', {
            type: 'auth:user:registered',
            source: 'crouton-auth',
            userId: user.id,
            metadata: { email: user.email },
            timestamp: Date.now()
          }).catch(() => {})

          // Handle default team (company app pattern)
          if (hasDefaultTeam) {
            const defaultTeamSlug = teams.defaultTeamSlug!
            // 1. Ensure default org exists (lazy creation)
            await ensureDefaultOrgExists(db, defaultTeamSlug, appName, access)

            // 2. Add user to default org as member
            await addUserToDefaultOrg(db, user.id, defaultTeamSlug)

            if (config.debug) {
              console.log(`[crouton/auth] User ${user.email} added to default org (slug: ${defaultTeamSlug})`)
            }
          }

          // Handle auto-create personal workspace
          if (hasAutoCreate) {
            const orgId = await createPersonalOrg(db, user.id, user.name, user.email, config.appName, access)

            if (config.debug) {
              console.log(`[crouton/auth] Personal org ${orgId} created for user ${user.email}`)
            }
          }
        }
      }
    },
    session: {
      create: {
        // MUST be `before`, not `after` (#1703). better-auth runs `create.after`
        // through queueAfterTransactionHook — deferred — so the in-memory session
        // handed to setSessionCookie would still carry activeOrganizationId: null,
        // and the cookie cache (buildSessionConfig, maxAge 300) would then serve
        // that null for up to five minutes. `before` merges its returned `data`
        // into the record actually created, so it lands in the cookie too.
        before: async (session) => {
          // One-team apps: join the default team on every sign-in, not just at
          // sign-up, so accounts made before `defaultTeamSlug` was set (or removed
          // from the team later) aren't activated into a team they can't use (#3786).
          // Both helpers are idempotent.
          if (hasDefaultTeam) {
            const defaultTeamSlug = teams.defaultTeamSlug!
            try {
              await ensureDefaultOrgExists(db, defaultTeamSlug, appName, access)
              await addUserToDefaultOrg(db, session.userId, defaultTeamSlug)
            } catch (error) {
              // Never block sign-in over the default-team join (#3786)
              console.error(`[crouton/auth] Could not add ${session.userId} to default org "${defaultTeamSlug}":`, error)
            }
          }

          const orgId = await resolveInitialOrgId(db, session.userId, teams)

          if (!orgId) {
            if (config.debug) {
              console.warn(`[crouton/auth] No organization to activate for user ${session.userId}`)
            }
            // Leave the field alone rather than writing an explicit null.
            return
          }

          if (config.debug) {
            console.log(`[crouton/auth] New session for ${session.userId} starts in org ${orgId}`)
          }

          return { data: { ...session, activeOrganizationId: orgId } }
        }
      }
    }
  }
}


/**
 * Ensure the default organization exists (lazy creation)
 *
 * Creates the default organization if it doesn't exist.
 * Called on every sign-up and every sign-in when defaultTeamSlug is set (a cheap slug lookup once the org exists).
 *
 * @param db - Drizzle database instance
 * @param slug - Default team slug from config
 * @param appName - Application name for the default org
 * @param access - Access control; the new org gets its admin row from it (#4130)
 */
async function ensureDefaultOrgExists(
  db: DrizzleD1Database<Record<string, unknown>>,
  slug: string,
  appName: string,
  access?: CroutonAccessControl
): Promise<void> {
  // Check if org exists by slug
  const existing = await getOrgBySlug(db, slug)

  if (!existing) {
    // Create default organization with isDefault flag
    const orgId = crypto.randomUUID()
    const now = new Date().toISOString()
    await db.run(sql`
      INSERT INTO organization (id, name, slug, isDefault, personal, createdAt)
      VALUES (${orgId}, ${appName}, ${slug}, 1, 0, ${now})
    `)
    await seedTeamAdminRole(db, orgId, access)
    console.log(`[crouton/auth] Created default organization "${appName}" (slug: ${slug})`)
  }
}

/**
 * Add a user to the default organization
 *
 * Creates a member record for the user in the default organization.
 * Idempotent - checks if membership already exists before inserting.
 *
 * Role: when `CROUTON_OWNER_EMAIL` is set (server-only env, read per call —
 * #5192), only that e-mail becomes `owner` and everyone else `member`. When it
 * is not set, the first member of the team becomes `owner` (the old rule).
 *
 * @param db - Drizzle database instance
 * @param userId - User ID to add
 * @param slug - Default team slug from config
 */
export async function addUserToDefaultOrg(
  db: DrizzleD1Database<Record<string, unknown>>,
  userId: string,
  slug: string
): Promise<void> {
  // Get the org by slug
  const org = await getOrgBySlug(db, slug)
  if (!org) {
    console.warn(`[crouton/auth] Cannot add user to default org - org with slug "${slug}" not found`)
    return
  }

  // Check if already a member (idempotent)
  const existing = await db.all(sql`
    SELECT id FROM member WHERE organizationId = ${org.id} AND userId = ${userId}
  `)

  if (existing.length === 0) {
    const role = await defaultTeamJoinRole(db, org.id, userId)
    const memberId = crypto.randomUUID()
    const now = new Date().toISOString()
    await db.run(sql`
      INSERT INTO member (id, organizationId, userId, role, createdAt)
      VALUES (${memberId}, ${org.id}, ${userId}, ${role}, ${now})
    `)
  }
}

/** Owner e-mail set → only it becomes owner; otherwise the first joiner does (#5192). */
async function defaultTeamJoinRole(
  db: DrizzleD1Database<Record<string, unknown>>,
  orgId: string,
  userId: string
): Promise<'owner' | 'member'> {
  const memberCount = await db.all<{ count: number }>(sql`
    SELECT COUNT(*) as count FROM member WHERE organizationId = ${orgId}
  `)
  const ownerEmail = getOwnerEmail()
  // Only queried when an owner e-mail is set, so the no-owner path is unchanged
  const email = ownerEmail ? await userEmail(db, userId) : undefined
  return defaultTeamRole({ email, ownerEmail, memberCount: memberCount[0]?.count ?? 0 })
}

async function userEmail(db: DrizzleD1Database<Record<string, unknown>>, userId: string): Promise<string | undefined> {
  const rows = await db.all<{ email: string }>(sql`
    SELECT email FROM "user" WHERE id = ${userId}
  `)
  return rows[0]?.email
}

// ============================================================================
// Personal Mode: Helper Functions
// ============================================================================

/**
 * Create a personal organization for a user
 *
 * Creates an organization specifically for personal mode where:
 * - Each user has exactly one organization
 * - The user is automatically the owner
 * - The organization is marked with personal=true and ownerId (Task 6.2)
 *
 * @param db - Drizzle database instance
 * @param userId - User ID (owner)
 * @param userName - User's name for workspace naming
 * @param userEmail - User's email (fallback for naming)
 * @param _appName - Application name (reserved for metadata)
 * @param access - Access control; the new org gets its admin row from it (#4130)
 * @returns The created organization ID
 */
async function createPersonalOrg(
  db: DrizzleD1Database<Record<string, unknown>>,
  userId: string,
  userName: string | null,
  userEmail: string,
  _appName?: string,
  access?: CroutonAccessControl
): Promise<string> {
  const orgId = crypto.randomUUID()
  const now = new Date().toISOString()

  // Create organization name: "John's Workspace" or "john@email.com's Workspace"
  const displayName = userName || userEmail.split('@')[0]
  const orgName = `${displayName}'s Workspace`

  // Use user ID as slug for uniqueness (slugified)
  const slug = `personal-${userId.substring(0, 8)}`

  // Create the organization with personal and ownerId columns (Task 6.2)
  await db.run(sql`
    INSERT INTO organization (id, name, slug, personal, isDefault, ownerId, createdAt)
    VALUES (${orgId}, ${orgName}, ${slug}, 1, 0, ${userId}, ${now})
  `)
  await seedTeamAdminRole(db, orgId, access)

  // Add user as owner (member with 'owner' role)
  const memberId = crypto.randomUUID()
  await db.run(sql`
    INSERT INTO member (id, organizationId, userId, role, createdAt)
    VALUES (${memberId}, ${orgId}, ${userId}, 'owner', ${now})
  `)

  console.log(`[crouton/auth] Created personal organization "${orgName}" for user (personal mode)`)

  return orgId
}

// ============================================================================
// Plugin Configuration
// ============================================================================

/**
 * Build plugins array based on @crouton/auth configuration
 *
 * Always includes: organization (teams)
 * Conditionally includes: passkey (if enabled), twoFactor (if enabled)
 *
 * @param config - @crouton/auth configuration
 * @param baseURL - Application base URL
 * @param debug - Enable debug logging
 * @param db - Drizzle database instance
 * @returns Array of Better Auth plugins
 */
function buildPlugins(
  config: CroutonAuthConfig,
  baseURL: string,
  debug?: boolean,
  db?: DrizzleD1Database<Record<string, unknown>>,
  access?: CroutonAccessControl
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- typing as BetterAuthPlugin[] widens the tuple betterAuth infers auth.api's plugin endpoints from
  const plugins: any[] = [
    // Organization plugin is always enabled (teams support)
    // Cast to any to work around strict typing - config is validated at runtime
    organization(buildOrganizationConfig(config, db, access) as any),

    // Admin plugin - user management (ban, impersonate, revoke sessions, etc.)
    admin({
      defaultRole: 'user',
      adminRoles: ['admin'],
      // Our columns predate the plugin's names (crouton-admin reads them directly).
      // better-auth 1.7 validates the schema on every request and 500s on a
      // missing field, so map its fields onto ours instead of migrating (#2223).
      schema: {
        user: { fields: { banReason: 'bannedReason', banExpires: 'bannedUntil' } },
        session: { fields: { impersonatedBy: 'impersonatingFrom' } }
      }
    }),

    // Password breach checking via Have I Been Pwned API
    // Only sends first 5 chars of password hash - full password never leaves the server
    //
    // KNOWN ISSUE: The plugin calls getCurrentAuthContext() (AsyncLocalStorage) inside
    // password.hash(). On Cloudflare Workers, ALS context can be lost during certain
    // endpoints (confirmed: /reset-password). Excluding /reset-password from paths
    // doesn't help because getCurrentAuthContext() is called BEFORE the path check.
    // Disabling until better-auth fixes the ALS dependency in the plugin's init() hook.
    // TODO: Re-enable when better-auth fixes haveIBeenPwned for CF Workers
    // haveIBeenPwned(),

    // Internationalized auth error messages
    // Detects locale from header, cookie, or session
    i18n({
      defaultLocale: 'en',
      translations: {
        nl: {
          USER_NOT_FOUND: 'Gebruiker niet gevonden',
          INVALID_EMAIL_OR_PASSWORD: 'Ongeldig e-mailadres of wachtwoord',
          EMAIL_NOT_VERIFIED: 'E-mailadres niet geverifieerd',
          PASSWORD_TOO_SHORT: 'Wachtwoord is te kort',
          PASSWORD_TOO_LONG: 'Wachtwoord is te lang',
          USER_ALREADY_EXISTS: 'Er bestaat al een account met dit e-mailadres',
          SESSION_EXPIRED: 'Sessie verlopen, log opnieuw in',
          INVALID_TOKEN: 'Ongeldige of verlopen token',
          INVALID_EMAIL: 'Ongeldig e-mailadres',
          SOCIAL_ACCOUNT_ALREADY_LINKED: 'Dit sociale account is al gekoppeld',
          FAILED_TO_CREATE_USER: 'Kon gebruiker niet aanmaken',
          PASSWORD_COMPROMISED: 'Dit wachtwoord is gelekt in een datalek. Kies een ander wachtwoord.'
        },
        fr: {
          USER_NOT_FOUND: 'Utilisateur non trouvé',
          INVALID_EMAIL_OR_PASSWORD: 'Email ou mot de passe invalide',
          EMAIL_NOT_VERIFIED: 'Adresse email non vérifiée',
          PASSWORD_TOO_SHORT: 'Le mot de passe est trop court',
          PASSWORD_TOO_LONG: 'Le mot de passe est trop long',
          USER_ALREADY_EXISTS: 'Un compte existe déjà avec cette adresse email',
          SESSION_EXPIRED: 'Session expirée, veuillez vous reconnecter',
          INVALID_TOKEN: 'Jeton invalide ou expiré',
          INVALID_EMAIL: 'Adresse email invalide',
          SOCIAL_ACCOUNT_ALREADY_LINKED: 'Ce compte social est déjà lié',
          FAILED_TO_CREATE_USER: 'Impossible de créer l\'utilisateur',
          PASSWORD_COMPROMISED: 'Ce mot de passe a été compromis dans une fuite de données. Veuillez en choisir un autre.'
        }
      }
    })
  ]

  // Conditionally add passkey plugin
  const passkeyPluginConfig = buildPasskeyConfig(config.methods?.passkeys, baseURL)
  if (passkeyPluginConfig) {
    plugins.push(passkey(passkeyPluginConfig))
  }

  // Conditionally add 2FA plugin
  const twoFactorPluginConfig = buildTwoFactorConfig(config.methods?.twoFactor, config.appName)
  if (twoFactorPluginConfig) {
    plugins.push(twoFactor(twoFactorPluginConfig))
  }

  // Conditionally add magic link plugin
  const magicLinkConfig = config.methods?.magicLink
  if (magicLinkConfig !== false && magicLinkConfig !== undefined) {
    const expiresIn = (typeof magicLinkConfig === 'object' && magicLinkConfig.expiresIn)
      ? magicLinkConfig.expiresIn
      : 300 // 5 minutes default
    plugins.push(magicLink({
      expiresIn,
      sendMagicLink: async ({ email, url }: { email: string, url: string }) => {
        if (debug) {
          console.log(`[crouton/auth] Magic link for ${email}: ${url}`)
        }
        let _event: any; try { _event = useEvent() } catch {}
        await useNitroApp().hooks.callHook('crouton:auth:email', {
          _event,
          type: 'magic-link',
          to: email,
          url
        }).catch(() => {})
      }
    }))
  }

  // Sign-in for Claude and other MCP apps (#4096). `mcp()` IS the OAuth
  // provider (no separate oauthProvider()); jwt() signs its access tokens and
  // serves /jwks. No cimd(): its pinned fetch can't run on Workers (#4120),
  // so clients register through open DCR, rate-limited to 10/min per IP and
  // cleaned up by mcpClientCleanup(). No postLogin / consentReferenceId and
  // no team claim: the token names the user + scopes only; /mcp checks the
  // team on every call.
  if (config.mcpOAuth) {
    plugins.push(
      jwt(),
      mcp(buildMcpOAuthOptions(baseURL, resolveMcpScopes(config.mcpScopes))),
      mcpClientCleanup()
    )
  }

  return plugins
}

/**
 * Options for the `mcp()` sign-in provider (#4096). Exported for tests.
 */
export function buildMcpOAuthOptions(baseURL: string, scopes: string[] = mcpScopes) {
  const base = baseURL.endsWith('/') ? baseURL.slice(0, -1) : baseURL
  return {
    resource: `${base}/mcp`,
    loginPage: '/auth/login',
    consentPage: '/auth/consent',
    // Replaces the library defaults. offline_access is needed for a refresh
    // token (without it the connection dies after the 1-hour access token).
    scopes: ['offline_access', ...scopes],
    allowDynamicClientRegistration: true,
    // Claude is a public client: it registers without a login.
    allowUnauthenticatedClientRegistration: true,
    // 10 registrations per minute per IP (crouton's '/**' rule keeps this
    // per cf-connecting-ip).
    rateLimit: { register: { window: 60, max: 10 } }
  }
}

// ============================================================================
// Passkey (WebAuthn) Configuration
// ============================================================================

/**
 * Build passkey plugin configuration from @crouton/auth config
 *
 * Passkeys provide passwordless authentication using WebAuthn.
 * Supports:
 * - Platform authenticators (fingerprint, Face ID, Windows Hello)
 * - Cross-platform authenticators (hardware security keys)
 * - Conditional UI (autofill support)
 *
 * @param passkeyConfig - Passkey configuration from @crouton/auth
 * @param baseURL - Application base URL for origin
 * @returns Passkey plugin configuration or null if disabled
 */
function buildPasskeyConfig(
  passkeyConfig: boolean | PasskeyConfig | undefined,
  baseURL: string
): PasskeyPluginOptions | null {
  // Check if passkeys are enabled
  if (passkeyConfig === false || passkeyConfig === undefined) {
    return null
  }

  // Parse base URL to get origin and default rpID
  const url = new URL(baseURL)
  const origin = url.origin
  const defaultRpId = url.hostname

  // Use defaults if just `true`
  if (passkeyConfig === true) {
    return {
      rpID: defaultRpId,
      rpName: 'Application',
      origin
    }
  }

  // Custom passkey configuration
  const customConfig = passkeyConfig as PasskeyConfig

  // If explicitly disabled via config object
  if (customConfig.enabled === false) {
    return null
  }

  return {
    rpID: customConfig.rpId ?? defaultRpId,
    rpName: customConfig.rpName ?? 'Application',
    origin,
    // Additional WebAuthn options for credential creation
    authenticatorSelection: {
      // Default to platform authenticators for better UX (fingerprint, Face ID)
      // Users can specify 'cross-platform' for hardware keys
      authenticatorAttachment: undefined, // Allow both platform and cross-platform
      // Require resident key for usernameless authentication
      residentKey: 'preferred',
      // Require user verification (biometric or PIN)
      userVerification: 'preferred'
    }
  }
}

/**
 * Passkey plugin options type
 */
interface PasskeyPluginOptions {
  /** Relying Party ID - typically the domain (e.g., 'example.com') */
  rpID: string
  /** Relying Party Name - human-readable app name */
  rpName: string
  /** Origin URL - server URL without trailing slash */
  origin: string
  /** Authenticator selection criteria */
  authenticatorSelection?: {
    authenticatorAttachment?: 'platform' | 'cross-platform'
    residentKey?: 'required' | 'preferred' | 'discouraged'
    userVerification?: 'required' | 'preferred' | 'discouraged'
  }
}

// ============================================================================
// Two-Factor Authentication (2FA) Configuration
// ============================================================================

/**
 * Build 2FA plugin configuration from @crouton/auth config
 *
 * Two-factor authentication adds an extra layer of security by requiring
 * a second verification step during login.
 *
 * Supports:
 * - TOTP (Time-based One-Time Password) via authenticator apps
 * - Backup codes for account recovery
 * - Trusted device management (skip 2FA on trusted devices)
 *
 * @param twoFactorConfigInput - 2FA configuration from @crouton/auth
 * @param appName - Application name for TOTP issuer
 * @returns 2FA plugin configuration or null if disabled
 */
function buildTwoFactorConfig(
  twoFactorConfigInput: boolean | TwoFactorConfig | undefined,
  appName?: string
): TwoFactorOptions | null {
  // Check if 2FA is enabled
  if (twoFactorConfigInput === false || twoFactorConfigInput === undefined) {
    return null
  }

  // Use defaults if just `true`
  if (twoFactorConfigInput === true) {
    return {
      issuer: appName ?? 'Application',
      // TOTP defaults
      totpOptions: {
        digits: 6,
        period: 30
      },
      // Backup codes defaults
      backupCodeOptions: {
        amount: 10,
        length: 10
      }
    }
  }

  // Custom 2FA configuration
  const customConfig = twoFactorConfigInput as TwoFactorConfig

  // If explicitly disabled via config object
  if (customConfig.enabled === false) {
    return null
  }

  // Build TOTP options if enabled (default: true)
  const totpEnabled = customConfig.totp !== false
  const totpOptions = totpEnabled
    ? {
        digits: 6,
        period: 30
      }
    : undefined

  // Build backup code options
  const backupCodeOptions = {
    amount: customConfig.backupCodesCount ?? 10,
    length: 10
  }

  return {
    issuer: customConfig.issuer ?? appName ?? 'Application',
    // Only include TOTP options if enabled
    ...(totpOptions && { totpOptions }),
    // Always include backup codes
    backupCodeOptions,
    // Skip verification on enable is false by default for security
    skipVerificationOnEnable: false
  } as TwoFactorOptions
}

// TwoFactorOptions type is now imported from 'better-auth/plugins'

// ============================================================================
// 2FA Utility Functions
// ============================================================================

/**
 * Check if 2FA is enabled in the configuration
 *
 * @param config - @crouton/auth configuration
 * @returns True if 2FA is enabled
 */
export function isTwoFactorEnabled(config: CroutonAuthConfig): boolean {
  const twoFactorConfig = config.methods?.twoFactor
  if (twoFactorConfig === undefined || twoFactorConfig === false) {
    return false
  }
  if (twoFactorConfig === true) {
    return true
  }
  return twoFactorConfig.enabled !== false
}

/**
 * Get 2FA configuration details for UI display
 *
 * @param config - @crouton/auth configuration
 * @returns 2FA info for UI or null if disabled
 */
export function getTwoFactorInfo(config: CroutonAuthConfig): TwoFactorInfo | null {
  if (!isTwoFactorEnabled(config)) {
    return null
  }

  const twoFactorConfig = config.methods?.twoFactor
  const customConfig = typeof twoFactorConfig === 'object' ? twoFactorConfig : {}

  return {
    enabled: true,
    hasTotp: customConfig.totp !== false,
    hasTrustedDevices: customConfig.trustedDevices !== false,
    backupCodesCount: customConfig.backupCodesCount ?? 10,
    issuer: customConfig.issuer ?? config.appName ?? 'Application',
    trustedDeviceExpiryDays: customConfig.trustedDeviceExpiry ?? 30
  }
}

/**
 * 2FA info for UI display
 */
export interface TwoFactorInfo {
  /** Whether 2FA is enabled */
  enabled: boolean
  /** Whether TOTP (authenticator app) is available */
  hasTotp: boolean
  /** Whether trusted device management is available */
  hasTrustedDevices: boolean
  /** Number of backup codes generated */
  backupCodesCount: number
  /** Issuer name for authenticator apps */
  issuer: string
  /** How many days a trusted device stays trusted */
  trustedDeviceExpiryDays: number
}

// ============================================================================
// OAuth/Social Providers Configuration
// ============================================================================

/**
 * Better Auth social provider configuration type
 */
type SocialProviderConfig = {
  clientId: string
  clientSecret: string
  scope?: string[]
  redirectURI?: string
  disableSignUp?: boolean
  [key: string]: unknown
}

/**
 * Build social providers configuration from @crouton/auth OAuth config
 *
 * Supports GitHub, Google, Discord as built-in providers,
 * plus additional custom providers.
 *
 * @param oauthConfig - OAuth configuration from @crouton/auth config
 * @param baseURL - Application base URL for callback URLs
 * @returns Better Auth socialProviders configuration
 */
function buildSocialProvidersConfig(
  oauthConfig: OAuthConfig | undefined,
  _baseURL: string // Reserved for future use (custom callback URLs)
): BetterAuthOptions['socialProviders'] {
  if (!oauthConfig) {
    return undefined
  }

  const providers: Record<string, SocialProviderConfig> = {}

  // Configure GitHub OAuth
  if (oauthConfig.github) {
    providers.github = buildGitHubConfig(oauthConfig.github)
  }

  // Configure Google OAuth
  if (oauthConfig.google) {
    providers.google = buildGoogleConfig(oauthConfig.google)
  }

  // Configure Discord OAuth
  if (oauthConfig.discord) {
    providers.discord = buildDiscordConfig(oauthConfig.discord)
  }

  // Configure additional custom providers
  for (const [providerName, providerConfig] of Object.entries(oauthConfig)) {
    // Skip built-in providers (already handled above)
    if (['github', 'google', 'discord'].includes(providerName)) {
      continue
    }

    if (providerConfig) {
      providers[providerName] = buildGenericProviderConfig(providerConfig)
    }
  }

  // Return undefined if no providers configured
  if (Object.keys(providers).length === 0) {
    return undefined
  }

  return providers
}

/**
 * Build GitHub OAuth provider configuration
 *
 * GitHub requires `user:email` scope to access email addresses.
 * By default, this scope is included.
 */
function buildGitHubConfig(config: GitHubOAuthConfig): SocialProviderConfig {
  // GitHub MUST include user:email scope
  const defaultScopes = ['user:email']
  const scopes = config.scopes?.length
    ? [...new Set([...defaultScopes, ...config.scopes])]
    : defaultScopes

  return {
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    scope: scopes,
    disableSignUp: config.allowSignUp === false
  }
}

/**
 * Build Google OAuth provider configuration
 *
 * Google provides email and profile by default.
 * Set accessType to 'offline' to get refresh tokens.
 */
function buildGoogleConfig(config: GoogleOAuthConfig): SocialProviderConfig {
  return {
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    scope: config.scopes,
    disableSignUp: config.allowSignUp === false,
    // Ensure we can get refresh tokens (Google only issues on first consent)
    accessType: 'offline' as const,
    // Always show account selector for better UX
    prompt: 'select_account' as const
  }
}

/**
 * Build Discord OAuth provider configuration
 *
 * Discord provides identify and email scopes by default.
 */
function buildDiscordConfig(config: DiscordOAuthConfig): SocialProviderConfig {
  return {
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    scope: config.scopes,
    disableSignUp: config.allowSignUp === false
  }
}

/**
 * Build generic OAuth provider configuration
 *
 * Used for additional providers beyond GitHub, Google, and Discord.
 * Follows the base OAuthProviderConfig interface.
 */
function buildGenericProviderConfig(config: OAuthProviderConfig): SocialProviderConfig {
  return {
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    scope: config.scopes
  }
}

/**
 * Organization (Teams) Plugin Configuration
 *
 * Maps @crouton/auth config to Better Auth's organization plugin.
 * Uses configuration flags to control behavior:
 *
 * - `allowCreate`: Whether users can create new organizations
 * - `limit`: Maximum organizations per user (0 = unlimited)
 * - `autoCreateOnSignup`: Auto-create personal workspace
 * - `defaultTeamSlug`: Everyone joins this team on sign-up and on sign-in
 */
export function buildOrganizationConfig(
  config: CroutonAuthConfig,
  db?: DrizzleD1Database<Record<string, unknown>>,
  access?: CroutonAccessControl
) {
  const teamsConfig = config.teams ?? {}

  // Determine if users can create organizations
  // If autoCreateOnSignup or defaultTeamSlug is set AND allowCreate is not explicitly true,
  // default to false (users don't create orgs manually in these patterns)
  const hasAutoTeamSetup = teamsConfig.autoCreateOnSignup || teamsConfig.defaultTeamSlug
  const getAllowUserToCreateOrganization = () => {
    if (teamsConfig.allowCreate !== undefined) {
      if (teamsConfig.allowCreate === 'superAdmin') {
        // Only site admins / super admins may create teams
        return isSuperAdminUser
      }
      return teamsConfig.allowCreate
    }
    // Default: false if auto-setup is configured, true otherwise
    return !hasAutoTeamSetup
  }

  // Determine organization limit
  // Better Auth interprets undefined as unlimited, 0 would mean "no orgs allowed"
  const getOrganizationLimit = (): number | undefined => {
    const limit = teamsConfig.limit
    // If limit is 0 or undefined, return undefined (unlimited in Better Auth)
    if (limit === undefined || limit === 0) {
      return undefined
    }
    return limit
  }

  return {
    // Roles carry crouton actions on top of Better Auth's own statements (#4104).
    // A custom `roles` map replaces Better Auth's defaults, so buildAccessControl
    // merges ownerAc/memberAc into each role. `admin` is left out on purpose
    // (#4130): each team stores its own `admin` row (seeded below and by
    // buildAuthHooks), which only the owner may change.
    // Dynamic access control (#4106): each team can add its own roles (stored in
    // `organizationRole`), which Better Auth's hasPermission — and so can() —
    // loads per team. It needs `ac`, so it is tied to `access`.
    ...(access && { ac: access.ac, roles: access.roles, dynamicAccessControl: { enabled: true } }),

    // Organization creation control
    allowUserToCreateOrganization: getAllowUserToCreateOrganization(),

    // Organization limit per user (0 = unlimited)
    organizationLimit: getOrganizationLimit(),

    // Member limit per organization
    membershipLimit: teamsConfig.memberLimit ?? 100,

    // Creator gets "owner" role
    creatorRole: 'owner' as const,

    // Invitation configuration
    invitationExpiresIn: teamsConfig.invitationExpiry ?? 172800, // 48 hours default
    cancelPendingInvitationsOnReInvite: true,
    requireEmailVerificationOnInvitation: teamsConfig.requireEmailVerification ?? false,

    // Send invitation email via Nitro hook
    sendInvitationEmail: async (data: {
      id: string
      email: string
      organization: { name: string, id: string }
      inviter: { user: { name: string, email: string } }
      role: string
      expiresAt: Date
    }) => {
      // Never log the invitee's email or the invite id (#3143) — the id is the
      // secret in the accept link.
      if (config.debug) {
        console.log(`[crouton/auth] Invitation email requested for org "${data.organization.name}"`)
      }
      let _event: any; try { _event = useEvent() } catch {}
      try {
        await useNitroApp().hooks.callHook('crouton:auth:email', {
          _event,
          type: 'invitation',
          to: data.email,
          invitationId: data.id,
          organizationId: data.organization.id,
          organizationName: data.organization.name,
          inviterName: data.inviter.user.name,
          inviterEmail: data.inviter.user.email,
          role: data.role,
          expiresAt: data.expiresAt
        })
      }
      catch (err) {
        console.error('[crouton/auth] crouton:auth:email hook FAILED for invitation:', err)
      }
    },

    // Organization lifecycle hooks
    organizationHooks: buildOrganizationHooks(config, db, access)
  }
}

/**
 * Build organization lifecycle hooks
 */
function buildOrganizationHooks(
  config: CroutonAuthConfig,
  db?: DrizzleD1Database<Record<string, unknown>>,
  access?: CroutonAccessControl
) {
  const teams = config.teams ?? {}

  return {
    // After organization is created
    afterCreateOrganization: async (ctx: {
      organization: { id: string, name: string, slug: string }
      user: { id: string, name: string }
    }) => {
      // Set ownerId on the organization (Better Auth doesn't do this automatically)
      if (db) {
        try {
          await db.run(sql`
            UPDATE organization SET ownerId = ${ctx.user.id} WHERE id = ${ctx.organization.id}
          `)
          if (config.debug) {
            console.log(`[crouton/auth] Set ownerId ${ctx.user.id} on organization ${ctx.organization.id}`)
          }
        } catch (e) {
          console.error(`[crouton/auth] Failed to set ownerId on organization:`, e)
        }
        // The team's own admin row, from the config template (#4130).
        if (access) await seedTeamAdminRole(db, ctx.organization.id, access)
      }

      // Emit operation event for team creation
      useNitroApp().hooks.callHook('crouton:operation', {
        type: 'auth:team:created',
        source: 'crouton-auth',
        teamId: ctx.organization.id,
        userId: ctx.user.id,
        metadata: { teamName: ctx.organization.name },
        timestamp: Date.now()
      }).catch(() => {})

      if (config.debug) {
        console.log(`[crouton/auth] Organization created:`, {
          id: ctx.organization.id,
          name: ctx.organization.name,
          slug: ctx.organization.slug,
          ownerId: ctx.user.id
        })
      }
    },

    // After member is added
    afterAddMember: async (ctx: {
      member: { id: string, role: string }
      user: { id: string, name: string, email: string }
      organization: { id: string, name: string }
    }) => {
      // Emit operation event for member addition
      useNitroApp().hooks.callHook('crouton:operation', {
        type: 'auth:team:member-added',
        source: 'crouton-auth',
        teamId: ctx.organization.id,
        userId: ctx.user.id,
        metadata: { role: ctx.member.role },
        timestamp: Date.now()
      }).catch(() => {})

      if (config.debug) {
        console.log(`[crouton/auth] Member added:`, {
          userId: ctx.user.id,
          organizationId: ctx.organization.id,
          role: ctx.member.role
        })
      }
    },

    // After member is removed
    afterRemoveMember: async (ctx: {
      member: { id: string, role: string }
      user: { id: string, name: string, email: string }
      organization: { id: string, name: string }
    }) => {
      // Emit operation event for member removal
      useNitroApp().hooks.callHook('crouton:operation', {
        type: 'auth:team:member-removed',
        source: 'crouton-auth',
        teamId: ctx.organization.id,
        userId: ctx.user.id,
        metadata: {},
        timestamp: Date.now()
      }).catch(() => {})

      if (config.debug) {
        console.log(`[crouton/auth] Member removed:`, {
          userId: ctx.user.id,
          organizationId: ctx.organization.id
        })
      }
    },

    // Before creating invitation - validate based on config
    beforeCreateInvitation: async (ctx: {
      invitation: { email: string, role: string, expiresAt: Date }
      organization: { id: string, slug?: string }
    }) => {
      // If defaultTeamSlug is set, only allow invitations for that team
      // (This is the "company app" pattern where everyone belongs to one org)
      if (teams.defaultTeamSlug && !teams.allowCreate) {
        // We need to check if this org is the default one
        // Since we only have the ID, we can't easily compare to slug here
        // This validation is best done at the API route level
        // For now, we just apply the default role
      }

      // Apply default role if configured
      const defaultRole = teams.defaultRole ?? 'member'
      return {
        data: {
          ...ctx.invitation,
          role: ctx.invitation.role || defaultRole
        }
      }
    }
  }
}

// ============================================================================
// OAuth Provider Utilities
// ============================================================================

/**
 * Supported OAuth provider names
 */
export type SupportedOAuthProvider = 'github' | 'google' | 'discord' | string

/**
 * OAuth provider info for UI display
 */
export interface OAuthProviderInfo {
  /** Provider identifier */
  id: SupportedOAuthProvider
  /** Display name */
  name: string
  /** Icon name (for Nuxt UI icons) */
  icon: string
  /** Brand color (hex) */
  color: string
}

/**
 * Built-in OAuth provider metadata
 */
const BUILTIN_PROVIDERS: Record<string, Omit<OAuthProviderInfo, 'id'>> = {
  github: {
    name: 'GitHub',
    icon: 'i-lucide-github',
    color: '#24292e'
  },
  google: {
    name: 'Google',
    icon: 'i-simple-icons-google',
    color: '#4285f4'
  },
  discord: {
    name: 'Discord',
    icon: 'i-simple-icons-discord',
    color: '#5865f2'
  }
}

/**
 * Get list of configured OAuth providers from config
 *
 * @param oauthConfig - OAuth configuration
 * @returns Array of configured provider info for UI display
 */
export function getConfiguredOAuthProviders(
  oauthConfig: OAuthConfig | undefined
): OAuthProviderInfo[] {
  if (!oauthConfig) {
    return []
  }

  const providers: OAuthProviderInfo[] = []

  for (const [providerId, providerConfig] of Object.entries(oauthConfig)) {
    if (!providerConfig) continue

    const builtin = BUILTIN_PROVIDERS[providerId]
    if (builtin) {
      providers.push({
        id: providerId,
        ...builtin
      })
    } else {
      // Custom provider - use ID as name, generic icon
      providers.push({
        id: providerId,
        name: providerId.charAt(0).toUpperCase() + providerId.slice(1),
        icon: 'i-lucide-key-round',
        color: '#6b7280'
      })
    }
  }

  return providers
}

/**
 * Check if a specific OAuth provider is configured
 *
 * @param oauthConfig - OAuth configuration
 * @param provider - Provider name to check
 * @returns True if the provider is configured
 */
export function isOAuthProviderConfigured(
  oauthConfig: OAuthConfig | undefined,
  provider: string
): boolean {
  if (!oauthConfig) return false
  const config = oauthConfig[provider]
  return !!config && !!config.clientId && !!config.clientSecret
}

/**
 * Get the OAuth callback URL for a provider
 *
 * Better Auth uses the pattern: /api/auth/callback/{provider}
 *
 * @param baseURL - Application base URL
 * @param provider - Provider name
 * @returns Full callback URL
 */
export function getOAuthCallbackURL(baseURL: string, provider: string): string {
  const base = baseURL.endsWith('/') ? baseURL.slice(0, -1) : baseURL
  return `${base}/api/auth/callback/${provider}`
}

// ============================================================================
// Passkey Utilities
// ============================================================================

/**
 * Check if passkeys are enabled in the configuration
 *
 * @param config - @crouton/auth configuration
 * @returns True if passkeys are enabled
 */
export function isPasskeyEnabled(config: CroutonAuthConfig): boolean {
  const passkeyConfig = config.methods?.passkeys
  if (passkeyConfig === undefined || passkeyConfig === false) {
    return false
  }
  if (passkeyConfig === true) {
    return true
  }
  return passkeyConfig.enabled !== false
}

/**
 * Get passkey configuration details for UI display
 *
 * @param config - @crouton/auth configuration
 * @returns Passkey info for UI or null if disabled
 */
export function getPasskeyInfo(config: CroutonAuthConfig): PasskeyInfo | null {
  if (!isPasskeyEnabled(config)) {
    return null
  }

  const passkeyConfig = config.methods?.passkeys
  const customConfig = typeof passkeyConfig === 'object' ? passkeyConfig : {}

  return {
    enabled: true,
    rpName: customConfig.rpName ?? 'Application',
    conditionalUI: customConfig.conditionalUI !== false,
    supportsAutofill: customConfig.conditionalUI !== false
  }
}

/**
 * Passkey info for UI display
 */
export interface PasskeyInfo {
  /** Whether passkeys are enabled */
  enabled: boolean
  /** Relying Party Name (app name shown in browser dialogs) */
  rpName: string
  /** Whether conditional UI (autofill) is supported */
  conditionalUI: boolean
  /** Alias for conditionalUI */
  supportsAutofill: boolean
}

/**
 * Check if WebAuthn is supported in the current environment
 *
 * This is a helper for client-side code to check browser support.
 * Use this before showing passkey UI elements.
 *
 * @returns True if WebAuthn is available
 */
export function isWebAuthnSupported(): boolean {
  // Check if we're in a browser environment
  if (typeof window === 'undefined') {
    return false
  }

  // Check for WebAuthn support
  return (
    typeof PublicKeyCredential !== 'undefined'
    && typeof navigator !== 'undefined'
    && typeof navigator.credentials !== 'undefined'
  )
}

// ============================================================================
// Auth Instance Management
// ============================================================================

/**
 * Type for the created auth instance
 */
type CreatedAuth = ReturnType<typeof createAuth>
// buildPlugins() returns any[] (plugins are added conditionally), which erases plugin endpoints
// from the inferred api type. Re-add the magic-link ones as Partial: they exist only when
// `methods.magicLink` is on, so callers must check before calling.
export type AuthInstance = Omit<CreatedAuth, 'api'> & {
  api: CreatedAuth['api'] & Partial<ReturnType<typeof magicLink>['endpoints']>
}

/**
 * Server-side auth instance holder
 *
 * This is set by the auth-init plugin and used throughout the server.
 * Use `useServerAuth()` to access it safely.
 */
let _authInstance: AuthInstance | null = null

/**
 * Set the global auth instance (called by auth-init plugin)
 */
export function setAuthInstance(auth: AuthInstance): void {
  _authInstance = auth
}

/**
 * Get the global auth instance
 *
 * @throws Error if auth is not initialized
 */
export function getAuthInstance(): AuthInstance {
  if (!_authInstance) {
    throw new Error(
      '[crouton/auth] Auth not initialized. Make sure the auth-init plugin has run.'
    )
  }
  return _authInstance
}

/**
 * Check if auth is initialized
 */
export function isAuthInitialized(): boolean {
  return _authInstance !== null
}
