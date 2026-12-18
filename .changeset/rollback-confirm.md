---
"@fyit/crouton-cli": patch
"@fyit/crouton-mcp": patch
---

`crouton rollback` now asks before removing; with no terminal it stops with exit 1 unless `--force` is passed (scripts: add `--force`). The MCP rollback tool passes `--force` when `dryRun: false`.
