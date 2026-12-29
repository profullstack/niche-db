import { config } from '@nichedb/config';
import { goldilocksById, goldilocksNew, goldilocksReport } from '@nichedb/db/goldilocks';
import { badgePath, badgeSvg } from '../lib/goldilocks-badge.js';
import { render } from '../lib/http.js';
import { GoldilocksEmbed, GoldilocksPage } from '../views/goldilocks.jsx';

/**
 * /goldilocks and /api/v1/goldilocks: critic and audience scores averaged.
 * Reads the daily rollup (packages/db/src/goldilocks.js).
 *
 * /goldilocks/badge/<id>.svg is the score as an image for someone else's page,
 * and /goldilocks/<id> is where that image links: both go by the title's id
 * (tt1375666, igdb-119133), which a pasted snippet can keep for good.
 *
 * /goldilocks/embed is the widget for an <iframe>: last week's cinema openings
 * with Monday's scores, one at a time, over a search box. /api/v1/goldilocks/new
 * is the same list as JSON.
 */

/** The list changes on Mondays and the scores once a day; a quarter of an hour is fresh enough. */
const LATEST_TTL_MS = 15 * 60_000;

/** `report`, `byId` and `latest` are injectable so a test can hand them a fake store. */
export function registerGoldilocks(
  app,
  { report = goldilocksReport, byId = goldilocksById, latest = goldilocksNew } = {},
) {
  let kept = { at: 0, value: null };
  const newest = async () => {
    if (!kept.value || Date.now() - kept.at > LATEST_TTL_MS)
      kept = { at: Date.now(), value: await latest() };
    return kept.value;
  };
  const out = (s) => ({
    ...s,
    page: `${config.siteUrl}/i/${s.item_id}`,
    badge: `${config.siteUrl}${badgePath(s.id)}`,
  });

  const ask = (c) => {
    const { kind, sort, q, limit, offset } = c.req.query();
    return report({ kind, sort, q, limit, offset });
  };

  app.get('/api/v1/goldilocks', async (c) => {
    const body = await ask(c);
    c.header('cache-control', 'public, max-age=3600');
    c.header('access-control-allow-origin', '*');
    return c.json({
      ...body,
      scores: body.scores.map(out),
    });
  });

  app.get('/api/v1/goldilocks/new', async (c) => {
    const body = await newest();
    c.header('cache-control', 'public, max-age=3600');
    c.header('access-control-allow-origin', '*');
    return c.json({ ...body, scores: body.scores.map(out) });
  });

  /*
   * The widget. It is a whole document of its own, with no nav, ad or tracker,
   * because it is shown inside other people's pages. A failed read still draws
   * the search box.
   */
  app.get('/goldilocks/embed', async (c) => {
    const list = await newest().catch(() => ({ weeks: 0, scores: [] }));
    c.header('cache-control', 'public, max-age=900');
    return c.html(await render(<GoldilocksEmbed list={list} theme={c.req.query('theme')} />));
  });

  /*
   * The badge. Any origin may show it, and it is cached for five minutes: a
   * score changes the moment its title's Rotten Tomatoes page is read, and an
   * hour of the old picture on somebody's site is an hour of the wrong number.
   * A title with no score still answers with an image (a grey "no score"),
   * under 404 so nothing mistakes it for one.
   */
  app.get('/goldilocks/badge/:file{[A-Za-z0-9-]+\\.svg}', async (c) => {
    const score = await byId(c.req.param('file').slice(0, -'.svg'.length));
    c.header('content-type', 'image/svg+xml; charset=utf-8');
    c.header('cache-control', 'public, max-age=300');
    c.header('access-control-allow-origin', '*');
    c.header('cross-origin-resource-policy', 'cross-origin');
    c.header('x-content-type-options', 'nosniff');
    return c.body(badgeSvg(score, { style: c.req.query('style') }), score ? 200 : 404);
  });

  app.get('/goldilocks/:id{tt\\d+|igdb-\\d+}', async (c) => {
    const score = await byId(c.req.param('id'));
    return score ? c.redirect(`/i/${score.item_id}`, 302) : c.notFound();
  });

  // No shared cache on the page: it carries the reader's own nav.
  app.get('/goldilocks', async (c) =>
    c.html(await render(<GoldilocksPage user={c.get('user')} report={await ask(c)} />)),
  );
}
