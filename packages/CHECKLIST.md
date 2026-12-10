# Adding a package: checklist

Tick every line before a new package is done. Each line links a real example to copy.

- **Translations en / fr / nl**, no hardcoded language (#4418) — [`packages/crouton-bookings/i18n/locales/en.json`](crouton-bookings/i18n/locales/en.json), [`packages/crouton-bookings/i18n/locales/fr.json`](crouton-bookings/i18n/locales/fr.json), [`packages/crouton-bookings/i18n/locales/nl.json`](crouton-bookings/i18n/locales/nl.json)
- **Register in `croutonApps`** so `hasApp()` finds it — [`packages/crouton-bookings/app/app.config.ts`](crouton-bookings/app/app.config.ts)
- **Collections in `croutonCollections`** with a translated sidebar label (`withNavLabel`) — [`packages/crouton-bookings/app/app.config.ts`](crouton-bookings/app/app.config.ts)
- **Roles**: actions with labels in `croutonActions`, checked with `can(action)` / `requireCan` (#4123) — [`packages/crouton-bookings/app/app.config.ts`](crouton-bookings/app/app.config.ts)
- **Page blocks and page types** with name, description and icon (`croutonBlocks` / `pageTypes`) — [`packages/crouton-bookings/app/app.config.ts`](crouton-bookings/app/app.config.ts), [`packages/crouton-pages/CLAUDE.md`](crouton-pages/CLAUDE.md) (Page Type Registration)
- **Layout blocks** sized to the pane (`croutonLayoutBlocks`) — [`packages/crouton-bookings/app/app.config.ts`](crouton-bookings/app/app.config.ts), [`.claude/skills/block-authoring/SKILL.md`](../.claude/skills/block-authoring/SKILL.md)
- **Chart presets** if the package has numbers — [`packages/crouton-bookings/app/plugins/charts.ts`](crouton-bookings/app/plugins/charts.ts), [`packages/crouton-charts/app/composables/useCroutonChartRegistry.ts`](crouton-charts/app/composables/useCroutonChartRegistry.ts), endpoint [`packages/crouton-bookings/server/api/crouton-bookings/teams/[id]/charts/bookings-by-slot.get.ts`](crouton-bookings/server/api/crouton-bookings/teams/%5Bid%5D/charts/bookings-by-slot.get.ts)
- **Activité on every save**: hand-written saves call the `crouton:activity` hook — guard [`scripts/lib/activity-guard.test.mjs`](../scripts/lib/activity-guard.test.mjs), example [`packages/crouton-bookings/collections/emailtemplates/server/api/teams/[id]/bookings-emailtemplates/[emailtemplateId].patch.ts`](crouton-bookings/collections/emailtemplates/server/api/teams/%5Bid%5D/bookings-emailtemplates/%5BemailtemplateId%5D.patch.ts)
- **Smoke reads**: every new endpoint goes into each consuming app's `deploy.config.json` `smoke.reads` — [`apps/velo/deploy.config.json`](../apps/velo/deploy.config.json)
- **Own `CLAUDE.md` + package catalog** — [`packages/crouton-bookings/CLAUDE.md`](crouton-bookings/CLAUDE.md), then run [`scripts/gen-package-catalog.mjs`](../scripts/gen-package-catalog.mjs)
- **Label** `pkg:<name>` — [`.github/labels.yml`](../.github/labels.yml)
