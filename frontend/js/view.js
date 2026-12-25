// Ein Rezept ansehen.
import { api } from './api.js';
import { h, useState, useLoad, ErrorBox, Loading, link, minutes, amount, quickMinutes } from './ui.js';

export function RecipeView({ id }) {
  const { data: r, loading, error } = useLoad(() => api.getRecipe(id), [id]);
  const [shown, setShown] = useState(null); // gerade groß angezeigtes Bild

  if (loading) return h(Loading);
  if (error) return h(ErrorBox, { error });

  const prep = r.steps.filter((s) => s.preparation);
  const work = r.steps.filter((s) => !s.preparation);
  const main = r.images.find((i) => i.id === shown) ?? (r.coverImage && r.images.find((i) => i.id === r.coverImage.id)) ?? r.images[0];
  const times = [
    ['Arbeitszeit', r.workingMinutes], ['davon Vorbereitung', r.prepMinutes], ['Wartezeit', r.waitMinutes],
    ['Gesamt', r.totalMinutes], ['Schnell (vorbereitet)', quickMinutes(r.totalMinutes, r.prepMinutes)],
  ].filter(([, m]) => m != null);

  return h('article', { className: 'recipe' },
    h('div', { className: 'recipe-head' },
      h('div', null,
        h('h1', null, r.title),
        r.subtitle && h('p', { className: 'lead' }, r.subtitle)),
      h('a', { className: 'button', href: link(`/rezept/${r.id}/bearbeiten`) }, 'Bearbeiten')),

    h('div', { className: 'chips' },
      r.status && h('span', { className: 'chip status' }, r.status),
      r.tags.map((t) => h('span', { key: t, className: 'chip' }, t))),

    main && h('figure', { className: 'hero' },
      h('img', { src: main.url, alt: main.caption ?? r.title }),
      main.caption && h('figcaption', null, main.caption)),
    r.images.length > 1 && h('div', { className: 'thumbs' }, r.images.map((img) =>
      h('button', { key: img.id, type: 'button', className: img.id === main.id ? 'thumb active' : 'thumb', onClick: () => setShown(img.id), 'aria-label': img.caption ?? `Bild ${img.position}` },
        h('img', { src: img.url, alt: '' })))),

    (times.length > 0 || r.servings) && h('dl', { className: 'facts' },
      r.servings && h('div', null, h('dt', null, 'Portionen'), h('dd', null, r.servings)),
      times.map(([label, m]) => h('div', { key: label }, h('dt', null, label), h('dd', null, minutes(m))))),

    r.description && h('p', { className: 'description' }, r.description),

    h('div', { className: 'columns' },
      h('section', null,
        h('h2', null, 'Zutaten'),
        r.ingredients.length === 0 ? h('p', { className: 'muted' }, 'Keine Zutaten eingetragen.')
          : h('ul', { className: 'ingredients' }, r.ingredients.map((i) => h('li', { key: i.id },
            h('span', { className: 'qty' }, [amount(i.amount), i.unit].filter(Boolean).join(' ')),
            h('span', null,
              h('strong', null, i.good.name),
              i.note && h('span', { className: 'muted' }, `, ${i.note}`),
              i.commonReplacements.length > 0 && h('span', { className: 'replacements' },
                'oder: ', i.commonReplacements.map((g) => g.name).join(', '))))))),
      h('section', null,
        prep.length > 0 && h('div', { className: 'prep-box' },
          h('h2', null, 'Vorbereitung ', h('span', { className: 'muted small' }, '(optional, z. B. am Vortag)')),
          h('ol', { className: 'steps prep' }, prep.map((s) => h('li', { key: s.id, 'data-n': `V${-s.position}` },
            s.title && h('strong', null, s.title),
            h('p', null, s.text))))),
        h('h2', null, 'Zubereitung'),
        work.length === 0 ? h('p', { className: 'muted' }, 'Keine Schritte eingetragen.')
          : h('ol', { className: 'steps' }, work.map((s) => h('li', { key: s.id },
            s.title && h('strong', null, s.title),
            h('p', null, s.text)))))));
}
