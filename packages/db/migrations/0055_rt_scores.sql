-- Rotten Tomatoes scores read from Rotten Tomatoes' own title pages, so a film
-- or a show's Goldilocks Score is made of its two numbers there and of nothing
-- else: the Tomatometer and the Popcornmeter (packages/db/src/rt-scores.js).
--
-- One row per title that has a Rotten Tomatoes id on Wikidata (P1258) and an
-- IMDb id of ours. A row is read slowly, one page at a time, and read again
-- when `next_at` comes round: a film in its first year every few days, an old
-- one monthly.
create table if not exists rt_scores (
  imdb_id        text primary key check (imdb_id ~ '^tt\d+$'),
  -- 'm/the_odyssey_2026' or 'tv/severance': the path of the title's page.
  rt_id          text not null,
  -- IMDb's vote count when the row was listed: the well-known titles are read first.
  weight         integer not null default 0,
  critic         smallint check (critic between 0 and 100),
  critic_count   integer,
  audience       smallint check (audience between 0 and 100),
  -- "25,000+ Verified Ratings" kept as its lower bound.
  audience_count integer,
  -- 'new' not read yet; 'ok' read; 'gone' the page is not there; 'error' it could not be read.
  status         text not null default 'new' check (status in ('new', 'ok', 'gone', 'error')),
  fails          smallint not null default 0,
  fetched_at     timestamptz,
  next_at        timestamptz not null default now()
);
create index if not exists rt_scores_due_idx on rt_scores (next_at, weight desc);

-- Refused by the site (403, 429): nothing more is asked of it until `until`.
-- One row at most.
create table if not exists rt_scores_hold (
  one    boolean primary key default true check (one),
  until  timestamptz not null,
  status integer
);

-- Where a half of a Goldilocks Score was read, when it is not where its source
-- is usually read: a Tomatometer read on rottentomatoes.com and not on Wikidata.
alter table goldilocks_scores add column if not exists critic_via text;
alter table goldilocks_scores add column if not exists audience_via text;
