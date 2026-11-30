-- kdm's site admin account (#4596).
-- Rule: the site admin address is `<site>@maartenlauwaert.eu`. This site's literal: `kdm@maartenlauwaert.eu`.
-- SQL can't hold a variable, so the literal repeats in each statement below, and it is always compared with lower(email).
-- Why a trigger: the default-team join (crouton-auth addUserToDefaultOrg) stays the only code that writes the member row —
-- this only raises the row it just inserted for the owner address in team `kdm` from `member` to `admin` (team admin, not superAdmin).
-- Why it's safe: crouton-email is on, so an unconfirmed account can't sign in — only the mailbox owner can claim the address.
-- Why an existing plain-member row is DELETED, not raised: an existing account may be signed in by someone else, and a session
-- stays valid in the browser cookie for up to 5 minutes after its row is deleted (auth.ts session cookieCache.maxAge 300).
-- With no member row that leftover session can't edit anything (canEditPages reads the row live). The next real sign-in,
-- which needs the mailbox, re-adds the row through the default-team join and the trigger makes it admin.
-- The address's sessions and OAuth tokens are deleted too (session first, so oauthAccessToken.sessionId is set null by its FK).
-- It never lowers or removes an `owner`/`admin` row (the role = 'member' guards) and never touches the review login.
-- Re-running the DELETEs changes nothing, and if the account doesn't exist they touch 0 rows.
-- Known gap (accepted for staging): an existing database migrates BEFORE the new Worker goes live (scripts/deploy-order.mjs
-- "migrate-first"). For those few seconds the old Worker, which signs people in without e-mail confirmation, runs against this
-- trigger: anyone signing in as the owner address in exactly that window gets an admin row. Considered & rejected: granting admin
-- only once the address is confirmed (a trigger on user.emailVerified) — the epic's Decisions log (2026-11-30, step 8) chose admin at join time.
CREATE TRIGGER `kdm_site_admin_on_join` AFTER INSERT ON `member` WHEN NEW.`role` = 'member' AND NEW.`organizationId` IN (SELECT `id` FROM `organization` WHERE `slug` = 'kdm') AND NEW.`userId` IN (SELECT `id` FROM `user` WHERE lower(`email`) = 'kdm@maartenlauwaert.eu') BEGIN UPDATE `member` SET `role` = 'admin' WHERE `id` = NEW.`id`; END;--> statement-breakpoint
DELETE FROM `member` WHERE `role` = 'member' AND `organizationId` IN (SELECT `id` FROM `organization` WHERE `slug` = 'kdm') AND `userId` IN (SELECT `id` FROM `user` WHERE lower(`email`) = 'kdm@maartenlauwaert.eu');--> statement-breakpoint
DELETE FROM `session` WHERE `userId` IN (SELECT `id` FROM `user` WHERE lower(`email`) = 'kdm@maartenlauwaert.eu');--> statement-breakpoint
DELETE FROM `oauthAccessToken` WHERE `userId` IN (SELECT `id` FROM `user` WHERE lower(`email`) = 'kdm@maartenlauwaert.eu');--> statement-breakpoint
DELETE FROM `oauthRefreshToken` WHERE `userId` IN (SELECT `id` FROM `user` WHERE lower(`email`) = 'kdm@maartenlauwaert.eu');
