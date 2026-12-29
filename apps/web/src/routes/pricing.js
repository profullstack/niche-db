/**
 * /pricing: the address people and agents try first when they want a price.
 *
 * The prices live on /pro, which lists Premium, Pro and the crawl pass on one
 * page with the buttons that start each checkout. So this only ever forwards,
 * and keeps the query string (a referral code or a utm tag) on the way.
 */
export const PRICING_PAGE = '/pro';

export function pricingRedirect(c) {
  return c.redirect(`${PRICING_PAGE}${new URL(c.req.url).search}`, 302);
}
