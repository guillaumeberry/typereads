import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cleanIsbn,
  dateOf,
  merge,
  newEntryUrl,
  pageCount,
  parseDublinCore,
  parseGoogleBooks,
  parseOpenLibrary,
  personName,
  publisherName,
  sourceOrder,
  splitTitle,
  toIsbn13,
} from './isbn-lookup';

// Real responses, saved from each catalogue.
const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/isbn/${name}`, import.meta.url), 'utf8');

describe('ISBN', () => {
  it('cleans and validates', () => {
    expect(cleanIsbn('978-3-87439-909-8')).toBe('9783874399098');
    expect(cleanIsbn(' 3 87439 909 5 ')).toBe('3874399095');
    expect(cleanIsbn('9783874399099')).toBeNull();
  });
  it('converts ISBN-10 to ISBN-13', () => {
    expect(toIsbn13('3874399095')).toBe('9783874399098');
    expect(toIsbn13('9783874399098')).toBe('9783874399098');
  });
  it('asks the national library first for its own ISBNs', () => {
    expect(sourceOrder('9782356540218')[0]).toBe('BnF');
    expect(sourceOrder('9791189356774')[0]).toBe('BnF');
    expect(sourceOrder('9783874399098')[0]).toBe('DNB');
    expect(sourceOrder('9781419731075')[0]).toBe('Open Library');
  });
});

describe('cataloguing text', () => {
  it('splits title, subtitle and statement of responsibility', () => {
    expect(
      splitTitle('Making fonts! : der Einstieg ins professionelle Type-Design / Chris Campe'),
    ).toEqual({ title: 'Making fonts!', subtitle: 'der Einstieg ins professionelle Type-Design' });
    expect(splitTitle('Just a title')).toEqual({ title: 'Just a title', subtitle: undefined });
  });
  it('turns catalogue names into display names', () => {
    expect(personName('Campe, Chris [Verfasser]')).toBe('Chris Campe');
    expect(personName('Levée, Jean-Baptiste (1981-....). Auteur du texte')).toBe(
      'Jean-Baptiste Levée',
    );
    expect(personName('Smith, J. R.')).toBe('J. R. Smith');
    expect(personName('Atelier Perrousseaux')).toBe('Atelier Perrousseaux');
  });
  it('keeps the publisher, not the place', () => {
    expect(publisherName('Mainz : Verlag Hermann Schmidt')).toBe('Verlag Hermann Schmidt');
    expect(publisherName('Ypsilon éd. (Paris)')).toBe('Ypsilon éd.');
  });
  it('reads page counts and dates', () => {
    expect(pageCount('1 vol. (125 p.) : ill. ; 30 cm')).toBe(125);
    expect(pageCount('214 Seiten')).toBe(214);
    expect(pageCount('30 cm')).toBeUndefined();
    expect(dateOf('2019-03-12')).toBe('2019-03-12');
    expect(dateOf('2019-03')).toBe('2019-03-01');
    expect(dateOf('March 2019')).toBe('2019-03-01');
    expect(dateOf('Mar 12, 2019')).toBe('2019-03-12');
    expect(dateOf('2019')).toBeUndefined();
  });
});

describe('parsers', () => {
  it('reads Open Library', () => {
    const json = JSON.parse(fixture('openlibrary-9781419731075.json'));
    expect(parseOpenLibrary(json, '9781419731075')).toEqual({
      title: 'Free Hand',
      subtitle: 'New Typography Sketchbooks',
      authors: ['Steven Heller', 'Lita Talarico'],
      publishers: ['Abrams, Inc.'],
      year: 2018,
      date: undefined,
      pages: 352,
      languages: [],
    });
    expect(parseOpenLibrary({}, '9781419731075')).toBeNull();
  });
  it('reads the BnF', () => {
    expect(parseDublinCore(fixture('bnf-9782356540218.xml'))).toEqual({
      title: 'Lettres type',
      subtitle: 'un état de la commande dans la création typographique contemporaine en France',
      authors: ['Jean-Baptiste Levée'],
      publishers: ['Ypsilon éd.'],
      year: 2012,
      date: undefined,
      pages: 125,
      languages: ['fr', 'en'],
    });
    expect(parseDublinCore(fixture('bnf-empty.xml'))).toBeNull();
  });
  it('reads the DNB', () => {
    expect(parseDublinCore(fixture('dnb-9783874399098.xml'))).toEqual({
      title: 'Making fonts!',
      subtitle: 'der Einstieg ins professionelle Type-Design',
      authors: ['Chris Campe', 'Ulrike Rausch'],
      publishers: ['Verlag Hermann Schmidt'],
      year: 2019,
      date: undefined,
      pages: 214,
      languages: ['de'],
    });
  });
  it('reads Google Books (documented shape)', () => {
    const json = {
      items: [
        {
          volumeInfo: {
            title: 'Fine Specimens',
            subtitle: 'A Showcase of Contemporary Type Design',
            authors: ['Elliot Jay Stocks'],
            publisher: 'Quarto',
            publishedDate: '2026-03-10',
            pageCount: 216,
            language: 'en',
            description: 'With carefully <b>selected</b> type specimens.',
          },
        },
      ],
    };
    expect(parseGoogleBooks(json)).toMatchObject({
      title: 'Fine Specimens',
      publishers: ['Quarto'],
      year: 2026,
      date: '2026-03-10',
      pages: 216,
      languages: ['en'],
      description: 'With carefully selected type specimens.',
    });
    expect(parseGoogleBooks({ totalItems: 0 })).toBeNull();
  });
});

describe('merge and new entry link', () => {
  it('takes each field from the first source that has it', () => {
    const l = merge('9782356540218', {
      'Open Library': { title: 'Lettres Type', pages: 130, description: undefined },
      BnF: parseDublinCore(fixture('bnf-9782356540218.xml')),
      'Google Books': { description: 'A survey.' },
    });
    expect(l.found.title).toBe('Lettres type'); // BnF first for 978-2
    expect(l.found.pages).toBe(125);
    expect(l.found.description).toBe('A survey.');
    expect(l.sources).toEqual(['BnF', 'Google Books']);
  });
  it('builds the Sveltia new-entry URL', () => {
    const l = merge('3874399095', { DNB: parseDublinCore(fixture('dnb-9783874399098.xml')) });
    const url = newEntryUrl(l);
    expect(url.startsWith('/admin/#/collections/publications/new?')).toBe(true);
    const q = new URLSearchParams(url.split('?')[1]);
    expect(q.get('isbn')).toBe('9783874399098');
    expect(q.getAll('authors')).toEqual(['Chris Campe', 'Ulrike Rausch']);
    expect(q.get('languages')).toBe('de');
    expect(q.get('year')).toBe('2019');
    expect(q.get('status')).toBe('draft');
    expect(url).not.toContain('+');
  });
});
