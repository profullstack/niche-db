import { config } from '@nichedb/config';
import { goldilocksReport } from '@nichedb/db/goldilocks';
import { render } from '../lib/http.js';
import { GoldilocksPage } from '../views/goldilocks.jsx';

/**
 * /goldilocks and /api/v1/goldilocks: critic and audience scores averaged.
 * Reads the daily rollup (packages/db/src/goldilocks.js).
 */

/** `report` is injectable so a test can hand it a fake store. */
export function registerGoldilocks(app, { report = goldilocksReport } = {}) {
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
      scores: body.scores.map((s) => ({ ...s, page: `${config.siteUrl}/i/${s.item_id}` })),
    });
  });

  // No shared cache on the page: it carries the reader's own nav.
  app.get('/goldilocks', async (c) =>
    c.html(await render(<GoldilocksPage user={c.get('user')} report={await ask(c)} />)),
  );
}
