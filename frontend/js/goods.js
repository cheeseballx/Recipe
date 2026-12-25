// Waren: Auswahlfeld mit Suche (für Zutaten) und die Seite zum Verwalten.
import { api } from './api.js';
import { h, useState, useEffect, useRef, useAction, ErrorBox, Loading } from './ui.js';

/**
 * Eingabefeld, das beim Tippen Waren vorschlägt. Gibt es den Namen noch nicht,
 * kann er direkt als neue Ware angelegt werden.
 * value: { id, name } | null, onChange(good | null), exclude: IDs, die nicht vorgeschlagen werden
 */
export function GoodPicker({ value, onChange, exclude = [], placeholder = 'Ware suchen …', label, autoFocus }) {
  const [text, setText] = useState(value?.name ?? '');
  const [options, setOptions] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loadedFor, setLoadedFor] = useState(null); // Suchtext, zu dem options gehören
  const [navigated, setNavigated] = useState(false); // per Pfeiltaste ausgewählt
  const { busy, error, setError, run } = useAction();
  const listId = useRef(`goods-${Math.random().toString(36).slice(2)}`).current;

  // Von außen gesetzte Ware übernehmen (Tippen setzt value auf null und behält den Text)
  useEffect(() => { if (value) setText(value.name); }, [value?.id]);

  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(async () => {
      try {
        const page = await api.listGoods({ q: text.trim(), limit: 8 });
        setOptions(page.items.filter((g) => !exclude.includes(g.id)));
        setLoadedFor(text.trim());
        setActive(0);
        setNavigated(false);
      } catch (err) { setError(err); }
    }, 150);
    return () => clearTimeout(t);
  }, [text, open]);

  const name = text.trim();
  const exact = options.some((g) => g.name.toLocaleLowerCase('de') === name.toLocaleLowerCase('de'));
  const canCreate = name && !exact;
  const entries = [...options.map((g) => ({ good: g })), ...(canCreate ? [{ create: name }] : [])];

  const choose = async (entry) => {
    if (!entry) return;
    let good = entry.good;
    if (entry.create) good = await run(() => api.createGood({ name: entry.create }));
    if (!good) return;
    setText(good.name);
    setOpen(false);
    onChange({ id: good.id, name: good.name });
  };

  // Enter: per Pfeiltaste gewählter Eintrag, sonst exakter Treffer, sonst erster Vorschlag, sonst neu anlegen.
  // Sind die Vorschläge zum aktuellen Text noch nicht geladen, wird vorher gesucht.
  const onEnter = async () => {
    if (!name) return;
    if (navigated && loadedFor === name) return choose(entries[active]);
    let opts = options;
    if (loadedFor !== name) {
      const page = await run(() => api.listGoods({ q: name, limit: 8 }));
      if (!page) return undefined;
      opts = page.items.filter((g) => !exclude.includes(g.id));
    }
    const same = opts.find((g) => g.name.toLocaleLowerCase('de') === name.toLocaleLowerCase('de'));
    return choose(same ? { good: same } : opts[0] ? { good: opts[0] } : { create: name });
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setNavigated(true); setActive((a) => Math.min(a + 1, entries.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setNavigated(true); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); onEnter(); }
    else if (e.key === 'Escape') setOpen(false);
  };

  return h('div', { className: 'picker' },
    h('input', {
      type: 'text', value: text, placeholder, autoFocus, 'aria-label': label ?? placeholder,
      role: 'combobox', 'aria-expanded': open, 'aria-controls': listId, autoComplete: 'off',
      onChange: (e) => { setText(e.target.value); setOpen(true); if (value) onChange(null); },
      onFocus: () => setOpen(true),
      onBlur: () => setTimeout(() => setOpen(false), 150),
      onKeyDown,
    }),
    open && entries.length > 0 && h('ul', { className: 'picker-list', id: listId, role: 'listbox' },
      entries.map((entry, i) => h('li', {
        key: entry.good?.id ?? 'new',
        role: 'option',
        'aria-selected': i === active,
        className: i === active ? 'active' : '',
        onMouseDown: (e) => { e.preventDefault(); choose(entry); },
      }, entry.good ? entry.good.name : h('span', null, '+ „', entry.create, '“ als neue Ware anlegen')))),
    busy && h('span', { className: 'muted small' }, 'Lege an …'),
    h(ErrorBox, { error, onClose: () => setError(null) }));
}

/** Seite #/waren: alle Waren suchen, umbenennen, beschreiben, löschen */
export function GoodsPage() {
  const [q, setQ] = useState('');
  const [items, setItems] = useState(null);
  const [total, setTotal] = useState(0);
  const [newName, setNewName] = useState('');
  const { busy, error, setError, run } = useAction();

  const load = async () => {
    const page = await run(() => api.listGoods({ q: q.trim(), limit: 500 }));
    if (page) { setItems(page.items); setTotal(page.total); }
  };
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [q]);

  const add = async (e) => {
    e.preventDefault();
    if (!newName.trim()) return;
    if (await run(() => api.createGood({ name: newName }))) { setNewName(''); load(); }
  };

  return h('section', null,
    h('h1', null, 'Waren'),
    h('p', { className: 'muted' }, 'Alles, was als Zutat oder Ersatz vorkommt. Eine Ware lässt sich nur löschen, wenn kein Rezept sie mehr nutzt.'),
    h('div', { className: 'toolbar' },
      h('input', { type: 'search', value: q, onChange: (e) => setQ(e.target.value), placeholder: 'Ware suchen …', 'aria-label': 'Waren durchsuchen', className: 'grow' })),
    h('form', { className: 'toolbar', onSubmit: add },
      h('input', { type: 'text', value: newName, onChange: (e) => setNewName(e.target.value), placeholder: 'Neue Ware, z. B. Crème fraîche', 'aria-label': 'Name der neuen Ware', className: 'grow' }),
      h('button', { type: 'submit', disabled: busy || !newName.trim() }, 'Anlegen')),
    h(ErrorBox, { error, onClose: () => setError(null) }),
    items === null ? h(Loading)
      : h('div', null,
        h('p', { className: 'muted count' }, `${total} Ware${total === 1 ? '' : 'n'}${total > items.length ? `, ${items.length} angezeigt` : ''}`),
        items.length === 0 ? h('p', { className: 'empty' }, q ? 'Keine Ware gefunden.' : 'Noch keine Waren.')
          : h('ul', { className: 'rows' }, items.map((g) => h(GoodRow, { key: g.id, good: g, onChanged: load })))));
}

function GoodRow({ good, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(good.name);
  const [description, setDescription] = useState(good.description ?? '');
  const { busy, error, setError, run } = useAction();

  const save = async (e) => {
    e.preventDefault();
    if (await run(() => api.updateGood(good.id, { name, description: description.trim() || null }))) {
      setEditing(false);
      onChanged();
    }
  };
  const remove = async () => {
    if (!confirm(`Ware „${good.name}“ löschen?`)) return;
    if ((await run(() => api.deleteGood(good.id))) !== undefined) onChanged();
  };

  if (editing) {
    return h('li', { className: 'row editing' },
      h('form', { className: 'stack', onSubmit: save },
        h('input', { type: 'text', value: name, onChange: (e) => setName(e.target.value), 'aria-label': 'Name', autoFocus: true }),
        h('textarea', { value: description, onChange: (e) => setDescription(e.target.value), placeholder: 'Beschreibung (optional)', 'aria-label': 'Beschreibung', rows: 2 }),
        h('div', { className: 'actions' },
          h('button', { type: 'submit', disabled: busy }, 'Speichern'),
          h('button', { type: 'button', className: 'secondary', onClick: () => { setEditing(false); setName(good.name); setDescription(good.description ?? ''); setError(null); } }, 'Abbrechen'))),
      h(ErrorBox, { error, onClose: () => setError(null) }));
  }
  return h('li', { className: 'row' },
    h('div', { className: 'grow' },
      h('strong', null, good.name),
      good.description && h('div', { className: 'muted small' }, good.description)),
    h('div', { className: 'actions' },
      h('button', { type: 'button', className: 'secondary', onClick: () => setEditing(true) }, 'Ändern'),
      h('button', { type: 'button', className: 'danger', onClick: remove, disabled: busy }, 'Löschen')),
    h(ErrorBox, { error, onClose: () => setError(null) }));
}
