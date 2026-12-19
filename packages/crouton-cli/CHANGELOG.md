# @fyit/crouton-cli

## 0.2.2

### Patch Changes

- 0f51843: `crouton rollback` now asks before removing; with no terminal it stops with exit 1 unless `--force` is passed (scripts: add `--force`). The MCP rollback tool passes `--force` when `dryRun: false`.

## 0.2.1

### Patch Changes

- 5e60aa2: New sites made with `crouton init <name> --site` no longer hand ownership to whoever signs up first. `init --site` now asks for the owner's e-mail (or takes `--owner-email <address>`), turns on invite-only sign-up, and stores the address as `CROUTON_OWNER_EMAIL`. Only that e-mail can create an account without an invitation, and it becomes the site's owner. Set `CROUTON_OWNER_EMAIL` as a secret on the deployed app too. Existing apps are unchanged. Fixes #5192.

## 0.2.0

### Patch Changes

- af16e41: `crouton config`: an explicit `dialect: null`/`''` in the config file no longer
  silently routes into the unexercised PostgreSQL path — the fallback is now sqlite
  (matching the c12 default that already covers an absent key). Centralized the
  fallback in `resolveDialect()` so it lives in one testable place. Fixes #1450.
