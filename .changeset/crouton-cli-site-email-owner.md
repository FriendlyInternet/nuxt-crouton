---
'@fyit/crouton-cli': minor
---

`crouton init --site --email-from <address>` adds crouton-email with that sender and, with `--owner-email` on Cloudflare, writes the owner to `wrangler.jsonc` `env.staging.vars` and prints the staging sign-up link (#6100). The unread `croutonEmail: { enabled: true }` block is no longer written for `--features email` (it failed typecheck).
