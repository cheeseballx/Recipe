// Änderungslog: alle ändernden API-Aufrufe, neueste zuerst.
import { api } from './api.js';
import { h, useState, useEffect, ErrorBox, Loading, link } from './ui.js';

const PAGE = 100;
const fmt = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'medium' });
const METHOD = { POST: 'Neu', PATCH: 'Geändert', DELETE: 'Gelöscht' };

export function ChangesPage() {
  const [who, setWho] = useState('');
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async (offset = 0) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listChanges({ who: who.trim(), limit: PAGE, offset });
      setItems((prev) => (offset ? [...prev, ...res.items] : res.items));
      setTotal(res.total);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    const t = setTimeout(() => load(0), 250);
    return () => clearTimeout(t);
  }, [who]);

  return h('section', null,
    h('h1', null, 'Änderungslog'),
    h('p', { className: 'muted' }, 'Jede Änderung über die API, neueste zuerst. Einträge lassen sich nicht ändern oder löschen.'),
    h('div', { className: 'toolbar' },
      h('input', { type: 'search', placeholder: 'Nur von … (z. B. Claude)', value: who, onChange: (e) => setWho(e.target.value), 'aria-label': 'Wer' }),
      h('span', { className: 'muted small' }, `${total} Einträge`)),
    h(ErrorBox, { error, onClose: () => setError(null) }),
    items.length === 0 && !loading && h('p', { className: 'muted' }, 'Keine Einträge.'),
    items.length > 0 && h('div', { className: 'table-wrap' },
      h('table', { className: 'log' },
        h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Zeit'), h('th', null, 'Rezept'), h('th', null, 'Aufruf'), h('th', null, 'Wer'))),
        h('tbody', null, items.map((c) => h('tr', { key: c.id },
          h('td', { className: 'muted' }, c.id),
          h('td', { className: 'nowrap' }, fmt.format(new Date(c.time))),
          h('td', null, h(Recipe, { change: c })),
          h('td', null, h(Call, { apicall: c.apicall })),
          h('td', null, c.who ?? h('span', { className: 'muted' }, '–'))))))),
    loading && h(Loading),
    !loading && items.length < total && h('div', { className: 'center' },
      h('button', { type: 'button', onClick: () => load(items.length) }, 'Mehr laden')));
}

// Rezept-ID und aktueller Name; gelöschte Rezepte ohne Link
function Recipe({ change: c }) {
  if (c.refRecipe == null) return h('span', { className: 'muted' }, '–');
  const id = h('span', { className: 'muted' }, `#${c.refRecipe} `);
  return c.recipeTitle != null
    ? h('span', null, id, h('a', { href: link(`/rezept/${c.refRecipe}`) }, c.recipeTitle))
    : h('span', null, id, h('em', { className: 'muted' }, 'gelöscht'));
}

// "PATCH /api/recipes/3/steps/9" → Art der Änderung + Pfad
function Call({ apicall }) {
  const [method, path = ''] = apicall.split(' ');
  return h('span', { className: 'call' },
    h('span', { className: `chip method ${method.toLowerCase()}` }, METHOD[method] ?? method),
    ' ',
    h('code', null, path));
}
