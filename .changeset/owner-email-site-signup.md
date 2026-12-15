---
"@fyit/crouton-auth": patch
"@fyit/crouton-cli": patch
---

New sites made with `crouton init <name> --site` no longer hand ownership to whoever signs up first. `init --site` now asks for the owner's e-mail (or takes `--owner-email <address>`), turns on invite-only sign-up, and stores the address as `CROUTON_OWNER_EMAIL`. Only that e-mail can create an account without an invitation, and it becomes the site's owner. Set `CROUTON_OWNER_EMAIL` as a secret on the deployed app too. Existing apps are unchanged. Fixes #5192.
