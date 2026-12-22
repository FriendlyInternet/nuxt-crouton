---
'@fyit/crouton-mcp': patch
---

Make `generate_collection`, `dry_run` and `rollback` work against the real generator: pass the `generate` subcommand and the `--noDb`/`--noTranslations` flags the CLI reads, run it without a shell, read stderr too, report the folder the generator actually wrote, list dry-run files from its `•` lines, and fail a rollback of a missing collection.
