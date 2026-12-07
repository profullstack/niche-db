import { config } from '@nichedb/config';
import { normaliseZip, zipKey } from '@nichedb/core/population';
import * as auto from '@nichedb/db/automotive';
import * as pop from '@nichedb/db/population';

/**
 * What the car is worth, three ways, and which of the three we were told.
 *
 * Somebody holding a VIN wants one of three numbers. Selling it to a dealer:
 * trade-in. Selling it to a stranger: private party. Buying it off a lot:
 * dealer retail. They are the same car at three prices, and the gaps between
 * them are the dealer's reconditioning, risk and margin.
 *
 * None of the three is published for nothing. Kelley Blue Book, Edmunds, Black
 * Book and J.D. Power license their figures, and the listing sites whose
 * asking prices could be averaged forbid being read by a machine. So, like the
 * title record in `vin-history.js`, this half is provider-backed: a URL
 * template in the environment, and with none configured the answer is
 * `available: false` and the places that will price the car for free. It is
 * never a number we made up.
 *
 * What a provider gives varies, and the payload keeps the difference visible:
 *
 *   basis: 'provider'   The provider priced this figure itself.
 *   basis: 'derived'    OURS, and marked so. Most providers price the dealer's
 *                       lot and nothing else, so private party and trade-in are
 *                       worked out from dealer retail with a ratio that is
 *                       printed beside the figure. It is arithmetic on a real
 *                       number, not a second measurement.
 *
 * A price is local and a mileage away from being a different price, so the ZIP
 * code and the odometer both go to the provider, and a mileage nobody gave is
 * assumed from the car's age and labelled as assumed.
 */

const UA = 'nichedb.dev automotive (+https://nichedb.dev)';

/** Miles a year assumed when the odometer was not given. A convention, not a reading. */
export const ASSUMED_MILES_PER_YEAR = 12_000;

/* ------------------------------------------------------------ the inputs -- */

/** The odometer rounded to the thousand, which is as finely as a price moves. */
export function milesBand(miles) {
  return Number.isFinite(miles) && miles > 0 ? Math.round(miles / 1000) * 1000 : -1;
}

/** An odometer nobody read: the average for a car this old. */
export function assumedMiles(modelYear, now = new Date()) {
  const year = Number(modelYear) || null;
  if (!year) return null;
  return Math.max(1, now.getUTCFullYear() - year) * ASSUMED_MILES_PER_YEAR;
}

/** A ZIP code and the town it is in, when the population collection knows it. */
export async function zipRegion(raw, { areaByKey = pop.areaByKey } = {}) {
  const zip = normaliseZip(raw);
  if (!zip) return null;
  const row = await Promise.resolve()
    .then(() => areaByKey(zipKey(zip)))
    .catch(() => null);
  const d = row?.data ?? null;
  return { zip, label: d?.cityName ? `${d.cityName}, ${d.state}` : null };
}

/* ---------------------------------------------------------- the provider -- */

export function valuationProvider() {
  const url = config.automotive.valuationUrl;
  if (!url?.includes('{vin}')) return null;
  return {
    url,
    name: config.automotive.valuationProvider,
    // A provider that takes no ZIP prices the country, not the town.
    regional: url.includes('{zip}'),
    // One that takes `{type}` prices trade-in itself and is asked twice.
    typed: url.includes('{type}'),
  };
}

function parseHeaders(spec) {
  const out = {};
  for (const line of String(spec ?? '').split(/[\n,]/)) {
    const at = line.indexOf(':');
    if (at < 1) continue;
    const k = line.slice(0, at).trim();
    const v = line.slice(at + 1).trim();
    if (k && v) out[k.toLowerCase()] = v;
  }
  return out;
}

const dollars = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

/**
 * One price out of whatever shape the provider answered in.
 *
 * Two shapes are known by name because they are the two a deployment is most
 * likely to configure: MarketCheck's price prediction and VinAudit's market
 * value. Past those, the common spellings are tried. An answer with no
 * recognisable price in it normalises to nothing, and nothing is reported as
 * nothing: a price guessed out of an unfamiliar payload is worse than none.
 */
export function normaliseValuation(payload, { type = 'retail' } = {}) {
  const p = payload ?? {};
  const pick = (...names) => {
    for (const n of names) {
      const v = n.split('.').reduce((o, k) => (o == null ? o : o[k]), p);
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return null;
  };
  const figure = (amount, low = null, high = null) => {
    const a = dollars(amount);
    if (!a) return null;
    const lo = dollars(low);
    const hi = dollars(high);
    // A range the provider did not give is not invented here.
    return lo && hi && lo <= a && a <= hi ? { amount: a, low: lo, high: hi } : { amount: a };
  };

  const out = { retail: null, privateParty: null, tradeIn: null };

  // A payload that prices all three itself.
  out.retail = figure(
    pick('retail.amount', 'retail', 'dealerRetail', 'dealer_retail', 'prices.retail'),
    pick('retail.low'),
    pick('retail.high'),
  );
  out.privateParty = figure(
    pick(
      'privateParty.amount',
      'privateParty',
      'private_party',
      'prices.privateParty',
      'prices.private_party',
    ),
    pick('privateParty.low'),
    pick('privateParty.high'),
  );
  out.tradeIn = figure(
    pick(
      'tradeIn.amount',
      'tradeIn',
      'trade_in',
      'tradein',
      'prices.tradeIn',
      'prices.trade_in',
      'prices.tradein',
    ),
    pick('tradeIn.low'),
    pick('tradeIn.high'),
  );

  // A payload that prices one thing, which is whatever we asked it for.
  const stats = p.comparables?.stats?.price ?? null;
  const single = figure(
    pick('marketcheck_price', 'prices.average', 'mean', 'price', 'value', 'estimate'),
    pick('prices.below', 'price_range.lower_bound', 'low') ?? stats?.percentiles?.['25.0'],
    pick('prices.above', 'price_range.upper_bound', 'high') ?? stats?.percentiles?.['75.0'],
  );
  const slot = type === 'tradein' ? 'tradeIn' : 'retail';
  if (single && !out[slot]) out[slot] = single;

  return {
    ...out,
    // The sticker when new, when the provider knows it. Context, not a value.
    msrp: dollars(pick('msrp')),
    comparables: Number(pick('count', 'comparables.num_found')) || null,
    certainty: Number(pick('certainty')) || null,
    period: Array.isArray(p.period) ? p.period : null,
    raw: payload,
  };
}

/* ------------------------------------------------------- the arithmetic -- */

const round50 = (n) => Math.round(n / 50) * 50;

/**
 * Three figures from whatever the provider priced.
 *
 * Dealer retail is the anchor because it is the one figure every provider
 * measures: asking and sold prices on dealers' lots are the only used-car
 * prices recorded at scale. Trade-in and private party are taken from the
 * provider when it priced them and derived otherwise, and a derived figure
 * carries the ratio it came from.
 *
 * A figure with no range from the provider gets a band of ours, labelled as
 * ours, because one number for a used car claims a precision nobody has.
 */
export function estimateValues(
  { retail = null, privateParty = null, tradeIn = null } = {},
  {
    privatePartyRatio = config.automotive.privatePartyRatio,
    tradeInRatio = config.automotive.tradeInRatio,
  } = {},
) {
  if (!retail?.amount) return null;

  const banded = (f, spread) =>
    f.low && f.high
      ? { amount: f.amount, low: f.low, high: f.high, range: 'provider' }
      : {
          amount: f.amount,
          low: round50(f.amount * (1 - spread)),
          high: round50(f.amount * (1 + spread)),
          range: 'nichedb-band',
        };

  const dealerRetail = {
    ...banded(retail, 0.05),
    basis: 'provider',
    means: 'What a dealer would ask for this car on the lot.',
  };

  const trade = tradeIn?.amount
    ? {
        ...banded(tradeIn, 0.05),
        basis: 'provider',
      }
    : {
        amount: round50(retail.amount * tradeInRatio),
        low: round50(retail.amount * (tradeInRatio - 0.04)),
        high: round50(retail.amount * (tradeInRatio + 0.04)),
        range: 'nichedb-band',
        basis: 'derived',
        ratio: tradeInRatio,
        derivation: `${Math.round(tradeInRatio * 100)}% of dealer retail. A dealer pays less than it will ask, to cover reconditioning, the time the car sits and its margin.`,
      };

  let priv;
  if (privateParty?.amount) {
    priv = { ...banded(privateParty, 0.05), basis: 'provider' };
  } else if (tradeIn?.amount) {
    // With both ends measured, a private sale lands a little above the middle:
    // the seller keeps most of the dealer's margin and the buyer keeps some.
    const amount = round50(trade.amount + (retail.amount - trade.amount) * 0.55);
    priv = {
      amount,
      low: round50(amount * 0.96),
      high: round50(amount * 1.04),
      range: 'nichedb-band',
      basis: 'derived',
      derivation:
        'Placed 55% of the way from the trade-in figure up to dealer retail, which is where a sale between two people usually settles.',
    };
  } else {
    priv = {
      amount: round50(retail.amount * privatePartyRatio),
      low: round50(retail.amount * (privatePartyRatio - 0.03)),
      high: round50(retail.amount * (privatePartyRatio + 0.03)),
      range: 'nichedb-band',
      basis: 'derived',
      ratio: privatePartyRatio,
      derivation: `${Math.round(privatePartyRatio * 100)}% of dealer retail. A private seller gets more than a dealer would pay and less than a dealer would ask.`,
    };
  }

  return {
    tradeIn: { ...trade, means: 'What a dealer would give you for it against another car.' },
    privateParty: { ...priv, means: 'What it would sell for between two people.' },
    dealerRetail,
  };
}

/* ----------------------------------------------------- where else to ask -- */

/**
 * Who will price the car for nothing.
 *
 * Printed with every answer, not only the empty ones. An estimate is a guess
 * about what somebody would pay, and three of these will tell you what they
 * would actually pay, in writing, which is a better number than any estimate.
 */
export const VALUE_ELSEWHERE = [
  {
    name: 'Kelley Blue Book',
    url: 'https://www.kbb.com/whats-my-car-worth/',
    cost: 'free',
    covers: 'Trade-in, private party and dealer retail by VIN, mileage, options and ZIP code.',
  },
  {
    name: 'Edmunds appraisal',
    url: 'https://www.edmunds.com/appraisal/',
    cost: 'free',
    covers: 'Trade-in, private party and dealer retail, from transaction data.',
  },
  {
    name: 'CarMax, Carvana or a local dealer',
    url: 'https://www.carmax.com/sell-my-car',
    cost: 'free',
    covers:
      'A written cash offer, usually good for a week. This is a real trade-in price rather than an estimate of one, and two offers are worth more than any guide.',
  },
];

const unavailable = (reason, explanation, extra = {}) => ({
  available: false,
  reason,
  explanation,
  elsewhere: VALUE_ELSEWHERE,
  basis: 'valuation-provider-required',
  ...extra,
});

/* ------------------------------------------------------------ the report -- */

async function askProvider(provider, { vin, miles, zip, type }) {
  const url = provider.url
    .replaceAll('{vin}', encodeURIComponent(vin))
    .replaceAll('{miles}', encodeURIComponent(String(miles)))
    .replaceAll('{zip}', encodeURIComponent(zip ?? ''))
    .replaceAll('{type}', encodeURIComponent(type));
  const res = await fetch(url, {
    headers: {
      'user-agent': UA,
      accept: 'application/json',
      ...parseHeaders(config.automotive.valuationHeaders),
    },
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res?.ok) return { error: res ? res.status : 'nothing' };
  const payload = await res.json().catch(() => null);
  if (!payload || payload.success === false) return { error: 'no price' };
  return { value: normaliseValuation(payload, { type }) };
}

/**
 * The value section for one car.
 *
 * Asked only when a ZIP code came with the VIN. A price is a fact about a
 * market, and the provider is metered, so a lookup that did not ask for a
 * price does not buy one.
 */
export async function valueReport({
  vin = null,
  miles = null,
  zip = null,
  modelYear = null,
  refresh = false,
  ttlDays = config.automotive.valuationTtlDays,
  region = null,
} = {}) {
  if (!vin)
    return unavailable('no-vin', 'A price needs the VIN: trim and options move it by thousands.');

  const provider = valuationProvider();
  if (!provider) {
    return unavailable(
      'no-provider-configured',
      'Used-car values are licensed data: Kelley Blue Book, Edmunds and the listing sites do not publish them for reuse. This deployment has no valuation provider configured, so no price was looked up for this VIN. The places below will price it for free.',
    );
  }

  const where = region ?? (zip ? await zipRegion(zip) : null);
  if (zip && !where)
    return unavailable('bad-zip', 'That is not a US ZIP code. Prices are worked out by ZIP.');
  if (!where) {
    return unavailable(
      'zip-needed',
      'Add a ZIP code for a price. The same car sells for different money in different places, so the estimate is worked out for where you are.',
      { needs: ['zip'] },
    );
  }

  const given = Number.isFinite(miles) && miles > 0;
  const milesUsed = given ? Math.round(miles) : assumedMiles(modelYear);
  if (!milesUsed) {
    return unavailable(
      'miles-needed',
      'Add the mileage for a price. The model year could not be read from this VIN, so an average could not be assumed.',
      { needs: ['miles'] },
    );
  }

  const key = { vin, zip: where.zip, milesBand: given ? milesBand(miles) : -1 };
  let stored = refresh
    ? null
    : await auto.getVinValuation(key, ttlDays * 24 * 3600).catch(() => null);
  let cached = Boolean(stored);

  if (!stored) {
    const ask = (type) => askProvider(provider, { vin, miles: milesUsed, zip: where.zip, type });
    const [retail, trade] = await Promise.all([
      ask('retail'),
      provider.typed ? ask('tradein') : Promise.resolve(null),
    ]);
    if (!retail.value?.retail) {
      return unavailable(
        'provider-error',
        `The valuation provider answered ${retail.error ?? 'without a price'} for this VIN. No price was worked out. That usually means the provider could not match the trim; the places below can.`,
      );
    }
    const report = {
      ...retail.value,
      tradeIn: retail.value.tradeIn ?? trade?.value?.tradeIn ?? null,
      raw: trade?.value ? { retail: retail.value.raw, tradeIn: trade.value.raw } : retail.value.raw,
    };
    const saved = await auto
      .putVinValuation({ ...key, provider: provider.name, report })
      .catch(() => null);
    stored = { report, provider: provider.name, fetched_at: saved?.fetched_at ?? new Date() };
    cached = false;
  }

  const r = stored.report ?? {};
  const figures = estimateValues(r);
  if (!figures) {
    return unavailable('provider-error', 'The valuation provider returned no usable price.');
  }

  return {
    available: true,
    currency: 'USD',
    ...figures,
    msrp: r.msrp ?? null,
    miles: milesUsed,
    // Said in the payload: an average mileage and a read one are not the same input.
    milesAssumed: !given,
    zip: where.zip,
    region: where.label ?? null,
    regional: provider.regional,
    comparables: r.comparables ?? null,
    provider: stored.provider,
    cached,
    fetchedAt: stored.fetched_at,
    basis: 'provider-estimate',
    method: [
      `Dealer retail is ${stored.provider}'s estimate for this VIN at ${milesUsed.toLocaleString('en-US')} miles${provider.regional ? ` near ${where.label ?? `ZIP ${where.zip}`}` : ', priced nationally'}.`,
      ...(figures.privateParty.basis === 'derived' ? [figures.privateParty.derivation] : []),
      ...(figures.tradeIn.basis === 'derived' ? [figures.tradeIn.derivation] : []),
      ...(given
        ? []
        : [
            `No mileage was given, so ${ASSUMED_MILES_PER_YEAR.toLocaleString('en-US')} miles a year was assumed. Add the real odometer reading: it moves the price.`,
          ]),
    ],
    elsewhere: VALUE_ELSEWHERE,
    disclaimer:
      'An estimate, not an offer. It assumes a clean title, average condition and no accident damage, none of which this site can see for an individual car. Options, colour, service history and the local market on the day all move the real price. Get a written offer before you agree to one.',
  };
}
