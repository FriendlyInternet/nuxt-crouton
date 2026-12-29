# CLAUDE.md - @crouton/auth

## Package Purpose

Authentication layer for Nuxt applications using Better Auth. Provides teams/organizations, passkeys (WebAuthn), 2FA, and OAuth support. This is the **canonical source** for team authentication in the nuxt-crouton ecosystem.

## Configuration Patterns

URLs always include `[team]` param (industry standard: Linear, Notion, Vercel, GitHub).

| Pattern | Configuration | Use Case |
|---------|---------------|----------|
| Team Creation | `teams: { allowCreate: true, showSwitcher: true }` | SaaS platforms |
| Default Team | `teams: { defaultTeamSlug: 'acme', allowCreate: false, showSwitcher: false }` | Company apps |
| Personal Workspace | `teams: { autoCreateOnSignup: true, allowCreate: false, showSwitcher: false }` | Personal apps |
| Invite-only | `signup: 'invite'` | Closed apps (Velo) — sign-up refused on every path (password, magic link, OAuth) unless the email has a pending invitation or is `CROUTON_OWNER_EMAIL` (server-only env, read per request; that e-mail also becomes the default team's owner instead of the first joiner — `server/lib/owner-email.ts`, #5192) (403 `SIGNUP_INVITE_ONLY`, `signupGate` in `server/lib/auth.ts`; with no owner e-mail and an ownerless default team it warns once that nobody can create the first account); server-side `auth.api` calls (admin create-user) still allowed; `RouteModal` hides the "Create account" links |

### TeamsConfig Flags

| Flag | Purpose | Default |
|------|---------|---------|
| `autoCreateOnSignup` | Auto-create personal workspace on signup | false |
| `defaultTeamSlug` | Everyone joins this team on sign-up and on every sign-in, so accounts made before the setting join too (first member → `owner`, rest → `member` — unless `CROUTON_OWNER_EMAIL` is set: then only that e-mail becomes `owner`) | undefined |
| `allowCreate` | Can users create additional teams. `true`, `false`, or `'superAdmin'` (only `role: 'admin'` or `superAdmin: true` users; rule: `isSuperAdminUser` in `shared/utils/auth.ts`, used by Better Auth and `useTeam().canCreateTeam`) | true |
| `showSwitcher` | Show team switcher UI | true |
| `showManagement` | Show team management UI | true |
| `limit` | Max teams per user (0 = unlimited) | 0 |

## Key Files

| File | Purpose |
|------|---------|
| `module.ts` | Nuxt module entry point |
| `nuxt.config.ts` | Layer configuration |
| `server/lib/auth.ts` | Better Auth factory (`createAuth`) |
| `server/lib/access.ts` | Crouton actions + base roles → Better Auth `ac`/`roles` (`buildAccessControl`, #4104) |
| `server/utils/permissions.ts` | `can()` / `requireCan()` — see "Permissions (actions)" |
| `server/api/teams/[id]/can.get.ts` | `GET /api/teams/[id]/can?actions=…` → `{ action: boolean }` |
| `server/utils/team-auth.ts` | Team auth utilities (exported via `@crouton/auth/server`) |
| `server/utils/team.ts` | Core team resolution logic |
| `types/config.ts` | `CroutonAuthConfig` configuration type |
| `types/connector.ts` | `BetterAuthConnector` interface |
| `app/utils/security.ts` | Client-side security utilities (public API for consumer apps) |
| `app/utils/authClient.ts` | `useAuthClient()` (`CroutonAuthClient \| null` — null during SSR, guard it), `requireAuthClient()` (client-only paths, throws), `useAuthClientSafe()` (deprecated alias); auto-imported. `types/` holds types only (#5022); `AUTH_REQUEST_TIMEOUT_MS` (15 s) — every auth-client request aborts after it, and the error shows as `errors.error.timeout` (#5941) |
| `app/utils/siteHomePath.ts` | `siteHomePath(resolvedRoute)` — where `RouteModal`'s "Go home" goes: the crouton-pages public site behind the window (`/<team>/<locale>` or `/<team>`), else `/` (#4623) |
| `app/plugins/auth-401-redirect.client.ts` | Wraps `window.fetch`: a 401 from this site → confirm with `getSession({ query: { disableCookieCache: true } })` → clear state (`resetSessionState()`), open the login window with `redirect` = the current address. Why `window.fetch`: Nuxt's `$fetch`/`useFetch` import a fixed `#build/fetch` binding read before any plugin runs, so replacing `globalThis.$fetch` reaches nothing (#5966) |
| `app/utils/sessionExpiry.ts` | The pure decision behind that plugin: `isWatched401(url, origin)`, `createSessionExpiryHandler(deps)`, `openLogin(loginPath, address, openers)`, `wrapFetch(orig, onUnauthorized)` (#5966) |
| `seed/index.ts` | Seed provider (`@fyit/crouton-auth/seed`) — upserts the team `organization`; creates no login (#2357, #2365) |

## Expired login while a page is open

When a signed-in person's login ends, the next call that answers 401 opens the login window over the page; after signing in they are back on the same page with what they typed still there (the failed save is not repeated). The plugin does **nothing** when: the 401 is from another site or `/api/auth/`; nobody is signed in on this page (visitors, kassa helpers with a PIN); the login window is already open; a check is already running; or the server check returns a session (e.g. a refused helper token) or fails. State is cleared **before** the redirect — the other way round the `guest` guard reloads the page. With the standard `/auth/login` the window opens directly via `useAuthModal().open()`, **not** a navigation: `useLeaveGuard` treats a navigation as leaving the page, so on a screen with unsaved changes the login window would wait behind the "unsaved changes" question. Another login path (`ui.redirects.unauthenticated`) still navigates there with `?redirect=`. The answer to the caller is never changed or delayed. Covered by `tests/unit/sessionExpiry.test.ts` and `e2e/session-expiry.smoke.spec.ts` (#5966).

## Public Utilities

`app/utils/security.ts` exports client-side helpers that are part of the **public API** for consumer apps. They are not used inside the monorepo itself but are deliberately available for import.

| Function | Signature | Purpose |
|----------|-----------|---------|
| `sanitizeEmail` | `(email: string) => string` | Lowercase + trim an email before storage or comparison |
| `isValidSlug` | `(slug: string) => boolean` | Validate team slug (3-50 chars, lowercase, hyphens, no leading/trailing hyphens) |
| `generateSlug` | `(text: string) => string` | Derive a valid slug from arbitrary text |
| `isValidTeamName` | `(name: string) => boolean` | Check team name length (2-100 chars) |
| `sanitizeRedirectUrl` | `(url: string) => string` | Allow only same-origin redirect URLs; returns `'/'` for external targets |
| `isSecureContext` | `() => boolean` | Return `true` when running over HTTPS (or SSR); wraps `window.isSecureContext` |

```typescript
// Consumer app usage
import { sanitizeEmail, generateSlug, isValidSlug, sanitizeRedirectUrl } from '@crouton/auth'

const slug = generateSlug('My Awesome Team')  // 'my-awesome-team'
const safeUrl = sanitizeRedirectUrl(redirectParam)  // '/' on external URLs
```

## Composables

| Composable | Purpose |
|------------|---------|
| `useAuth()` | Core auth (login, register, logout, OAuth, magic link) + capability flags |
| `usePasskeys()` | Passkey/WebAuthn management, login, browser support detection |
| `useTwoFactor()` | 2FA enable/disable, TOTP verification, backup codes |
| `usePasswordReset()` | Forgot password and reset flows |
| `useSession()` | Reactive session state |
| `resetSessionState()` | Clears the signed-in state on this page without signing out on the server (used by `useSession().clear()` and the 401 plugin, #5966) |
| `useTeam()` | Team/organization management |
| `useTeamContext()` | Current team context — provided by `@fyit/crouton-core` (needs core in the same app) |
| `useTeamState()` | Team state management |
| `useCan(action)` | May the signed-in member do `action` in the current team? `ComputedRef<boolean>`, SSR-safe (#4104) |
| `useCan(action, { server: false })` | Same, browser only — for shared-cached public pages, so no visitor's answer lands in the cached HTML (#4105) |
| `useCanAnswers()` | Shared state of every `useCan` answer (`{ [teamId]: { [action]: boolean } }`); `useTeam()`'s `isAdmin` / `canManageMembers` / `canInviteMembers` read `team:manage` from it, else the owner/admin default (#4105) |
| `useTeamRoles()` | The current team's own roles (#4106): `roles` (`{ id, role, actions }`), `grantable` (actions you hold), `refresh` / `create(name, actions)` / `update(name, actions)` / `remove(name)`, each `{ data, error }` with Better Auth's `error.code`. Client-only (call `refresh` in `onMounted`) |

## Middleware

| Middleware | Purpose |
|------------|---------|
| `auth` | Signed-in only |
| `guest` | Signed-out only |
| `can` | Page guard: every matched route's `meta.can` must pass in the route's `[team]`; super-admins skip; refused → 403 (#4105). Shared check: `checkRouteCan(to, actions)` / `routeActions(to)` in `app/utils/routeCan.ts` |

## Components

### Auth Components
- `LoginForm`, `RegisterForm`, `ForgotPasswordForm`
- `OAuthButtons`, `PasskeyButton`, `MagicLinkForm`
- `TwoFactorForm`

### Account Components
- `ProfileForm`, `PasswordForm`, `Settings`
- `TwoFactorSetup`, `PasskeyManager`, `Security` (2FA + passkeys section)
- `LinkedAccounts`, `DeleteAccount`

### Team Components
- `CreateForm`, `Switcher`, `Settings` (prop `hideHeader` — hides the title + Resetten/opslaan, keeps the description and delete, #4961; exposes `save()`, `reset()`, `hasChanges`, `saving`, `canSave`; greyed again after save from a local baseline)
- `Members` (props `showInviteButton`, `hideHeader`; `v-model:layout` grid|table; emits `invite`, `update:count`), `MemberRow`, `MemberInviteForm`
- `Invitations` (props `showTeamInvitations`, `showUserInvitations`, `hideHeader` — hides the heading + refresh row, keeps the description, #4836; emits `update:count`; exposes `refresh()`, `isLoading`), `DeleteConfirm`

### Admin Components
- `EmailLogs` — Auth email log viewer with stats, filtering, and error details (prop `hideHeader` — hides the heading + ↻ row, keeps the description, #4929; exposes `refresh()`, `pending`); colours all 7 delivery statuses, highlights `problem` rows with their reason, shows a problem-count pill (taps to the 'problems only' filter, `?problem=true`), #3509; list is a `CroutonCollection` (`mobile-friendly`: `AdminEmailLogCard` cards below lg, table from lg), cards are Totaal · Afgeleverd · Onderweg (total − delivered − problem) · Problemen, #5339
- `EmailLogCard` — one email log row as a phone card (type + time, full address, status badge, problem edge + reason); also exports the shared status/type/reason display config used by `EmailLogs`; its ⚠ button calls the modal opener `EmailLogs` provides, #5339

### Sidebar Components
- `AuthSidebar`, `TeamSection`

### Pill
- `CroutonUserPill` (`app/components/Crouton/UserPill.vue`) — one pill for account + status (member / PIN visitor / signed out). Menu from `useUserMenuItems()`, status from `useCroutonStatus()` plus page notices from `useCroutonPillNotice()` (crouton-core `CroutonPillNotice`, #4612), rendered through `CroutonPillNotice hosted` in the slide-out; a page notice's menu items go first in the menu; the pill hosts page notices only when it shows status (not as the guest button); recent status entries + "See all activity" sit in one "Recent" slide-out (`buildRecentMenuItem`, `app/utils/userPillRecent.ts`); "See all activity" (`buildSeeAllItem`) calls `useNuxtApp().$croutonActivitySheet.open()` when crouton-events provides it (sheet over the page, #5195), otherwise links to `/admin/<team>/activity`; hidden without `activity:view`; marks the app as pill-bearing via `appConfig.crouton.status = 'pill'` (app.config.ts) so `useNotify()` routes every notification to the feed — never from mount state. Props: `showStatus`, `compact`, `placement`, `extraItems` (its menus are `z-[60]`, #5077; the old `onTop` prop was removed with the last fixed admin pill, #5194), `floatingStatus` (default true; false = no message display, no notice hosting, no notice menu group — the unread dot, badge and Recent stay; the admin sidebar footer passes false and admin pages use crouton-core's `CroutonStatusBar`, #5193), `menuSide` (`'top' | 'bottom'`; which way both menus open; default up for fixed, down for inline; the admin sidebar footer passes `top`, #5194). The admin layouts show it inline in crouton-core `CroutonAdminSidebar`'s footer (`placement="inline" menu-side="top" :floating-status="false"`, #5194); on a phone that copy stays mounted (hidden) with ☰ closed, so it still counts as an extras host. The pill mirrors the account sheet's open state into `useState('crouton-account-sheet-open')` (browser-only) so that bar steps under the sheet too. A fixed pill sets `--crouton-pill-space` on `:root` (`pillSpaceCss`, `app/utils/pillSpace.ts`). Account settings always opens the single overlay via `useAccountSettingsModal().open(tab?)` (Nuxt UI `useOverlay()`; bottom sheet below `lg`, centred modal at `lg`+; no tab: a phone opens on the section list, desktop on Profiel; the overlay header is the only title, "‹ <section>" on a phone with a section open; `<AccountSettings>` takes `stacked` + `v-model:section`, sections come from `useAccountSettingsSections()`; Account forms notify with `target: 'toast'` so messages show above it); never mount `<AccountSettingsModal />`. A direct link to `/account` (`pages/account/index.vue`, e.g. `/account?tab=sessions`) redirects to the after-login page and opens that overlay on the `?tab=` section (no `?tab=`: the section list on a phone, Profiel on desktop) — there is no `/account` screen. Optional extra groups from `useNuxtApp().$croutonUserPillExtras` (`ComputedRef<DropdownMenuItem[][]>`, e.g. crouton-feedback's Developer row on test builds, #4686) go just above sign-out in the member and helper menus (`insertPillExtras`, `app/utils/userPillExtras.ts`, which also declares the `NuxtApp` type); while shown, the pill counts itself in `useState('crouton-user-pill-extras-hosts')` so the floating glasses button can hide. crouton-auth never imports crouton-feedback or crouton-events; `userPillExtras.ts` also declares `$croutonActivitySheet` (`{ open, isOpen }`). Core ships a no-op stub (`stubs/CroutonUserPill.vue`).

## Server Utilities

### Team Auth Functions (from `@crouton/auth/server`)

```typescript
// Preferred: Direct import from @crouton/auth/server
import { resolveTeamAndCheckMembership } from '@crouton/auth/server'

// In API handlers
export default defineEventHandler(async (event) => {
  const { team, member, user } = await resolveTeamAndCheckMembership(event)
  // team is the resolved organization
  // member is the user's membership
  // user is the authenticated user
})
```

### Authorization Helpers

```typescript
import { requireTeamMember, requireTeamAdmin, requireTeamOwner } from '@crouton/auth/server'

// Require specific roles
await requireTeamMember(event)  // Any team member
await requireTeamAdmin(event)   // Admin or owner — prefer `requireCan(event, '<action>')` in package code (#4108)
await requireTeamOwner(event)   // Owner only
```

### Permissions (actions) (#4104)

One question everywhere: **may this person do this here?** Packages declare the *actions* they guard; the
site sets which base role gets which action; crouton turns both into Better Auth access control
(`server/lib/access.ts` → `organization({ ac, roles })`), so Better Auth and `can()` answer from one
definition.

**Declare an action** (a package, in its `app/app.config.ts` — packages never declare roles):

```typescript
export default defineAppConfig({
  croutonActions: {
    'pages:edit': { label: 'permissions.pagesEdit' } // `resource:verb` + i18n label key (en/fr/nl)
  }
})
```

An action may not reuse one of Better Auth's own organization permission names (`member:create`,
`invitation:create`, `team:update`, …) — that would also open the native endpoint; startup fails.

**Set base roles** (the site, the `croutonAuth` module option in `nuxt.config.ts` — the module copies it
to `runtimeConfig.public.crouton.auth`): base role → actions. A role listed replaces that role's
defaults; a role left out keeps them. Defaults: owner and admin get **every declared action** (a newly
declared one too, no config needed), member none — for admin this is the template a team's admin row is
seeded with (and what `can()` answers until the row exists); an action declared later reaches every team's admin
row (synced on the team's next `/organization/*` call, and answered by `can()` at once), except in a team
whose owner removed it — the row's `removedActions` records what the owner left unticked
(`syncTeamAdminRole`, #4283). The owner must keep `team:manage` — startup fails
otherwise (`server/plugins/permissions-check.ts`). `owner` and `member` are fixed roles; `admin` is one row
per team (`organizationRole`), seeded from `teams.roles.admin` (the template, `adminRolePermission()`) on every
team-creation path and lazily on the team's first `/organization/*` call, editable by the owner only, never
deletable (`server/lib/team-admin-role.ts`, #4130). A team adds its own roles on top (see **Team roles** below).

```typescript
// nuxt.config.ts
croutonAuth: { teams: { roles: { member: ['pages:edit'] } } }
```

**Ask:**

```typescript
// Server — auto-imported, or '@fyit/crouton-auth/server/utils/permissions' / '#crouton/team-auth'
await can(teamId, userId, 'pages:edit', event) // boolean; reads the role from the DB, no session needed; never throws
await canMany(teamId, userId, ['pages:edit', 'site:manage'], event) // { action: boolean }, one membership read
const { team } = await requireCan(event, 'pages:edit') // resolves the team like requireTeamAdmin, 403 unless allowed
// Pass `event` when you have one. Without it can() never builds the auth instance (that would cache it
// with no request to take the base URL from); it uses the existing one, or the static roles.

// Client (works during SSR — useRequestFetch forwards the cookie)
const canEdit = useCan('pages:edit') // ComputedRef<boolean>; an array = all must be allowed
const canEditPublic = useCan('pages:edit', { server: false }) // on a cached public page: browser only

// Page guard (#4105) — every matched route's `can` must pass (parent + child both checked)
definePageMeta({ middleware: ['auth', 'can'], can: 'site:manage' })
// Never use useCan() inside middleware: it reads false while loading, so it would refuse everyone.

// HTTP
GET /api/teams/[id]/can?actions=pages:edit,site:manage // → { 'pages:edit': true, 'site:manage': false }
```

Unknown actions answer `false`. `admin:access` is true when the role has it **or any other crouton action**
(so a custom role reaches its screen; Better Auth's own statements like `ac:read` don't count). Each
action below is declared, with en/fr/nl labels, by the package in its column. The only fallback built into
crouton-auth (`CROUTON_DEFAULT_ACTIONS`) is `team:manage` (the owner can never lose it) and `admin:access`
(the one `can()` gives its own meaning) — so they exist even when `createAuth()` gets no layer's
`croutonActions`. Any other action a package does not declare is unknown (`false`).
`tests/unit/server/declared-actions.test.ts` checks the table against the real package files.

| Action | Declared by | Default |
|---|---|---|
| `admin:access` | crouton-admin | owner, admin (+ any role with another action) |
| `team:manage` | crouton-auth | owner, admin (owner can never lose it) |
| `team:domains` | crouton-auth | owner, admin |
| `site:manage` | crouton-core | owner, admin |
| `collections:manage` | crouton-core | owner, admin |
| `translations:manage` | crouton-i18n | owner, admin |
| `pages:edit` | crouton-pages | owner, admin |
| `media:manage` | crouton-assets | owner, admin |
| `activity:view` | crouton-events | owner, admin |
| `bookings:create` | crouton-bookings | owner, admin |
| `bookings:manage` | crouton-bookings | owner, admin |
| `sales:manage` | crouton-sales | owner, admin |

`member` gets none by default. Ownership itself (demote/remove the owner, transfer/delete the team) stays
role-based (`requireTeamOwner`). Package server routes ask `requireCan(event, action)` / `can()`, never a role name (#4108); `domains/*` uses `team:domains`, so admins may manage domains (`tests/unit/server/route-actions.test.ts` lists every route and its action). Tests: `tests/unit/server/permissions*.test.ts`, `can-endpoint.test.ts`,
`tests/unit/composables/useCan.test.ts`.

**Team roles** (#4106): Better Auth dynamic access control is on (`dynamicAccessControl: { enabled: true }`
in `buildOrganizationConfig`, and on `organizationClient`). A team's own roles live in the `organizationRole`
table (`server/database/schema/auth.ts`; every app with a `member` table has its own `NNNN_team_roles`
migration, plus a `NNNN_admin_removed_actions` migration adding `organizationRole.removedActions` (#4283),
both checked by `scripts/team-roles-migrations.test.mjs`) and count everywhere `can()` asks.
`shared/utils/team-roles.ts` maps ticked actions ↔ the stored permission: `admin:access` is never stored
(it comes with any other action), and a role with `team:manage` also stores Better Auth's
`member`/`invitation`/`ac` rights so its own invite / change-role / role endpoints work. Better Auth enforces
the rest: owner and member can't be created, edited or deleted; the team's admin row can be edited only by an
owner (by name or id), and is never renamed or deleted; no role may be named or renamed `admin` (crouton's
`buildAuthHooks`, `ADMIN_ROLE_OWNER_ONLY` / `ADMIN_ROLE_CANNOT_BE_RENAMED` / `ADMIN_ROLE_CANNOT_BE_DELETED`;
`useTeamRoles().adminRole` / `updateAdmin()`, saved through `adminActionsToRolePermission()`, which always keeps
admin's `organization:update` + sub-team rights); a role a member still has can't be deleted
(`ROLE_IS_ASSIGNED_TO_MEMBERS`); you can only give a role actions you hold; the last owner can't be demoted.
The name can't change after creation (members hold it by name). `MemberRole` is a base role or any team role
name (`BaseMemberRole` for the three). Screen: crouton-admin `/admin/[team]/team/roles`; the Members picker
lists team roles too. Tests: `tests/unit/server/team-roles.test.ts`, `tests/unit/shared/team-roles.test.ts`.

### Public Team Resolution

```typescript
import { resolveTeamBySlugOrId } from '@crouton/auth/server'

// Resolve team by slug or ID without requiring authentication
// Used for public-facing endpoints (e.g., public collection API)
const { team } = await resolveTeamBySlugOrId(event)

// Custom route param name (default: 'id')
const { team } = await resolveTeamBySlugOrId(event, 'team')
```

### Query Functions

```typescript
import {
  getTeamById,
  getTeamBySlug,
  getUserTeams,
  isTeamMemberWithEvent,
  canUserCreateTeam,
  getOrganizationMembershipDirect
} from '@crouton/auth/server'
```

`canEditPages(teamId, userId)` (`server/utils/team.ts`) is the single page-edit rule — today team admin or owner; it becomes `can(…, 'pages:edit')` with #4103. `getUserTeamsDirect(userId)` lists a user's teams (`{ id, slug, name, role }`) with no session — both used by the MCP page tools (#4097).

## Middleware

| Middleware | Purpose |
|------------|---------|
| `auth` | Requires authentication (redirect to login) |
| `guest` | Requires NO authentication (redirect to home) |
| `team-context.global` | Sets team context from route params |

## Configuration

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@crouton/auth'],

  croutonAuth: {
    // Team configuration (see Configuration Patterns above)
    teams: {
      allowCreate: true,     // Can create additional teams
      showSwitcher: true,    // Show team switcher UI
      showManagement: true,  // Show team management settings
      // autoCreateOnSignup: true,  // For personal workspace pattern
      // defaultTeamSlug: 'acme',   // For default team pattern
    },

    // Enable/disable features
    emailPassword: true,
    magicLink: false,
    passkeys: true,
    twoFactor: true,

    // OAuth providers
    oauth: {
      google: true,
      github: true
    }
  }
})
```

## Environment Variables

```bash
# Required
BETTER_AUTH_SECRET=your-secret-key
BETTER_AUTH_URL=http://localhost:3000

# Optional: extra trusted origins (comma-separated). The origin a request is
# actually served from is ALWAYS trusted automatically (createAuth passes
# trustedOrigins as a per-request function), so same-origin member login works
# on any host — custom domain, *.pages.dev preview, kassa.local — with no env
# var set. Use this only to trust *additional, cross-origin* callers (e.g. a
# separate front-end host hitting this API). Belt-and-suspenders, not required.
BETTER_AUTH_TRUSTED_ORIGINS=https://some-other-frontend.example.com

# OAuth (optional)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
# Optional: NUXT_AUTH_OAUTH_<PROVIDER>_CLIENT_SECRET / _CLIENT_ID (run-time override)
```

No OAuth client secret (or other server-only credential) ever appears in `runtimeConfig.public` — the module splits `methods.oauth` into names-only public + `runtimeConfig.auth.oauth` (guarded by tests/unit/server/oauth-secret-split.test.ts).

## Database Schema

Located in `server/database/schema/auth.ts` (the `user` table itself lives in `schema/user.ts` so satellite tables like `user-profile.ts` can reference it without a circular import; `auth.ts` re-exports it):

- `user` - User accounts
- `session` - Active sessions
- `account` - OAuth linked accounts
- `verification` - Email verification tokens
- `organization` - Teams/organizations
- `member` - Organization memberships
- `invitation` - Pending invitations
- `passkey` - WebAuthn credentials
- `twoFactor` - 2FA settings
- `teamSettings` - Team-specific settings (translations, AI keys, theme)
- `authEmailLog` - Auth email audit log (verification, password reset, invitation, magic link)
- `rateLimit` - better-auth rate-limit counters (key = ip|path), shared across instances
- `jwks`, `oauthClient`, `oauthResource`, `oauthClientResource`, `oauthRefreshToken`, `oauthAccessToken`, `oauthConsent`, `oauthClientAssertion` - sign-in for Claude / MCP apps (#4096; used only with `mcpOAuth: true`, but every app that imports this file gets them on its next `db:generate`)

### Sign-up & password reset (#3141)

E-mail verification is required **iff** the app can send e-mail: `runtimeConfig.public.crouton.email` exists (only crouton-email defines it). It is read once, in `useServerAuth` via `isEmailVerificationRequired(config)`, and passed to `createAuth({ requireEmailVerification })`, which then sets `requireEmailVerification` + `sendOnSignUp` + `sendOnSignIn` (never a hard-coded `sendOnSignUp: false` — that would require verification but never send the mail). The verify link signs the user in (`autoSignInAfterVerification`) and lands on the sign-up `callbackURL` (`register({ callbackURL })`, sanitized), so an invitee returns to the invite page. `register()` returns `{ requiresVerification }`; the register modal then shows "check your email" instead of signing in. Apps without crouton-email keep instant sign-up. A password reset always revokes every session (`revokeSessionsOnPasswordReset`). Existing users were backfilled as verified (migration `*_verify_existing_users` in every app/POC/fixture). The staging review login (`scripts/seed-review-login.mjs`) looks the account up first and resets + verifies it server-side before signing in. Auth e-mails (verification, reset, invitation) are sent in the background: `advanced.backgroundTasks.handler` (`runAuthTaskInBackground` in `server/lib/auth.ts`) hands the send to `event.waitUntil`, so the request answers before the e-mail is built and sent, and a reset takes the same time whether or not the address has an account (#5419). This needs Nitro `asyncContext`, which the crouton-auth layer turns on.

### Custom Domain Claims

`domain` rows are unique per `(organizationId, domain)`, so a team's unverified (pending) claim never blocks another team. Only one team can hold a *verified* domain (partial unique index `domain_verified_uniq`). `POST /api/teams/[id]/domains` refuses a domain only if another team already has it verified; `.../domains/[domainId]/verify` refuses to verify if another team verified it first (409). Apps need migration `domain_per_team_pending` (kassa 0008, velo 0004).

### Auth Email Log API

| Endpoint | Method | Auth | Purpose |
|----------|--------|------|---------|
| `/api/teams/[id]/email-logs` | GET | Admin | List email logs (filter by `type`, `status`, `problem=true`; paginate with `limit`, `offset`; each item carries `problem` + `problemReason`; 'no answer' is judged only when `NUXT_EMAIL_RESEND_WEBHOOK_SECRET` is set) |
| `/api/teams/[id]/email-logs/stats` | GET | Admin | Aggregate stats (total, sent, failed, pending, delivered, bounced, delayed, complained, problem, by type) |

Both endpoints scope with `teamEmailLogScope()` (`server/utils/email-log-scope.ts`, #3546): a team sees rows with its own `organizationId` (invitations, even to non-members), never another team's, and team-less rows (verification, password reset, magic link, pre-#3546 rows) only when the recipient is a current member. The `auth-email-logger` Nitro plugin automatically records every `crouton:auth:email` hook emission, storing `organizationId` for invitations (both send sites pass it: `lib/auth.ts` and the resend endpoint).

### Team Settings Table

The `teamSettings` table stores team-level configuration:

| Field | Type | Purpose |
|-------|------|---------|
| `translations` | JSON | Team-specific translation overrides by locale |
| `aiSettings` | JSON | AI API keys (Anthropic, OpenAI) - **server-only** |
| `themeSettings` | JSON | Visual theme (primary color, neutral color, radius) |

```typescript
// Theme settings type
interface TeamThemeSettings {
  preset?: 'custom' | 'blackandwhite' | 'ko'
  primary?: 'red' | 'orange' | ... | 'rose'  // Tailwind colors
  neutral?: 'slate' | 'gray' | 'zinc' | 'neutral' | 'stone'
  radius?: 0 | 0.125 | 0.25 | 0.375 | 0.5  // rem
  allowUserThemes?: boolean  // false = only admins can switch themes
}
```

## CLI Commands

```bash
# Database migrations
pnpm migrate:status    # Check migration status
pnpm migrate:generate  # Generate migrations
pnpm migrate:push      # Apply migrations
pnpm migrate:check     # Validate schema
pnpm migrate:reset     # Reset database

# Seeding
pnpm seed              # Seed all
pnpm seed:users        # Seed test users
pnpm seed:orgs         # Seed organizations
pnpm seed:clear        # Clear all data
```

## Common Tasks

### Add a new OAuth provider

1. Add provider config in `server/lib/auth.ts`
2. Add environment variables
3. Update `types/config.ts` if needed
4. Add button in `OAuthButtons.vue` component

### Customize auth pages

1. Pages are in `app/pages/auth/`
2. Override by creating same path in your app
3. Use components from `app/components/Auth/`

### Integrate with nuxt-crouton collections

Generated collections automatically import from `@crouton/auth/server`. Ensure:

1. `@crouton/auth` is installed as a dependency in your project
2. Export schema from main schema index:
   ```typescript
   // server/database/schema/index.ts
   export * from '@crouton/auth/server/database/schema/auth'
   ```

**Note**: Import from `@crouton/auth/server` directly. The old `#crouton/team-auth` Nitro alias was removed in #2290 (nothing imported it).

## Rate Limiting

Built in: better-auth's limiter runs with `storage: 'database'` (the `rateLimit` table, shared across Worker instances), keyed on `cf-connecting-ip`; sign-in/sign-up allow 3 tries per 10 s and password-reset/verification-email 3 per 60 s per IP; other auth endpoints 100 per 10 s. Not counted: requests without `cf-connecting-ip` (local dev, e2e — and so any deployment not behind Cloudflare has no auth limit) and the page-load reads `/get-session`, `/organization/get-full-organization`, `/organization/list`. Config: `rateLimit` + `advanced.ipAddress` in `server/lib/auth.ts`; behaviour test: `tests/unit/server/rate-limit.test.ts`. Apps need migration `auth_rate_limit` (#3142).

### Optional: broader per-route limits (`nuxthub-ratelimit`)

### Installation

```bash
pnpm add nuxthub-ratelimit
```

### Configuration

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@crouton/auth', 'nuxthub-ratelimit'],

  rateLimit: {
    routes: {
      // Strict limits for auth endpoints
      '/api/auth/*': {
        maxRequests: 15,
        intervalSeconds: 60
      },
      // More lenient for general API
      '/api/*': {
        maxRequests: 150,
        intervalSeconds: 60
      }
    }
  }
})
```

### Recommended Limits by Endpoint

| Endpoint Pattern | Max Requests | Interval | Reason |
|-----------------|--------------|----------|--------|
| `/api/auth/sign-in/*` | 10 | 60s | Prevent brute force |
| `/api/auth/sign-up/*` | 5 | 60s | Prevent account spam |
| `/api/auth/forgot-password` | 3 | 60s | Prevent email abuse |
| `/api/auth/verify-email` | 5 | 60s | Prevent verification spam |
| `/api/auth/scoped-access/*` | 10 | 60s | Public redeem endpoint — PIN brute force + pre-auth hook work (the before-redeem hook does a DB read per attempt) |
| `/api/auth/*` | 15 | 60s | General auth fallback |
| `/api/*` | 150 | 60s | General API |

### Requirements

- Requires NuxtHub with KV enabled
- Minimum TTL is 60 seconds (NuxtHub KV limitation)
- See [nuxthub-ratelimit docs](https://github.com/fayazara/nuxthub-ratelimit)

## Sign-in for Claude (MCP OAuth)

With `croutonAuth: { mcpOAuth: true }` (default off) the app becomes an OAuth 2.1 sign-in server for MCP apps (Claude, ChatGPT, …), so they can act for a signed-in user on `<baseURL>/mcp` (#4096). Built from Better Auth's own plugins, no home-made OAuth: `jwt()` (signs access tokens, serves `/api/auth/jwks`) + `mcp()` from `@better-auth/mcp` (it *is* the provider — never add a second `oauthProvider()`). Options live in `buildMcpOAuthOptions()` (`server/lib/auth.ts`).

- **Scopes**: `offline_access` + `croutonAuth.mcpScopes` (default `['pages']`, kept in `server/lib/mcp-scopes.ts`; resolved by `resolveMcpScopes` in `shared/utils/mcp-scopes.ts`, #4698). An app that brings its own tools sets `mcpScopes` and ships `auth.consent.scopes.<scope>` in its locale files. Don't put `mcpScopes` in the module defaults: defu concatenates arrays. Without `offline_access` no refresh token is issued and the connection dies after the 1-hour token.
- **The token carries no team.** It names the user (`sub`), the audience `<baseURL>/mcp` and the agreed scopes. No `postLogin`, no `consentReferenceId`, no team claim; `/mcp` checks the team on every call against the user's own rights. Consent is per user + client.
- **Routes** (all 404 with the flag off): `/api/auth/oauth2/*` (authorize, token, register, consent, public-client, …); root discovery `/.well-known/oauth-authorization-server`, `/.well-known/oauth-authorization-server/api/auth`, `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`, answered by the server middleware `server/middleware/mcp-oauth-discovery.ts` before `@nuxtjs/mcp-toolkit`'s own 404 handlers on those paths. `openid-configuration` is not served. A signed-in user lists and revokes their own connections with `GET /api/auth/oauth2/get-consents` and `POST /api/auth/oauth2/delete-consent { id }` (velo's Assistants IA page, `apps/velo/app/pages/admin/[team]/assistants.vue`, #4098).
- **Registration**: open dynamic registration (DCR) without login, because Claude is a public client. Limited to 10 per minute per IP (`rateLimit.register`, kept per `cf-connecting-ip` by the `'/**'` rule). On each registration `mcpClientCleanup()` (`server/lib/mcp-oauth.ts`) deletes anonymous clients older than 24 h that have no consent and no token (a revoked connection keeps its tokens and is left alone). No cron.
- **No CIMD**: `@better-auth/cimd`'s pinned fetch can't run on Workers (#4120), so clients register through DCR only.
- **Sign-in resumes the flow**: the provider sends the user to `/auth/login?…&sig=…`; `login.vue` keeps that query, `oauthProviderClient()` (added in `auth-client.client.ts` with the flag on) sends it with the sign-in as `oauth_query`, and better-auth's redirect plugin follows the `{ redirect, url }` answer (`useAuth().login` then never resolves, so the modal doesn't redirect too). Email + password resumes. Passkey, magic link and social sign-in are **not** wired for this flow.
- **Consent page** `app/pages/auth/consent.vue`: "<client> veut accéder à vos équipes" (the client's `client_name`, or "Une application"), the host of its redirect URI (from the signed query, already matched against the client record), the scopes in plain words (only `offline_access` and the configured `mcpScopes` are shown; built by `mcpConsentScopes` in `shared/utils/mcp-scopes.ts`), Autoriser / Refuser → `POST /api/auth/oauth2/consent { accept, oauth_query }` and one page load to the returned `url`. No team picker.
- `mcp()` refuses a non-https `resource` except on localhost, so an app turning this on needs an https `BETTER_AUTH_URL`.
- Tests: `tests/unit/server/mcp-oauth.test.ts` (real better-auth + SQLite built from `auth.ts`, foreign keys on).

## Scoped Access Tokens & Grants

Provides lightweight, resource-scoped authentication for scenarios where full user accounts aren't needed:
- Event helpers (POS/sales)
- Guest access to bookings
- Temporary attendee access
- PIN-protected CMS pages

Two halves: **tokens** (the bearer credential a holder uses after login) and **grants** (the redeemable credential — e.g. a shared PIN — that mints tokens). Domains own the binding (which resource gets a grant, what role its tokens carry); auth owns verification, redemption limits, and brute-force lockout. Grants are deliberately **not accounts**: no email, no identity, no lifecycle beyond expiry.

### Transport Convention

The canonical header for scoped tokens is **`x-scoped-token`** (exported as `SCOPED_TOKEN_HEADER`); the canonical cookie is **`scoped-access-token`** (set by `useScopedAccess`, the redeem endpoint, and read during SSR — e.g. by crouton-pages' scoped visibility). `validateScopedTokenFromEvent` checks, in order: `x-scoped-token` header → cookie → `Authorization: Bearer`. All consumers use these — there are no package-specific names.

### Grants (credential → token)

```typescript
import {
  upsertScopedGrant,          // create/update the grant for a resource
  verifyAndRedeemGrant,       // verify secret + lockout + maxUses, mint token
  verifyScopedGrantByResource, // verify WITHOUT knowing the org (#1366): the grant's
                               // organizationId IS the answer ("whose device is this?").
                               // No token mint, no usedCount, write-free on clean success
                               // (built for ~2s device polls); shares the lockout.
  revokeScopedGrantsForResource,
  listScopedGrantsForResource // never returns secrets
} from '@crouton/auth/server'

// Domain syncs its credential into a grant (e.g. on event save)
await upsertScopedGrant({
  organizationId: team.id,
  resourceType: 'event',
  resourceId: event.id,
  secret: event.pin,        // hashed before storage
  role: 'helper',           // stamped onto minted tokens
  // maxUses: 1,            // invite-code semantics; null = unlimited (shared PIN)
  // tokenTtl: 4 * 60 * 60 * 1000
})
```

Brute-force protection is per-grant: 5 consecutive failures lock redemption for an exponentially growing window (1 min → 1 hour cap). This — not the hash — is the security boundary for low-entropy PINs; never mint tokens for unverified input around it. `credentialType` is `'pin'` today; `'link'` (URL-embedded secret) is reserved.

`upsertScopedGrant` is safe to call on every login attempt (lazy sync — no backfill or save-hook is needed): counters and lockout are preserved when the secret is unchanged, and only a *changed* secret resets them. Pass `skipWhenLocked: true` for syncs driven by public login attempts — it skips the UPDATE while the grant is locked out, so an attacker can't drive a DB write per attempt. Note the upsert unconditionally overwrites `role`, `maxUses`, `expiresAt`, `tokenTtl`: a lazily-synced grant is fully owned by its sync and must never be hand-edited.

### Before-Redeem Hook (lazy credential sync)

The generic redeem endpoint fires `crouton:scoped-access:before-redeem` with `{ organizationId, resourceType, resourceId, credentialType }` **before** `verifyAndRedeemGrant`. Domain packages register a Nitro plugin handler that syncs their source credential into the grant (e.g. crouton-sales upserts `salesEvents.helperPin` into the `('event', eventId)` grant — trimmed, with `skipWhenLocked`). Auth stays domain-agnostic: it fires the hook without knowing what the resource is. Hook failures are logged and swallowed — the redeem then fails as a normal 401, indistinguishable from a wrong secret (no info leak on the public endpoint).

Grants can't FK into domain tables — call `revokeScopedGrantsForResource` when the resource is deleted.

### Device pairing codes (`server/utils/pairing-code.ts`, #1661)

The **app-mints** direction of device claiming — an org owner mints a one-time code, a freshly installed till types it in and claims itself. Counterpart to #1366's device-prints-code poll (`verifyScopedGrantByResource`).

```typescript
import { mintPairingCode, redeemPairingCode } from '@crouton/auth/server/utils/pairing-code'

// Owner side — show `code` once; it is never stored in plaintext.
const { code, expiresAt } = await mintPairingCode({ organizationId: team.id, eventId })

// Device side — knows only the code; the grant it finds says which org it joins.
const result = await redeemPairingCode({ code, deviceName: 'Bar till 1' })
if (result.ok) {
  // result.grant IS the device; result.deviceSecret is returned ONCE — persist it.
}
```

**A device IS its `scopedAccessGrant` — there is no `devices` table.** Redeeming consumes the transient pairing grant (`resourceId: 'pairing:<sha256(code)>'`, `maxUses: 1`, deactivated on use) and inserts the device's persistent grant (`resourceId: 'device:<uuid>'`, no expiry) plus its first token.

- **resourceType `till-device`** — distinct from `print-device`, so both coexist on one org.
- **Code shape:** 8 chars from digits + A–Z minus `I`/`O` (the glyph pairs operators mistype), rejection-sampled so the alphabet stays unbiased.
- **TTL 15 minutes**, single-use. Hashing and the exponential lockout are the same primitives as every other grant.
- **`redeem` reasons:** `invalid` (covers *both* unknown and wrong code — no enumeration oracle) · `expired` · `locked` · `exhausted`.
- The lookup key is an **unsalted** SHA-256 of the code so an org-less lookup is possible; verification still runs against the salted `secretHash`, and the plaintext code never reaches the database.

### Token Server Utilities

```typescript
import {
  createScopedToken,
  validateScopedToken,
  validateScopedTokenFromEvent,
  requireScopedAccess,
  requireScopedAccessToResource,
  revokeScopedToken,
  revokeScopedTokensForResource,
  listScopedTokensForResource,
  SCOPED_TOKEN_HEADER
} from '@crouton/auth/server'

// Create a helper token
const { token, expiresAt } = await createScopedToken({
  organizationId: 'team-123',
  resourceType: 'event',
  resourceId: 'event-456',
  displayName: 'John Helper',
  role: 'helper',
  expiresIn: 8 * 60 * 60 * 1000 // 8 hours
})

// Validate in API handler
export default defineEventHandler(async (event) => {
  const access = await requireScopedAccess(event)
  // access.displayName, access.resourceId, etc.
})
```

### Client Composable

```typescript
// For POS helpers
const {
  isAuthenticated,
  displayName,
  resourceId,
  authHeaders,   // { 'x-scoped-token': token } — spread into $fetch headers
  redeem,        // redeem({ teamId, resourceId, secret, displayName }) via generic endpoint
  login,         // custom-endpoint variant (legacy/domain-specific logins)
  errorStatus,   // HTTP status of the last failed login/redeem (429 locked, 410 exhausted, …)
  logout
} = useEventAccess()

// Generic scoped access
const access = useScopedAccess('booking')
await access.redeem({ teamId, resourceId: bookingId, secret: pin, displayName: 'Guest' })
```

Sessions persist in a client-readable cookie keyed **per resource type** (`scoped-access-session-${resourceType}`), so every consumer of the same resource type lands on the same session (the pages gate and `useEventAccess` share `scoped-access-session-event`). The session cookie's `maxAge` follows the token's real `expiresAt` (not a fixed 8h), keeping the client session honest when a grant uses a custom `tokenTtl`. The httpOnly `scoped-access-token` cookie (server-set by redeem) is for SSR validation only — client writes to it are silent no-ops and client code must never depend on reading it. Because JS can't clear an httpOnly cookie, **logout must go through the server**: `useScopedAccess().logout()` / `useEventAccess().logout()` **await** the `/api/auth/scoped-access/logout` POST (no longer fire-and-forget) so the clearing `Set-Cookie` lands before any reload — otherwise SSR keeps honoring a live cookie and a "logged-out" user still sees gated content.

### API Endpoints

| Endpoint | Method | Auth | Purpose |
|----------|--------|------|---------|
| `/api/auth/scoped-access/redeem` | POST | Public (the secret is the auth) | Present credential (PIN) → token; 429 + Retry-After when locked, 410 when exhausted, 401 otherwise (not_found and invalid_secret are indistinguishable) |
| `/api/auth/scoped-access/validate` | POST | — | Validate a token |
| `/api/auth/scoped-access/logout` | POST | — | Revoke a token (read from the body **or** the `scoped-access-token` cookie) **and** clear that httpOnly cookie via `Set-Cookie`, so the next SSR request re-gates. No body required — the cookie alone is enough |
| `/api/auth/scoped-access/refresh` | POST | — | Extend token expiration |

Redeem also sets the `scoped-access-token` cookie (httpOnly) so SSR can validate.

### Database Schema

The `scopedAccessToken` table stores:
- `token`: Unique authentication token
- `organizationId`: Team the token belongs to
- `resourceType`: Type of resource (e.g., 'event', 'booking')
- `resourceId`: ID of the specific resource
- `displayName`: Name of the token holder
- `role`: Authorization role (e.g., 'helper', 'guest')
- `expiresAt`: Token expiration timestamp

The `scopedAccessGrant` table stores the redeemable credential per resource:
- `credentialType`: `'pin'` (typed) — `'link'` reserved for URL-embedded secrets
- `secretHash`: Salted SHA-256 (`{salt}:{hash}`); plaintext never stored
- `maxUses` / `usedCount`: Redemption limits (null = unlimited shared PIN)
- `failedAttempts` / `lockedUntil`: Per-grant brute-force lockout state
- `tokenTtl`: Lifetime (ms) of tokens minted from this grant
- One grant per (organization, resourceType, resourceId, credentialType)

Consuming apps must regenerate migrations (`npx nuxt db generate`) after upgrading to pick up `scopedAccessGrant`.

## Demo Seeding (`@fyit/crouton-auth/seed`)

Ships a `SeedProvider` (id `auth`, no deps, runs first) for the composable
seeding system (epic #82, contract in `@fyit/crouton-core/shared/seed`). It
upserts the team `organization` (id `seed:org:<slug>`, slug e.g. `test1`) that
every domain provider hangs off. Idempotent (stable ids). Run via an app's
`crouton-seed` / `db:seed:*` scripts.

**It creates no login** (#2357, #2365). People and smoke tests get in through the per-app
review login, which the deploy creates itself (password from a secret, sign-in link
emailed to the owner). Never write a password into a seed: this repo is public.

## Dependencies

- **Extends**: None (standalone module/layer)
- **Used by**: `@fyit/crouton-core` (extends this layer, so every app gets it) and all crouton packages (canonical team auth)
- **Core deps**: better-auth, @better-auth/passkey, @better-auth/mcp + @better-auth/oauth-provider (pinned `1.7.7`, the same line as better-auth; used only when `mcpOAuth` is on)
- **Optional**: nuxthub-ratelimit (extra per-route limits; auth endpoints are already limited by better-auth's database store)

## Testing

```bash
pnpm test              # Run all tests
pnpm test:unit         # Unit tests only
pnpm test:integration  # Integration tests only
```

## Naming Conventions

```
Component: AuthLoginForm, TeamSwitcher, AccountSettings, CroutonUserPill
Composable: useAuth, useTeam, useSession
API: /api/auth/[...all] (Better Auth handles routing)
Middleware: auth, guest, team-context
```
