import { describe, expect, test } from 'bun:test';
import { COMMANDS, makeClient, parseArgs, professionalLine, run } from '../src/index.js';

describe('parseArgs', () => {
  test('flags, repeated config, positionals', () => {
    const { flags, positional } = parseArgs([
      'source',
      'add',
      'npm',
      '--name',
      'N',
      '--config',
      'match=mcp',
      '--config',
      'x=1',
      '--json',
    ]);
    expect(positional).toEqual(['source', 'add', 'npm']);
    expect(flags.name).toBe('N');
    expect(flags.config).toEqual(['match=mcp', 'x=1']);
    expect(flags.json).toBe(true);
    expect(parseArgs(['--webhook-url=https://x']).flags.webhookUrl).toBe('https://x');
  });
});

describe('client', () => {
  test('sends the bearer key and reads errors', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ error: 'nope' }), { status: 403 });
    };
    const c = makeClient({ api: 'https://x/', key: 'ndb_1', fetchImpl });
    await expect(c.get('/api/v1/me')).rejects.toThrow('nope');
    expect(calls[0].url).toBe('https://x/api/v1/me');
    expect(calls[0].init.headers.authorization).toBe('Bearer ndb_1');
  });
});

describe('run', () => {
  test('help lists every command', async () => {
    const chunks = [];
    const orig = process.stdout.write;
    process.stdout.write = (s) => {
      chunks.push(String(s));
      return true;
    };
    try {
      expect(await run(['help'])).toBe(0);
    } finally {
      process.stdout.write = orig;
    }
    const text = chunks.join('');
    for (const c of COMMANDS) expect(text).toContain(c.usage.split(' ')[0]);
  });
});

describe('tlds and check', () => {
  const capture = async (argv, body) => {
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      });
    };
    const chunks = [];
    const orig = process.stdout.write;
    process.stdout.write = (s) => {
      chunks.push(String(s));
      return true;
    };
    try {
      expect(await run([...argv, '--api', 'https://x'], { fetchImpl })).toBe(0);
    } finally {
      process.stdout.write = orig;
    }
    return { urls, text: chunks.join('') };
  };

  test('tlds passes filters through and prints renewal beside the first year', async () => {
    const { urls, text } = await capture(
      ['tlds', 'watch', '--max-renew', '50', '--trap', '--registrar', 'porkbun'],
      {
        total: 1,
        compare_currency: null,
        tlds: [
          {
            tld: 'watches',
            manager: 'Identity Digital Limited',
            renewal_ratio: 4.96,
            best: {
              register: { amount: 52.01, currency: 'USD' },
              renew: { amount: 257.98, currency: 'USD', registrar_name: 'Porkbun' },
              transfer: { amount: 257.98, currency: 'USD' },
            },
          },
        ],
      },
    );
    const u = new URL(urls[0]);
    expect(u.pathname).toBe('/api/v1/tlds');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      q: 'watch',
      registrar: 'porkbun',
      max_renew: '50',
      trap: '1',
    });
    expect(text).toContain('.watches');
    expect(text).toContain('257.98');
    expect(text).toContain('4.96x');
  });

  test('check never says available', async () => {
    const { urls, text } = await capture(['check', 'foo', '--tlds', 'com,watches'], {
      results: [
        { name: 'foo.com', status: 'registered', registrar: 'MarkMonitor Inc.' },
        {
          name: 'foo.watches',
          status: 'not_registered',
          cheapest: {
            register: { amount: 52.01, registrar_name: 'Porkbun' },
            renew: { amount: 257.98 },
          },
        },
      ],
    });
    expect(new URL(urls[0]).searchParams.get('tlds')).toBe('com,watches');
    expect(text).toContain('taken');
    expect(text).toContain('not registered');
    expect(text).toContain('renews 257.98');
    expect(text).not.toContain('available');
  });
});

describe('profiles: Emoji, Pronouns and Web', () => {
  const capture = async (argv, body) => {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body ?? null });
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json' },
      });
    };
    const chunks = [];
    const orig = process.stdout.write;
    process.stdout.write = (s) => {
      chunks.push(String(s));
      return true;
    };
    try {
      expect(await run([...argv, '--api', 'https://x', '--key', 'ndb_1'], { fetchImpl })).toBe(0);
    } finally {
      process.stdout.write = orig;
    }
    return { calls, text: chunks.join('') };
  };

  test('the listing puts the emoji before the name and the pronouns after it', async () => {
    const { text } = await capture(['profiles'], {
      profiles: [
        { ref: 'grace', kind: 'person', name: 'Grace Hopper', emoji: '🐛', pronouns: 'she/her' },
        { ref: 'ada-lovelace-12', kind: 'person', name: 'Ada Lovelace', emoji: null },
      ],
    });
    expect(text).toContain('🐛 Grace Hopper (she/her)');
    expect(text).toMatch(/ Ada Lovelace\n/);
  });

  test('the professional filters and the LinkedIn lookup go to the API; the listing shows the work line', async () => {
    const { calls, text } = await capture(
      [
        'profiles',
        '--seniority',
        'vp',
        '--company',
        'acme.com',
        '--linkedin',
        'linkedin.com/in/ada',
      ],
      {
        profiles: [
          {
            ref: 'ada-lovelace-12',
            kind: 'person',
            name: 'Ada Lovelace',
            title: 'VP Engineering',
            company: { name: 'Acme', domain: 'acme.com' },
            seniority: 'vp',
          },
        ],
      },
    );
    const u = new URL(calls[0].url);
    expect(u.searchParams.get('seniority')).toBe('vp');
    expect(u.searchParams.get('company')).toBe('acme.com');
    expect(u.searchParams.get('linkedin')).toBe('linkedin.com/in/ada');
    expect(text).toContain('VP Engineering, Acme (acme.com) [vp]');
    expect(professionalLine({ title: null, company: null, seniority: null })).toBe('');
  });

  test('profile edit sets them alone, without opening an editor; --pronouns= clears', async () => {
    const { calls, text } = await capture(
      [
        'profile',
        'edit',
        'grace',
        '--emoji',
        '⚓',
        '--pronouns=',
        '--web',
        'https://hopper.example',
      ],
      { profile: { page: 'https://x/c/profiles/grace' } },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('PUT');
    expect(JSON.parse(calls[0].body)).toEqual({
      emoji: '⚓',
      pronouns: '',
      web: 'https://hopper.example',
    });
    expect(text).toContain('Saved: https://x/c/profiles/grace');
  });
});

describe('goldilocks --badge', () => {
  test('prints the snippet for each title, wherever the flag sits', async () => {
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(String(url));
      return Response.json({
        scores: [
          {
            id: 'tt100',
            title: 'Tom & "Jerry"',
            goldilocks: 59.5,
            critic: { score: 39 },
            audience: { score: 80 },
            badge: 'https://x/goldilocks/badge/tt100.svg',
          },
        ],
      });
    };
    const chunks = [];
    const orig = process.stdout.write;
    process.stdout.write = (s) => {
      chunks.push(String(s));
      return true;
    };
    try {
      const argv = ['goldilocks', '--badge', 'tom', '--api', 'https://x'];
      expect(await run(argv, { fetchImpl })).toBe(0);
    } finally {
      process.stdout.write = orig;
    }
    expect(urls[0]).toBe('https://x/api/v1/goldilocks?q=tom');
    expect(chunks.join('').trim()).toBe(
      '<a href="https://x/goldilocks/tt100"><img src="https://x/goldilocks/badge/tt100.svg" alt="Goldilocks Score: Tom &#38; &#34;Jerry&#34;" height="20"></a>',
    );
  });
});

describe('goldilocks sources', () => {
  const scores = [
    {
      id: 'tt100',
      title: 'Doomsday',
      year: 2026,
      goldilocks: 59.5,
      critic: { score: 39, by: 'Rotten Tomatoes Tomatometer', reviews: 300 },
      critics: [
        {
          score: 39,
          by: 'Rotten Tomatoes Tomatometer',
          reviews: 300,
          as_of: '2026-07-23',
          via: 'Wikidata',
        },
        {
          score: 38,
          display: '38/100',
          by: 'Metacritic Metascore',
          reviews: null,
          as_of: null,
          via: 'Wikidata',
        },
      ],
      audience: { score: 80, by: 'IMDb users', ratings: 5000, via: 'IMDb datasets' },
    },
  ];
  const printed = async (argv) => {
    const chunks = [];
    const orig = process.stdout.write;
    process.stdout.write = (s) => {
      chunks.push(String(s));
      return true;
    };
    try {
      expect(await run(argv, { fetchImpl: async () => Response.json({ scores }) })).toBe(0);
    } finally {
      process.stdout.write = orig;
    }
    return chunks.join('');
  };

  test('a title looked up by name says where each number is from', async () => {
    const text = await printed(['goldilocks', 'doomsday', '--api', 'https://x']);
    expect(text).toContain(
      '    critics   39%, Rotten Tomatoes Tomatometer, 300 reviews, as of 2026-07-23, via Wikidata\n',
    );
    expect(text).toContain('    critics   38/100, Metacritic Metascore, via Wikidata\n');
    expect(text).toContain('    audience  80%, IMDb users, 5000 ratings, via IMDb datasets\n');
  });

  test('a ranking stays one line a title unless --sources is given', async () => {
    expect(await printed(['goldilocks', '--api', 'https://x'])).not.toContain('via Wikidata');
    expect(await printed(['goldilocks', '--sources', '--api', 'https://x'])).toContain(
      'via Wikidata',
    );
  });
});
