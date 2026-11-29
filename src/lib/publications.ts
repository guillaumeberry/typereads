// Querying publications. Only `status: published` entries ever reach a page.
import { getCollection, type CollectionEntry } from 'astro:content';

/** A published entry; `data.slug` is always set (the file name). */
export type Publication = CollectionEntry<'publications'> & {
  data: CollectionEntry<'publications'>['data'] & { slug: string };
};

// The slug is the file name (the CMS makes it from the title). Same rule as the schema.
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Published entries in the default order, "Recent first": newest publication year,
 *  then most recently added, then by title. Without JS the library shows this order. */
export async function getPublished(): Promise<Publication[]> {
  const all = await getCollection('publications', ({ data }) => data.status === 'published');
  for (const p of all) {
    // File names are unique, so URLs are too. An older entry's `slug` field must agree
    // with its file name, or the page would move: fail the build rather than guess.
    if (!SLUG.test(p.id))
      throw new Error(`File name "${p.id}.md" isn't a valid slug (lowercase, digits, hyphens)`);
    if (p.data.slug && p.data.slug !== p.id)
      throw new Error(`${p.id}.md has slug "${p.data.slug}": it must match the file name`);
    p.data.slug = p.id;
  }
  const published = all as Publication[];
  return published.sort(
    (a, b) =>
      b.data.year - a.data.year ||
      b.data.addedAt.getTime() - a.data.addedAt.getTime() ||
      a.data.title.localeCompare(b.data.title, undefined, { sensitivity: 'base' }),
  );
}

export const publicationUrl = (p: Publication) => `/publications/${p.data.slug}`;
