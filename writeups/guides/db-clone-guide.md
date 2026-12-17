# db-clone — copy one D1 database into another

`scripts/db-clone.mjs` mirrors one of an app's Cloudflare D1 databases into
another of its environments: `prod → staging`, `staging → prod`,
`staging → preview`, etc. The target becomes an **exact copy** of the source
(full mirror — every table is dropped and re-imported). Into prod, the launch
rules apply (see [Launch rules](#launch-rules-prod-target)).

It's generic across the monorepo: database **names** are discovered from each
app's `wrangler.jsonc` (`apps/<app>`, `pocs/<app>`, or `workers/<app>`), so the
same command works for velo, fanfare, triage, … without hardcoding ids.

## Usage

```bash
node scripts/db-clone.mjs --app <name> --from <env> --to <env> [--dry-run] [--yes]
# or: pnpm db:clone --app <name> --from <env> --to <env>
```

- `--from` / `--to` env is either `prod` (the wrangler.jsonc top level) or any
  key under `env.*` (`staging`, `preview`, …).
- `--dry-run` prints the planned `wrangler` commands and exits **without**
  touching anything — and needs **no** Cloudflare credentials.
- `--launch-report` (prod target only) reads the source, applies the launch rules
  in memory and prints the report — nothing is written (needs credentials).
- `--owner <email>` (prod target only) names a real user on the source who takes
  over teams with no kept owner/admin.

### Examples

```bash
# Refresh staging from prod (common case)
node scripts/db-clone.mjs --app velo --from prod --to staging

# Push staging up to prod — guarded (see Safety)
node scripts/db-clone.mjs --app velo --from staging --to prod

# Preview the plan only
node scripts/db-clone.mjs --app velo --from prod --to staging --dry-run
```

## Run it from your phone (no Cloudflare site, no laptop)

There's a **`db-clone` GitHub Action** for mobile use: in the GitHub app go to
**Actions → "db-clone" → Run workflow**, pick *app / from / to*, and run. It uses
the `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` repo secrets the deploy
workflows already use, so there's nothing to set up on Cloudflare.

- Cloning **into prod** requires the `confirm_target_db` input to equal the exact
  target db name, or the run aborts (the workflow passes it as `--confirm`).
- The pre-clone prod backup stays on the runner and is not uploaded (public
  repo, #3137).
- `launch_report` (tick box) runs `--launch-report`; `owner` passes `--owner`. The
  run summary shows `launch report (read-only, nothing written)` for a report.

Defined in `.github/workflows/db-clone.yml`.

### Check before you clone (read-only `db-counts`)

To *inspect* a database without changing it, use the **`db-counts`** button
(Actions → "db-counts" → app/env) or `pnpm db:counts --app <app> --env <env>`.
It prints the row count of every table (users, organizations, bookings, …) to
the run summary — SELECT only, nothing written. Use it to confirm whether data
is present before deciding to clone/restore. Defined in
`.github/workflows/db-counts.yml` / `scripts/db-counts.mjs`.

## Safety

Cloning **overwrites the target**, so the dangerous direction is writing *into*
production:

- **Reading from prod is free** (export is read-only).
- **When the target is prod**, the script:
  1. takes a **timestamped backup** of the prod db first → `.db-backups/<db>-<ts>.sql`
     (gitignored), then
  2. requires a **typed confirmation** — you retype the target db name — unless
     you pass `--yes`.
- Source and target resolving to the **same** database is refused.

## Launch rules (prod target)

A copy into production keeps the content, the teams and the real people, and never
brings staging-only data (#5381, `scripts/lib/db-launch.mjs`):

- **Never copied** (rows dropped, tables kept): `session`, `verification`,
  `auth_email_log`, `jwks`, `rateLimit`, `invitation`, `passkey`, the `oauth*` tables,
  `scopedAccessToken`, `scopedAccessGrant`, `domain`.
- **Test accounts stay behind:** `@example.com` / `@resend.dev` emails and
  `email-probe:` ids, with their accounts, memberships, profiles, 2FA and
  subscriptions. Their `review-*` teams and personal teams are left out with all their rows.
- **Hand-over:** a dropped user's id in any text column, or `seed` in
  `owner`/`createdBy`/`updatedBy`, is replaced by the team's kept owner/admin; a team
  without one uses `--owner` (made the team's owner), or the run stops naming the team.
  Rows with no team go to `--owner` or stop the run.
- **No half-done copy:** all of this runs on an in-memory copy before anything is
  written. Only the cleaned dump is imported, so even a stopped import can't put a test
  account, session or key on production. Rows go in parents-first, triggers last, and
  each table's row count is compared with the plan afterwards.

## How it works

1. Resolve source/target db names from `wrangler.jsonc`.
2. (prod target only) back up the target.
3. `wrangler d1 export <source> --remote` → a SQL dump.
4. (prod target) apply the launch rules in `node:sqlite`, scan the whole database,
   and write the cleaned dump (rows parents-first, triggers last).
5. List the target's tables and `DROP` them all.
6. `wrangler d1 execute <target> --remote --file <dump>` to import (prod target: the
   cleaned dump), then (prod target) compare each table's row count with the plan.
7. Print a table-count summary and the backup path.

D1 databases are resolved by **name** at the account level, so the script runs
from the repo root and doesn't depend on a wrangler config in the cwd.

## Requirements

A real run (anything but `--dry-run`) needs Cloudflare credentials in the
environment: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (a token with
account D1 Edit). The `--dry-run` path needs neither.
