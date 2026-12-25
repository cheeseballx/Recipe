// Rezept anlegen und bearbeiten: Grunddaten, Zutaten, Schritte, Bilder, Löschen.
import { api } from './api.js';
import { GoodPicker } from './goods.js';
import {
  h, Fragment, useState, useLoad, useAction, ErrorBox, Loading, Field, MoveButtons,
  go, link, amount, parseAmount, parseInteger, minutes, quickMinutes,
} from './ui.js';

const STATUS_SUGGESTIONS = ['Noch nicht gemacht', 'Ausprobiert', 'Oft gekocht', 'Selten', 'Lieblingsrezept'];

export function RecipeEdit({ id }) {
  const recipe = useLoad(() => (id ? api.getRecipe(id) : Promise.resolve(null)), [id]);

  if (recipe.error) return h(ErrorBox, { error: recipe.error });
  // Nur beim ersten Laden warten – beim Neuladen bleibt der Editor stehen (Eingaben gehen nicht verloren)
  if (id && !recipe.data) return h(Loading);
  const r = recipe.data;

  return h('section', { className: 'editor' },
    h('div', { className: 'recipe-head' },
      h('h1', null, r ? 'Rezept bearbeiten' : 'Neues Rezept'),
      r && h('a', { className: 'button secondary', href: link(`/rezept/${r.id}`) }, 'Fertig – ansehen')),
    h(BaseForm, { key: r?.id ?? 'new', recipe: r, onSaved: recipe.reload }),
    r ? h(Fragment, null,
      h(IngredientsEditor, { recipe: r, reload: recipe.reload }),
      h(StepsEditor, { recipe: r, reload: recipe.reload }),
      h(ImagesEditor, { recipe: r, reload: recipe.reload }),
      h(DeleteRecipe, { recipe: r, reload: recipe.reload }))
      : h('p', { className: 'muted' }, 'Zutaten, Schritte und Bilder kannst du nach dem ersten Speichern hinzufügen.'));
}

// ---------- Grunddaten ----------

function BaseForm({ recipe, onSaved }) {
  const init = recipe ?? {};
  const [f, setF] = useState({
    title: init.title ?? '',
    subtitle: init.subtitle ?? '',
    description: init.description ?? '',
    status: init.status ?? '',
    servings: init.servings ?? '',
    prepMinutes: init.prepMinutes ?? '',
    workingMinutes: init.workingMinutes ?? '',
    waitMinutes: init.waitMinutes ?? '',
    tags: (init.tags ?? []).join(', '),
  });
  const [saved, setSaved] = useState(false);
  const { busy, error, setError, run } = useAction();
  const set = (key) => (e) => { setF({ ...f, [key]: e.target.value }); setSaved(false); };

  const submit = async (e) => {
    e.preventDefault();
    const data = {
      title: f.title,
      subtitle: f.subtitle.trim() || null,
      description: f.description.trim() || null,
      status: f.status.trim() || null,
      servings: parseInteger(f.servings),
      prepMinutes: parseInteger(f.prepMinutes),
      workingMinutes: parseInteger(f.workingMinutes),
      waitMinutes: parseInteger(f.waitMinutes),
      tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean),
    };
    const result = await run(() => (recipe ? api.updateRecipe(recipe.id, data) : api.createRecipe(data)));
    if (!result) return;
    if (recipe) { setSaved(true); onSaved(); } else go(`/rezept/${result.id}/bearbeiten`);
  };

  // Live-Rechnung wie in der API: Gesamt = Arbeitszeit + Wartezeit, schnell = Gesamt − Vorbereitung
  const n = (key) => { const v = parseInteger(f[key]); return Number.isInteger(v) && v >= 0 ? v : null; };
  const total = n('workingMinutes') == null && n('waitMinutes') == null ? null : (n('workingMinutes') ?? 0) + (n('waitMinutes') ?? 0);
  const quick = quickMinutes(total, n('prepMinutes'));
  const prepTooBig = n('prepMinutes') != null && n('workingMinutes') != null && n('prepMinutes') > n('workingMinutes');

  const num = (key, label, hint) => h(Field, { label, hint },
    h('input', { type: 'number', min: key === 'servings' ? 1 : 0, inputMode: 'numeric', value: f[key], onChange: set(key) }));

  return h('form', { className: 'panel', onSubmit: submit },
    h(Field, { label: 'Titel *' }, h('input', { type: 'text', value: f.title, onChange: set('title'), required: true, maxLength: 200, autoFocus: !recipe })),
    h(Field, { label: 'Untertitel' }, h('input', { type: 'text', value: f.subtitle, onChange: set('subtitle'), maxLength: 300 })),
    h(Field, { label: 'Beschreibung' }, h('textarea', { value: f.description, onChange: set('description'), rows: 3 })),
    h('div', { className: 'grid2' },
      h(Field, { label: 'Status', hint: 'Freier Text' },
        h('input', { type: 'text', value: f.status, onChange: set('status'), list: 'status-list', maxLength: 100 }),
        h('datalist', { id: 'status-list' }, STATUS_SUGGESTIONS.map((s) => h('option', { key: s, value: s })))),
      h(Field, { label: 'Tags', hint: 'Mit Komma trennen' }, h('input', { type: 'text', value: f.tags, onChange: set('tags'), placeholder: 'Frühstück, Süß' }))),
    h('div', { className: 'grid4' },
      num('servings', 'Portionen'),
      num('workingMinutes', 'Arbeitszeit (Min.)', 'Aktiv kochen, schneiden, rühren … inkl. Vorbereitung'),
      num('prepMinutes', 'davon Vorbereitung (Min.)', 'Teil der Arbeitszeit, der sich vorab erledigen lässt – wird bei der schnellen Zeit abgezogen'),
      num('waitMinutes', 'Wartezeit (Min.)', 'Ruhen, Gehen lassen, Backen …')),
    h('p', { className: 'muted small times-sum' },
      'Gesamtzeit (Arbeitszeit + Wartezeit): ', h('strong', null, minutes(total) ?? '–'),
      ' · Schnelle Zeit (Gesamt − Vorbereitung): ', h('strong', null, minutes(quick) ?? '–')),
    prepTooBig && h('p', { className: 'error' }, 'Die Vorbereitung ist ein Teil der Arbeitszeit und sollte nicht länger sein als diese.'),
    h(ErrorBox, { error, onClose: () => setError(null) }),
    h('div', { className: 'actions' },
      h('button', { type: 'submit', disabled: busy }, recipe ? 'Speichern' : 'Anlegen'),
      saved && h('span', { className: 'ok' }, 'Gespeichert ✓')));
}

// ---------- Zutaten ----------

function IngredientsEditor({ recipe, reload }) {
  const [editing, setEditing] = useState(null); // Zutaten-ID oder 'new'
  const { busy, error, setError, run } = useAction();
  const rid = recipe.id;

  const act = async (fn) => {
    if ((await run(fn)) !== undefined) { setEditing(null); reload(); }
  };

  return h('section', { className: 'panel' },
    h('h2', null, 'Zutaten'),
    recipe.ingredients.length === 0 && h('p', { className: 'muted' }, 'Noch keine Zutaten.'),
    h('ul', { className: 'rows' }, recipe.ingredients.map((ing, i) => (editing === ing.id
      ? h('li', { key: ing.id, className: 'row editing' },
        h(IngredientForm, { initial: ing, submitLabel: 'Speichern', onCancel: () => setEditing(null), onSubmit: (data) => act(() => api.updateIngredient(rid, ing.id, data)) }))
      : h('li', { key: ing.id, className: 'row' },
        h('span', { className: 'qty' }, [amount(ing.amount), ing.unit].filter(Boolean).join(' ')),
        h('div', { className: 'grow' },
          h('strong', null, ing.good.name),
          ing.note && h('span', { className: 'muted' }, `, ${ing.note}`),
          ing.commonReplacements.length > 0 && h('div', { className: 'replacements small' }, 'oder: ', ing.commonReplacements.map((g) => g.name).join(', '))),
        h('div', { className: 'actions' },
          h(MoveButtons, { index: i, count: recipe.ingredients.length, disabled: busy, onMove: (position) => act(() => api.updateIngredient(rid, ing.id, { position })) }),
          h('button', { type: 'button', className: 'secondary', onClick: () => setEditing(ing.id) }, 'Ändern'),
          h('button', { type: 'button', className: 'danger', disabled: busy, onClick: () => act(() => api.deleteIngredient(rid, ing.id)) }, 'Löschen')))))),
    h(ErrorBox, { error, onClose: () => setError(null) }),
    editing === 'new'
      ? h('div', { className: 'row editing' },
        h(IngredientForm, { submitLabel: 'Hinzufügen', onCancel: () => setEditing(null), onSubmit: (data) => act(() => api.addIngredient(rid, data)) }))
      : h('button', { type: 'button', onClick: () => setEditing('new') }, '+ Zutat'));
}

function IngredientForm({ initial, submitLabel, onSubmit, onCancel }) {
  const [good, setGood] = useState(initial?.good ?? null);
  const [amt, setAmt] = useState(amount(initial?.amount));
  const [unit, setUnit] = useState(initial?.unit ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [reps, setReps] = useState(initial?.commonReplacements ?? []);
  const [problem, setProblem] = useState(null);

  const submit = (e) => {
    e.preventDefault();
    const a = parseAmount(amt);
    if (!good) return setProblem('Bitte eine Ware auswählen oder anlegen.');
    if (Number.isNaN(a) || a < 0) return setProblem('Menge muss eine Zahl sein, z. B. 200 oder 0,5.');
    setProblem(null);
    return onSubmit({
      goodId: good.id,
      amount: a,
      unit: unit.trim() || null,
      note: note.trim() || null,
      commonReplacementIds: reps.map((g) => g.id),
    });
  };

  return h('form', { className: 'stack', onSubmit: submit },
    h('div', { className: 'grid-ing' },
      h(Field, { label: 'Ware *' }, h(GoodPicker, { value: good, onChange: setGood, autoFocus: !initial, label: 'Ware' })),
      h(Field, { label: 'Menge' }, h('input', { type: 'text', inputMode: 'decimal', value: amt, onChange: (e) => setAmt(e.target.value), placeholder: '200' })),
      h(Field, { label: 'Einheit' }, h('input', { type: 'text', value: unit, onChange: (e) => setUnit(e.target.value), placeholder: 'g', maxLength: 50 })),
      h(Field, { label: 'Hinweis' }, h('input', { type: 'text', value: note, onChange: (e) => setNote(e.target.value), placeholder: 'z. B. Type 405', maxLength: 500 }))),
    h(Field, { label: `Ersatz, den man eher im Haus hat (${reps.length}/4)`, hint: 'Der erste ist die beste Wahl.' },
      h('div', { className: 'chips' }, reps.map((g, i) => h('span', { key: g.id, className: 'chip removable' },
        `${i + 1}. ${g.name}`,
        h('button', { type: 'button', className: 'link', 'aria-label': `${g.name} entfernen`, onClick: () => setReps(reps.filter((x) => x.id !== g.id)) }, '×')))),
      reps.length < 4 && h(GoodPicker, {
        key: reps.length, value: null, placeholder: 'Ersatz-Ware hinzufügen …', label: 'Ersatz-Ware hinzufügen',
        exclude: [good?.id, ...reps.map((g) => g.id)].filter(Boolean),
        onChange: (g) => g && g.id !== good?.id && !reps.some((x) => x.id === g.id) && setReps([...reps, g]),
      })),
    problem && h('div', { className: 'error' }, problem),
    h('div', { className: 'actions' },
      h('button', { type: 'submit' }, submitLabel),
      h('button', { type: 'button', className: 'secondary', onClick: onCancel }, 'Abbrechen')));
}

// ---------- Schritte ----------

function StepsEditor({ recipe, reload }) {
  const [editing, setEditing] = useState(null); // Schritt-ID, 'new-prep' oder 'new-work'
  const { busy, error, setError, run } = useAction();
  const rid = recipe.id;
  const act = async (fn) => {
    if ((await run(fn)) !== undefined) { setEditing(null); reload(); }
  };
  const prep = recipe.steps.filter((s) => s.preparation);
  const work = recipe.steps.filter((s) => !s.preparation);

  // Eine Gruppe: Vorbereitungen (negative Positionen) oder Arbeitsschritte (positive)
  const group = (steps, preparation) => {
    const sign = preparation ? -1 : 1;
    const newKey = preparation ? 'new-prep' : 'new-work';
    return h(Fragment, null,
      h('ol', { className: 'rows steps-edit' }, steps.map((s, i) => (editing === s.id
        ? h('li', { key: s.id, className: 'row editing' },
          h(StepForm, { initial: s, submitLabel: 'Speichern', onCancel: () => setEditing(null), onSubmit: (data) => act(() => api.updateStep(rid, s.id, data)) }))
        : h('li', { key: s.id, className: 'row' },
          h('span', { className: preparation ? 'num prep' : 'num' }, preparation ? `V${-s.position}` : s.position),
          h('div', { className: 'grow' }, s.title && h('strong', null, s.title), h('p', null, s.text)),
          h('div', { className: 'actions' },
            h(MoveButtons, { index: i, count: steps.length, disabled: busy, onMove: (position) => act(() => api.updateStep(rid, s.id, { position: sign * position })) }),
            h('button', {
              type: 'button', className: 'secondary', disabled: busy,
              title: preparation ? 'Wird ein normaler Arbeitsschritt (ans Ende)' : 'Wird eine optionale Vorbereitung (ans Ende)',
              onClick: () => act(() => api.updateStep(rid, s.id, { preparation: !preparation })),
            }, preparation ? '→ Arbeitsschritt' : '→ Vorbereitung'),
            h('button', { type: 'button', className: 'secondary', onClick: () => setEditing(s.id) }, 'Ändern'),
            h('button', { type: 'button', className: 'danger', disabled: busy, onClick: () => act(() => api.deleteStep(rid, s.id)) }, 'Löschen')))))),
      editing === newKey
        ? h('div', { className: 'row editing' },
          h(StepForm, { submitLabel: 'Hinzufügen', onCancel: () => setEditing(null), onSubmit: (data) => act(() => api.addStep(rid, { ...data, preparation })) }))
        : h('button', { type: 'button', className: preparation ? 'secondary' : undefined, onClick: () => setEditing(newKey) }, preparation ? '+ Vorbereitung' : '+ Schritt'));
  };

  return h('section', { className: 'panel' },
    h('h2', null, 'Vorbereitung (optional)'),
    h('p', { className: 'muted small' }, 'Was man vorab erledigen kann, z. B. am Vortag. Wird vor den Arbeitsschritten angezeigt (V1, V2 …).'),
    prep.length === 0 && h('p', { className: 'muted' }, 'Keine Vorbereitungen.'),
    group(prep, true),
    h('h2', null, 'Zubereitung'),
    work.length === 0 && h('p', { className: 'muted' }, 'Noch keine Schritte.'),
    group(work, false),
    h(ErrorBox, { error, onClose: () => setError(null) }));
}

function StepForm({ initial, submitLabel, onSubmit, onCancel }) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [text, setText] = useState(initial?.text ?? '');
  const submit = (e) => {
    e.preventDefault();
    onSubmit({ title: title.trim() || null, text });
  };
  return h('form', { className: 'stack', onSubmit: submit },
    h(Field, { label: 'Überschrift (optional)' }, h('input', { type: 'text', value: title, onChange: (e) => setTitle(e.target.value), placeholder: 'z. B. Teig', maxLength: 200 })),
    h(Field, { label: 'Anleitung *' }, h('textarea', { value: text, onChange: (e) => setText(e.target.value), rows: 3, required: true, autoFocus: true })),
    h('div', { className: 'actions' },
      h('button', { type: 'submit' }, submitLabel),
      h('button', { type: 'button', className: 'secondary', onClick: onCancel }, 'Abbrechen')));
}

// ---------- Bilder ----------

function ImagesEditor({ recipe, reload }) {
  const { busy, error, setError, run } = useAction();
  const rid = recipe.id;
  const act = async (fn) => {
    if ((await run(fn)) !== undefined) reload();
  };
  const onFiles = (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) act(() => api.uploadImages(rid, files));
  };

  return h('section', { className: 'panel' },
    h('h2', null, 'Bilder'),
    recipe.images.length === 0 && h('p', { className: 'muted' }, 'Noch keine Bilder. Ohne gewähltes Titelbild wird das erste Bild genommen.'),
    h('div', { className: 'image-grid' }, recipe.images.map((img, i) => {
      const isCover = recipe.coverImageId === img.id;
      return h('figure', { key: img.id, className: isCover ? 'image-card cover' : 'image-card' },
        h('img', { src: img.url, alt: img.caption ?? '' }),
        h(CaptionInput, { image: img, onSave: (caption) => act(() => api.updateImage(rid, img.id, { caption })) }),
        h('div', { className: 'actions' },
          h(MoveButtons, { index: i, count: recipe.images.length, disabled: busy, onMove: (position) => act(() => api.updateImage(rid, img.id, { position })) }),
          isCover
            ? h('button', { type: 'button', className: 'secondary', disabled: busy, onClick: () => act(() => api.updateRecipe(rid, { coverImageId: null })) }, '★ Titelbild')
            : h('button', { type: 'button', className: 'secondary', disabled: busy, onClick: () => act(() => api.updateRecipe(rid, { coverImageId: img.id })) }, '☆ Als Titelbild'),
          h('button', {
            type: 'button', className: 'danger', disabled: busy || isCover,
            title: isCover ? 'Erst ein anderes Titelbild wählen' : undefined,
            onClick: () => confirm('Bild löschen?') && act(() => api.deleteImage(rid, img.id)),
          }, 'Löschen')));
    })),
    h(ErrorBox, { error, onClose: () => setError(null) }),
    h('label', { className: busy ? 'button disabled' : 'button' },
      busy ? 'Lade hoch …' : '+ Bilder hochladen',
      h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif,image/avif', multiple: true, onChange: onFiles, disabled: busy, hidden: true })));
}

function CaptionInput({ image, onSave }) {
  const [value, setValue] = useState(image.caption ?? '');
  const save = () => {
    const next = value.trim() || null;
    if (next !== (image.caption ?? null)) onSave(next);
  };
  return h('input', {
    type: 'text', value, placeholder: 'Bildunterschrift', 'aria-label': 'Bildunterschrift', maxLength: 500,
    onChange: (e) => setValue(e.target.value), onBlur: save,
    onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
  });
}

// ---------- Löschen ----------

function DeleteRecipe({ recipe, reload }) {
  const { busy, error, setError, run } = useAction();
  const rid = recipe.id;
  const remaining = [
    [recipe.ingredients.length, 'Zutaten'], [recipe.steps.length, 'Schritte'],
    [recipe.tags.length, 'Tags'], [recipe.images.length, 'Bilder'],
  ].filter(([n]) => n > 0);

  const removeOnly = async () => {
    if (!confirm(`Rezept „${recipe.title}“ löschen?`)) return;
    if ((await run(() => api.deleteRecipe(rid))) !== undefined) go('/');
  };

  // Bewusst ausdrücklich: Die API löscht nichts automatisch mit, das macht hier der Nutzer selbst.
  const removeAll = async () => {
    const list = remaining.map(([n, label]) => `${n} ${label}`).join(', ');
    if (!confirm(`Wirklich alles entfernen (${list}) und das Rezept „${recipe.title}“ löschen?\nDie Waren bleiben erhalten.`)) return;
    const ok = await run(async () => {
      for (const i of recipe.ingredients) await api.deleteIngredient(rid, i.id);
      for (const s of recipe.steps) await api.deleteStep(rid, s.id);
      await api.updateRecipe(rid, { tags: [], coverImageId: null });
      for (const img of recipe.images) await api.deleteImage(rid, img.id);
      await api.deleteRecipe(rid);
      return true;
    });
    if (ok) go('/');
    else reload();
  };

  return h('section', { className: 'panel danger-zone' },
    h('h2', null, 'Rezept löschen'),
    remaining.length > 0
      ? h(Fragment, null,
        h('p', null, 'Ein Rezept lässt sich erst löschen, wenn nichts mehr daran hängt. Noch vorhanden: ',
          remaining.map(([n, label]) => `${n} ${label}`).join(', '), '.'),
        h('button', { type: 'button', className: 'danger', disabled: busy, onClick: removeAll }, 'Alles entfernen und Rezept löschen'))
      : h('button', { type: 'button', className: 'danger', disabled: busy, onClick: removeOnly }, 'Rezept löschen'),
    h(ErrorBox, { error, onClose: () => setError(null) }));
}
