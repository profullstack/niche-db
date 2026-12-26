-- The Goldilocks Score (/goldilocks): one row per film, show or game that has
-- both a critic score and an audience score, and the average of the two.
--
-- Rebuilt daily by packages/db/src/goldilocks.js. A table of its own because
-- the two halves come from different sources (critics from Wikidata, audience
-- from the IMDb rows in `screen`), and because ranking items by a number inside
-- `data` would read every row of a collection.
create table if not exists goldilocks_scores (
  -- 'imdb:tt1375666' or 'igdb:1942': what every row about the same work shares.
  key             text primary key,
  item_id         bigint not null references items(id) on delete cascade,
  kind            text not null check (kind in ('film', 'tv', 'game')),
  title           text not null,
  year            integer,
  critic          smallint not null check (critic between 0 and 100),
  critic_by       text not null,
  critic_count    integer,
  audience        smallint not null check (audience between 0 and 100),
  audience_by     text not null,
  audience_count  integer,
  score           numeric(4,1) generated always as ((critic + audience) / 2.0) stored,
  -- Audience minus critics: +41 is a crowd pleaser the critics disliked.
  gap             smallint generated always as (audience - critic) stored,
  updated_at      timestamptz not null default now()
);
create index if not exists goldilocks_scores_item_idx on goldilocks_scores (item_id);
create index if not exists goldilocks_scores_rank_idx on goldilocks_scores (kind, score desc);
