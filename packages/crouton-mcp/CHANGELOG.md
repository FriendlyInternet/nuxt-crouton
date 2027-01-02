# @fyit/crouton-mcp

## 1.0.0

### Patch Changes

- Updated dependencies [a196d0a]
- Updated dependencies [20e34b3]
- Updated dependencies [c4d5cc8]
- Updated dependencies [da64141]
  - @fyit/crouton-cli@1.0.0

## 0.2.4

### Patch Changes

- Updated dependencies [5696ce0]
  - @fyit/crouton-cli@0.2.4

## 0.2.3

### Patch Changes

- Updated dependencies [88d9cce]
- Updated dependencies [0d60ad8]
- Updated dependencies [0b56892]
  - @fyit/crouton-cli@0.2.3

## 0.2.2

### Patch Changes

- 1236324: Make `generate_collection`, `dry_run` and `rollback` work against the real generator: pass the `generate` subcommand and the `--noDb`/`--noTranslations` flags the CLI reads, run it without a shell, read stderr too, report the folder the generator actually wrote, list dry-run files from its `•` lines, and fail a rollback of a missing collection.
- 4bf0dbc: The Claude connector's dry_run works without a database type, offers only sqlite, and its CLI help lists only commands that exist.
- 512b7e0: The Claude connector's validate_schema now refuses the same field names the generator refuses, and its examples no longer include `id`.
- 0f51843: `crouton rollback` now asks before removing; with no terminal it stops with exit 1 unless `--force` is passed (scripts: add `--force`). The MCP rollback tool passes `--force` when `dryRun: false`.
- adc72a4: init_schema starters and the guide examples are schemas the generator accepts.
- Updated dependencies [512b7e0]
- Updated dependencies [b9eff1f]
- Updated dependencies [422521d]
- Updated dependencies [0f51843]
- Updated dependencies [adc72a4]
  - @fyit/crouton-cli@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [5e60aa2]
  - @fyit/crouton-cli@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [af16e41]
  - @fyit/crouton-cli@0.2.0
