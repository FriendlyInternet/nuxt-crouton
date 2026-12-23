---
'@fyit/crouton-cli': patch
'@fyit/crouton-i18n': patch
---

`--no-db`, `--no-translations` and `--no-auto-merge` now work, on both `generate` and `config` (the camelCase forms `--noDb`, `--noTranslations`, `--noAutoMerge` still do). Scripts that already pass the dashed forms will see them take effect.
