// "New from ISBN" (isbn.html, ADR-015): asks /api/isbn/<isbn> (worker/isbn.ts), shows
// what was found, and links to the CMS's new Publication with those fields filled. The
// Worker builds that link (src/lib/isbn-lookup.ts, newEntryUrl). `?isbn=…` runs a lookup
// on load.
const form = document.querySelector('[data-form]');
const input = form.elements.isbn;
const submit = document.querySelector('[data-submit]');
const status = document.querySelector('[data-status]');
const result = document.querySelector('[data-result]');
const fields = document.querySelector('[data-fields]');
const open = document.querySelector('[data-open]');

const LABELS = [
  ['title', 'Title'],
  ['subtitle', 'Subtitle'],
  ['authors', 'Authors'],
  ['publishers', 'Publishers'],
  ['year', 'Year'],
  ['date', 'Date'],
  ['pages', 'Pages'],
  ['languages', 'Languages'],
  ['description', 'Description'],
];

function say(text, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function show(data) {
  fields.replaceChildren();
  const row = (label, value) => {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = value;
    fields.append(dt, dd);
  };
  row('ISBN', data.isbn13);
  for (const [key, label] of LABELS) {
    const v = data.found?.[key];
    if (v === undefined || (Array.isArray(v) && !v.length)) continue;
    row(label, Array.isArray(v) ? v.join(', ') : String(v));
  }
  open.href = data.url;
  result.hidden = false;
}

async function lookUp(raw) {
  const isbn = raw.replace(/[\s-]/g, '');
  if (!isbn) return;
  result.hidden = true;
  submit.disabled = true;
  say('Looking it up…');
  try {
    const res = await fetch(`/api/isbn/${encodeURIComponent(isbn)}`, {
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 400 || res.status === 429) return say(data.error ?? 'Lookup failed.', true);
    if (!res.ok && res.status !== 404) return say('The lookup failed. Try again later.', true);
    show(data);
    open.textContent = data.sources?.length
      ? 'Create the publication in the CMS'
      : 'Create it with just the ISBN';
    say(
      data.sources?.length
        ? `Found in ${data.sources.join(', ')}. Check the fields in the CMS before saving.`
        : 'Not found in the catalogues. You can still start the entry with the ISBN filled in.',
      !data.sources?.length,
    );
    history.replaceState(null, '', `?isbn=${encodeURIComponent(isbn)}`);
    open.focus();
  } catch {
    say('The lookup failed (network). Try again.', true);
  } finally {
    submit.disabled = false;
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  lookUp(input.value);
});

const initial = new URLSearchParams(location.search).get('isbn');
if (initial) {
  input.value = initial;
  lookUp(initial);
}
