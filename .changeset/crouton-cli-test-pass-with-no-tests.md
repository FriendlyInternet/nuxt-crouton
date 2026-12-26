---
'@fyit/crouton-cli': patch
---

A scaffolded app's `test` script now passes when the app has no tests yet (`vitest run --passWithNoTests`), so a fresh app or `--site` passes its own test command; a failing test still fails it (#5840).
