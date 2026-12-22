---
'@fyit/crouton-i18n': patch
---

Public pages now get the right `<html lang>` in every language: crouton-i18n fills `language` into each layer's own `i18n.locales` list (the generated `{ code, file }` entries had none, so every page said `lang="en"`)
