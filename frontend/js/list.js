// Startseite: Rezepte als Kacheln mit Suche, Tag-Filter und Sortierung.
import { api } from './api.js';
import { h, useState, useEffect, useLoad, ErrorBox, Loading, link, minutes, quickMinutes } from './ui.js';

const PAGE = 24;
const SORTS = [
  ['newest', 'Neueste zuerst'],
  ['title', 'Titel A–Z'],
  ['updated', 'Zuletzt geändert'],
  ['oldest', 'Älteste zuerst'],
];

export function RecipeList() {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState(''); // verzögert übernommen, damit nicht bei jedem Tastendruck geladen wird
  const [tag, setTag] = useState('');
  const [sort, setSort] = useState('newest');
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const tags = useLoad(() => api.tags(), []);

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const load = async (offset) => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.listRecipes({ q: query, tag, sort, limit: PAGE, offset });
      setItems((prev) => (offset ? [...prev, ...page.items] : page.items));
      setTotal(page.total);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(0); }, [query, tag, sort]);

  const filtered = query || tag;
  return h('section', null,
    h('div', { className: 'toolbar' },
      h('input', { type: 'search', value: q, onChange: (e) => setQ(e.target.value), placeholder: 'Suchen: Titel, Zutat, Tag …', 'aria-label': 'Rezepte durchsuchen', className: 'grow' }),
      h('select', { value: tag, onChange: (e) => setTag(e.target.value), 'aria-label': 'Nach Tag filtern' },
        h('option', { value: '' }, 'Alle Tags'),
        (tags.data ?? []).map((t) => h('option', { key: t.name, value: t.name }, `${t.name} (${t.count})`))),
      h('select', { value: sort, onChange: (e) => setSort(e.target.value), 'aria-label': 'Sortierung' },
        SORTS.map(([v, label]) => h('option', { key: v, value: v }, label)))),
    h(ErrorBox, { error }),
    !loading && !error && items.length === 0 && h('div', { className: 'empty' },
      filtered ? h('p', null, 'Kein Rezept gefunden.') : h('p', null, 'Noch keine Rezepte. ', h('a', { href: link('/neu') }, 'Das erste anlegen'), '.')),
    h('p', { className: 'muted count' }, items.length > 0 && `${total} Rezept${total === 1 ? '' : 'e'}`),
    h('div', { className: 'cards' }, items.map((r) => h(Card, { key: r.id, recipe: r }))),
    loading && h(Loading),
    !loading && items.length < total && h('div', { className: 'center' },
      h('button', { type: 'button', onClick: () => load(items.length) }, 'Mehr laden')));
}

function Card({ recipe: r }) {
  const time = minutes(r.totalMinutes);
  const quick = minutes(quickMinutes(r.totalMinutes, r.prepMinutes));
  return h('a', { className: 'card', href: link(`/rezept/${r.id}`) },
    r.coverImage
      ? h('img', { src: r.coverImage.url, alt: r.coverImage.caption ?? '', loading: 'lazy' })
      : h('div', { className: 'card-noimg', 'aria-hidden': true }, r.title.slice(0, 1)),
    h('div', { className: 'card-body' },
      h('h3', null, r.title),
      r.subtitle && h('p', { className: 'muted' }, r.subtitle),
      h('div', { className: 'chips' },
        r.status && h('span', { className: 'chip status' }, r.status),
        time && h('span', { className: 'chip', title: 'Gesamtzeit' }, `⏱ ${time}`),
        quick && h('span', { className: 'chip', title: 'Schnelle Zeit, wenn vorbereitet' }, `⚡ ${quick}`),
        r.tags.slice(0, 3).map((t) => h('span', { key: t, className: 'chip' }, t)))));
}
