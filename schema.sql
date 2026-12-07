PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL, password_hash TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, initial INTEGER NOT NULL,
  UNIQUE(owner,name), UNIQUE(owner,id)
) STRICT;
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('income','expense')),
  UNIQUE(owner,kind,name), UNIQUE(owner,id,kind)
) STRICT;
CREATE TABLE IF NOT EXISTS operations (
  id INTEGER PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id),
  account INTEGER NOT NULL, category INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('income','expense')),
  amount INTEGER NOT NULL CHECK(amount > 0),
  day TEXT NOT NULL, note TEXT NOT NULL,
  FOREIGN KEY(owner,account) REFERENCES accounts(owner,id),
  FOREIGN KEY(owner,category,kind) REFERENCES categories(owner,id,kind)
) STRICT;
CREATE INDEX IF NOT EXISTS operation_period ON operations(owner,day DESC,id DESC);
CREATE INDEX IF NOT EXISTS operation_account ON operations(owner,account);
CREATE TABLE IF NOT EXISTS budgets (
  owner INTEGER NOT NULL REFERENCES users(id), month TEXT NOT NULL,
  category INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'expense' CHECK(kind='expense'),
  amount INTEGER NOT NULL CHECK(amount > 0),
  PRIMARY KEY(owner,month,category),
  FOREIGN KEY(owner,category,kind) REFERENCES categories(owner,id,kind)
) STRICT;
