// ISBN lookup for the admin's "New from ISBN" page (ADR-015): turns what public
// catalogues return into the CMS's publication fields, merges the sources, and builds
// the link that opens a pre-filled new entry in Sveltia CMS. Pure functions (no fetch,
// no DOM: the Worker has no DOMParser), tested in isbn-lookup.test.ts with real
// responses saved in __fixtures__/isbn/.
import { isValidIsbn } from './identifiers';

/** The publication fields a lookup can fill (names as in the CMS and content.config.ts). */
export type Found = {
  title?: string;
  subtitle?: string;
  authors?: string[];
  publishers?: string[];
  year?: number;
  /** YYYY-MM-DD, only when the month is known (the day defaults to the 1st). */
  date?: string;
  pages?: number;
  /** ISO 639-1. */
  languages?: string[];
  description?: string;
};
export type Source = 'Open Library' | 'Google Books' | 'BnF' | 'DNB';
export type Lookup = { isbn: string; found: Found; sources: Source[] };

// --- ISBN --------------------------------------------------------------------------

/** Digits only (and X), or null when it isn't a valid ISBN-10 or ISBN-13. */
export function cleanIsbn(raw: string): string | null {
  const s = raw.replace(/[\s-]/g, '').toUpperCase();
  return isValidIsbn(s) ? s : null;
}

/** ISBN-13 for an ISBN-10 (978 prefix, new check digit); ISBN-13s are returned as is. */
export function toIsbn13(isbn: string): string {
  if (isbn.length === 13) return isbn;
  const core = `978${isbn.slice(0, 9)}`;
  const sum = [...core].reduce((acc, d, i) => acc + Number(d) * (i % 2 ? 3 : 1), 0);
  return core + ((10 - (sum % 10)) % 10);
}

/** Which catalogues to trust first: the national library for its own ISBN group. */
export function sourceOrder(isbn13: string): Source[] {
  if (/^97(82|91)/.test(isbn13)) return ['BnF', 'Open Library', 'Google Books', 'DNB'];
  if (/^9783/.test(isbn13)) return ['DNB', 'Open Library', 'Google Books', 'BnF'];
  return ['Open Library', 'Google Books', 'BnF', 'DNB'];
}

// --- Small text helpers ------------------------------------------------------------

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
const nonEmpty = <T>(list: (T | undefined | null | '')[]) =>
  list.filter((x): x is T => x !== undefined && x !== null && x !== '');
const unique = (list: string[]) => {
  const seen = new Set<string>();
  return list.filter((x) => {
    const k = x.toLocaleLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

/** Every <dc:NAME> value in a Dublin Core record (namespaced or not). */
const dcAll = (xml: string, name: string) =>
  [...xml.matchAll(new RegExp(`<dc:${name}\\b[^>]*>([\\s\\S]*?)</dc:${name}>`, 'g'))].map((m) =>
    tidy(decodeXml(m[1]!)),
  );

/** "Main title : subtitle / statement of responsibility" (library cataloguing). */
export function splitTitle(raw: string): { title?: string; subtitle?: string } {
  const main = tidy(raw.split(' / ')[0]!);
  const [title, ...rest] = main.split(' : ');
  const subtitle = tidy(rest.join(' : '));
  return { title: tidy(title ?? '') || undefined, subtitle: subtitle || undefined };
}

/** "Campe, Chris [Verfasser]" or "Levée, Jean-Baptiste (1981-....). Auteur du texte"
 *  → "Chris Campe", "Jean-Baptiste Levée". Organisations (no comma) stay as they are. */
export function personName(raw: string): string {
  let s = raw
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\.\s+[A-ZÀ-Ý][a-zà-ÿ]{3,}[^,]*$/, '') // ". Auteur du texte", not initials
    .trim()
    .replace(/\s*[,;:]+$|\s+\.$/, ''); // trailing punctuation, not an initial's full stop
  const parts = s.split(',').map(tidy);
  if (parts.length === 2 && parts[0] && parts[1]) s = `${parts[1]} ${parts[0]}`;
  return tidy(s);
}

/** "Mainz : Verlag Hermann Schmidt" → "Verlag Hermann Schmidt"; "Ypsilon éd. (Paris)" → "Ypsilon éd.". */
export function publisherName(raw: string): string {
  const name = raw.includes(' : ') ? raw.split(' : ').slice(1).join(' : ') : raw;
  return tidy(name.replace(/\([^)]*\)/g, '').replace(/[,;:]+$/, ''));
}

/** "1 vol. (125 p.)", "214 Seiten", "352 pages" → the number of pages. */
export function pageCount(raw: string): number | undefined {
  const m = /(\d+)\s*(?:p\b|p\.|pages|Seiten|S\.)/i.exec(raw);
  return m ? Number(m[1]) : undefined;
}

const YEAR = /\b(1[4-9]\d\d|20\d\d|2100)\b/;
export const yearOf = (raw: string) => {
  const m = YEAR.exec(raw);
  return m ? Number(m[1]) : undefined;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A full date only when the month is known: "2019-03-12", "2019-03", "March 2019",
 *  "Mar 12, 2019" → "2019-03-12" / "2019-03-01". A bare year gives nothing. */
export function dateOf(raw: string): string | undefined {
  const pad = (n: number) => String(n).padStart(2, '0');
  const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(raw.trim());
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3] ?? '01'}`;
  const y = yearOf(raw);
  const m = MONTHS.findIndex((mon) => new RegExp(`\\b${mon}`, 'i').test(raw));
  if (!y || m < 0) return undefined;
  const day = /\b(\d{1,2}),/.exec(raw)?.[1];
  return `${y}-${pad(m + 1)}-${pad(Number(day ?? 1))}`;
}

// Bibliographic (ISO 639-2) codes to the ISO 639-1 codes the schema uses.
const LANG: Record<string, string> = {
  eng: 'en', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', ita: 'it', dut: 'nl',
  nld: 'nl', por: 'pt', pol: 'pl', cze: 'cs', ces: 'cs', slo: 'sk', slk: 'sk', jpn: 'ja',
  kor: 'ko', chi: 'zh', zho: 'zh', rus: 'ru', ukr: 'uk', ara: 'ar', heb: 'he', gre: 'el',
  ell: 'el', tha: 'th', swe: 'sv', dan: 'da', nor: 'no', fin: 'fi', tur: 'tr', hun: 'hu',
  cat: 'ca', rum: 'ro', ron: 'ro', hin: 'hi', per: 'fa', fas: 'fa', vie: 'vi', ind: 'id',
}; // prettier-ignore
export const languageCode = (raw: string) => {
  const c = raw
    .trim()
    .toLowerCase()
    .replace(/^\/languages\//, '');
  return /^[a-z]{2}$/.test(c) ? c : LANG[c];
};

// --- Parsers, one per catalogue -------------------------------------------------------

/** Open Library Books API (`jscmd=data&format=json`). */
export function parseOpenLibrary(json: unknown, isbn: string): Found | null {
  const rec = (json as Record<string, any>)?.[`ISBN:${isbn}`];
  if (!rec) return null;
  const date = typeof rec.publish_date === 'string' ? rec.publish_date : '';
  return {
    title: rec.title ? tidy(rec.title) : undefined,
    subtitle: rec.subtitle ? tidy(rec.subtitle) : undefined,
    authors: nonEmpty<string>((rec.authors ?? []).map((a: any) => a?.name && tidy(a.name))),
    publishers: unique(
      nonEmpty<string>((rec.publishers ?? []).map((p: any) => p?.name && tidy(p.name))),
    ),
    year: yearOf(date),
    date: dateOf(date),
    pages: typeof rec.number_of_pages === 'number' ? rec.number_of_pages : undefined,
    languages: nonEmpty<string>(
      (rec.languages ?? []).map((l: any) => l?.key && languageCode(l.key)),
    ),
  };
}

/** Google Books API (`volumes?q=isbn:…`), first result. */
export function parseGoogleBooks(json: unknown): Found | null {
  const v = (json as any)?.items?.[0]?.volumeInfo;
  if (!v) return null;
  const date = typeof v.publishedDate === 'string' ? v.publishedDate : '';
  return {
    title: v.title ? tidy(v.title) : undefined,
    subtitle: v.subtitle ? tidy(v.subtitle) : undefined,
    authors: nonEmpty<string>((v.authors ?? []).map((a: string) => tidy(a))),
    publishers: v.publisher ? [tidy(v.publisher)] : [],
    year: yearOf(date),
    date: dateOf(date),
    pages: typeof v.pageCount === 'number' && v.pageCount > 0 ? v.pageCount : undefined,
    languages: nonEmpty<string>([v.language && languageCode(v.language)]),
    description: v.description ? tidy(String(v.description).replace(/<[^>]+>/g, ' ')) : undefined,
  };
}

/** BnF or DNB SRU search, Dublin Core record (`recordSchema=dublincore` / `oai_dc`). */
export function parseDublinCore(xml: string): Found | null {
  if (!/numberOfRecords>\s*[1-9]/.test(xml)) return null;
  // The first record (`<record>` at the DNB, `<srw:record>` at the BnF).
  const record = xml.slice(Math.max(0, xml.search(/<(?:\w+:)?record>/)));
  const titles = dcAll(record, 'title');
  const { title, subtitle } = splitTitle(titles[0] ?? '');
  const date = dcAll(record, 'date')[0] ?? '';
  return {
    title,
    subtitle,
    authors: unique(dcAll(record, 'creator').map(personName).filter(Boolean)),
    publishers: unique(dcAll(record, 'publisher').map(publisherName).filter(Boolean)),
    year: yearOf(date),
    date: dateOf(date),
    pages: dcAll(record, 'format')
      .map(pageCount)
      .find((n) => n !== undefined),
    languages: unique(nonEmpty<string>(dcAll(record, 'language').map(languageCode))),
  };
}

// --- Merging -------------------------------------------------------------------------

const FIELDS = [
  'title',
  'subtitle',
  'authors',
  'publishers',
  'year',
  'date',
  'pages',
  'languages',
  'description',
] as const;
const isFilled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== '');

/** Each field from the first source (in order) that has it. */
export function merge(isbn: string, results: Partial<Record<Source, Found | null>>): Lookup {
  const found: Found = {};
  const sources: Source[] = [];
  for (const source of sourceOrder(isbn)) {
    const r = results[source];
    if (!r) continue;
    let used = false;
    for (const f of FIELDS) {
      if (!isFilled(found[f]) && isFilled(r[f])) {
        (found as Record<string, unknown>)[f] = r[f];
        used = true;
      }
    }
    if (used) sources.push(source);
  }
  // The date must agree with the year that was kept.
  if (found.date && found.year && !found.date.startsWith(String(found.year))) delete found.date;
  return { isbn, found, sources };
}

// --- The pre-filled new entry in Sveltia CMS -------------------------------------------

/**
 * `/admin/#/collections/publications/new?…`: Sveltia's "dynamic default values" open
 * the new entry editor with these fields filled. Lists repeat the parameter. A new
 * entry from an ISBN starts as a draft book in print.
 */
export function newEntryUrl(l: Lookup, base = '/admin/'): string {
  const p = new URLSearchParams();
  const f = l.found;
  p.set('type', 'book');
  p.set('formats', 'physical');
  p.set('status', 'draft');
  p.set('isbn', toIsbn13(l.isbn));
  if (f.title) p.set('title', f.title);
  if (f.subtitle) p.set('subtitle', f.subtitle);
  for (const a of f.authors ?? []) p.append('authors', a);
  for (const x of f.publishers ?? []) p.append('publishers', x);
  if (f.languages?.length) p.set('languages', f.languages.join(','));
  if (f.year) p.set('year', String(f.year));
  if (f.date) p.set('date', f.date);
  if (f.pages) p.set('pages', String(f.pages));
  if (f.description) p.set('body', f.description);
  return `${base}#/collections/publications/new?${p.toString().replace(/\+/g, '%20')}`;
}
