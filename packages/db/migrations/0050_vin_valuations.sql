-- What a car was priced at, kept so it is not priced twice.
--
-- A valuation comes from a provider that meters its calls, so the answer for
-- one car at one mileage in one market is kept for a few days and re-read.
-- Three things move a price and all three are in the key:
--
--   vin         the car
--   zip         the market. A truck is worth more in Texas than in Vermont,
--               and a provider asked about two ZIP codes gives two answers.
--   miles_band  the odometer, rounded to the thousand. -1 means the caller
--               gave no mileage and the average for the car's age was assumed,
--               which is a different question from any mileage they could type.
--
-- `report` holds what the provider said, normalised, with its own payload
-- under `raw`. The private-party and trade-in figures derived from it are not
-- stored: they are arithmetic on this row, and recomputing them means a
-- changed ratio applies to every car at once.
--
-- As in 0008 and 0009: what was asked, never who asked.

create table auto_vin_valuations (
  vin         text not null references auto_vin_lookups (vin) on delete cascade,
  zip         text not null default '',
  miles_band  int not null default -1,
  provider    text not null,
  report      jsonb not null default '{}',
  fetched_at  timestamptz not null default now(),
  primary key (vin, zip, miles_band)
);
create index auto_vin_valuations_fetched_idx on auto_vin_valuations (fetched_at desc);
