import { Num, Relative } from './components.jsx';
import { Layout } from './Layout.jsx';

/**
 * /trending: what the index is filling up with more than it was last window.
 * Two halves: the collections that took the most more items, and the words
 * and names that turned up in more sources' item titles than before.
 */

const signed = (n) => `${n > 0 ? '+' : ''}${Number(n).toLocaleString('en-US')}`;

const WINDOWS = [1, 3, 7, 14];

export function TrendingPage({ user, report }) {
  const { window_days: w, topics, collections } = report;
  return (
    <Layout
      user={user}
      canonical="/trending"
      title="Trending"
      description="What NicheDB is filling up with more than it was the week before: the collections growing fastest, and the subjects turning up in more sources' item titles."
    >
      <section class="hero">
        <h1>Trending</h1>
        <p class="lede">
          The last {w} day{w === 1 ? '' : 's'} against the {w} before them: which collections took
          the most more items, and which words and names turned up in more sources' titles.
        </p>
        <p class="stats">
          {WINDOWS.map((d, i) => (
            <>
              {i ? ' · ' : ''}
              {d === w ? <strong>{d} days</strong> : <a href={`/trending?window=${d}`}>{d} days</a>}
            </>
          ))}
          {report.generated_at ? (
            <>
              {' '}
              · rolled up <Relative at={report.generated_at} />
            </>
          ) : null}{' '}
          · <a href={`/api/trending?window=${w}`}>JSON</a>
        </p>
      </section>

      <section>
        <h2>Collections growing fastest</h2>
        {collections.length ? (
          <table>
            <thead>
              <tr>
                <th>Collection</th>
                <th class="num">New items</th>
                <th class="num">Window before</th>
                <th class="num">Change</th>
              </tr>
            </thead>
            <tbody>
              {collections.map((c) => (
                <tr>
                  <td>
                    <a href={`/c/${c.slug}`}>{c.slug}</a>
                  </td>
                  <td class="num">
                    <Num n={c.items} />
                  </td>
                  <td class="num">
                    <Num n={c.prior_items} />
                  </td>
                  <td class="num">{signed(c.change)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="muted">Nothing has grown yet: the daily rollup needs two windows of days.</p>
        )}
      </section>

      <section>
        <h2>Subjects on the rise</h2>
        <p class="muted">
          Counted once per source per day, from one item in four whose own date is recent, so a
          catalogue import or one busy source cannot make a word trend. {report.documents}{' '}
          source-days counted.
        </p>
        {topics.length ? (
          <table>
            <thead>
              <tr>
                <th>Subject</th>
                <th class="num">Sources</th>
                <th class="num">Window before</th>
                <th class="num">Score</th>
              </tr>
            </thead>
            <tbody>
              {topics.map((t) => (
                <tr>
                  <td>
                    <a href={`/search?q=${encodeURIComponent(t.topic)}`}>{t.topic}</a>
                  </td>
                  <td class="num">
                    <Num n={t.count} />
                  </td>
                  <td class="num">
                    <Num n={t.prior_count} />
                  </td>
                  <td class="num">{t.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p class="muted">No subject is rising enough to show yet.</p>
        )}
      </section>
    </Layout>
  );
}
