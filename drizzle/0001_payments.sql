CREATE TABLE payment_events (
  hotel TEXT NOT NULL REFERENCES hotels(id),
  version INTEGER NOT NULL,
  occurred_at INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('local', 'stripe_test')),
  reference TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('authorized','declined','captured','canceled')),
  reason TEXT,
  held INTEGER NOT NULL CHECK(held BETWEEN 0 AND 3000),
  captured INTEGER NOT NULL CHECK(captured BETWEEN 0 AND 3000),
  released INTEGER NOT NULL CHECK(released BETWEEN 0 AND 3000),
  sale INTEGER,
  PRIMARY KEY(hotel,version),
  FOREIGN KEY(hotel,version) REFERENCES events(hotel,version)
);
