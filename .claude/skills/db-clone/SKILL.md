---
name: db-clone
layer: stack
description: Mirror one app's D1 database into another environment — refresh staging from prod, seed a preview from staging, or (guarded) push to prod. Use for "clone a db", "refresh staging from prod". Not for seeding or migrations.
allowed-tools: Bash, Read, Grep, Glob
---

# db-clone — mirror one D1 database into another

Wraps **`scripts/db-clone.mjs`** (`pnpm db:clone`): exports a **source** Cloudflare
D1 database and imports it into a **target**, making the target an **exact mirror**
for staging/preview targets (every target table dropped, then re-imported); a prod
target gets the launch rules (see [Launch rules](#launch-rules-prod-target)). Database names are discovered from
each app's `wrangler.jsonc`, so it works for any app + any pair of its environments.

```bash
node scripts/db-clone.mjs --app <app> --from <env> --to <env> [--dry-run] [--yes]
# or: pnpm db:clone --app <app> --from <env> --to <env>
```

`<env>` is `prod` (the wrangler.jsonc top level) or any key under `env.*`
(`staging`, `preview`, …).

**Mobile / no-laptop:** there's also a `db-clone` GitHub Action
(`.github/workflows/db-clone.yml`) — *Actions → Run workflow → app/from/to* from
the GitHub app. It reuses the repo's `CLOUDFLARE_*` secrets (no Cloudflare site
needed); a prod target requires the `confirm_target_db` input (passed as
`--confirm`), and the pre-clone backup stays on the runner (never uploaded: public
repo, #3137). A prod target also takes `launch_report` (read-only report, nothing
written) and `owner` (passed as `--owner`). For
non-interactive runs the script takes `--confirm <db>` in place of the typed
prompt.

## When to use this — and when NOT to

Full mirror via `scripts/db-clone.mjs`. Trigger phrases: "clone a db", "refresh staging from prod", "copy prod data to staging", "seed a preview db", or reconstituting a wiped staging DB.

| Situation | Use |
|-----------|-----|
| "Is the data still there?" / "how many rows / bookings / users" — *check before cloning* | **`pnpm db:counts --app <app> --env <env>`** (read-only) or the `db-counts` Action |
| "Make staging look exactly like prod" / "refresh staging" / "seed a preview from staging" | **this skill** |
| "Reconstitute the wiped staging DB" (and prod still has the data) | **this skill** (`--from prod --to staging`) |
| Load a *specific* org / CSV import into a fresh DB | the app's `seedData/` + seed endpoints — NOT this |
| The source/target data is gone everywhere | re-seed from `seedData/`, don't clone |
| Add/alter a table (schema change) | the **db-migrations** skill |

A clone copies **all** data as-is, except into prod, where the launch rules leave
staging-only data and test accounts behind. It is not a substitute for seeding curated
fixtures or for migrations.

## Hard rules (the judgment this skill encodes)

1. **Always `--dry-run` first.** Read back the resolved names (e.g.
   `velo-db → velo-staging-db`) and the ordered plan before doing anything real.
   The dry run needs no Cloudflare credentials. For a prod target, run
   `--launch-report` second (needs credentials, read-only; it shows who and what
   gets copied).
2. **Cloning OVERWRITES the target.** Confirm the direction out loud
   (`--from` = the keeper, `--to` = the one wiped). Source == target is refused.
3. **Prod-as-target is the dangerous path** — treat it like the "never deploy to
   prod casually" rule. The script forces a **typed confirmation** (retype the
   target db name) and takes a **timestamped backup** to `.db-backups/` first.
   Don't pass `--yes` to a prod target unless the human explicitly asked for an
   unattended run. The default direction is **prod → staging**, never the reverse.
4. **A real run needs creds in the env:** `CLOUDFLARE_ACCOUNT_ID` +
   `CLOUDFLARE_API_TOKEN` (account → D1 Edit). Without them, only `--dry-run`
   works. `wrangler whoami` should resolve before a real run.
5. **Verify after.** Once imported, confirm with a row count, e.g.
   `npx wrangler d1 execute <target> --remote --command "SELECT (SELECT COUNT(*) FROM user) users, (SELECT COUNT(*) FROM organization) orgs"`.

## Launch rules (prod target)

Whenever the target is prod, `scripts/lib/db-launch.mjs` cleans the source dump in
`node:sqlite` first, and only the cleaned dump is imported (#5381):

- **Never copied** (rows only; the tables stay): `session`, `verification`,
  `auth_email_log`, `jwks`, `rateLimit`, `invitation`, `passkey`, `oauth*`,
  `scopedAccessToken`, `scopedAccessGrant`, `domain`.
- **Test accounts stay behind:** an email ending `@example.com` or `@resend.dev`, or an
  `email-probe:` id (`isTestAccount`), with their `account`, `member`, `user_profile`,
  `twoFactor` and `subscription` rows. Their `review-*` teams and personal teams go too,
  with every row of those teams. Every other team is copied.
- **Hand-over:** any text column holding a dropped user's id, or `seed` in
  `owner`/`createdBy`/`updatedBy`, goes to the team's kept owner/admin (owner before admin,
  earliest join). Never to another team's admin.
- **`--owner <email>`** (workflow input `owner`): a kept user on the source who takes
  over every team with no kept owner/admin (added or raised to `owner`) and rows with no
  team. Without it, such a team stops the run before anything is written, by name.
- **`--launch-report`** (workflow input `launch_report`): reads the source and prints
  the emptied tables, kept/skipped users, skipped teams, hand-overs and final row counts.
  Writes nothing.
- A whole-database scan (dropped ids, `seed`, dangling foreign keys) must be clean before
  the target is touched. Rows import parents-first and triggers last, so a stopped import
  can only leave cleaned rows. After the import, each table's row count is compared with
  the plan; a difference exits 1. Each table is counted on its own (D1 refuses one long
  UNION ALL), and a table that cannot be counted also exits 1.

## Flow

1. `--dry-run` to confirm names + direction.
2. (prod target only) typed confirmation + automatic backup to `.db-backups/`.
3. Export source → drop all target tables → import dump (prod target: clean the
   dump with the launch rules and scan it first, import the cleaned dump, compare counts).
4. Row-count check on the target.

See `writeups/guides/db-clone-guide.md` for the full reference.
