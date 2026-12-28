import { config } from '@nichedb/config';
import { badgeLabel, badgePath, badgeSnippet } from '../lib/goldilocks-badge.js';
import { Num, Relative } from './components.jsx';
import { Layout } from './Layout.jsx';

/** /goldilocks, and the block an item page carries when its title has a score. */

const KINDS = [
  [null, 'Everything'],
  ['film', 'Films'],
  ['tv', 'TV'],
  ['game', 'Games'],
];
const SORTS = [
  ['score', 'Best'],
  ['agree', 'Both agree'],
  ['audience', 'Audience favourites'],
  ['critics', 'Critics’ favourites'],
  ['newest', 'Newest'],
  ['worst', 'Worst'],
];
const NOUN = { film: 'film', tv: 'TV', game: 'game' };

/** What the gap between the two says, in words. */
export function gapText(gap) {
  if (Math.abs(gap) <= 3) return 'Critics and audience agree';
  return gap > 0
    ? `Audience liked it more, by ${gap} points`
    : `Critics liked it more, by ${-gap} points`;
}

const link = (report, change) => {
  const p = new URLSearchParams();
  const next = { kind: report.kind, sort: report.sort, q: report.q, offset: 0, ...change };
  for (const [k, v] of Object.entries(next))
    if (v && !(k === 'sort' && v === 'score')) p.set(k, String(v));
  const qs = p.toString();
  return `/goldilocks${qs ? `?${qs}` : ''}`;
};

const Choices = ({ options, current, href }) => (
  <p class="stats">
    {options.map(([value, label], i) => (
      <>
        {i ? ' · ' : ''}
        {value === current ? <strong>{label}</strong> : <a href={href(value)}>{label}</a>}
      </>
    ))}
  </p>
);

/** The badge for one title and the snippet that puts it on someone else's page. */
export const BadgeSnippet = ({ score, open = false }) => {
  const snippet = badgeSnippet(score, { site: config.siteUrl });
  return (
    <details class="panel" open={open}>
      <summary>Put this score on your site</summary>
      <p>
        <img src={badgePath(score.id)} alt={badgeLabel(score)} height="20" />
      </p>
      <p class="small muted">
        Paste this where the badge should show. It follows the score, so there is nothing to keep up
        to date.
      </p>
      <pre class="data">
        <code>{snippet.html}</code>
      </pre>
      <p class="small muted">Markdown, for a README or a forum post:</p>
      <pre class="data">
        <code>{snippet.markdown}</code>
      </pre>
      <p class="small muted">
        For the score without the two halves, end the image address with <code>?style=score</code>.
      </p>
    </details>
  );
};

export const GoldilocksBlock = ({ score }) => (
  <section>
    <h2>
      <a href="/goldilocks">Goldilocks Score</a>: {score.goldilocks}%
    </h2>
    <p>
      Critics {score.critic.score}% · Audience {score.audience.score}%. {gapText(score.gap)}.
    </p>
    <p class="small muted">
      Critics: {score.critic.by}
      {score.critic.reviews ? (
        <>
          {' '}
          (<Num n={score.critic.reviews} /> reviews)
        </>
      ) : null}
      . Audience: {score.audience.by}
      {score.audience.ratings ? (
        <>
          {' '}
          (<Num n={score.audience.ratings} /> ratings)
        </>
      ) : null}
      .
    </p>
    <BadgeSnippet score={score} />
  </section>
);

export function GoldilocksPage({ user, report }) {
  const { scores, total, offset, limit } = report;
  const last = offset + scores.length;
  return (
    <Layout
      user={user}
      canonical="/goldilocks"
      title="Goldilocks Score"
      description="Films, TV shows and video games by Goldilocks Score: the critic score and the audience score, averaged. Not too harsh, not too kind, just right."
    >
      <section class="hero">
        <h1>Goldilocks Score</h1>
        <p class="lede">
          Critics can be too cold and fans too hot. Average the two and you get the one that is just
          right.
        </p>
        <form method="get" action="/goldilocks" class="filters">
          {report.kind ? <input type="hidden" name="kind" value={report.kind} /> : null}
          {report.sort !== 'score' ? <input type="hidden" name="sort" value={report.sort} /> : null}
          <label>
            Title <input type="search" name="q" value={report.q ?? ''} />
          </label>
          <button type="submit">Find</button>
        </form>
        <Choices options={KINDS} current={report.kind} href={(kind) => link(report, { kind })} />
        <Choices options={SORTS} current={report.sort} href={(sort) => link(report, { sort })} />
      </section>

      <section>
        {scores.length ? (
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th class="num">Critics</th>
                <th class="num">Audience</th>
                <th class="num">Goldilocks</th>
              </tr>
            </thead>
            <tbody>
              {scores.map((s) => (
                <tr>
                  <td>
                    <a href={`/i/${s.item_id}`}>{s.title}</a>{' '}
                    <span class="small muted">
                      {[s.year, NOUN[s.kind]].filter(Boolean).join(' · ')}
                    </span>
                  </td>
                  <td class="num" title={s.critic.by}>
                    {s.critic.score}%
                  </td>
                  <td class="num" title={s.audience.by}>
                    {s.audience.score}%
                  </td>
                  <td class="num">
                    <strong>{s.goldilocks}%</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="muted">
            {report.q
              ? 'No scored title matches that. A title needs both a critic and an audience score.'
              : 'No scores here yet.'}
          </p>
        )}
        <p class="stats">
          {scores.length ? (
            <>
              {offset + 1} to {last} of <Num n={total} />
            </>
          ) : null}
          {offset > 0 ? (
            <>
              {' · '}
              <a href={link(report, { offset: Math.max(0, offset - limit) })}>Previous</a>
            </>
          ) : null}
          {last < total ? (
            <>
              {' · '}
              <a href={link(report, { offset: last })}>Next</a>
            </>
          ) : null}
        </p>
      </section>

      {scores.length ? (
        <section>
          <h2>Badges</h2>
          <p>
            Every scored title has a badge you can put on your own site: the score, with the critic
            and audience numbers beside it. Open a title for its snippet, or write the address
            yourself: <code>/goldilocks/badge/&lt;id&gt;.svg</code>, where the id is the title's
            IMDb id (<code>tt1375666</code>) or <code>igdb-</code> and the IGDB number for a game.
            Here is the one for {scores[0].title}:
          </p>
          <BadgeSnippet score={scores[0]} open />
        </section>
      ) : null}

      <section>
        <h2>How it is worked out</h2>
        <p>
          (Critics + Audience) ÷ 2. A title with only one of the two gets no score; nothing is
          estimated.
        </p>
        <ul>
          <li>
            Film and TV critics: the Rotten Tomatoes Tomatometer, or the Metacritic Metascore where
            there is none, as recorded on <a href="https://www.wikidata.org/">Wikidata</a> (CC0).
          </li>
          <li>
            Film and TV audience: the IMDb user rating out of 100, or the Rotten Tomatoes
            Popcornmeter for the few titles Wikidata has it for. An average rating is not the same
            measure as the share of people who liked something, so a score here can differ from one
            made of two Rotten Tomatoes numbers.
          </li>
          <li>
            Games: critic and user ratings from <a href="https://www.igdb.com/">IGDB.com</a>.
          </li>
        </ul>
        <p class="stats">
          {report.updated_at ? (
            <>
              Updated <Relative at={report.updated_at} /> ·{' '}
            </>
          ) : null}
          <a href="/api/v1/goldilocks">JSON</a>
        </p>
      </section>
    </Layout>
  );
}
