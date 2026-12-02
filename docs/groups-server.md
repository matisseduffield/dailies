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
6. When the Android fingerprints are known, fill `ANDROID_FINGERPRINTS` in
   `worker/worker.js` and deploy again; until then `/.well-known/assetlinks.json` is 404.
   Apple's file is live as soon as this is deployed (team `4CN49LRZ9H`, bundle
   `com.matisseduffield.ladder`, paths `/g/*`).

Workers Logs stay off. The Worker logs nothing itself.

Reports are not emailed (no outside services). To read them:
`npx.cmd --yes wrangler@4 d1 execute dailies --remote --command "SELECT * FROM reports ORDER BY at DESC"`.
To delete a group by hand, delete its rows from `results` (by its members' ids),
`members`, `codes` and `groups`; its members' phones forget it on their next read.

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
- if they report a group: which member reported it, when, and a copy of the group's
  name and its members' names at that moment.

About a connection, never the address itself: a short scrambled stub of the network
address, with a count, to limit wrong code guesses, groups started and groups joined.
About a group: when it was made and when someone in it last used it.

Nothing else: no accounts, emails, phone numbers, device ids, locations or addresses,
and no times of play other than Cluey's own time.

## How long

- A game's result: 35 days after its day, then deleted.
- A group: until its last member leaves, or 90 days after anyone in it last used it;
  then deleted with everything in it.
- A join code: 7 days after the last time anyone in the group opened Invite.
- Network stubs and counts: about a day.
- Reports: 30 days.

Deletion runs once a day (03:30 UTC). Everything goes by age, so a missed run only
delays it by a day.

## How a person's data is erased

- **Leave the group** (in the app): their name, member id, secret hash and every result
  are deleted at once. The others simply lose that row. If they were the last member,
  the group and its code go too.
- **Group deleted** (the last member leaves, 90 days unused, or by hand): every member,
  result and code of the group is deleted.
- A report already made keeps its copy of the names until it is 30 days old.
- Uninstalling the app or clearing its storage does not erase anything on the server
  (the phone has lost the secret that proves who it is); the data then goes by the
  90-day rule, and results after 35 days.

## Limits

- 20 members a group; bodies up to 2 KB.
- Wrong codes: 10 an hour per network, then 429 until the hour is up (hits don't count).
- Groups started: 10 a day per network. Groups joined: 20 an hour per network.
- Changes (sending results, renaming, Invite, report, leaving): 30 a minute per member.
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
