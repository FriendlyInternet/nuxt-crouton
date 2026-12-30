# CLAUDE.md - @crouton/admin

## Package Purpose

Admin dashboard for Nuxt applications using crouton-auth. Provides two tiers of administration:

1. **Team Admin** (`/admin/[team]/*`) - Team-specific management for team admins/owners
2. **Super Admin** (`/super-admin/*`) - System-wide management for app owners

Requires `@crouton/auth` as a peer dependency (uses its user/session/team tables and composables).

## Key Features

### Team Admin (new)
- **Team Dashboard**: Overview with quick navigation for team admins
- **Member Management**: View, invite, and manage team members
- **Invitation Management**: View and cancel pending invitations
- **Team Settings**: Update team name, slug, logo, and delete team

### Super Admin
- **User Management**: List, create, ban, unban, delete users
- **Team Oversight**: View all teams/organizations and their members
- **Impersonation**: Debug as any user with visual indicator
- **Dashboard Stats**: User counts, signups, activity metrics
- **Super Admin Middleware**: Route protection for admin pages

## Key Files

| File | Purpose |
|------|---------|
| `nuxt.config.ts` | Layer configuration |
| `types/admin.ts` | Type definitions for admin features |
| `app/middleware/super-admin.ts` | Route protection for super admin pages |
| `app/middleware/team-admin.ts` | Deprecated shim → `checkRouteCan(to, ['team:manage'])`; package pages use crouton-auth's `can` middleware + `meta.can` (#4105) |
| `server/utils/admin.ts` | Server-side admin utilities |
| `app/utils/theme-picker.ts` | Pure helpers for the Look & Feel page (preset list visibility, colour/corner names); tested in `test/theme-picker.test.ts` |
| `app/utils/savable-theme.ts` | `savableTheme()` drops a colour the save endpoint would refuse; tested in `test/savable-theme.test.ts` |
| `app/utils/email-templates.ts` | Pure helpers for the E-mailsjablonen page: `cleanEmailSettings` (trim, drop empties) and `emailTemplatesChanged` (greys Opslaan until a real change, #4982); tested in `test/email-templates.test.ts` |

### Composables
| File | Purpose |
|------|---------|
| `app/composables/useAdminUsers.ts` | User management composable |
| `app/composables/useAdminTeams.ts` | Team management composable |
| `app/composables/useAdminStats.ts` | Dashboard statistics composable |
| `app/composables/useImpersonation.ts` | Impersonation composable |
| `app/composables/useTeamAdminPages.ts` | Team pages for the side menu + team tabs, filtered by `can()` |
| `app/composables/useTeamTheme.ts` | Team theme (Uiterlijk / Look & Feel): load, update, reset, apply; loads itself whenever the current team's theme isn't loaded yet (fresh sign-in #4551, team switch #4563); tested in `test/useTeamTheme.test.ts` and `test/team-theme-late-load.test.ts`; a team with no saved colours falls back to the root app's own `app.config` `ui.colors` (build template `#build/crouton-app-ui-colors.mjs` from crouton-core), then emerald/slate; tested in `test/theme-app-colors.test.ts` |
| `app/utils/team-pages.ts` | The one ordered team-page list (label, icon, path, action) |

## Composables

| Composable | Purpose |
|------------|---------|
| `useAdminUsers()` | User CRUD operations (list, create, ban, unban, delete) |
| `useAdminTeams()` | Team listing and member viewing |
| `useAdminStats()` | Dashboard statistics |
| `useImpersonation()` | Start/stop user impersonation |
| `useTeamTheme()` | Team theme state (`theme`, `isLoading`, `error`, `updateTheme`, `resetTheme`, `refresh`). Loads whenever the current team's theme isn't loaded yet: after a fresh sign-in and on every team switch (#4563). Never twice for one team, never on the server. A user's saved pick wins on these loads (#1596). `error` holds the last failed load's message (#4551). `updateTheme`/`resetTheme` never send a `primary`/`neutral` outside `PRIMARY_COLORS`/`NEUTRAL_COLORS` (`utils/savable-theme.ts`); left out means not saved, so the app's own colour applies (#6063) |
| `useAdmin()` | Barrel export for all admin composables |

## Components

### Dashboard Components
- `Admin/Dashboard.vue` - Overview with stats cards
- `Admin/StatsCard.vue` - Individual KPI card with trend
- `Admin/RecentActivity.vue` - Activity feed

### User Management Components
- `Admin/UserList.vue` - Paginated user table with search
- `Admin/UserActions.vue` - Dropdown menu (ban, delete, impersonate)
- `Admin/UserBanForm.vue` - Ban form with reason and duration
- `Admin/UserCreateForm.vue` - Create user form

### Team Components
- `Admin/TeamList.vue` - Team table with member counts
- `Admin/TeamMembers.vue` - View team members
- `TeamRolesSettings.vue` - Rôles tab (`/admin/[team]/team/roles`, #4106): owner and member read-only; admin editable by the owner only (read-only for everyone else, never deletable, #4130); the team's own roles (name + ticked actions grouped per package, labels from `croutonActions`), create / edit actions / delete via crouton-auth `useTeamRoles()`. Actions you don't hold are disabled; a role holding one opens read-only. i18n `teams.rolesScreen.*`. Prop `hideHeader` (default `false`) keeps only the description; exposes `openCreate()` for the page's `CroutonPageHeader` button (#4836).
- `TeamDomainSettings.vue` - Domeinen tab (`/admin/[team]/team/domains`): public-site toggle, custom domains, add form. Prop `hideHeader` (default `false`) hides the title and keeps the description; the page draws its own `CroutonPageHeader` (#4929).
- `TeamSiteInfoSettings.vue` - Site-info tab (`/admin/[team]/team/site-info`): contact e-mail, links, social media. Prop `hideHeader` hides the title + bottom save row; exposes `save()`, `saving`, `canSave` (greyed until a field changes, #4961; compare in `utils/site-info.ts`).
- `TeamFaviconSettings.vue` - favicon upload (saves straight away). Prop `sectionHeading` draws the title as a small `h4` (#4961).
- `TeamThemeSettings.vue` - Uiterlijk tab (`/admin/[team]/team/look-and-feel`): presets, colours, corners, own-theme switch (now saved, #4982). Prop `hideHeader` hides the title and the unsaved pill notice (the page bar carries Undo + Save); exposes `save()`, `undo()`, `hasChanges`, `saving`, `canSave`.

### Global Components
- `ImpersonationBanner.vue` - Top banner when impersonating a user

## Pages

### Team Admin Pages (new)

| Page | Purpose |
|------|---------|
| `/admin/[team]` | Team admin dashboard |
| `/admin/[team]/members` | Team member management |
| `/admin/[team]/invitations` | Pending invitations management |
| `/admin/[team]/team/settings` | Team settings (name, slug, logo, delete) — save in the page bar (#4961) |

### Super Admin Pages

| Page | Purpose |
|------|---------|
| `/super-admin` | Dashboard with stats overview |
| `/super-admin/users` | User management page |
| `/super-admin/teams` | Team oversight page |

## Middleware

### can (crouton-auth)

Team admin pages are guarded by crouton-auth's `can` middleware: each page names
the action it needs (#4105).

```vue
<script setup lang="ts">
definePageMeta({ middleware: ['auth', 'can'], can: 'site:manage' })
</script>
```

**What it checks:**
1. User is authenticated (else → `/auth/login?redirect=…`)
2. Every matched route record's `meta.can` is allowed in the route's `[team]`
   (`team.vue` asks `admin:access`, each child its own action) — refused → 403
3. Super-admins skip the check

The actions per page: admin home + `team.vue` → `admin:access`; members, invitations, roles,
settings, email logs/templates → `team:manage`; site info, look & feel, redirects →
`site:manage`; domains → `team:domains`. The `team.vue` tabs and the admin side menu's Team section both draw from `useTeamAdminPages()` (list in `app/utils/team-pages.ts`), so they show the same pages in the same order and only pages you can open.

`team-admin` is **deprecated**: it now runs the same check with `team:manage`
(default owner/admin — the same people as before). No package page uses it.

### super-admin

Protects routes that require super admin privileges.

```vue
<script setup lang="ts">
definePageMeta({
  middleware: 'super-admin'
})
</script>
```

## Server Utilities

### requireSuperAdmin(event)

Server-side authorization check. Throws 403 if user is not a super admin.

```typescript
import { requireSuperAdmin } from '#crouton/admin'

export default defineEventHandler(async (event) => {
  const admin = await requireSuperAdmin(event)
  // admin is the authenticated super admin user
})
```

## API Endpoints

### Users

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/admin/users` | List users with pagination |
| GET | `/api/admin/users/[id]` | Get user details |
| POST | `/api/admin/users/create` | Create new user |
| POST | `/api/admin/users/ban` | Ban a user |
| POST | `/api/admin/users/unban` | Unban a user |
| DELETE | `/api/admin/users/delete` | Delete a user |

### Teams

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/admin/teams` | List teams with pagination |
| GET | `/api/admin/teams/[id]` | Get team details with members |

### Impersonation

| Method | Endpoint | Purpose |
|--------|----------|---------|
| POST | `/api/admin/impersonate/start` | Start impersonating a user |
| POST | `/api/admin/impersonate/stop` | Stop impersonation |

### Stats

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET | `/api/admin/stats` | Get dashboard statistics |

## Database Schema Extensions

The package extends the crouton-auth schema with these fields:

### User Table
| Field | Type | Description |
|-------|------|-------------|
| `superAdmin` | boolean | Whether user has super admin privileges |
| `banned` | boolean | Whether user is banned |
| `bannedReason` | text | Reason for the ban |
| `bannedUntil` | timestamp | When ban expires (null = permanent) |

### Session Table
| Field | Type | Description |
|-------|------|-------------|
| `impersonatingFrom` | text | Original admin ID when impersonating |

## Configuration

```typescript
// nuxt.config.ts
export default defineNuxtConfig({
  extends: ['@crouton/admin'],

  runtimeConfig: {
    public: {
      crouton: {
        admin: {
          // Super admin page route prefix (default: /super-admin)
          routePrefix: '/super-admin',
          // Enable impersonation feature
          impersonation: true,
          // Dashboard stats refresh interval (ms)
          statsRefreshInterval: 30000
        }
      }
    }
  }
})
```

## Common Tasks

### Make a user super admin

```typescript
// In a migration or seed script
import { db } from '@crouton/auth'
import { user } from '@crouton/auth/server/database/schema/auth'
import { eq } from 'drizzle-orm'

await db.update(user)
  .set({ superAdmin: true })
  .where(eq(user.email, 'admin@example.com'))
```

### Add admin pages to your app

1. Add the layer to your nuxt.config.ts:
   ```typescript
   export default defineNuxtConfig({
     extends: ['@crouton/admin']
   })
   ```

2. Pages are automatically available:
   - Team admin: `/admin/[team]/*`
   - Super admin: `/super-admin/*`

3. Customize by creating your own pages that override the defaults

### Show the team theme on a new page

Call `useTeamTheme()` — it loads the theme itself once the team is known (also on the first visit after a fresh sign-in, when the boot-time plugin had no team yet). Show `isLoading` while loading and `error` with a retry (`refresh()`) when the load fails; see `TeamThemeSettings.vue`.

### Customize impersonation banner

Create your own `ImpersonationBanner.vue` component in your app to override the default.

## Types

### AdminUser
Extended user type with admin fields.

### BanPayload
```typescript
interface BanPayload {
  userId: string
  reason: string
  duration: number | null // hours, null = permanent
}
```

### AdminStats
```typescript
interface AdminStats {
  totalUsers: number
  newUsersToday: number
  newUsersWeek: number
  bannedUsers: number
  totalTeams: number
  newTeamsWeek: number
  activeSessions: number
  superAdminCount: number
}
```

## Route Structure

```
/super-admin/                   # SUPER ADMIN (app owner only)
├── index                       # System dashboard
├── users                       # All users management
└── teams                       # All teams management

/admin/[team]/                  # TEAM ADMIN (team admins/owners)
├── index                       # Team admin dashboard
├── members                     # Team member management
├── invitations                 # Pending invitations
└── settings                    # Team settings
```

## Dependencies

- **Requires**: `@fyit/crouton-auth` (peer dependency)
- **Uses from auth**: `useTeam()`, `useSession()`, Team* components
- **Works with**: Any Nuxt UI 4 app

## Testing

```bash
pnpm typecheck && pnpm typecheck:packages  # from the repo root; see root CLAUDE.md "Post-change checks"
```

## Naming Conventions

```
Component: AdminDashboard, AdminUserList, ImpersonationBanner
Composable: useAdminUsers, useAdminTeams, useImpersonation
API: /api/admin/users, /api/admin/teams, /api/admin/impersonate/*
Middleware: super-admin, team-admin
Page: /super-admin/* (super), /admin/[team]/* (team)
```
