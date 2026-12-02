-- Groups' store (Cloudflare D1, bound to the `dailies` Worker as DB). The first
-- migration: it only makes tables, so it can be run before or after the Worker
-- that reads them is deployed. docs/groups-server.md says how to run it.
--
-- Times are milliseconds since 1970 (UTC); days are YYYY-MM-DD in the player's
-- own calendar. No addresses, no phones, no times of play.

-- A group. active is when a member last used it; one unused for 90 days is deleted.
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,              -- 16 random URL-safe characters
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created INTEGER NOT NULL,
  active INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS groups_active ON groups (active);

-- A person in a group. Only a salted hash of their secret is kept.
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,              -- 16 random URL-safe characters
  group_id TEXT NOT NULL,
  name TEXT NOT NULL,
  secret_hash TEXT NOT NULL,        -- SHA-256 of a fixed prefix, the member's id and the secret
  since TEXT NOT NULL,              -- the day they joined (UTC)
  joined_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS members_group ON members (group_id, joined_at);

-- A finished game: its grade and, unless sent by an older version of a game, its
-- checked numbers and picture as JSON. The first one recorded stands.
CREATE TABLE IF NOT EXISTS results (
  member_id TEXT NOT NULL,
  day TEXT NOT NULL,
  game TEXT NOT NULL,
  g INTEGER NOT NULL,
  score TEXT,
  PRIMARY KEY (member_id, day, game)
);
CREATE INDEX IF NOT EXISTS results_day ON results (day);

-- A join code: four capitals that lead to a group until they expire.
CREATE TABLE IF NOT EXISTS codes (
  code TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS codes_group ON codes (group_id);
CREATE INDEX IF NOT EXISTS codes_expires ON codes (expires);

-- A report of a group, or of one person in it, with a copy of the names at the time.
-- Kept 30 days.
CREATE TABLE IF NOT EXISTS reports (
  group_id TEXT NOT NULL,
  by_member TEXT NOT NULL,          -- who reported
  at INTEGER NOT NULL,
  group_name TEXT NOT NULL,
  names TEXT NOT NULL,              -- JSON list of the members' names
  member_id TEXT,                   -- the person reported, or null for the group
  member_name TEXT                  -- their name as it stood
);
CREATE INDEX IF NOT EXISTS reports_group ON reports (group_id, by_member, member_id, at);
CREATE INDEX IF NOT EXISTS reports_at ON reports (at);

-- Wrong guesses at a code in the last hour, by a stub of the asker's hashed network
-- address. Deleted after a day.
CREATE TABLE IF NOT EXISTS guesses (
  who TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  since INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS guesses_since ON guesses (since);

-- Other limits: kind 'create' and 'join' by the same hashed network stub, 'write'
-- by member id. n counts from since; the count starts again when its window is up.
-- Deleted after a day.
CREATE TABLE IF NOT EXISTS counts (
  kind TEXT NOT NULL,
  who TEXT NOT NULL,
  n INTEGER NOT NULL,
  since INTEGER NOT NULL,
  PRIMARY KEY (kind, who)
);
CREATE INDEX IF NOT EXISTS counts_since ON counts (since);
