# Venue till installers

Two ways to get a till running. Pick by what the box is.

| | `install.sh` (#804) | `pi/setup.sh` (#798) |
|---|---|---|
| **Target** | any Linux box with systemd | the bench Pi rig |
| **Needs a repo on the box?** | no | **yes** — runs from a checkout |
| **Builds on-site?** | no — downloads a prebuilt bundle | yes (needs ~6GB heap) |
| **Binds to an org?** | yes — pairing code | no — hand-seeded |
| **Use when** | provisioning a real venue | hacking on the Pi rig itself |

`install.sh` is the one an operator runs. `pi/` stays for the developer rig and
still owns the network/mDNS/printer-route specifics (`configure-network.sh`,
`avahi-alias`) that a generic installer deliberately doesn't touch.

## Install a till

**On the target box:**

```bash
curl -fsSL https://raw.githubusercontent.com/FriendlyInternet/nuxt-crouton/main/apps/kassa/deploy/install.sh \
  | sudo bash -s -- --release latest
```

It will prompt for a pairing code. Mint one first **in the app**, as a team member:

```
POST /api/crouton-sales/teams/<team>/devices/pairing-codes  →  { code, expiresAt }
```

The code is 8 characters (no `I` or `O`), single-use, and valid for 15 minutes.

That code is the **only** thing anyone types on the box. Everything else — which
organization, which event, the device's token and its own secret — comes back
from the claim and is written to `/etc/fanfare/device.env` (root-only, `0600`).

### What a paired till does by itself

Once paired, the till needs nothing else on the box:

- It **pulls** the event, products, categories, locations and printers from the
  online kassa, and its team (only the team's id, name and slug), and each
  event's print choice. With **Local device** chosen online, the till prints its
  own orders, also without internet, and the dot next to Local device online
  turns green while its printing runs. Orders taken on the till print only with
  Local device.
- It **pushes** its orders to the online kassa whenever it is online.
- Everything is **managed online**: change the menu there, not on the till.
- Helpers log in on the till with the **event's PIN**. Nobody can create an
  account on the till (sign-up is invite-only), and no account, password or team
  member is ever sent to it. Opening the till's address shows the current
  event's name-and-PIN form; **Volgende helper** hands over to the next helper.
  With no current event (or before the first pull) it says so and checks again
  every few seconds.

The installer switches this on in the service unit (`CROUTON_SALES_CLOUD_SYNC`,
`CROUTON_SALES_CLOUD_SYNC_URL` from the `FANFARE_API_URL` in `device.env`, and
`NUXT_PUBLIC_CROUTON_AUTH_SIGNUP=invite`, and
`NUXT_PUBLIC_CROUTON_AUTH_UI_REDIRECTS_UNAUTHENTICATED=/` so a signed-out page
goes to the till screen, not the account login). A value you add by hand in
`/etc/fanfare/fanfare.env` wins over the unit's.

### Preview without touching anything

```bash
bash install.sh --dry-run --release latest --code ABCD2345 --name "Bar till 1"
```

Runs anywhere, including a laptop with no systemd. Prints every action it would
take and exits.

### Options

| Flag | Meaning |
|---|---|
| `--release <tag>` | bundle to install (default: latest `venue-*` release) |
| `--api-url <url>` | origin that accepts the claim (default: `https://kassa.friendlyinter.net`) |
| `--code <code>` | pairing code, instead of being prompted |
| `--name <name>` | device name in the org's device list (default: hostname) |
| `--reclaim` | re-pair a box that already has an identity |
| `--skip-claim` | install and wire only; pair later |
| `--dry-run` | preview; touch nothing |

Env equivalents: `FANFARE_API_URL`, `FANFARE_PAIRING_CODE`, `FANFARE_DEVICE_NAME`,
`FANFARE_INSTALL_DIR`, `FANFARE_PORT`, `FANFARE_USER`, `FANFARE_PRINTER_HOSTS`.

## After it runs

```bash
systemctl status fanfare
journalctl -u fanfare -f
```

The till listens on `:3000` and restarts on failure and on boot — surviving a
power cut is the point.

The installer ends with a reachability report: the local app, the cloud origin,
and (when `FANFARE_PRINTER_HOSTS="192.168.1.72 192.168.1.73"` is set) each
printer's `:9100`. **Those checks report, they never fail the install** — a till
with an unplugged printer should still boot so it can be fixed on site.

## Upgrading

Re-run the same command. The bundle is replaced, the device identity is left
alone (`--reclaim` to re-pair), and the previous build stays at
`/opt/fanfare/output.old` for a manual rollback. It also rewrites the service
unit, so a till paired before cloud sync was switched on by the installer gets
it now. To give a till to another team, see
[Moving a till to another team](#moving-a-till-to-another-team).

Data lives in `/opt/fanfare/.data` (outside `output`, so an update keeps it).
On start the service applies new database migrations first
(`output/server/migrate.mjs`, run by the unit's `ExecStartPre`); going back to
`output.old` does **not** undo them. A release without `migrate.mjs` is too old
for this installer, which stops and says so. The installer needs Node.js 22 or
newer and installs it when missing.

## Moving a till to another team

A till belongs to one team. Paired to another team while it still holds the old
one, it syncs nothing and logs once per start:

```
[crouton-sales] this till belongs to team "<old>" but is paired to "<new>" — nothing is synced. See apps/kassa/deploy/README.md, "Moving a till to another team".
```

Move it in this order:

1. Connect the till and check online that its last orders arrived.
2. Stop the service: `sudo systemctl stop fanfare`.
3. Move `/opt/fanfare/.data` away (e.g. `sudo mv /opt/fanfare/.data /opt/fanfare/.data.old`).
4. Run the installer with `--reclaim` and the new team's pairing code.

Why this order: orders that were not sent before step 4 can't be sent any more,
and pairing without step 3 marks them as sent while they never arrived (they
stay only in the moved database).

## Publishing a bundle

The installer downloads what `.github/workflows/release-venue-bundle.yml`
publishes. Cut one from the Actions tab (**Release venue bundle** →
*Run workflow* → tag e.g. `venue-2026.08.03`), or push a `venue-*` tag.

It builds kassa with `NITRO_PRESET=node-server` and runs
`scripts/venue-bundle-check.mjs`, which starts the bundle from a temp folder —
the same check CI runs on every kassa PR — then attaches `fanfare-venue.tar.gz` plus a `.sha256` the
installer verifies.

## Layout on the box

```
/opt/fanfare/output/          the Nitro server bundle
/opt/fanfare/output.old/      previous bundle (rollback)
/opt/fanfare/.data/           database (db/sqlite.db), uploads (blob), kv — kept across updates
/opt/fanfare/BUNDLE.json      tag + commit + build time
/etc/fanfare/fanfare.env      port, auth secret            (0600; a value set here wins over the unit's)
/etc/fanfare/device.env       org, event, token, secret    (0600)
/etc/systemd/system/fanfare.service
```
