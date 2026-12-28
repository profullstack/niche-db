import { config } from '@nichedb/config';
import { goldilocksById, goldilocksReport } from '@nichedb/db/goldilocks';
import { badgePath, badgeSvg } from '../lib/goldilocks-badge.js';
import { render } from '../lib/http.js';
import { GoldilocksPage } from '../views/goldilocks.jsx';

/**
 * /goldilocks and /api/v1/goldilocks: critic and audience scores averaged.
 * Reads the daily rollup (packages/db/src/goldilocks.js).
 *
 * /goldilocks/badge/<id>.svg is the score as an image for someone else's page,
 * and /goldilocks/<id> is where that image links: both go by the title's id
 * (tt1375666, igdb-119133), which a pasted snippet can keep for good.
 */

/** `report` and `byId` are injectable so a test can hand them a fake store. */
export function registerGoldilocks(app, { report = goldilocksReport, byId = goldilocksById } = {}) {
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
      scores: body.scores.map((s) => ({
        ...s,
        page: `${config.siteUrl}/i/${s.item_id}`,
        badge: `${config.siteUrl}${badgePath(s.id)}`,
      })),
    });
  });

  /*
   * The badge. Any origin may show it, and it is cached for an hour: the scores
   * change once a day. A title with no score still answers with an image (a grey
   * "no score"), under 404 so nothing mistakes it for one.
   */
  app.get('/goldilocks/badge/:file{[A-Za-z0-9-]+\\.svg}', async (c) => {
    const score = await byId(c.req.param('file').slice(0, -'.svg'.length));
    c.header('content-type', 'image/svg+xml; charset=utf-8');
    c.header('cache-control', score ? 'public, max-age=3600' : 'public, max-age=300');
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
