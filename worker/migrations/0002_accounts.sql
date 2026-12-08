-- Accounts (optional): a Telo One account, the ways into it, its sessions and a
-- saved copy of each app's data. Only makes tables, so it is safe to run again.
-- docs/accounts.md says what is kept and for how long.

-- An account. seen is when it was last used; one unused for two years is deleted.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,              -- 16 random URL-safe characters
  email TEXT NOT NULL DEFAULT '',   -- to show in the app, and to send codes to
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS accounts_email ON accounts (email);
CREATE INDEX IF NOT EXISTS accounts_seen ON accounts (seen);

-- A way in: ('email', the address), ('apple', Apple's user id) or ('google', Google's).
CREATE TABLE IF NOT EXISTS logins (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  account_id TEXT NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX IF NOT EXISTS logins_account ON logins (account_id);

-- A signed-in phone. Only a hash of its token is kept.
CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  via TEXT NOT NULL,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account_id);
CREATE INDEX IF NOT EXISTS sessions_seen ON sessions (seen);

-- A sign-in code sent by email: only its hash, for ten minutes and five tries.
CREATE TABLE IF NOT EXISTS mail_codes (
  email TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  expires INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0
);

-- An app's saved copy: for Dailies, what its pages keep on the phone, as JSON.
CREATE TABLE IF NOT EXISTS saves (
  account_id TEXT NOT NULL,
  app TEXT NOT NULL,
  data TEXT NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (account_id, app)
);
