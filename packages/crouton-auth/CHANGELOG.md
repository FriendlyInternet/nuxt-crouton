# Changelog

## 1.0.0

### Patch Changes

- 2c6a115: Sign-in requests that get no answer now stop after 15 seconds and say the site did not answer, instead of spinning forever (#5941).
- fb4f639: The email and maps packages now import their Nuxt server helpers themselves so they keep working on Nuxt 5, and they now need Nuxt 4.7 or newer. Resend delivery reports are now served by one route file instead of two identical ones.
- f4e20ea: The admin, AI, media, products, activity log, flow and layout packages now import their Nuxt server helpers themselves so they keep working on Nuxt 5, and they now need Nuxt 4.7 or newer. The login package's `requireAuth` also accepts Nuxt's own request type.
- Updated dependencies [1eceafa]
  - @fyit/crouton-i18n@1.0.0

## 0.2.4

### Patch Changes

- @fyit/crouton-i18n@0.2.4

## 0.2.3

### Patch Changes

- 9e492fa: Admin user actions sent without a body now answer 400 instead of crashing, and the server code typechecks on Nitro v3 as well as Nitro v2.
- e2f9409: Menus, page links, the footer and collection lists keep their language and sort in Nuxt 5 mode; type imports name their file so Nuxt 5 mode typechecks.
- Updated dependencies [88d9cce]
- Updated dependencies [9e492fa]
- Updated dependencies [3cf99aa]
  - @fyit/crouton-i18n@0.2.3

## 0.2.2

### Patch Changes

- 595c4e5: Login helpers now accept Nuxt's own server request type (`nuxt/server`) as well as h3's; crouton-auth now needs Nuxt 4.7 or newer.
- b9eff1f: Generated collections get the right column types in apps installed from npm (#5536).

  The packages now ship their `crouton.manifest.ts`, the generator follows pnpm's linked packages and looks in parent folders' `node_modules`, and it stops with a clear message when it finds no field types instead of turning every field into a text column. A misspelled field type is refused again.

  **If you generated collections with 0.2.1 or earlier from npm,** their number, date, yes/no and list fields are text columns. To fix them: commit your work first, run `npx crouton config --force` (or `crouton generate … --force` per collection), then `pnpm db:generate`, and check the new migration before you apply it to a database that holds data.

- Updated dependencies [033a5a6]
- Updated dependencies [b9eff1f]
  - @fyit/crouton-i18n@0.2.2

## 0.2.1

### Patch Changes

- 5e60aa2: New sites made with `crouton init <name> --site` no longer hand ownership to whoever signs up first. `init --site` now asks for the owner's e-mail (or takes `--owner-email <address>`), turns on invite-only sign-up, and stores the address as `CROUTON_OWNER_EMAIL`. Only that e-mail can create an account without an invitation, and it becomes the site's owner. Set `CROUTON_OWNER_EMAIL` as a secret on the deployed app too. Existing apps are unchanged. Fixes #5192.
  - @fyit/crouton-i18n@0.2.1

## 0.2.0

### Patch Changes

- @fyit/crouton-i18n@0.2.0

All notable changes to `@fyit/crouton-auth` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `teams.allowCreate: 'superAdmin'` — restrict team creation to super-admin users (`canCreateTeam` is false for everyone else)
- `signup: 'open' | 'invite'` — invite-only sign-up, enforced in a `user.create.before` hook (password, magic link, OAuth); the auth modal hides "Create account" and shows an invite-only notice. Known gap: an invited address can be registered by whoever knows it until verify-on-sign-up (#3138)

## [0.1.0] - 2024-12-17

### Added

#### Authentication

- Email/password authentication with configurable password requirements
- OAuth providers support: GitHub, Google, Discord
- Passkey (WebAuthn) authentication with conditional UI (autofill) support
- Two-factor authentication (2FA) with TOTP and backup codes
- Magic link authentication
- Session management with configurable expiry and cookie settings
- Password reset flow with email verification

#### Three Operational Modes

- **Multi-tenant mode**: Users can create and join multiple organizations
- **Single-tenant mode**: One organization with multiple users, auto-created on first boot
- **Personal mode**: One organization per user, auto-created on signup

#### Teams/Organizations

- Full team management via Better Auth's Organization plugin
- Team creation, updates, and deletion
- Member invitation system with configurable expiry
- Role-based access control: owner, admin, member
- Team switching for multi-tenant mode
- Organization limits per user (configurable)

#### Billing (Stripe)

- Subscription management via Better Auth's Stripe plugin
- Checkout flow integration
- Customer portal access
- Plan upgrades and downgrades
- Subscription cancellation and restoration
- Trial period support
- Both user-based and organization-based billing modes

#### Composables

- `useAuth()` - Authentication methods and state
- `useSession()` - Session management and reactive state
- `useTeam()` - Team management with mode-aware behavior
- `useTeamContext()` - Mode-aware team context resolution
- `useTeamState()` - Team state management (SSR-safe)
- `useBilling()` - Subscription and billing management

#### Server Utilities

- `resolveTeamAndCheckMembership()` - Mode-aware team resolution with membership validation
- `requireTeamMember()` / `requireTeamAdmin()` / `requireTeamOwner()` - Role-based authorization
- `getTeamById()` / `getTeamBySlug()` - Team lookup utilities
- `getUserTeams()` / `getMembership()` - Membership queries
- `canUserCreateTeam()` - Team creation limit checks

#### UI Components

**Auth Components**

- `AuthLoginForm` - Complete login form with email/password
- `AuthRegisterForm` - Registration form with validation
- `AuthForgotPasswordForm` - Password reset request
- `AuthOAuthButtons` - OAuth provider buttons
- `AuthPasskeyButton` - Passkey login button
- `AuthMagicLinkForm` - Magic link form
- `AuthTwoFactorForm` - 2FA verification form

**Account Components**

- `AccountSettings` - Combined account settings
- `AccountProfileForm` - Edit name and avatar
- `AccountPasswordForm` - Change password
- `AccountPasskeyManager` - Manage registered passkeys
- `AccountTwoFactorSetup` - 2FA setup wizard
- `AccountLinkedAccounts` - OAuth connections management
- `AccountDeleteAccount` - Account deletion with confirmation

**Team Components**

- `TeamSwitcher` - Team selection dropdown
- `TeamCreateForm` - Create new team
- `TeamSettings` - Team settings form
- `TeamMembers` - Members list with management
- `TeamMemberRow` - Individual member display
- `TeamMemberInviteForm` - Member invitation form
- `TeamInvitations` - Pending invitations list
- `TeamDeleteConfirm` - Delete confirmation modal

**Billing Components**

- `BillingCurrentPlan` - Current subscription display
- `BillingPlanCard` - Individual plan card
- `BillingPricingTable` - Pricing comparison table
- `BillingUpgradeButton` - Upgrade CTA
- `BillingPortalButton` - Stripe portal access
- `BillingUsageDisplay` - Usage metrics

**Sidebar Components**

- `SidebarAuthSidebar` - Main dashboard sidebar
- `SidebarTeamSection` - Team switcher section
- `SidebarUserMenu` - User dropdown menu

#### Middleware

- `auth` - Requires authentication
- `guest` - Requires NO authentication
- `team-context.global` - Resolves team context from URL

#### Pages

- `/auth/login` - Login page
- `/auth/register` - Registration page
- `/auth/forgot-password` - Password reset request
- `/auth/reset-password` - Password reset with token
- `/auth/verify-email` - Email verification
- `/auth/magic-link` - Magic link verification
- `/dashboard/` - Dashboard landing (mode-aware routes)
- `/dashboard/settings/` - Account settings
- `/dashboard/settings/security` - Security settings (2FA, passkeys)
- `/dashboard/settings/team` - Team settings (multi-tenant)
- `/dashboard/settings/members` - Team members (multi-tenant)
- `/dashboard/settings/billing` - Billing management

#### Database Schema

- Full Drizzle schema for Better Auth tables
- Extended organization table with `personal`, `isDefault`, and `ownerId` columns
- Proper indexes for efficient queries
- SQLite/D1 compatibility for NuxtHub

#### Developer Experience

- Full TypeScript support with exported types
- Comprehensive documentation
- Migration scripts (`migrate:status`, `migrate:generate`, `migrate:push`)
- Development seed script with test users, orgs, and subscriptions
- 287 tests passing (unit + integration)
- Performance documentation
- Security review checklist

#### Error Handling & UX

- Standardized error messages with i18n support
- Loading states and skeletons
- FOUC prevention with AuthGuard component
- CSS transitions and animations
- Dark mode support
- Responsive design utilities

### Dependencies

- `better-auth` ^1.2.0
- `@better-auth/passkey` ^1.2.0
- `@better-auth/stripe` ^1.2.0
- `stripe` ^17.0.0
- `defu` ^6.1.4

### Peer Dependencies

- `nuxt` ^3.14.0 || ^4.0.0
- `@nuxt/ui` ^3.0.0-alpha.0 (optional)

---

<!-- Links will be added when package is published to npm -->
