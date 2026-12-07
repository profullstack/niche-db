import { decodeEntities, defineAdapter, stripHtml } from '@nichedb/core/adapter';
import {
  fillCoordinates,
  listingTags,
  parseMoney,
  retireListing,
  robotsGate,
  splitUsAddress,
} from './rental-listing.js';

/*
 * Buildium property managers' public rentals pages.
 *
 * A manager on Buildium publishes its vacancies at
 * https://<company>.managebuilding.com/Resident/public/rentals, one page, one
 * card per unit with the facts in data attributes (bedrooms, bathrooms, rent,
 * square feet, type, "City,ST|ZIP") and the street, description, first photo
 * and availability in the card. The company name is the alt text of the page's
 * own logo. There are no coordinates, so a new address is geocoded once with
 * the keyless US Census geocoder and the result carried forward from the row
 * already stored. managebuilding.com serves no robots.txt (404), which allows
 * these paths; the gate still checks every run.
 */

const CARD =
  /<a class="featured-listing[^"]*" href="(\/Resident\/public\/rentals\/(\d+))"([\s\S]*?)<\/a>/g;

const text = (html) => {
  if (html === null || html === undefined) return null;
  const s = stripHtml(decodeEntities(String(html)));
  return s ? s.replace(/\s+/g, ' ').trim() || null : null;
};
const attr = (s, name) => {
  const m = s.match(new RegExp(`data-${name}="([^"]*)"`));
  return m ? decodeEntities(m[1]) : null;
};
const grab = (s, re) => {
  const m = s.match(re);
  return m ? m[1] : null;
};
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

export function parseSubdomain(value) {
  const s = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\.managebuilding\.com.*$/, '');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(s)) {
    throw new Error('buildium needs the company subdomain, as in <company>.managebuilding.com');
  }
  return s;
}

/** Buildium's unit types, as the property types a reader filters on. */
const TYPES = {
  multifamily: 'apartment',
  apartment: 'apartment',
  singlefamily: 'house',
  singlefamilyhome: 'house',
  condo: 'condo',
  townhome: 'townhouse',
  townhouse: 'townhouse',
  commercial: 'commercial',
  office: 'commercial',
  retail: 'commercial',
  industrial: 'commercial',
};
export const propertyType = (v) =>
  TYPES[
    String(v ?? '')
      .toLowerCase()
      .replace(/[^a-z]/g, '')
  ] ?? null;

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/**
 * "available April 23" -> the next April 23 on or after `now` (Buildium omits
 * the year, and a vacancy page only advertises upcoming or current dates);
 * "available now" -> null with availableNow.
 */
export function availability(v, now = new Date()) {
  const s = String(v ?? '').toLowerCase();
  if (/\bnow\b/.test(s)) return { availableNow: true, availableDate: null };
  const m = s.match(
    /(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:,?\s*(\d{4}))?/,
  );
  if (!m) return { availableNow: false, availableDate: null };
  const mo = MONTHS.indexOf(m[1]);
  const d = Number(m[2]);
  let y = m[3] ? Number(m[3]) : now.getUTCFullYear();
  if (!m[3]) {
    const candidate = Date.UTC(y, mo, d);
    // More than two months in the past means next year's date.
    if (candidate < now.getTime() - 60 * 86_400_000) y++;
  }
  const iso = `${y}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { availableNow: false, availableDate: iso };
}

export function companyName(html) {
  return text(grab(html, /<img class="header__branding-logo[^"]*"[^>]*alt="([^"]*)"/));
}

export function parsePage(html, { subdomain, company, now = new Date() }) {
  const items = [];
  let cards = 0;
  for (const m of html.matchAll(CARD)) {
    cards++;
    const item = toItem(m, { subdomain, company, now });
    if (item) items.push(item);
  }
  return {
    items,
    cards,
    empty: cards === 0 && /no available rentals/i.test(html),
  };
}

export function toItem(match, { subdomain, company, now = new Date() }) {
  const [, path, id, body] = match;
  const origin = `https://${subdomain}.managebuilding.com`;
  const street = text(grab(body, /<h3 class="featured-listing__title">([\s\S]*?)<\/h3>/));
  const cityLine = text(grab(body, /<p class="featured-listing__address">([\s\S]*?)<\/p>/));
  if (!street || !cityLine) return null;
  const address = `${street}, ${cityLine}`;
  const parts = splitUsAddress(address);
  const [cityState, zipAttr] = String(attr(body, 'location') ?? '').split('|');
  const city = parts.city ?? (cityState?.split(',')[0]?.trim() || null);
  const state = parts.state ?? (cityState?.split(',')[1]?.trim() || null);
  const postalCode = parts.postalCode ?? (zipAttr?.trim() || null);
  const image = grab(body, /<img src="([^"]+)" class="featured-listing__image"/);
  const photo = image ? new URL(decodeEntities(image), origin).toString() : null;
  const type = propertyType(attr(body, 'type'));
  const sqft = num(attr(body, 'square-feet'));
  const when = availability(
    text(grab(body, /featured-listing__availability[^>]*>([\s\S]*?)<\/p>/)),
    now,
  );
  const status = 'Active';
  const office = company || `${subdomain}.managebuilding.com`;
  const description = text(
    grab(body, /<p class="featured-listing__description[^"]*">([\s\S]*?)<div/),
  );

  return {
    externalId: `buildium:${subdomain}:${id}`,
    kind: 'property-listing',
    title: address,
    summary: description,
    url: `${origin}${path}`,
    imageUrl: photo,
    tags: listingTags({
      city,
      state,
      postalCode,
      status,
      propertyType: type,
      isRental: true,
      extra: ['buildium'],
    }),
    data: {
      provider: 'buildium',
      listingId: id,
      address,
      street,
      city,
      state,
      postalCode,
      latitude: null,
      longitude: null,
      price: parseMoney(attr(body, 'rent')),
      currency: 'USD',
      isRental: true,
      bedrooms: num(attr(body, 'bedrooms')),
      bathrooms: num(attr(body, 'bathrooms')),
      // Buildium writes 0 for "not given".
      squareFeet: sqft && sqft > 0 ? sqft : null,
      lotSizeSquareFeet: null,
      yearBuilt: null,
      propertyType: type,
      unitType: attr(body, 'type'),
      status,
      ...when,
      photos: photo ? [photo] : [],
      attribution: { office, source: `${subdomain}.managebuilding.com` },
    },
  };
}

const co = (subdomain, metro) => ({ subdomain, metro });
/* Managers with vacancies on their Buildium page on 2026-12-07. */
export const COMPANIES = [
  co('solpropertymanagement', 'Santa Cruz'),
  co('propertymanagementinvestment', 'Los Angeles'),
  co('landlordpropmgmt', 'Los Angeles'),
  co('totalpm', 'Bakersfield'),
  co('newventurerealtyllc', 'Chicago'),
  co('srmpropertymgmt', 'New York'),
  co('zivkovicassociatesrealestateservicesllc', 'Fort Myers'),
  co('propertymanagement-office', 'Macon and Gallipolis'),
  co('cypressrentalmanagement', 'Shreveport'),
  co('allpropertymanagement', 'Martinsville, Indiana'),
  co('propforward', 'Ohio'),
  // SF Bay Area (Berkeley, Oakland, San Jose, the Peninsula, Marin, East Bay)
  co('academichousingrentals', 'SF Bay Area'),
  co('akjain', 'SF Bay Area'),
  co('alpine-mgt', 'SF Bay Area'),
  co('am-propertymanagement', 'SF Bay Area'),
  co('amberrealty', 'SF Bay Area'),
  co('astoundrealestate', 'SF Bay Area'),
  co('ausiellorealty', 'SF Bay Area'),
  co('bayside', 'SF Bay Area'),
  co('bornmanagement', 'SF Bay Area'),
  co('bridges8', 'SF Bay Area'),
  co('brivio', 'SF Bay Area'),
  co('daybreakbrokerage', 'SF Bay Area'),
  co('domingoprop', 'SF Bay Area'),
  co('foxcapitalinvestments', 'SF Bay Area'),
  co('fraciscorealtyinvestments', 'SF Bay Area'),
  co('hinmanagement', 'SF Bay Area'),
  co('iorental', 'SF Bay Area'),
  co('keesrealty', 'SF Bay Area'),
  co('mavericks', 'SF Bay Area'),
  co('mpmoakland', 'SF Bay Area'),
  co('oldbeanpm', 'SF Bay Area'),
  co('pacificsun', 'SF Bay Area'),
  co('pmco', 'SF Bay Area'),
  co('pmofcal', 'SF Bay Area'),
  co('prestigerealestateandpropertymanagement', 'SF Bay Area'),
  co('propertyupsurge', 'SF Bay Area'),
  co('rajproperties', 'SF Bay Area'),
  co('rebyangel', 'SF Bay Area'),
  co('rezidehome', 'SF Bay Area'),
  co('santaclararentals', 'SF Bay Area'),
  co('sharevest', 'SF Bay Area'),
  co('skybox', 'SF Bay Area'),
  co('som', 'SF Bay Area'),
  co('starbornpropertymanagementinc1', 'SF Bay Area'),
  co('suburbanhomesrealtypm', 'SF Bay Area'),
  co('syrusproperties', 'SF Bay Area'),
  co('talbotproperties', 'SF Bay Area'),
  co('thecalagents', 'SF Bay Area'),
  co('thesfpropertymanagement', 'SF Bay Area'),
  co('toroproperty', 'SF Bay Area'),
  co('ukiyopm', 'SF Bay Area'),
  co('valleywidepm', 'SF Bay Area'),
  co('wedgewoodpm', 'SF Bay Area'),
  /* Added 2026-12-07 to fill Boston and New York first, then Chicago, Miami,
   * Atlanta, Detroit and Tampa; each had vacancies on its page that day. */
  // Boston
  co('arborviewcompanies', 'Boston'),
  co('attowlk', 'Boston'),
  co('bostoncapitalinvestment', 'Boston'),
  co('bostongreenrealtyllc', 'Boston'),
  co('bostonproper', 'Boston'),
  co('brosnanrealty', 'Boston'),
  co('caprirealty', 'Boston'),
  co('citywidemanagement', 'Boston'),
  co('cjgeneralrealty', 'Boston'),
  co('connectallpm', 'Boston'),
  co('dablp', 'Boston'),
  co('equityprop', 'Boston'),
  co('gamutgroup', 'Boston'),
  co('gattinerifamilyventureslp', 'Boston'),
  co('greenoceanpm', 'Boston'),
  co('homeshop', 'Boston'),
  co('integritypropertymanagementofnhllc', 'Boston'),
  co('investrestrepo', 'Boston'),
  co('jmi', 'Boston'),
  co('ldjdev', 'Boston'),
  co('lennhoffproperties', 'Boston'),
  co('mahogany', 'Boston'),
  co('musimanagementllc', 'Boston'),
  co('phigiproperties', 'Boston'),
  co('premierpropertiesofma', 'Boston'),
  co('premierpropertymanagementinc', 'Boston'),
  co('redspade', 'Boston'),
  co('rentalassociatesrealtytrust', 'Boston'),
  co('rentingri', 'Boston'),
  co('signer', 'Boston'),
  co('skytopproperties', 'Boston'),
  co('southpawresidential', 'Boston'),
  co('swconsulting', 'Boston'),
  co('tdgmanagment', 'Boston'),
  co('touroproperties', 'Boston'),
  co('venturepmllc', 'Boston'),
  co('walnuthill', 'Boston'),
  co('yifmanagement', 'Boston'),
  // New York
  co('460summer', 'New York'),
  co('argote', 'New York'),
  co('barnesandlevi', 'New York'),
  co('brooklynsuites', 'New York'),
  co('bulkmail', 'New York'),
  co('fairbankproperties', 'New York'),
  co('genesiscapital', 'New York'),
  co('hvp1', 'New York'),
  co('idonimanagement', 'New York'),
  co('kipropertygroup', 'New York'),
  co('makonmanagement', 'New York'),
  co('minotaur', 'New York'),
  co('mvnre', 'New York'),
  co('northjerseyproperties', 'New York'),
  co('nyonlinerealty', 'New York'),
  co('omph', 'New York'),
  co('premieraccessproperty', 'New York'),
  co('pymstone', 'New York'),
  co('rnb', 'New York'),
  co('rppmus', 'New York'),
  co('sandalwoodpmllc', 'New York'),
  co('tabularasarellc', 'New York'),
  co('trilogywealthproperties', 'New York'),
  co('tys', 'New York'),
  co('visaggio7', 'New York'),
  co('xgen', 'New York'),
  co('zmicapitalllc', 'New York'),
  // Chicago
  co('a2realestategroup', 'Chicago'),
  co('chaserealestate', 'Chicago'),
  co('divisionstreetcapital', 'Chicago'),
  co('forzapm', 'Chicago'),
  co('hifipm', 'Chicago'),
  co('magnifychicago168', 'Chicago'),
  co('millerchicago', 'Chicago'),
  co('nkh', 'Chicago'),
  co('ppg-homes', 'Chicago'),
  co('riccordinorealty', 'Chicago'),
  co('zypropertiesllc', 'Chicago'),
  // Miami
  co('cimcomanagementllc', 'Miami'),
  co('mayfair', 'Miami'),
  co('piritaproperties', 'Miami'),
  co('richusa', 'Miami'),
  co('thermgteamllc', 'Miami'),
  co('truenest', 'Miami'),
  // Atlanta
  co('aramisrealty', 'Atlanta'),
  co('atlantahousehunt', 'Atlanta'),
  co('atlantarmg', 'Atlanta'),
  co('cobalt', 'Atlanta'),
  co('georgiapremierhomesinc', 'Atlanta'),
  co('lunaresources', 'Atlanta'),
  co('omehamanagement', 'Atlanta'),
  co('paramountpropertiesatl', 'Atlanta'),
  // Detroit
  co('amanah', 'Detroit'),
  co('go2guypropertymanagementllc', 'Detroit'),
  co('heritageplace1', 'Detroit'),
  co('idgroup', 'Detroit'),
  co('ksj-llc', 'Detroit'),
  co('nyxpropertymanagementllc', 'Detroit'),
  co('revivepm', 'Detroit'),
  co('skywell', 'Detroit'),
  co('unionproperties', 'Detroit'),
  // Tampa
  co('bibrokerage', 'Tampa'),
  co('blakerealestate', 'Tampa'),
  co('bluekoalapm', 'Tampa'),
  co('empireycr', 'Tampa'),
  co('jackkellerinc', 'Tampa'),
  co('premisrealty', 'Tampa'),
  co('sivenrentals', 'Tampa'),
  co('trinitymanagementgroupllc1', 'Tampa'),
  // Elsewhere in the US (metro is the state most vacancies are in)
  co('360propertygroup', 'NY'),
  co('608propertymgmt', 'WI'),
  co('a1bestrentalsinc', 'CA'),
  co('a2zpropman', 'TX'),
  co('apogeetx', 'TX'),
  co('areabestmanagementinc', 'CO'),
  co('arrowaz', 'AZ'),
  co('athenapropertymanagementinc1', 'ON'),
  co('athomehawaii', 'HI'),
  co('bayareapropertyconnection', 'CA'),
  co('baystonepropertiesllc', 'NH'),
  co('boldvirtueequity', 'TX'),
  co('bonnyvillerealtypm', 'AB'),
  co('brennanproperties-llc', 'ID'),
  co('brokenfork', 'KY'),
  co('calibertrustrentalsllc', 'FL'),
  co('capitalleasingandmanagement', 'RI'),
  co('carltonmanagement', 'MD'),
  co('certifiedpropertiesinc', 'NY'),
  co('chaunceypm', 'NY'),
  co('citylinepm', 'PA'),
  co('classic-property', 'MO'),
  co('cmo', 'OH'),
  co('contactppillc', 'PA'),
  co('cornerstonemgmt', 'NY'),
  co('dig', 'MN'),
  co('enolaandstarwoodmanagement', 'PA'),
  co('equityrentalsltd', 'AB'),
  co('ezmanagementllc', 'CT'),
  co('fettmanagementllc', 'IA'),
  co('flagpmi', 'GA'),
  co('fourseasonsdm', 'IA'),
  co('freedomkeymc', 'TX'),
  co('goldeneyerealty', 'SC'),
  co('goldpeakpm', 'CO'),
  co('hamtonrealty1', 'NY'),
  co('harperremodelingllc', 'NY'),
  co('heartofboulderproperties', 'CO'),
  co('heritagepmsa', 'TX'),
  co('highpointrealtyltd', 'BC'),
  co('hmbcs', 'TX'),
  co('hpshomes', 'NY'),
  co('hubrealtyassociatesllc', 'CT'),
  co('idealhomes', 'MI'),
  co('innercirclepm', 'CA'),
  co('issmanagement', 'PA'),
  co('jayfrankllc', 'NY'),
  co('jlhpm', 'IL'),
  co('jsrealestateproperties', 'MA'),
  co('kingpropertiesohio', 'OH'),
  co('kurtenbachproperties', 'SD'),
  co('landmarkrealtyperry', 'GA'),
  co('m2management', 'NY'),
  co('mpropgroup', 'NB'),
  co('murphypm', 'BC'),
  co('nadalmanagement', 'IL'),
  co('nwbproperties', 'OH'),
  co('oakstreetpm', 'NJ'),
  co('pmp', 'WA'),
  co('pointguard', 'KS'),
  co('rentwithpropertyconcierge', 'NY'),
  co('rkpmanagement', 'OH'),
  co('safeguardservices', 'NS'),
  co('techrealtyrentals', 'NC'),
  co('thejosephine', 'DC'),
  co('towerpropertymanagementllc1', 'PA'),
  co('villageattheplaza', 'KS'),
  co('walrodproperties', 'NY'),
  co('we-manage-properties', 'TX'),
  co('wizproperties', 'CT'),
  co('zenresidential', 'AB'),
];

export const buildium = defineAdapter({
  name: 'buildium',
  title: 'Buildium property manager vacancies',
  collection: 'housing',
  description:
    "Rental vacancies a property manager publishes on its public Buildium rentals page (<company>.managebuilding.com/Resident/public/rentals): monthly rent, beds, baths, square feet, unit type, availability, photo and the manager's own listing link, geocoded once with the US Census geocoder. A vacancy that leaves the page is kept and marked off market.",
  docs: 'https://solpropertymanagement.managebuilding.com/Resident/public/rentals',
  kinds: ['property-listing'],
  cadenceMinutes: 360,
  configFields: [
    {
      key: 'subdomain',
      label: 'Company subdomain',
      type: 'text',
      required: true,
      placeholder: 'solpropertymanagement',
      help: 'The <company> in <company>.managebuilding.com.',
    },
  ],
  defaults: {},
  defaultSources: COMPANIES.map((c) => ({
    slug: `buildium-${c.subdomain}`,
    name: `${c.subdomain}.managebuilding.com rentals (Buildium)`,
    description: `Rental vacancies published by the property manager at ${c.subdomain}.managebuilding.com (${c.metro}).`,
    config: { subdomain: c.subdomain },
  })),
  turnover: true,
  retire: (item) => retireListing(item),
  async pull({ config, http, previous, deadline = Infinity, log = () => {} }) {
    const subdomain = parseSubdomain(config.subdomain);
    const origin = `https://${subdomain}.managebuilding.com`;
    const path = '/Resident/public/rentals';
    const robots = await robotsGate(http, origin);
    if (!robots.allows(path)) throw new Error(`robots.txt disallows ${origin}${path}`);
    const html = await http.text(`${origin}${path}`, {
      headers: { accept: 'text/html' },
      timeoutMs: 30_000,
    });
    const company = companyName(html);
    const page = parsePage(html, { subdomain, company });
    if (page.cards === 0 && !page.empty) {
      throw new Error(`${origin}${path} is not a Buildium rentals page any more`);
    }

    const { geocoded, missed } = await fillCoordinates({
      items: page.items,
      previous,
      http,
      deadline,
      log,
    });
    const located = page.items.filter((i) => i.data.latitude !== null).length;
    const note = `${page.items.length} vacancies${company ? ` from ${company}` : ''}; ${located} located (${geocoded} geocoded now, ${missed} unmatched)`;
    log(note);
    return { items: page.items, note, complete: true };
  },
});
