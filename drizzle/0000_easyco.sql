CREATE TABLE accounts (
  id TEXT PRIMARY KEY NOT NULL,
  principal TEXT NOT NULL UNIQUE,
  company TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE operators (
  owner TEXT NOT NULL REFERENCES accounts(id),
  member TEXT NOT NULL REFERENCES accounts(id),
  PRIMARY KEY(owner, member),
  CHECK(owner <> member)
);
--> statement-breakpoint
CREATE TABLE hotels (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  template INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  nonce TEXT,
  state TEXT NOT NULL,
  UNIQUE(owner, name)
);
--> statement-breakpoint
CREATE TABLE events (
  hotel TEXT NOT NULL REFERENCES hotels(id),
  version INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  actor TEXT NOT NULL REFERENCES accounts(id),
  action TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  receipt TEXT,
  PRIMARY KEY(hotel, version),
  UNIQUE(hotel, request_id)
);
--> statement-breakpoint
CREATE INDEX receipts_by_time ON events(hotel, occurred_at) WHERE receipt IS NOT NULL;
