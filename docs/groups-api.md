# Groups API

Groups let a few friends see how each other went on the day's puzzles. This is the
contract between the pages (`web/groups.js`, the only file that talks to it) and the
server. The prototype's stand-in is `scripts/groups-mock.mjs`; the real one is to be
written from this page as part of the `dailies` Worker, with a D1 database.

## Principles

- **No accounts.** A phone that starts or joins a group is given a random member id
  and a secret for it. It keeps them (`localStorage['groups.list']`) and sends them
  with every request about that group. Lose the phone's storage and you are a new
  member next time; there is nothing to recover.
- **Little is shared, and only once a game is finished.** A member's chosen name, and
  for each day and game one of: not played, lost, solved, clean. Never answers,
  guesses, times, or anything typed in a puzzle.
- **First result stands.** A day's grade for a game, once recorded, never changes.
  Sending it again is harmless, so a phone can resend whenever it is unsure.

## Scoring (done by the pages, not the server)

A point for each puzzle solved, two for a clean solve, nothing for a loss or a
puzzle not played. A day is out of 20; a week (Monday to Sunday, in each phone's own
calendar) out of 140. Ties share a place (1, 1, 3). The server stores grades and does
no sums, so the rule can change without moving data.

## Shapes

- **Grades**: a string of ten characters, one per game in the home screen's order
  (Slugle, Hunch, Sorted, Reach, Cluey, Mend, Dated, Overland, Splice, Shunt):
  `-` not played, `0` lost, `1` solved, `2` clean. Example: `21-0------`.
- **Day**: `YYYY-MM-DD` in the player's own calendar (the day the puzzle was).
- **Ids**: group and member ids are 16 random URL-safe characters. Secrets are 32.
- **Code**: four capitals from `BCDFGHJKLMNPQRSTVWXZ` (no vowels, so no words).
- **Names**: a person's up to 24 characters, a group's up to 40; one line, no control
  characters or `<>`, crude words starred out (Muster's filter, `isBad`). Empty after
  cleaning is refused.

## Authentication

`Authorization: Bearer <memberId>.<secret>` on every request about one group. The
server keeps only a hash of the secret (SHA-256 with a fixed prefix). A wrong secret,
an unknown member, a member of another group and a group that is gone all answer the
same `404 {"error":"No such group"}`, so none can be told from the others.

## Endpoints

All under `https://dailies.teloone.au/api`. JSON in and out. Errors are
`{ "error": "words" }` with the status below.

| Method and path | Body | Answer |
| --- | --- | --- |
| `POST /groups` | `{ name, me }` (group's name, your name) | `201 { id, name, me: { id, secret }, code, until }` |
| `GET /codes/:code` | | `200 { id, name, members, full }`. Counted guess: see limits |
| `POST /codes/:code/join` | `{ me }` | `201 { id, name, me: { id, secret } }`. `409` full |
| `GET /groups/:id?week=YYYY-MM-DD` (a Monday) | | `200 { id, name, version, week, members: [{ id, name }], days: { day: { memberId: grades } } }`, `ETag: "version"`; `304` with `If-None-Match` unchanged |
| `PUT /groups/:id/days/:day` | `{ grades }` | `200 { day, grades }`: the stored grades after merging |
| `PATCH /groups/:id` | `{ name }` | `200 { name }`. Anyone in the group may rename it |
| `PATCH /groups/:id/me` | `{ name }` | `200 { name }` |
| `DELETE /groups/:id/me` | | `200 { ok: true }`. Leaving erases you |
| `POST /groups/:id/code` | | `200 { code, until }`: the group's live code with another week, or a new one |
| `POST /groups/:id/report` | `{}` | `202 { ok: true }` |

Statuses: `400` malformed or out of range, `404` no such code / group (see above),
`405` wrong method, `409` group full, `413` body over 2 KB, `429` too many code
guesses, `503` try again. The pages read `5xx` as "can't reach".

## Results, idempotently

`PUT /groups/:id/days/:day { grades }` merges position by position: a stored digit
stays, a stored `-` takes the sent character. The answer is the merged string, which
the phone keeps as "sent" for that day and group. A phone sends a day when its grades
have a digit that its "sent" copy lacks, so a repeat is a no-op on both sides, and two
phones sending in either order end the same. One request carries a whole day, so ten
games finished offline go in one call. The group's `version` goes up only when the
merge changed something.

The server refuses (`400`) a day more than one day ahead of its own UTC date, more
than seven days behind it, or earlier than the day before the member joined. (Phones
only send days from the one they joined on; the day either side allows for time
zones.) A phone treats a `400` on a day as sent, so a bad day can't jam its queue.

## Codes and links

A group has at most one live code. A code lasts seven days from the last time anyone
in the group opened Invite (`POST /code`), which gives it another week. A code that has
run out may later be given to another group. The link is
`https://dailies.teloone.au/g/CODE`: the site answers it with the home page, which offers
to join (the prototype redirects to `/?join=CODE`). The apps will want it as an app
link (see below). Codes are short, so code lookups and joins that miss are counted
per network address (kept only as a hashed stub): ten misses in an hour, then `429`
until the hour is up. Hits don't count.

## What is stored

- `groups (id, name, version, created)`
- `members (id, group_id, name, secret_hash, since, joined_at)`; `since` is the day they joined
- `days (member_id, day, grades)`, primary key `(member_id, day)`
- `codes (code, group_id, expires)`
- `reports (group_id, by_member, at, group_name, names)`: a copy of the names at the time
- `guesses (who, n, since)`

Nothing else: no addresses, no phones, no times of play.

## Limits and housekeeping

- 20 members a group (`409` past it). 3 groups a phone is the pages' rule: with no
  accounts the server can't count a person's groups.
- Bodies up to 2 KB; `week` must be a Monday; the answer covers that week's seven days.
- Day rows older than 35 days are deleted by a daily Cron Trigger. A group with no
  members is deleted with its codes at once. A member who leaves is deleted with
  their days; the others' boards simply lose that row.
- Reports: one per member per group per day is kept; each is emailed or listed for
  review. A group can be deleted by hand from the database; its members' next read
  answers `404` and their phones forget it.

## What the server must check

Every id, day, code and grades string against its pattern before touching the
database; the member's secret hash on every group request; the day window on `PUT`;
names cleaned and filtered; body size; method per path; the code guess count. It
must never send a secret or hash in any answer, and the group read lists only member
ids and names. CORS: allow any origin (the pages run from the site, from
`https://appassets.androidplatform.net` in the Android app and from `app://dailies` in
the iPhone app; nothing rides on cookies), methods `GET POST PUT PATCH DELETE OPTIONS`,
headers `Authorization, Content-Type, If-None-Match`, expose `ETag`. Answers carry
`Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`.
