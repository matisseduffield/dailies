# Accounts

Optional. Dailies works the same signed out; signing in only keeps a copy of what
the phone has saved, so it comes back on another phone or after a reinstall.
`web/account.js` is the page side, `/api/account/*` in `worker/worker.js` the
server, `worker/migrations/0002_accounts.sql` the tables, and
`tests/worker-accounts.test.js` the checks.

It is a Telo One account, not a Dailies one: one account per person, and a saved
copy per app under it (`saves`, keyed by app: dailies, muster, tally, pencil), so
the other apps can sign in to the same account later from the same server.

Pencil signs in here too (its `src/app/50-account.js`): its iPhone app calls from
`app://pencil` (allowed in `ORIGINS`), its copy may be up to 1 MB, and a code email
it asks for (`app: "pencil"`) goes out as Pencil. Its bundle id is in
`APPLE_AUDIENCES`, its Google iOS client in `GOOGLE_AUDIENCES`; its Android app uses
the same web client as Dailies (an Android client for its package and SHA-1s lets it).

## Ways in (no passwords)

- **Email**: a 6-digit code, kept as a hash for 10 minutes and 5 tries. Sent with
  Resend (`RESEND_API_KEY`, a Worker secret) from `MAIL_FROM` (default
  no-reply@teloone.au). Resend's free plan: 100 a day, 3,000 a month, shared with
  everything else on the account; past it, email sign-in says it is busy.
  Limits: 5 codes an hour to one address, 20 an hour from one network.
- **Apple** (iPhone app only): Sign in with Apple, with a nonce. Token audience: the
  bundle id, in the Worker var `APPLE_AUDIENCES`.
- **Google** (Android and iPhone apps): Android through Credential Manager for our web
  client; iPhone through Google's page with PKCE for our iOS client. Both client ids
  go in the Worker var `GOOGLE_AUDIENCES` (comma separated). The Android client
  needs the SHA-1 of both the release key and Play's app signing key.

None of these ids are secrets. Without them a way in is simply not offered (the
apps say which they can do in their `info` message). The website offers email only.

An address a provider vouches for joins the account that already has it, so email
and Google with the same address are one account. Apple's private relay addresses
never join another account.

## What is kept

- The account: a random id, its email address (to show and to send codes to), when
  it was made and last used.
- Each way in: the provider and its id for the person (for email, the address).
- Each signed-in phone: a hash of its session token, which way it came in, when.
- Dailies' saved copy: the phone's saved data as the pages keep it (each game's
  progress and stats, the home screen's days, the groups list with each group's
  member id and secret), up to 1 MB (about 2 KB for a day of all ten games). Not kept: Groups' hidden people, its
  agreement, groups the phone was dropped from.

Coming back, a saved key the phone lacks is taken. For a key both have, the phone
goes by what the saved copy held when it last read or saved it (`account.base`, a
short mark per key, kept on the phone and never sent): a key changed only on the
phone stays as it is, since the copy is just behind; one changed only in the copy
(another phone played on) is taken. One changed in both, or met for the first time
at sign-in, is joined: a game's result keeps the later day (finished over begun), a
game's progress keeps every day from both, the home screen's days keep the higher
count, the two groups lists are joined, and anything else stays the phone's.
(Until 2.21.8 a key both had kept the longer one, which put yesterday's result back
over today's whenever yesterday's happened to be longer.)

The phone never saves before it has read. A save goes out only when the copy was
read and joined since sign-in or since the app came to the front, and less than
five minutes ago; otherwise it reads first. A read that fails (no signal) sends
nothing and is tried again after 15 seconds, then a minute, then the next time the
app comes to the front. (Until 2.21.9 a failed read was followed by the save
anyway, so a new phone with patchy signal could put its empty copy over the
account's.) A save with nothing new in it is not sent.

## How long

- Codes: 10 minutes. Sessions: a year unused, or Sign out.
- An account unused for two years: deleted with everything under it.
- **Delete account** (in the app): the account, its ways in, sessions and saved
  copies are deleted at once. The phone's own data stays.

## Setting it up

1. Tables: `npx.cmd --yes wrangler@4 d1 migrations apply dailies --remote`.
2. Email: a Resend API key (sending only) as the secret:
   `npx.cmd --yes wrangler@4 secret put RESEND_API_KEY`, and `MAIL_FROM` if the
   verified domain is not teloone.au.
3. Vars: `APPLE_AUDIENCES = "com.matisseduffield.ladder"`, `GOOGLE_AUDIENCES` the
   web and iOS client ids; client ids also in `app/build.gradle.kts`
   (`GOOGLE_WEB_CLIENT_ID`) and `ios/Shell/SignIn.swift` (`googleClient`).
4. Deploy as in docs/groups-server.md.
