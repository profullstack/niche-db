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

/** A score's source in a word or two, for a table cell. The full name is `by`. */
const SHORT = {
  tomatometer: 'Tomatometer',
  metascore: 'Metascore',
  'rt-average': 'RT average',
  lexicon: 'Lexicon',
  allmovie: 'AllMovie',
  'opencritic-top': 'OpenCritic',
  'opencritic-recommend': 'OpenCritic recommend',
  criticdb: 'CriticDB',
  popcornmeter: 'Popcornmeter',
  imdb: 'IMDb',
  'igdb-critics': 'IGDB critics',
  'igdb-users': 'IGDB users',
};
export const shortBy = (s) => SHORT[s?.source] ?? s?.by ?? '';

const dated = (ymd, how) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd ?? ''))) return null;
  const d = new Date(`${ymd}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? null
    : d.toLocaleDateString('en-US', { ...how, timeZone: 'UTC' });
};
const monthOf = (ymd) => dated(ymd, { month: 'short', year: 'numeric' });
const dateOf = (ymd) => dated(ymd, { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * A score the way its source writes it. One on a scale a reader would not
 * convert in their head says what it comes to out of 100 as well, because that
 * is the number the Goldilocks Score is made of.
 */
export function shown(s) {
  const own = s?.display;
  const pct = `${s?.score}%`;
  if (!own || own === pct) return pct;
  return own.endsWith('/100') ? own : `${own} (${pct})`;
}

/** Every critic score of a title, the one the number is made of first. */
const criticsOf = (s) => (s.critics?.length ? s.critics : [s.critic]);

/** Whose the two numbers in a row are: "Critics: Tomatometer, Jul 2026 · Audience: IMDb". */
export const fromLine = (s) =>
  `Critics: ${[shortBy(s.critic), monthOf(s.critic.as_of)].filter(Boolean).join(', ')} · Audience: ${shortBy(s.audience)}${
    // A film or a show is meant to be both Rotten Tomatoes numbers: say when it is not yet.
    s.kind !== 'game' && s.audience.source === 'imdb'
      ? ' (Rotten Tomatoes audience score not read yet)'
      : ''
  }`;

/**
 * Where a number is from, in one line: who made it, how many opinions, the day
 * the source dates it and where it was read.
 */
export function sourceLine(s, noun = 'reviews') {
  const n = s.reviews ?? s.ratings;
  return [
    s.by,
    // Rotten Tomatoes gives its audience count as a floor ("25,000+ Verified Ratings").
    n
      ? `${Number(n).toLocaleString('en-US')}${s.source === 'popcornmeter' ? '+' : ''} ${noun}`
      : null,
    dateOf(s.as_of) ? `as of ${dateOf(s.as_of)}` : null,
    s.via ? `via ${s.via}` : null,
  ]
    .filter(Boolean)
    .join(', ');
}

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

/** The widget's size on someone else's page: one title, its numbers and the search box. */
export const EMBED = { width: 340, height: 170 };

export const embedSnippet = (site) =>
  `<iframe src="${site}/goldilocks/embed" title="Goldilocks Score" width="${EMBED.width}" height="${EMBED.height}" loading="lazy" style="border:0;max-width:100%"></iframe>`;

const EMBED_CSS = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1d21;--muted:#5d636c;--line:#d9dce1;--field:#fff}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#15171c;--fg:#f2f3f5;--muted:#a3a8b0;--line:#33373f;--field:#1d2026}}
:root[data-theme=dark]{--bg:#15171c;--fg:#f2f3f5;--muted:#a3a8b0;--line:#33373f;--field:#1d2026}
*{box-sizing:border-box}
html,body{margin:0;height:100%}
body{font:14px/1.35 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--fg)}
a{color:inherit}
.w{height:100%;display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--line);border-radius:8px}
.h{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:12px;color:var(--muted)}
.h a{font-weight:700;color:var(--fg);text-decoration:none}
ol{list-style:none;margin:0;padding:0;flex:1;min-height:0}
li{display:none}
li.on{display:grid;grid-template-columns:1fr auto;gap:2px 10px;align-items:center}
.t{font-size:16px;font-weight:650;text-decoration:none;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.t:hover{text-decoration:underline}
.n{grid-row:span 2;background:#f0a83c;color:#1b1d21;font-weight:800;font-size:20px;padding:6px 10px;border-radius:6px;font-variant-numeric:tabular-nums}
.d{font-size:12px;color:var(--muted)}
.e{color:var(--muted);margin:0;flex:1}
.f{display:flex;gap:6px;align-items:center}
.f input{flex:1;min-width:0;font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--field);color:var(--fg)}
button{font:inherit;padding:6px 10px;border:1px solid var(--line);border-radius:6px;background:var(--field);color:var(--fg);cursor:pointer}
#next{padding:0 6px;font-size:12px;color:var(--muted)}
:focus-visible{outline:2px solid #f0a83c;outline-offset:1px}
`;

/*
 * One title at a time, the next every five seconds. It waits while the pointer
 * or the keyboard is inside, and does not move by itself at all for a reader
 * who asked for less motion: the button still steps through.
 */
const EMBED_JS = `
(function(){var l=document.querySelectorAll('li'),b=document.getElementById('next'),i=0,held=false;
if(l.length<2)return;b.hidden=false;
function show(n){l[i].className='';i=(n+l.length)%l.length;l[i].className='on';b.textContent=(i+1)+' / '+l.length+' \u203a'}
b.onclick=function(){show(i+1)};show(0);
var w=document.querySelector('.w');
w.onmouseenter=w.onfocusin=function(){held=true};w.onmouseleave=w.onfocusout=function(){held=false};
if(!matchMedia('(prefers-reduced-motion: reduce)').matches)setInterval(function(){if(!held)show(i+1)},5000)})();
`;

const day = (ymd) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** What the list is, in a few words: last week when last week was enough. */
export const newLabel = (list) =>
  !list.scores.length
    ? 'Critics and audience, averaged'
    : list.weeks === 1
      ? `In cinemas since ${day(list.from)}`
      : 'New in cinemas';

/** /goldilocks/embed: a whole document, for an <iframe> on someone else's page. */
export const GoldilocksEmbed = ({ list, theme }) => (
  <html lang="en" data-theme={theme === 'dark' || theme === 'light' ? theme : undefined}>
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="robots" content="noindex" />
      <title>Goldilocks Score</title>
      <base target="_blank" />
      <style dangerouslySetInnerHTML={{ __html: EMBED_CSS }} />
    </head>
    <body>
      <div class="w">
        <div class="h">
          <a href={`${config.siteUrl}/goldilocks`} rel="noopener">
            Goldilocks Score
          </a>
          <span>{newLabel(list)}</span>
        </div>
        {list.scores.length ? (
          <ol>
            {list.scores.map((s, i) => (
              <li class={i ? undefined : 'on'}>
                <a class="t" href={`${config.siteUrl}/goldilocks/${s.id}`} rel="noopener">
                  {s.title}
                </a>
                <span class="n">{s.goldilocks}%</span>
                <span class="d">
                  Critics {s.critic.score}% · Audience {s.audience.score}%
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p class="e">Look up a film, a show or a game.</p>
        )}
        <form class="f" method="get" action={`${config.siteUrl}/goldilocks`} role="search">
          <input
            type="search"
            name="q"
            required
            placeholder="Search any title"
            aria-label="Search a film, show or game"
          />
          <button type="submit">Find</button>
          <button type="button" id="next" hidden aria-label="Next title" />
        </form>
      </div>
      <script dangerouslySetInnerHTML={{ __html: EMBED_JS }} />
    </body>
  </html>
);

export const GoldilocksBlock = ({ score }) => (
  <section>
    <h2>
      <a href="/goldilocks">Goldilocks Score</a>: {score.goldilocks}%
    </h2>
    <p>
      Critics {score.critic.score}% · Audience {score.audience.score}%. {gapText(score.gap)}.
    </p>
    <ul class="small muted">
      {criticsOf(score).map((c, i) => (
        <li>
          Critics: {shown(c)}, {sourceLine(c)}.{i ? '' : ' Used in the score.'}
        </li>
      ))}
      <li>
        Audience: {shown(score.audience)}, {sourceLine(score.audience, 'ratings')}. Used in the
        score.
      </li>
    </ul>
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
          <div class="table-scroll">
            <table class="table goldilocks">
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
                  <>
                    <tr class="title">
                      <td>
                        <a href={`/i/${s.item_id}`}>{s.title}</a>{' '}
                        <span class="small muted">
                          {[s.year, NOUN[s.kind]].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td class="num" title={sourceLine(s.critic)}>
                        {s.critic.score}%
                      </td>
                      <td class="num" title={sourceLine(s.audience, 'ratings')}>
                        {s.audience.score}%
                      </td>
                      <td class="num">
                        <strong>{s.goldilocks}%</strong>
                      </td>
                    </tr>
                    {/* Its own row across the table: the sources wrap at full width on a phone. */}
                    <tr class="from">
                      <td colspan="4" class="small muted">
                        {fromLine(s)}
                        {criticsOf(s).length > 1 ? (
                          <>
                            <br />
                            Other critics:{' '}
                            {criticsOf(s)
                              .slice(1)
                              .map((c) => `${shortBy(c)} ${c.display ?? `${c.score}%`}`)
                              .join(' · ')}
                          </>
                        ) : null}
                      </td>
                    </tr>
                  </>
                ))}
              </tbody>
            </table>
          </div>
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

      <section>
        <h2>Put it on your site</h2>
        <p>
          Paste this and your page shows the films that opened last week with Monday's scores, one
          after another, over a search box for everything else. Add <code>?theme=dark</code> or{' '}
          <code>?theme=light</code> to the address to fix the colours; without it the widget follows
          the reader's own setting.
        </p>
        <p>
          <iframe
            src="/goldilocks/embed"
            title="Goldilocks Score"
            width={EMBED.width}
            height={EMBED.height}
            loading="lazy"
            style="border:0;max-width:100%"
          />
        </p>
        <pre class="data">
          <code>{embedSnippet(config.siteUrl)}</code>
        </pre>
        {scores.length ? (
          <>
            <p>
              For one title, every score has a badge: the score, with the critic and audience
              numbers beside it. Open a title for its snippet, or write the address yourself:{' '}
              <code>/goldilocks/badge/&lt;id&gt;.svg</code>, where the id is the title's IMDb id (
              <code>tt1375666</code>) or <code>igdb-</code> and the IGDB number for a game. Here is
              the one for {scores[0].title}:
            </p>
            <BadgeSnippet score={scores[0]} open />
          </>
        ) : null}
      </section>

      <section>
        <h2>How it is worked out</h2>
        <p>
          (Critics + Audience) ÷ 2. A title with only one of the two gets no score; nothing is
          estimated.
        </p>
        <ul>
          <li>
            Films and TV: Rotten Tomatoes only. Critics is the Tomatometer, the share of critics'
            reviews that were positive. Audience is the Popcornmeter, the share of audience ratings
            that were positive. Both are the numbers on the title's page at{' '}
            <a href="https://www.rottentomatoes.com/" rel="noopener nofollow">
              rottentomatoes.com
            </a>
            , and the score is their average. A title with only one of the two there has no score.
          </li>
          <li>
            A film or show whose Rotten Tomatoes page has not been read yet stands on what is to
            hand: the Tomatometer as <a href="https://www.wikidata.org/">Wikidata</a> records it,
            which can be months old, and the IMDb user rating for the audience. The line under its
            title says so, and it changes to the two Rotten Tomatoes numbers once the page is read.
          </li>
          <li>
            Games: critic and user ratings from <a href="https://www.igdb.com/">IGDB.com</a>. A game
            IGDB has no critics for uses its OpenCritic, Metacritic or CriticDB score from Wikidata.
          </li>
        </ul>
        <h3>Where each number is from</h3>
        <p>
          Under every title is the source of each of its two numbers and the month the critic score
          was read. Open a title for the review and rating counts and the exact date, or read the
          JSON, where <code>source</code>, <code>via</code> and <code>as_of</code> say the same for
          every score.
        </p>
        <p>
          A game also lists every other critic score that is free to use, five at most: IGDB
          critics, the OpenCritic Top Critic Average, the Metascore (the platform with the most
          reviews), CriticDB and OpenCritic Critics Recommend. They are shown beside the score, not
          averaged into it, each on its source's own scale: a Metascore is out of 100, a share of
          recommending critics is a percentage.
        </p>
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
