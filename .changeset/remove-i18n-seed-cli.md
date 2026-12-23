---
'@fyit/crouton-i18n': patch
---

Removed the `crouton-i18n-seed` command and the development-only `POST /api/seed/translations-ui` address. The command could not write to an app (it never signed in), and apps read their locale files without it.
