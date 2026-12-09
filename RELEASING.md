# Releasing the crouton packages

All public `@fyit/crouton-*` packages are released together, at the same version. Your only
step for a release is replying `ok` on one pull request. No npm token is stored anywhere: GitHub
publishes through npm's trusted publishing.

## How a release happens

1. Changes that should ship carry a changeset (`pnpm changeset`, a small file in `.changeset/`).
2. Each time `main` moves, the **Release** workflow (`.github/workflows/release.yml`) opens or
   updates a pull request called **Version Packages**. It raises every package's version and
   writes the changelogs. It is opened by the Harness app, so the normal checks run on it.
3. Reply `ok` on that pull request. Once the checks are green it merges.
   If the pull request changes after your `ok` (it rebuilds itself whenever `main` moves), it
   waits for a fresh `ok` — you always approve what actually ships.
4. The merge starts the Release workflow again. It runs the clean-room install check on that
   commit, and only if that passes, publishes every package to npm (with the provenance badge)
   and adds one git tag per package, like `@fyit/crouton-core@0.2.0`.

If a publish stops halfway, the next run publishes only the packages that are still missing.
A real publish only starts from `main`. On any other branch you can only start a practice run:
Actions → Release → Run workflow → tick `dry_run`.

## One-time setup (before the first release)

npm has to be told that this repository's Release workflow may publish each package. Do this
once, from your own computer.

**You need:** npm 11.15.0 or newer (`npm --version`; update with `npm i -g npm@latest`),
two-factor login turned on for your npm account, and this repository checked out.

1. Log in to npm:

   ```bash
   npm login
   ```

2. Run the setup script from the repository root:

   ```bash
   node scripts/npm-trust-setup.mjs
   ```

   It shows you what it will do and asks before changing anything:
   - **Creates the packages that are not on npm yet.** npm can only trust a workflow for a
     package that exists, so it publishes a tiny placeholder for each missing one (version
     `0.0.0-placeholder`, under the `placeholder` tag, so nobody installs it by accident). If npm
     says a version is only "staged", run `npm stage approve` for it and run the script again.
   - **Allows the Release workflow to publish every package** (`npm trust github …`). npm asks
     for your two-factor code.

   It is safe to run again: packages that already exist and already trust the workflow are
   skipped.

3. Reply `ok` on the **Version Packages** pull request.

## When something goes wrong

- **The publish step fails with an auth error** — the one-time setup is missing for a package.
  Run `node scripts/npm-trust-setup.mjs` again, then re-run the failed Release workflow run.
- **The clean-room check is red** — nothing was published. Fix the problem on `main`; the next
  push runs the release again.
- **You want to check a release without publishing** — start the Release workflow by hand with
  `dry_run` ticked. It packs everything and shows what would be published, and pushes no tags.
