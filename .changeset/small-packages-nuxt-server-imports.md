---
'@fyit/crouton-admin': patch
'@fyit/crouton-ai': patch
'@fyit/crouton-assets': patch
'@fyit/crouton-catalog': patch
'@fyit/crouton-events': patch
'@fyit/crouton-flow': patch
'@fyit/crouton-layout': patch
'@fyit/crouton-auth': patch
---

The admin, AI, media, products, activity log, flow and layout packages now import their Nuxt server helpers themselves so they keep working on Nuxt 5, and they now need Nuxt 4.7 or newer. The login package's `requireAuth` also accepts Nuxt's own request type.
