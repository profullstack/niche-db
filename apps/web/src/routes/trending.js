import { trendingReport } from '@nichedb/db/trends';
import { render } from '../lib/http.js';
import { TrendingPage } from '../views/trending.jsx';

/**
 * /trending and /api/trending (also /api/v1/trending, metered like the rest of
 * v1). Reads the daily rollup (packages/db/src/trends.js), so it is cheap, and
 * the numbers only change when a day is rolled up, hence the hour of cache.
 *
 * The JSON shape is a contract: the weekly trends email reads it.
 */
const CACHE = 'public, max-age=3600';

/** `report` is injectable so a test can hand it a fake store. */
export function registerTrending(app, { report = trendingReport } = {}) {
  const ask = (c) => report({ window: c.req.query('window'), limit: c.req.query('limit') });

  const json = async (c) => {
    const body = await ask(c);
    c.header('cache-control', CACHE);
    c.header('access-control-allow-origin', '*');
    return c.json(body);
  };
  app.get('/api/trending', json);
  app.get('/api/v1/trending', json);

  // No shared cache on the page: it carries the reader's own nav.
  app.get('/trending', async (c) =>
    c.html(await render(<TrendingPage user={c.get('user')} report={await ask(c)} />)),
  );
}
