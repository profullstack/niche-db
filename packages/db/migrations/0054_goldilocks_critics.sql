-- Goldilocks: every free critic score a title has, five at most, and the day
-- each one was read.
--
-- `critic`, `critic_by` and `critic_count` stay the score the Goldilocks number
-- is made of. `critic_at` is the day its source says it was that number: the
-- Tomatometer on Wikidata can be months behind Rotten Tomatoes, and a reader is
-- owed the date. `more_critics` is the other critic scores of the same title,
-- [{ "by": "metascore", "score": 85, "count": 60, "at": "2026-07-23" }, ...],
-- kept apart from the leading one so a pass that could not reach Wikidata can
-- leave them as they were.
alter table goldilocks_scores
  add column if not exists critic_at text
    check (critic_at is null or critic_at ~ '^\d{4}-\d{2}-\d{2}$');
alter table goldilocks_scores
  add column if not exists more_critics jsonb not null default '[]'::jsonb;
