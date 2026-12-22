---
"@fyit/crouton-admin": patch
"@fyit/crouton-auth": patch
"@fyit/crouton-core": patch
"@fyit/crouton-i18n": patch
---

Admin user actions sent without a body now answer 400 instead of crashing, and the server code typechecks on Nitro v3 as well as Nitro v2.
