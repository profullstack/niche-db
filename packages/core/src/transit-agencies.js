/**
 * Transit agencies whose stops the `gtfs-stops` adapter loads, each from the
 * agency's own public GTFS zip. Only feeds whose terms allow a third party to
 * redistribute derived data, a paid plan included, are listed (checked
 * 2026-12-07); every row carries `licence`, with the notice the agency
 * requires in `licence.notice`.
 *
 * city            the metro slug, as the `transit` collection's `city-<slug>` tags
 * skipRouteTypes  route types `gtfs-transit` already lists as stations
 *
 * Left out, and why (2026-12-07):
 *  - VTA, Golden Gate Transit and Ferry, County Connection, Tri Delta, WestCAT,
 *    Union City, LAVTA, SolTrans, Napa VINE, SMART: no terms published, so no
 *    grant to redistribute. SamTrans: its own feed expired 2026-11-14.
 *    SF Bay Ferry: ODC-BY only per the Mobility Database, not on its own site.
 *  - 511.org regional feed: a free key, but its data agreement §2(c) wants
 *    every sublicensee to accept the 511 terms in writing first.
 *  - WMATA (key, §8 forbids passing data on), Pace (non-commercial only),
 *    CTA (no selling the data apart from an application), NJ Transit ("not to
 *    be relied on for any commercial purposes"), Metra (must not modify the
 *    data), Sound Transit (recipients must take its terms), LA Metro (display
 *    only, no modification), MARTA, DART, OCTA, Broward, SMART Detroit
 *    (commercial use needs written permission), RTD and Riverside (no static
 *    feed licence).
 */

const SFMTA_NOTICE =
  'Reproduced with permission granted by the City and County of San Francisco. The information has been provided by means of a nonexclusive, limited, and revocable license granted by the City and County of San Francisco. The City and County of San Francisco does not guarantee the accuracy, adequacy, completeness or usefulness of any information. The City and County of San Francisco provides this information "as is," without warranty of any kind, express or implied, including but not limited to warranties of merchantability or fitness for a particular purpose, and assumes no responsibility for anyone\'s use of the information.';

const MTA = {
  name: 'MTA developer terms',
  url: 'https://www.mta.info/developers/terms-and-conditions',
  notice:
    'Data obtained from the MTA. Not endorsed or licensed by the MTA; the MTA does not warrant that it is accurate, complete or timely.',
};

const mtaBus = (borough, file) => ({
  agency: `MTA New York City Transit buses (${borough})`,
  system: 'MTA Bus',
  city: 'nyc',
  gtfs: `https://rrgtfsfeeds.s3.amazonaws.com/${file}`,
  licence: MTA,
});

export const AGENCIES = {
  /* ---------------------------------------------------------- Bay Area -- */
  sfmta: {
    agency: 'San Francisco Municipal Transportation Agency',
    system: 'Muni',
    city: 'bay-area',
    gtfs: 'https://muni-gtfs.apps.sfmta.com/data/muni_gtfs-current.zip',
    licence: {
      name: 'SFMTA Transit Data License Agreement',
      url: 'https://www.sfmta.com/reports/gtfs-transit-data',
      notice: SFMTA_NOTICE,
    },
  },
  actransit: {
    agency: 'AC Transit',
    system: 'AC Transit',
    city: 'bay-area',
    // The token is the public one AC Transit prints on its own data page.
    gtfs: 'https://api.actransit.org/transit/gtfs/download?token=2512B81107A09D2DC44895CDDC650D47',
    licence: {
      name: 'AC Transit data terms, CC BY 3.0',
      url: 'https://www.actransit.org/data-terms-and-conditions',
      notice:
        'Data from AC Transit, CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/), reshaped into one row per stop. Provided as is, without warranty.',
    },
  },
  caltrain: {
    agency: 'Caltrain',
    system: 'Caltrain',
    city: 'bay-area',
    gtfs: 'https://data.trilliumtransit.com/gtfs/caltrain-ca-us/caltrain-ca-us.zip',
    licence: {
      name: 'Caltrain Developer License Agreement',
      url: 'https://www.caltrain.com/developer-resources',
    },
  },
  marintransit: {
    agency: 'Marin Transit',
    system: 'Marin Transit',
    city: 'bay-area',
    gtfs: 'https://marintransit.gov/data/google_transit.zip',
    licence: {
      name: 'ODC-BY 1.0',
      url: 'https://marintransit.gov/developers',
      notice: 'Contains Marin Transit GTFS data, ODC-BY 1.0.',
    },
  },

  /* -------------------------------------------------------- New York -- */
  'mta-bus-bx': mtaBus('Bronx', 'gtfs_bx.zip'),
  'mta-bus-bk': mtaBus('Brooklyn', 'gtfs_b.zip'),
  'mta-bus-mn': mtaBus('Manhattan', 'gtfs_m.zip'),
  'mta-bus-qn': mtaBus('Queens', 'gtfs_q.zip'),
  'mta-bus-si': mtaBus('Staten Island', 'gtfs_si.zip'),
  'mta-busco': {
    ...mtaBus('MTA Bus Company', 'gtfs_busco.zip'),
    agency: 'MTA Bus Company',
  },
  lirr: {
    agency: 'Long Island Rail Road',
    system: 'LIRR',
    city: 'nyc',
    gtfs: 'https://rrgtfsfeeds.s3.amazonaws.com/gtfslirr.zip',
    licence: MTA,
  },
  'metro-north': {
    agency: 'Metro-North Railroad',
    system: 'Metro-North',
    city: 'nyc',
    gtfs: 'https://rrgtfsfeeds.s3.amazonaws.com/gtfsmnr.zip',
    licence: MTA,
  },

  /* ---------------------------------------------------------- Boston -- */
  mbta: {
    agency: 'Massachusetts Bay Transportation Authority',
    system: 'MBTA',
    city: 'boston',
    gtfs: 'https://cdn.mbta.com/MBTA_GTFS.zip',
    // Light rail, subway, commuter rail and ferry are gtfs-transit's stations.
    skipRouteTypes: [0, 1, 2, 4],
    licence: {
      name: 'MassDOT Developers License Agreement',
      url: 'https://cdn.mbta.com/sites/default/files/2023-08/mbta-massdot-develop-license-agreement.pdf',
      notice: 'Data provided by MassDOT/MBTA.',
    },
  },

  /* ---------------------------------------------------- Philadelphia -- */
  'septa-bus': {
    agency: 'SEPTA',
    system: 'SEPTA',
    city: 'philadelphia',
    gtfs: 'https://www3.septa.org/developer/google_bus.zip',
    licence: { name: 'SEPTA developer licence', url: 'https://www3.septa.org/developer/' },
  },
  'septa-rail': {
    agency: 'SEPTA Regional Rail',
    system: 'SEPTA Regional Rail',
    city: 'philadelphia',
    gtfs: 'https://www3.septa.org/developer/google_rail.zip',
    licence: { name: 'SEPTA developer licence', url: 'https://www3.septa.org/developer/' },
  },
  patco: {
    agency: 'PATCO',
    system: 'PATCO',
    city: 'philadelphia',
    gtfs: 'https://rapid.nationalrtap.org/GTFSFileManagement/UserUploadFiles/13562/PATCO_GTFS.zip',
    licence: {
      name: 'Public agency data, no licence terms published',
      url: 'https://www.ridepatco.org/developers/',
    },
  },

  /* ---------------------------------------------------- Dallas, Houston -- */
  trinitymetro: {
    agency: 'Trinity Metro',
    system: 'Trinity Metro',
    city: 'dallas-fort-worth',
    gtfs: 'https://gtfsdata.ridetm.org/gtfs/fwtatransitdata.zip',
    licence: {
      name: 'Trinity Metro GTFS terms',
      url: 'https://ridetrinitymetro.org/gtfs-data/',
      notice:
        'Data provided by Trinity Metro is not warranted by Trinity Metro for accuracy or completeness and data is subject to change without notice.',
    },
  },
  'houston-metro': {
    agency: 'METRO (Metropolitan Transit Authority of Harris County)',
    system: 'METRO',
    city: 'houston',
    gtfs: 'https://metro.resourcespace.com/pages/download.php?ref=4835&ext=zip',
    licence: {
      name: 'METRO Data Use Agreement (May 2025)',
      url: 'https://www.ridemetro.org/about/news-media/digital-assets',
      notice:
        'Data is provided by permission of The Metropolitan Transit Authority of Harris County, Texas. Modified: reshaped into one row per stop.',
    },
  },

  /* ----------------------------------------------------------- Miami -- */
  miamidade: {
    agency: 'Miami-Dade Transit',
    system: 'Miami-Dade Transit',
    city: 'miami',
    gtfs: 'http://www.miamidade.gov/transit/googletransit/current/google_transit.zip',
    licence: {
      name: 'Public agency data, no licence terms published',
      url: 'http://www.miamidade.gov/transit/googletransit/current/google_transit.zip',
    },
  },

  /* --------------------------------------------------------- Phoenix -- */
  valleymetro: {
    agency: 'Valley Metro',
    system: 'Valley Metro',
    city: 'phoenix',
    gtfs: 'https://www.phoenixopendata.com/dataset/3eae9a4a-98b9-40c8-8df7-8c00c1756235/resource/28ccc0a5-49c8-495c-b91f-193de5ce2cb7/download/googletransit.zip',
    licence: {
      name: 'ODC-BY (City of Phoenix open data)',
      url: 'https://www.phoenixopendata.com/dataset/3eae9a4a-98b9-40c8-8df7-8c00c1756235',
      notice: 'Contains Valley Metro GTFS data from the City of Phoenix open data portal, ODC-BY.',
    },
  },

  /* --------------------------------------------------------- Seattle -- */
  kcmetro: {
    agency: 'King County Metro',
    system: 'King County Metro',
    city: 'seattle',
    gtfs: 'http://metro.kingcounty.gov/GTFS/google_transit.zip',
    licence: {
      name: 'King County Transit Data Terms of Use',
      url: 'https://kingcounty.gov/en/dept/metro/rider-tools/mobile-and-web-apps',
      notice:
        'Transit scheduling, geographic, and real-time data provided by permission of King County.',
    },
  },

  /* ----------------------------------------------------- Minneapolis -- */
  'metrotransit-mn': {
    agency: 'Metro Transit',
    system: 'Metro Transit',
    city: 'minneapolis',
    gtfs: 'https://svc.metrotransit.org/mtgtfs/gtfs.zip',
    licence: {
      name: 'Public (Minnesota Geospatial Commons)',
      url: 'https://svc.metrotransit.org/mtgtfs/gtfs.zip',
    },
  },

  /* ---------------------------------------------------------- Detroit -- */
  ddot: {
    agency: 'Detroit Department of Transportation',
    system: 'DDOT',
    city: 'detroit',
    gtfs: 'https://detroitmi.gov/Portals/0/docs/deptoftransportation/pdfs/ddot_gtfs.zip',
    licence: { name: 'CC0 (City of Detroit)', url: 'https://data.detroitmi.gov/' },
  },

  /* -------------------------------------------------------- San Diego -- */
  sdmts: {
    agency: 'San Diego Metropolitan Transit System',
    system: 'MTS',
    city: 'san-diego',
    gtfs: 'https://www.sdmts.com/google_transit_files/google_transit.zip',
    licence: {
      name: 'MTS developer terms',
      url: 'https://www.sdmts.com/business-center-developers/terms-and-conditions',
    },
  },

  /* -------------------------------------------------------- Baltimore -- */
  'mdot-mta-bus': {
    agency: 'Maryland Transit Administration (local bus)',
    system: 'MTA Maryland',
    city: 'baltimore',
    gtfs: 'https://mdotmta-gtfs.s3.amazonaws.com/mdotmta_gtfs_localbus.zip',
    licence: {
      name: 'Public agency data, no licence terms published',
      url: 'https://www.mta.maryland.gov/developer-resources',
    },
  },
  'mdot-mta-lightrail': {
    agency: 'Maryland Transit Administration (Light RailLink)',
    system: 'MTA Maryland',
    city: 'baltimore',
    gtfs: 'https://mdotmta-gtfs.s3.amazonaws.com/mdotmta_gtfs_lightrail.zip',
    licence: {
      name: 'Public agency data, no licence terms published',
      url: 'https://www.mta.maryland.gov/developer-resources',
    },
  },
  'mdot-mta-metro': {
    agency: 'Maryland Transit Administration (Metro SubwayLink)',
    system: 'MTA Maryland',
    city: 'baltimore',
    gtfs: 'https://mdotmta-gtfs.s3.amazonaws.com/mdotmta_gtfs_metro.zip',
    licence: {
      name: 'Public agency data, no licence terms published',
      url: 'https://www.mta.maryland.gov/developer-resources',
    },
  },
  'mdot-mta-marc': {
    agency: 'Maryland Transit Administration (MARC Train)',
    system: 'MARC',
    city: 'baltimore',
    gtfs: 'https://mdotmta-gtfs.s3.amazonaws.com/mdotmta_gtfs_marc.zip',
    licence: {
      name: 'Public agency data, no licence terms published',
      url: 'https://www.mta.maryland.gov/developer-resources',
    },
  },
};
