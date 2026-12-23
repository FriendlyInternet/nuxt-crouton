---
'@fyit/crouton-core': patch
---

A new app no longer shows an error at its first start after generating a collection, or after a clean `nuxt build`: crouton-core copies the schema files NuxtHub leaves out of `node_modules/@nuxthub/db`.
