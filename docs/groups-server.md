# Groups server

The server half of Groups: routes under `/api/` in the `dailies` Worker
(`worker/worker.js`), a D1 database bound as `DB`, and a daily Cron Trigger for
housekeeping. `docs/groups-api.md` is the contract; `scripts/groups-mock.mjs` is the
stand-in it was checked against (`tests/worker-groups.test.js` runs one scripted
conversation through both and compares every answer).

## How the Worker is deployed today, and what changes

Until now the Workers `dailies`, `slugle` and `ladder` all ran `worker/worker.js` with
no bindings, deployed by hand without bundling, and there was no wrangler.toml for
them. So the Worker stays one file. Only `dailies` gets the database; `slugle` and
`ladder` keep running the same file with no bindings, where `/api/` answers 503 (the
pages read that as "can't reach") and everything else is as before.

`worker/wrangler.toml` is the config for `dailies` from now on (it keeps
`dailies.teloone.au` and the workers.dev address).

## Creating and deploying it (not done yet)

In a Terminal tab where wrangler is logged in, from `worker/`:

1. Make the database: `$env:CI = 'true'; npx.cmd --yes wrangler@4 d1 create dailies`.
   Put the `database_id` it prints into `wrangler.toml` in place of `TO-BE-CREATED`.
   The id is not a secret.
2. Make the tables: `npx.cmd --yes wrangler@4 d1 migrations apply dailies --remote`
   (runs `migrations/0001_groups.sql`; it only creates tables, so it is safe to run again).
3. Optional, recommended: a salt for the hashed network stubs, so they can't be
   reversed by trying every address: `npx.cmd --yes wrangler@4 secret put NETWORK_SALT`
   and paste a long random string. It never goes in the repository.
4. Deploy: `$env:CI = 'true'; npx.cmd --yes wrangler@4 deploy --config wrangler.toml`.
   This replaces the hand-deployed `dailies` Worker with the same script plus the
   binding, the route and the cron. Check `https://dailies.teloone.au/now` and a game
   page still load, then `/api/codes/BBBB` answers `{"error":"No such code"}`.
5. `slugle` and `ladder` need nothing; redeploy them with the same file only when
   it changes, as before.
6. The link files are live as soon as this is deployed: Apple's (team `4CN49LRZ9H`,
   bundle `com.matisseduffield.ladder`, paths `/g/*`) and Android's
   (`ANDROID_FINGERPRINTS`: our release key and Google Play's app signing key).

Workers Logs stay off (`[observability] enabled = false` in `wrangler.toml`). The Worker
logs nothing itself.

On any host but `dailies.teloone.au` (the `slugle` and `ladder` Workers, and the
workers.dev addresses), a page (`/`, `/index.html`, a game's folder or page, a short game
link, an invite `/g/CODE`) is sent on with a 301 to the same path on
`https://dailies.teloone.au`, where Groups can reach its server. Everything else answers
as before: `/now` (the apps' clock reads `dailies.matisseduffield.workers.dev/now`),
`/app`, `/.well-known/*`, `/api/*`, and every file a page loads (scripts, styles, fonts,
icons, `sw.js`, `manifest.json`), so installed pages and older apps see no change.

Reports (of a group, or of one person: who reported, whom, and the names as they stood)
are kept in the `reports` table by one function, `noteReport(env, report)` in
`worker/worker.js`, and reach the owner by email: after the confirmation, the phone opens
an email to support@teloone.au naming the group (its name and id) and, for a person, their
name as shown (with no mail app, the address is shown to copy), as Muster's reports do.
Nothing about reports is open to the public. To read the stored rows:
`npx.cmd --yes wrangler@4 d1 execute dailies --remote --command "SELECT * FROM reports ORDER BY at DESC"`.
To delete a group by hand, delete its rows from `results` (by its members' ids),
`members`, `codes` and `groups`; its members' phones forget it on their next read
(`404` with code `gone`, the only answer a phone forgets a group for).

Deploy the server, and check `/api` answers, before any app build with Groups goes to
review: a phone only forgets a group on our own JSON `gone`, so a missing `/api` is
"can't connect", but review against a dead server is still a rejection.

## What the server keeps about a person (for the privacy policy)

For each group a person is in:

- the name they chose for themselves in that group, and the group's name if they named it;
- a random member id, and a scrambled (hashed) copy of the random secret their phone
  holds; the secret itself is never kept;
- the day they joined and the moment they joined (used to list members in order);
- for each day and each game they finished: whether they lost, solved it or solved it
  clean, a few whole numbers that game's own result line is rebuilt from (for
  example Hunch's number of tries; Cluey's time), and a short code a small picture of
  the play is drawn from (no answers, words or anything typed);
- if they report a group or a person: which member reported it, when, the person
  reported (if one) and their name then, and a copy of the group's name and its members'
  names at that moment.

On the phone only, never sent: the people it has hidden, and that the agreement was given.

About a connection, never the address itself: a short scrambled stub of the network
address, with a count, to limit wrong code guesses, groups started and groups joined.
About a group: when it was made and when someone in it last used it.

Nothing else: no accounts, emails, phone numbers, device ids, locations or addresses,
and no times of play other than Cluey's own time.

## How long

- A game's result: 35 days after its day, then deleted.
- A group: until its last member leaves, or 90 days after anyone in it last used it;
  then deleted with everything in it.
- A join code: 7 days after it was made (New code ends it at once).
- Network stubs and counts: about a day.
- Reports: 30 days.

Deletion runs once a day (03:30 UTC). Everything goes by age, so a missed run only
delays it by a day.

## How a person's data is erased

- **Leave the group**, or **removed** by someone in it: their name, member id, secret
  hash and every result are deleted at once. The others simply lose that row. If they were the last member,
  the group and its code go too.
- **Group deleted** (the last member leaves, 90 days unused, or by hand): every member,
  result and code of the group is deleted.
- A report already made keeps its copy of the names until it is 30 days old.
- Uninstalling the app or clearing its storage does not erase anything on the server
  (the phone has lost the secret that proves who it is); the data then goes by the
  90-day rule, and results after 35 days.

## Who may remove someone

Only the group's keeper: whoever started it or, once they have left, whoever has been in
it longest. It is not stored: the keeper is the member with the earliest `joined_at`
(then the earliest row), which is exactly the starter until they leave, and the week read
says who it is (`keeper`). Anyone else is answered `403 not-keeper`.

## Limits

- 20 members a group; bodies up to 2 KB.
- Wrong codes: 10 an hour per network, then 429 until the hour is up (hits don't count).
- Groups started: 10 a day per network. Groups joined: 20 an hour per network.
- Changes (sending results, renaming, Invite, report, removing, leaving): 30 a minute per member.
- Renaming a group: 6 an hour, by everyone in it together. Names go through the word filter.
- Network stubs: an IPv6 address counts by its /64 (written out in full first), so no
  part of the host is kept.
- Results: only for today or yesterday somewhere on Earth by the server's clock, and
  not before the day before the member joined.

Several people behind one address (a school, a phone company) share the network limits,
so they are kept generous. What a determined person could still do: start ten groups a
day from each address they can use; guess codes ten an hour from each address (a
botnet could find live codes, which only lets it join a group and see first names and
results); invent good results within the ranges (the server can only check that they
are possible); fill a group they joined with fake members up to 20; and make many
small requests that cost database reads. None of it reaches anyone's secret or
another group's results.
