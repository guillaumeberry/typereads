// GET /api/isbn/<isbn> (ADR-015): looks an ISBN up in public catalogues for the admin's
// "New from ISBN" page (public/admin/isbn.html). Read-only and public data, so no login;
// rate-limited per IP and cached for a day. The parsing and merging is in
// src/lib/isbn-lookup.ts (tested); this file only fetches.
//
// Sources, asked in parallel (each with a time limit; one failing doesn't fail the rest):
//   Open Library (no key), BnF and DNB (no key, French and German books), and Google
//   Books only when the GOOGLE_BOOKS_KEY secret is set (without a key its shared daily
//   quota is usually spent).
import {
  cleanIsbn,
  merge,
  newEntryUrl,
  parseDublinCore,
  parseGoogleBooks,
  parseOpenLibrary,
  toIsbn13,
  type Found,
  type Source,
} from '../src/lib/isbn-lookup';

interface RateLimit {
  limit(o: { key: string }): Promise<{ success: boolean }>;
}
export interface IsbnEnv {
  LOOKUP_LIMIT?: RateLimit;
  GOOGLE_BOOKS_KEY?: string;
}

const TIMEOUT_MS = 6000;
// A generic client name (catalogues ask automated clients to identify themselves).
const HEADERS = { 'User-Agent': 'isbn-lookup/1.0 (+https://typereads.xyz/about)' };

async function get(url: string, as: 'json' | 'text'): Promise<unknown> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return as === 'json' ? res.json() : res.text();
}

const sru = (base: string, query: string, schema: string) =>
  `${base}?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(query)}&recordSchema=${schema}&maximumRecords=1`;

function ask(isbn: string, env: IsbnEnv): Record<Source, Promise<Found | null>> {
  const q = encodeURIComponent(isbn);
  return {
    'Open Library': get(
      `https://openlibrary.org/api/books?bibkeys=ISBN:${q}&jscmd=data&format=json`,
      'json',
    ).then((j) => parseOpenLibrary(j, isbn)),
    BnF: get(
      sru('https://catalogue.bnf.fr/api/SRU', `bib.isbn all "${isbn}"`, 'dublincore'),
      'text',
    ).then((x) => parseDublinCore(x as string)),
    DNB: get(
      sru('https://services.dnb.de/sru/dnb', `num=${isbn}`, 'oai_dc').replace(
        'version=1.2',
        'version=1.1',
      ),
      'text',
    ).then((x) => parseDublinCore(x as string)),
    'Google Books': env.GOOGLE_BOOKS_KEY
      ? get(
          `https://www.googleapis.com/books/v1/volumes?q=isbn:${q}&key=${encodeURIComponent(env.GOOGLE_BOOKS_KEY)}`,
          'json',
        ).then(parseGoogleBooks)
      : Promise.resolve(null),
  };
}

export async function isbnLookup(req: Request, env: IsbnEnv, ctx?: ExecutionContextLike) {
  if (req.method !== 'GET')
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  const raw = decodeURIComponent(new URL(req.url).pathname.replace(/^\/api\/isbn\/?/, ''));
  const isbn = cleanIsbn(raw);
  if (!isbn) return Response.json({ error: 'Not a valid ISBN.' }, { status: 400 });

  // Cached answers don't count against the rate limit.
  const cache = (globalThis.caches as unknown as { default?: Cache } | undefined)?.default;
  const key = new Request(new URL(`/api/isbn/${toIsbn13(isbn)}`, req.url).href);
  const hit = await cache?.match(key);
  if (hit) return hit;

  const ip = req.headers.get('CF-Connecting-IP') ?? 'local';
  if (env.LOOKUP_LIMIT && !(await env.LOOKUP_LIMIT.limit({ key: ip })).success)
    return Response.json({ error: 'Too many lookups, try again in a minute.' }, { status: 429 });

  const asked = ask(isbn, env);
  const settled = await Promise.allSettled(Object.values(asked));
  const results = Object.fromEntries(
    Object.keys(asked).map((s, i) => {
      const r = settled[i]!;
      return [s, r.status === 'fulfilled' ? r.value : null];
    }),
  ) as Record<Source, Found | null>;
  const lookup = merge(isbn, results);
  const found = lookup.sources.length > 0;
  const res = Response.json(
    { ...lookup, isbn13: toIsbn13(isbn), url: newEntryUrl(lookup) },
    {
      status: found ? 200 : 404,
      // A day for a result; an hour for "not found" (catalogues get new books).
      headers: { 'Cache-Control': `public, max-age=${found ? 86400 : 3600}` },
    },
  );
  if (cache) {
    const put = cache.put(key, res.clone());
    if (ctx) ctx.waitUntil(put);
    else await put;
  }
  return res;
}

export interface ExecutionContextLike {
  waitUntil(p: Promise<unknown>): void;
}
