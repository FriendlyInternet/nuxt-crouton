---
'@fyit/crouton-email': patch
'@fyit/crouton-maps': patch
'@fyit/crouton-auth': patch
---

The email and maps packages now import their Nuxt server helpers themselves so they keep working on Nuxt 5, and they now need Nuxt 4.7 or newer. Resend delivery reports are now served by one route file instead of two identical ones.
