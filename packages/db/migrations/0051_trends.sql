-- What the index is filling up with more than it was last week (/trending).
--
-- Grouping two weeks of items on a request cannot finish (one day is about
-- 600k rows, and a plain count of it took 53 s cold on 2026-12-14), so the
-- worker rolls each finished UTC day up once and /api/trending reads these.
create table if not exists trend_days (
  day        date primary key,
  -- Distinct sources whose sampled, fresh, English-enough titles were counted.
  sources    integer not null default 0,
  -- Sampled items that were counted.
  items      integer not null default 0,
  rolled_at  timestamptz not null default now()
);

-- One row per term per day: how many sources used it in a title that day.
create table if not exists trend_terms (
  day      date not null references trend_days(day) on delete cascade,
  term     text not null,
  sources  integer not null,
  primary key (day, term)
);
create index if not exists trend_terms_term_idx on trend_terms (term);

-- New items per collection per day, counted exactly, for the collections side.
create table if not exists trend_collections (
  day            date not null references trend_days(day) on delete cascade,
  collection_id  bigint not null references collections(id) on delete cascade,
  items          integer not null,
  primary key (day, collection_id)
);
