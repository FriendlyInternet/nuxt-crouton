---
'@fyit/crouton-cli': patch
---

Inside the crouton repo, an app scaffolded into `apps/<name>` or `pocs/<name>` now gets `cf:deploy` / `cf:staging` that run through `../../scripts/deploy-order.mjs` (migrate first when the database already exists). A scaffold anywhere else keeps the build → deploy → sync → migrate commands unchanged (#5792).
