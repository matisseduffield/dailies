# Groups API

Groups let a few friends see how each other went on the day's puzzles. This is the
contract between the pages (`web/groups.js`, the only file that talks to it) and the
server. The server is the `dailies` Worker (`worker/worker.js`) with a D1 database
(`docs/groups-server.md`); `scripts/groups-mock.mjs` is a stand-in for this computer that
answers exactly as it does (a test compares the two).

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
- **No spoilers.** Until you have a result of your own for a game on a day, everyone
  else's result on it reaches you as its grade alone (see Reading a week).
- **Agreed first.** Before a person first starts or joins a group, the app shows once what
  is shared (their name and how each game went, with the people in the group), that names
  must not be offensive or abusive and that people and groups can be reported and removed,
  with the terms and the privacy policy, and one Agree button. The phone remembers it
  (`groups.agreed`).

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
| cluey | w 0..1, h helps 0..99, t seconds 0..359999 | h = 0 | 4:12 (Clean beside it) / 4:12, 2 helps / Gave up |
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
A person's line and picture of a game are shown only to someone who has finished that game
that day, or to the person themselves (`Groups.seen`); before then the line is Solved, Clean
or Lost, in the same place, and the server sends no more than that.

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
an unknown member, a member of another group, someone removed and a group that is gone
all answer the same `404 {"error":"No such group","code":"gone"}`, so none can be told
from the others.

## Endpoints

All under `https://dailies.teloone.au/api`. JSON in and out. Every refusal is
`{ "error": "words", "code": "..." }` with the status below.

| Method and path | Body | Answer |
| --- | --- | --- |
| `POST /groups` | `{ name, me }` (group's name, your name) | `201 { id, name, me: { id, secret, name }, code, until }`; `me.name` is your name as the filter left it |
| `GET /codes/:code` | | `200 { name, members }`: enough to confirm a join, nothing else. Counted guess: see limits |
| `POST /codes/:code/join` | `{ me }` | `201 { id, name, me: { id, secret, name } }`. `409` full |
| `GET /groups/:id?week=YYYY-MM-DD` (a Monday) | | `200 { id, name, version, week, keeper, members: [{ id, name, since }], days: { day: { memberId: { game: result } } } }`, `ETag: "version"`; `304` with `If-None-Match` unchanged |
| `PUT /groups/:id/days/:day` | `{ results: { game: result } }` | `200 { day, games }`: the games now recorded for you that day |
| `PATCH /groups/:id` | `{ name }` | `200 { name }`. Anyone in the group may rename it; filtered; six renames of a group an hour |
| `PATCH /groups/:id/me` | `{ name }` | `200 { name }` |
| `DELETE /groups/:id/me` | | `200 { ok: true }`. Leaving erases you |
| `DELETE /groups/:id/members/:memberId` | | `200 { ok: true }`. Only the keeper may remove someone else (`403 not-keeper` otherwise); they are erased as if they had left. `404 no-member`; `400` for yourself (leave instead) |
| `POST /groups/:id/code` | `{}` or `{ fresh: true }` | `200 { code, until }`: the live code as it is, or a new one once it has ended; `fresh` ends the old one at once (New code) |
| `POST /groups/:id/report` | `{}`, or `{ member }` for one person | `202 { ok: true }`. `404 no-member` for anyone not in the group, or yourself |

| Status | code | The phone reads it as |
| --- | --- | --- |
| 400 | `bad-day` | a day the group never takes: counted as sent |
| 400 | `bad-name` | that name can't be used |
| 400 | `bad-request` | malformed (can't connect) |
| 404 | `gone` | you are not in that group, or it is no more: **the only answer the phone forgets a group for** |
| 404 | `no-code` | no group has that code |
| 403 | `not-keeper` | only the keeper may remove someone |
| 404 | `no-member` | no such person in the group |
| 404 | `not-found` | no such route (can't connect) |
| 405 | `not-allowed` | (can't connect) |
| 409 | `full` | the group is full |
| 413 | `too-long` | (can't connect) |
| 422 | `bad-result` | a result that fails the check: kept, and tried again the next time the app starts |
| 429 | `too-many` | try again in an hour (a code, a join, a group's rename), in a day (starting a group), otherwise shortly |
| 503 | `try-again` | can't connect |

The phone acts on a refusal only when it is JSON with one of these codes and the status
that goes with it. Anything else, a 401, 403 or 404 from a challenge page, a proxy or a
Worker without `/api` among them, is "can't connect", and nothing is forgotten or marked
sent. Any 429, JSON or not, is "too many", worded by what was being done.

## Results, idempotently

`PUT /groups/:id/days/:day { results }` is refused (`400 bad-day`) for a day the group
doesn't take, and otherwise refused whole (`422 bad-result`) if any game in it is unknown
or its result fails the check above. Otherwise it merges game by game: a game
already recorded for that member and day keeps what it has, a new one is added. The
phone keeps, per group and day, the games it has sent, and sends a game only once; a
repeat is a no-op on both sides, and two phones sending in either order end the same.
One request carries a whole day. The group's `version` goes up only when the merge
added something.

The server takes today or yesterday somewhere on Earth (UTC-12 to UTC+14) by its own
clock, and nothing earlier than the day before the member joined; any other day is
`400 bad-day`. Each game keeps only its latest result on the phone, so there is never
more than a day or so to send. A phone marks a day sent on `400 bad-day`, so a day the
server will never take can't jam its queue. On `422` it marks nothing: it sends that
day's games one by one, so the good ones land, keeps the refused one, and tries it again
the next time the app starts (by then the server or the app may have been updated); the
day window ends it within two days. No other refusal marks anything sent.

## When the pages ask

Home never asks for anything: it only sends this phone's finished games, quietly, when
it is shown and when the app comes back to the front (at most every 15 seconds). The game
pages send nothing. Standings are read when Groups or a group's page is opened. A group's
page shows the last week it read, with this phone's own results added at once, and says in
one line when the server can't be reached or is busy.

## Reading a week

`GET /groups/:id?week=` gives every member's results for the week, except that for a day
and game the member asking has no result of their own for, everyone else's result on it
is `{ g }` alone: no numbers, no picture, no time. The asker's own results always come
whole. Once theirs is recorded the group's version has moved on, so the next read is whole.

## People: hide, report, remove

From a person's page (not your own): **Hide** drops their row from every board on this
phone, kept in `groups.hidden` on the phone and nowhere else, until shown again from the
group's menu (Hidden people, there only when someone is hidden). **Report** (a second tap
confirms) sends `POST /report { member }`, opens an email to support@teloone.au naming
the group (its name and id) and the person as shown, and then hides them; with no mail
app, the app says `noMail` and the address is shown with Copy address. **Remove from
group** (a second tap confirms) is offered only to the group's **keeper**: whoever
started the group or, once they have left, whoever has been in it longest (first by join
time; the week read names them as `keeper`). It erases the person from the group; their
phone's next request is `404 gone`, and it says once in Groups "You're no longer in
<group>." Report group, in the group's menu, also asks for a second tap and sends the
same kind of email.

Invite shares `Join <group> on Dailies with the code <CODE>` and, on a line of its own, the link:
someone who lands on the website can still type the code in the app, and a link that ends a message
is the one a chat app draws a card for. The card names the group (`previewTitle` in the Worker: the
home page opened with `?join=<CODE>` is served with "Join <group> on Dailies" as its `og:title`; the
code is looked up through the same count of wrong guesses as `GET /api/code/<CODE>`).

A week leaves a person's day blank only if it is still to come, or before they joined
(`since`, in UTC) with no result on it: a day with a result always shows.

## Codes and links

A group has at most one live code. A code lasts seven days from when it was made and is
never stretched; Invite shows it, or makes a new one once it has ended, and New code ends
it at once. A code that has run out may later be given to another group. Looking a code up
gives the group's name and how many are in it, nothing else.

The link is `https://dailies.teloone.au/g/CODE`. In a browser the site sends it on to
`/?join=CODE`, and the home page offers to join. The iPhone app claims it (Associated
Domains, `applinks:dailies.teloone.au`; the site's `apple-app-site-association` names
`4CN49LRZ9H.com.matisseduffield.ladder` for `/g/*`) and the Android app claims it (an
`autoVerify` intent filter for `https://dailies.teloone.au/g/*`; `assetlinks.json` is 404
until its fingerprints are filled in). Either app, cold or running, opens its home page as
`index.html?join=CODE`, the same step the website shows. Codes are short, so code lookups
and joins that miss are counted per network
address (kept only as a hashed stub): ten misses in an hour, then `429` until the hour
is up. Hits don't count.

## What is stored

- `groups (id, name, version, created)`
- `members (id, group_id, name, secret_hash, since, joined_at)`; `since` is the day they joined
- `results (member_id, day, game, g, score)`, primary key `(member_id, day, game)`; `score`
  is the checked fields and picture as JSON, or null
- `codes (code, group_id, expires)`
- `reports (group_id, by_member, at, group_name, names, member_id, member_name)`: who
  reported, the person reported (or null for the group) with their name as it stood, and
  a copy of the names at the time
- `guesses (who, n, since)`

Nothing else: no addresses, no phones, no times of play.

## Limits and housekeeping

- 20 members a group (`409` past it). 3 groups a phone is the pages' rule: with no
  accounts the server can't count a person's groups.
- Bodies up to 2 KB (ten results with pictures fit well inside); `week` must be a Monday; the answer covers that week's seven days.
- Result rows older than 35 days are deleted by a daily Cron Trigger. A group with no
  members is deleted with its codes at once. A member who leaves is deleted with
  their results; the others' boards simply lose that row.
- Reports: one a day from each member about each thing (the group, or one person) is
  kept, by `noteReport(env, report)` in the Worker, the one place a report is written;
  telling the owner by email is wired in there at deploy time. Nothing about reports is
  open to the public. A group can be deleted by hand from the database; its members' next
  read answers `404 gone` and their phones forget it.

## What the server must check

Every id, day, code and game name against its pattern before touching the database;
each result with the tables above (whole numbers, every field, no others, in range,
grade agreeing, picture agreeing); the member's secret hash on every group request; the day window on
`PUT`; names cleaned and filtered; body size; method per path; the code guess count. It
must never send a secret or hash in any answer, and the group read lists only member
ids and names. CORS: only `https://dailies.teloone.au`,
`https://appassets.androidplatform.net` (the Android app) and `app://dailies` (the iPhone
app), never a computer's own origins; nothing rides on cookies. The stand-in serves the
pages itself and sends CORS headers only with `--cors`. Methods `GET POST PUT PATCH DELETE OPTIONS`,
headers `Authorization, Content-Type, If-None-Match`, expose `ETag`. Answers carry
`Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`.
