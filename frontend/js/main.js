// Einstieg: einfacher Router über den URL-Hash (#/, #/rezept/3, #/rezept/3/bearbeiten, #/neu, #/waren, #/log).
import { h, useState, useEffect, link } from './ui.js';
import { RecipeList } from './list.js';
import { RecipeView } from './view.js';
import { RecipeEdit } from './edit.js';
import { GoodsPage } from './goods.js';
import { ChangesPage } from './changes.js';

const ROUTES = [
  [/^\/$/, () => h(RecipeList)],
  [/^\/neu$/, () => h(RecipeEdit, { key: 'new' })],
  [/^\/rezept\/(\d+)$/, (id) => h(RecipeView, { key: id, id: Number(id) })],
  [/^\/rezept\/(\d+)\/bearbeiten$/, (id) => h(RecipeEdit, { key: id, id: Number(id) })],
  [/^\/waren$/, () => h(GoodsPage)],
  [/^\/log$/, () => h(ChangesPage)],
];

const currentPath = () => location.hash.replace(/^#/, '') || '/';

function App() {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    const onChange = () => { setPath(currentPath()); window.scrollTo(0, 0); };
    addEventListener('hashchange', onChange);
    return () => removeEventListener('hashchange', onChange);
  }, []);

  let page = h('p', null, 'Seite nicht gefunden. ', h('a', { href: link('/') }, 'Zur Übersicht'));
  for (const [re, render] of ROUTES) {
    const m = path.match(re);
    if (m) { page = render(...m.slice(1)); break; }
  }
  const nav = (href, label, active) => h('a', { href: link(href), className: active ? 'active' : undefined }, label);

  return h('div', { className: 'app' },
    h('header', { className: 'top' },
      h('a', { className: 'brand', href: link('/') }, 'Rezepte'),
      h('nav', null,
        nav('/', 'Übersicht', path === '/' || path.startsWith('/rezept')),
        nav('/waren', 'Waren', path === '/waren'),
        nav('/log', 'Log', path === '/log'),
        h('a', { href: link('/neu'), className: 'button small' }, '+ Rezept'))),
    h('main', null, page));
}

ReactDOM.createRoot(document.getElementById('root')).render(h(App));
