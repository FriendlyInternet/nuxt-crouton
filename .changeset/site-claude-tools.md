---
'@fyit/crouton-cli': patch
---

`crouton init --site` inside the crouton repo now also sets up Claude's page tools at `/mcp` behind sign-in: it adds `@fyit/crouton-collab` and `@fyit/crouton-mcp-toolkit`, writes `croutonMcpToolkit` and `croutonAuth.mcpOAuth`, the `global_fetch_strictly_public` Worker flag, and `collab: true` plus the `/mcp`, OAuth and collab smoke reads in `deploy.config.json`. A `--site` outside the repo is unchanged.
