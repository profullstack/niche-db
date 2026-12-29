-- Rotten Tomatoes pages: the title's year on its row, so the titles people are
-- looking up (this year's and last year's) are read before the back catalogue,
-- and so choosing what to read does not have to look anything up in `items`.
alter table rt_scores add column if not exists year integer;
create index if not exists rt_scores_queue_idx on rt_scores (next_at) where fetched_at is null;

-- And its title, so a search for a film's name can find a page nobody has read
-- yet and read it there and then (readNow), on this table alone.
alter table rt_scores add column if not exists title text;
