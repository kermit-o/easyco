CREATE TABLE usb_presence (
  hotel TEXT NOT NULL REFERENCES hotels(id),
  device TEXT NOT NULL,
  run TEXT NOT NULL,
  connection TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','disconnected','interrupted')),
  seen INTEGER NOT NULL,
  PRIMARY KEY(hotel,device)
);
