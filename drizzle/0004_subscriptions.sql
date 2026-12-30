CREATE TABLE billing_clients (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL COLLATE NOCASE,
  revision INTEGER NOT NULL DEFAULT 1,
  data TEXT NOT NULL,
  UNIQUE(owner,name)
);
