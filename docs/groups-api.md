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
  for each day and finished game a few whole numbers that game's own line is rebuilt
  from on other phones (Hunch: the tries; Sorted: the mistakes), its grade, and a short
  string a small picture of the play is drawn from. Never answers, words or anything
  typed; the one time shared is Cluey's. No text is stored except names.
- **First result stands.** A game's result for a day, once recorded, never changes.
  Sending it again is harmless, so a phone can resend whenever it is unsure.

## Scoring (done by the pages, not the server)

A point for each puzzle solved, two for a clean solve, nothing for a loss or a
puzzle not played. A day is out of 20; a week (Monday to Sunday, in each phone's own
calendar) out of 140. Ties share a place (1, 1, 3).

## A game's result

`{ g, ...score }`: `g` is the grade (0 lost, 1 solved, 2 clean); the score is every
field below for that game, each a whole number in its range, and nothing else. `w` is
1 if solved. The server must work the grade out from the score with the rule below and
refuse a result whose `g` disagrees. A result saved by an older version of a game has
no score: then `{ g }` alone is accepted (shown as "Solved" or "Lost").

| Game | Fields (inclusive ranges) | Clean when | Line rebuilt |
| --- | --- | --- | --- |
| slugle | w 1..1, s steps 1..99, p par 1..20, h hints 0..99 | h = 0 and s ≤ p | Solved in 5, par 5[, 1 hint] |
| hunch | w 0..1, n tries 1..6 | n ≤ 3 | Got it in 4 / Out of tries |
| sorted | w 0..1, m mistakes 0..4, s groups found 0..4, t groups 4..4 | m = 0 | No mistakes / 2 mistakes / 2 of 4 sorted |
| reach | w 0..1, n moves 0..5, p par 1..5 | n ≤ p | Solved in 4, par 3 / Gave up |
| cluey | w 0..1, h helps 0..99, t seconds 0..359999 | h = 0 | 4:12, clean / 4:12, 2 helps / Gave up |
| mend | w 0..1, l swaps left 0..20, a swaps allowed 1..40, e spare 0..20, u gave up 0..1 | l ≥ e | 2 of 24 swaps left / Gave up / Out of swaps |
| dated | w 0..1, n placed 0..20, t cards 1..20, l lives 0..3 | l ≥ 3 | 7 of 7, 3 lives left / 5 of 7, out of lives |
| overland | w 0..1, n guesses 1..40, b best 1..20 | n ≤ b | 4 guesses, best 4 / Lost, best 5 |
| splice | w 0..1, c checks 0..20, u gave up 0..1 | c ≤ 1 | Solved with 1 check / Gave up / Out of checks |
| shunt | w 0..1, n moves 0..999, p par 1..99, u gave up 0..1 | n ≤ p | 14 moves, par 12 / Gave up / Out of moves |

Grade: 0 if `w` is 0, else 2 if clean, else 1. `Groups.check(game, result)` in
`web/groups.js` is this rule as code; the server should port it as it is and the tests
hold the two to the same answers. The ranges only stop nonsense; they can't stop a
friend inventing a good day, which a group of friends can live with.

Every game's line is rebuilt word for word. Cluey's time is shared because it is that
game's own result; no other game shares a time.

## A game's picture

A result with a score may also carry `v`: a string of at most 81 characters that a
person's day draws as a small picture of the play (see `picture()` in `web/index.html`).
It is built by the game from what it already records for its own share card: no letters,
words, numbers of the solution or country names. The server must check it against the
score exactly as below and refuse the whole result if it doesn't agree; a phone whose
picture doesn't agree sends the result without it.

| Game | v | Must agree |
| --- | --- | --- |
| slugle | a letter a step: s, or h for a step a hint gave | only s and h; length s; no more h than hints |
| hunch | five marks a try: 2 right place, 1 in the word, 0 not | only 0 1 2; length 5 × n; 22222 exactly once, last, if won, else never |
| sorted | a letter a try: the group's level 0 to 3 when right, x when not | only 0 to 3 and x; length s + m; m x's; s different levels |
| reach | the sign of each move: + - x / | only those; length n |
| cluey | the grid, a letter a square: # block, . filled unaided, c found by a check, r revealed | only those; length a square of 3 to 9; no c or r when h = 0 |
| mend | a digit a swap made: letters it put right, 0 to 2 | only 0 1 2; at most a long; exactly a - l long if won |
| dated | a digit a card in the order dealt: 1 placed right, 0 wrong | only 0 1; n ones; 3 - l zeros |
| overland | a digit a guess: 2 on a shortest route, 1 joined but off it, 0 never joined | only 0 1 2; length n |
| splice | a run of links a check, 1 right and 0 not, checks split by `|` | runs of 2 to 12, all the same length; c runs; the last all 1 if won |
| shunt | h if played in Hard mode, else empty | only that |

Shunt has nothing more to draw than its moves against par, so its picture is a par meter.
A person's pictures are shown only to someone who has finished that game today, or to the
person themselves (`Groups.canSee`); the line and Clean are always shown.

## Shapes

- **Day**: `YYYY-MM-DD` in the player's own calendar (the day the puzzle was).
- **Results of a day**: `{ game: result }`, games named as in the table, at most ten.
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
| `GET /groups/:id?week=YYYY-MM-DD` (a Monday) | | `200 { id, name, version, week, members: [{ id, name }], days: { day: { memberId: { game: result } } } }`, `ETag: "version"`; `304` with `If-None-Match` unchanged |
| `PUT /groups/:id/days/:day` | `{ results: { game: result } }` | `200 { day, games }`: the games now recorded for you that day |
| `PATCH /groups/:id` | `{ name }` | `200 { name }`. Anyone in the group may rename it |
| `PATCH /groups/:id/me` | `{ name }` | `200 { name }` |
| `DELETE /groups/:id/me` | | `200 { ok: true }`. Leaving erases you |
| `POST /groups/:id/code` | | `200 { code, until }`: the group's live code with another week, or a new one |
| `POST /groups/:id/report` | `{}` | `202 { ok: true }` |

Statuses: `400` malformed or out of range, `404` no such code / group (see above),
`405` wrong method, `409` group full, `413` body over 2 KB, `429` too many code
guesses, `503` try again. The pages read `5xx` as "can't reach".

## Results, idempotently

`PUT /groups/:id/days/:day { results }` is refused whole (`400`) if any game in it is
unknown or its result fails the check above. Otherwise it merges game by game: a game
already recorded for that member and day keeps what it has, a new one is added. The
phone keeps, per group and day, the games it has sent, and sends a game only once; a
repeat is a no-op on both sides, and two phones sending in either order end the same.
One request carries a whole day. The group's `version` goes up only when the merge
added something.

The server refuses (`400`) a day more than one day ahead of its own UTC date, more
than seven days behind it, or earlier than the day before the member joined. (Phones
only send days from the one they joined on; the day either side allows for time
zones.) A phone treats a `400` on a day as sent, so a bad day can't jam its queue.

## When the pages ask

Home never asks for anything: it only sends this phone's finished games, quietly, when
it is shown (at most every 15 seconds). Standings are read when Groups or a group's page
is opened. A group's page shows the last week it read, with this phone's own results
added at once, and says in one line when the server can't be reached.

## Codes and links

A group has at most one live code. A code lasts seven days from the last time anyone
in the group opened Invite (`POST /code`), which gives it another week. A code that has
run out may later be given to another group. The link is
`https://dailies.teloone.au/g/CODE`: the site answers it with the home page, which offers
to join (the prototype redirects to `/?join=CODE`). The apps will want it as an app
link. Codes are short, so code lookups and joins that miss are counted per network
address (kept only as a hashed stub): ten misses in an hour, then `429` until the hour
is up. Hits don't count.

## What is stored

- `groups (id, name, version, created)`
- `members (id, group_id, name, secret_hash, since, joined_at)`; `since` is the day they joined
- `results (member_id, day, game, g, score)`, primary key `(member_id, day, game)`; `score`
  is the checked fields and picture as JSON, or null
- `codes (code, group_id, expires)`
- `reports (group_id, by_member, at, group_name, names)`: a copy of the names at the time
- `guesses (who, n, since)`

Nothing else: no addresses, no phones, no times of play.

## Limits and housekeeping

- 20 members a group (`409` past it). 3 groups a phone is the pages' rule: with no
  accounts the server can't count a person's groups.
- Bodies up to 2 KB (ten results with pictures fit well inside); `week` must be a Monday; the answer covers that week's seven days.
- Result rows older than 35 days are deleted by a daily Cron Trigger. A group with no
  members is deleted with its codes at once. A member who leaves is deleted with
  their results; the others' boards simply lose that row.
- Reports: one per member per group per day is kept; each is emailed or listed for
  review. A group can be deleted by hand from the database; its members' next read
  answers `404` and their phones forget it.

## What the server must check

Every id, day, code and game name against its pattern before touching the database;
each result with the tables above (whole numbers, every field, no others, in range,
grade agreeing, picture agreeing); the member's secret hash on every group request; the day window on
`PUT`; names cleaned and filtered; body size; method per path; the code guess count. It
must never send a secret or hash in any answer, and the group read lists only member
ids and names. CORS: allow any origin (the pages run from the site, from
`https://appassets.androidplatform.net` in the Android app and from `app://dailies` in
the iPhone app; nothing rides on cookies), methods `GET POST PUT PATCH DELETE OPTIONS`,
headers `Authorization, Content-Type, If-None-Match`, expose `ETag`. Answers carry
`Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`.
