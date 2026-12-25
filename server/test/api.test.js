import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/db.js';
import { ImageStore } from '../src/images.js';
import { createApp } from '../src/app.js';

// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let server, base, tmp, db;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-test-'));
  const images = new ImageStore(path.join(tmp, 'uploads'));
  await images.init();
  const app = createApp({ db: (db = openDatabase(":memory:")), images, maxImageBytes: 1024 * 1024, corsOrigins: ['http://localhost:5173'] });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const api = async (method, url, body) => {
  const init = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(base + url, init);
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
};

const upload = (id, buffers, caption) => {
  const form = new FormData();
  for (const [i, b] of buffers.entries()) form.append('image', new Blob([b], { type: 'image/png' }), `bild${i}.png`);
  if (caption) form.append('caption', caption);
  return api('POST', `/api/recipes/${id}/images`, form);
};

const pizza = {
  title: 'Pizzateig',
  subtitle: 'Neapolitanisch',
  description: 'Ein einfacher Teig.',
  servings: 4,
  prepMinutes: 10,
  workingMinutes: 20,
  waitMinutes: 120,
  status: 'Oft gekocht',
  tags: ['Italienisch', 'Teig', 'italienisch'],
};

/** Ware anlegen (oder vorhandene mit dem Namen holen) und ID zurückgeben */
const good = async (name) => {
  const r = await api('POST', '/api/goods', { name });
  if (r.status === 201) return r.body.id;
  return (await api('GET', `/api/goods?q=${encodeURIComponent(name)}`)).body.items.find((g) => g.name === name).id;
};

test('Rezept anlegen, lesen, auflisten', async () => {
  const created = await api('POST', '/api/recipes', { ...pizza, ingredients: ['wird ignoriert'] });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('location'), `/api/recipes/${created.body.id}`);
  assert.equal(created.body.totalMinutes, 140, 'Arbeitszeit + Wartezeit, ohne Vorbereitung');
  assert.equal(created.body.workingMinutes, 20);
  assert.equal(created.body.status, 'Oft gekocht');
  assert.deepEqual(created.body.tags, ['Italienisch', 'Teig']);
  assert.deepEqual(created.body.ingredients, []);
  assert.deepEqual(created.body.steps, []);
  assert.equal(created.body.coverImage, null);
  await api('POST', `/api/recipes/${created.body.id}/ingredients`, { goodId: await good('Mehl'), amount: 500, unit: 'g' });

  const got = await api('GET', `/api/recipes/${created.body.id}`);
  assert.equal(got.body.ingredients[0].good.name, 'Mehl');

  const apfel = (await api('POST', '/api/recipes', { title: 'Apfelkuchen', tags: ['Kuchen'] })).body;
  await api('POST', `/api/recipes/${apfel.id}/ingredients`, { goodId: await good('Äpfel') });
  const list = await api('GET', '/api/recipes?sort=title');
  assert.equal(list.body.total, 2);
  assert.deepEqual(list.body.items.map((r) => r.title), ['Apfelkuchen', 'Pizzateig']);
  assert.equal(list.body.items[0].ingredients, undefined, 'Liste enthält nur Zusammenfassungen');
  assert.equal(list.body.items[1].status, 'Oft gekocht');

  assert.equal((await api('GET', '/api/recipes?q=mehl')).body.total, 1, 'Suche findet Waren-Namen');
  assert.equal((await api('GET', '/api/recipes?q=äpfel')).body.items[0].title, 'Apfelkuchen');
  assert.equal((await api('GET', '/api/recipes?q=%25')).body.total, 0, '% wird escaped');
  assert.equal((await api('GET', '/api/recipes?tag=kuchen')).body.total, 1);
  assert.equal((await api('GET', '/api/recipes?limit=1&offset=1&sort=title')).body.items[0].title, 'Pizzateig');

  await api('POST', '/api/recipes', { title: 'Baklava', tags: ['Süß'] });
  await api('POST', '/api/recipes', { title: 'Halva', tags: ['SÜSS', 'süß'] });
  assert.equal((await api('GET', '/api/recipes?tag=SÜß')).body.total, 2);
  for (const q of ['baklava', 'halva']) {
    const id = (await api('GET', `/api/recipes?q=${q}`)).body.items[0].id;
    await api('PATCH', `/api/recipes/${id}`, { tags: [] });
    assert.equal((await api('DELETE', `/api/recipes/${id}`)).status, 204);
  }

  const tags = await api('GET', '/api/tags');
  assert.deepEqual(tags.body.map((t) => t.name).sort(), ['Italienisch', 'Kuchen', 'Teig']);
});

test('Validierung', async () => {
  const r = await api('POST', '/api/recipes', { title: '  ', servings: 0, status: 5, foo: 1 });
  assert.equal(r.status, 400);
  assert.equal(r.body.error.code, 'validation_error');
  const fields = r.body.error.details.map((d) => d.field).sort();
  assert.deepEqual(fields, ['foo', 'servings', 'status', 'title']);

  assert.equal((await api('POST', '/api/recipes', '{kaputt')).body.error.code, 'invalid_json');
  assert.equal((await api('GET', '/api/recipes/abc')).status, 400);
  assert.equal((await api('GET', '/api/recipes/99999')).status, 404);
  assert.equal((await api('GET', '/api/recipes?sort=quatsch')).status, 400);
  assert.equal((await api('GET', '/api/gibtsnicht')).status, 404);
});

test('PATCH ändert nur übergebene Felder', async () => {
  const { body: r } = await api('POST', '/api/recipes', pizza);
  const patched = await api('PATCH', `/api/recipes/${r.id}`, { title: 'Pizza', status: null });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.title, 'Pizza');
  assert.equal(patched.body.status, null);
  assert.equal(patched.body.description, pizza.description);
  assert.deepEqual(patched.body.tags, ['Italienisch', 'Teig']);

  // Gelesenes Rezept kann unverändert zurückgeschickt werden
  assert.equal((await api('PATCH', `/api/recipes/${r.id}`, patched.body)).status, 200);
  assert.equal((await api('PATCH', `/api/recipes/${r.id}`, { title: null })).status, 400);
  assert.equal((await api('PATCH', '/api/recipes/99999', { title: 'x' })).status, 404);
  assert.equal((await api('PUT', `/api/recipes/${r.id}`, { title: 'x' })).status, 404, 'PUT gibt es nicht mehr');
});

test('Zutaten: anlegen, einfügen, ändern, löschen', async () => {
  const { body: r } = await api('POST', '/api/recipes', { title: 'Pfannkuchen' });
  const [mehl, milch, sahne, wasser, ei, salz] = await Promise.all(['Mehl', 'Milch', 'Sahne', 'Wasser', 'Ei', 'Salz'].map(good));
  const url = `/api/recipes/${r.id}/ingredients`;

  const a = await api('POST', url, { goodId: mehl, amount: '200,5', unit: 'g', note: 'Type 405' });
  assert.equal(a.status, 201);
  assert.equal(a.headers.get('location'), `${url}/${a.body.id}`);
  assert.deepEqual(a.body, { id: a.body.id, position: 1, good: { id: mehl, name: 'Mehl' }, amount: 200.5, unit: 'g', note: 'Type 405', commonReplacements: [] });

  const b = (await api('POST', url, { goodId: milch, amount: 300, unit: 'ml', commonReplacementIds: [sahne, wasser] })).body;
  assert.deepEqual(b.commonReplacements.map((g) => g.name), ['Sahne', 'Wasser']);
  // An Stelle 1 einfügen: die anderen rutschen nach hinten
  const c = (await api('POST', url, { goodId: ei, position: 1 })).body;
  assert.equal(c.position, 1);
  let recipe = (await api('GET', `/api/recipes/${r.id}`)).body;
  assert.deepEqual(recipe.ingredients.map((i) => [i.good.name, i.position]), [['Ei', 1], ['Mehl', 2], ['Milch', 3]]);

  // Ändern: Ersatz-Liste wird ganz ersetzt, Position verschoben, null leert
  const p = await api('PATCH', `${url}/${b.id}`, { commonReplacementIds: [wasser], note: 'kalt', position: 1 });
  assert.equal(p.status, 200);
  assert.deepEqual(p.body.commonReplacements, [{ id: wasser, name: 'Wasser' }]);
  assert.equal(p.body.position, 1);
  assert.equal(p.body.amount, 300, 'nicht übergebene Felder bleiben');
  assert.equal((await api('PATCH', `${url}/${a.body.id}`, { note: null })).body.note, null);
  recipe = (await api('GET', `/api/recipes/${r.id}`)).body;
  assert.deepEqual(recipe.ingredients.map((i) => i.good.name), ['Milch', 'Ei', 'Mehl']);

  // Fehler
  const bad = async (body, field, id) => {
    const res = id ? await api('PATCH', `${url}/${id}`, body) : await api('POST', url, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok(res.body.error.details.some((d) => d.field === field), `${field} in ${JSON.stringify(res.body.error.details)}`);
  };
  await bad({}, 'goodId');
  await bad({ goodId: 99999 }, 'goodId');
  await bad({ goodId: mehl, commonReplacementIds: [mehl] }, 'commonReplacementIds[0]');
  await bad({ goodId: mehl, commonReplacementIds: [milch, milch] }, 'commonReplacementIds[1]');
  await bad({ goodId: mehl, commonReplacementIds: [milch, sahne, wasser, ei, salz] }, 'commonReplacementIds');
  await bad({ goodId: mehl, commonReplacementIds: [99999] }, 'commonReplacementIds[0]');
  await bad({ goodId: mehl, name: 'Mehl' }, 'name');
  await bad({ goodId: wasser }, 'commonReplacementIds[0]', b.id); // neue Ware = vorhandener Ersatz
  await bad({ goodId: null }, 'goodId', b.id);
  assert.equal((await api('PATCH', `${url}/99999`, { note: 'x' })).status, 404);
  const other = (await api('POST', '/api/recipes', { title: 'Anderes' })).body;
  assert.equal((await api('PATCH', `/api/recipes/${other.id}/ingredients/${b.id}`, { note: 'x' })).status, 404, 'fremde Zutat');
  assert.equal((await api('POST', '/api/recipes/99999/ingredients', { goodId: mehl })).status, 404);

  // Löschen: Rest wird neu nummeriert, Waren bleiben
  assert.equal((await api('DELETE', `${url}/${b.id}`)).status, 204);
  assert.equal((await api('DELETE', `${url}/${b.id}`)).status, 404);
  recipe = (await api('GET', `/api/recipes/${r.id}`)).body;
  assert.deepEqual(recipe.ingredients.map((i) => [i.good.name, i.position]), [['Ei', 1], ['Mehl', 2]]);
  assert.equal((await api('GET', '/api/goods?q=milch')).body.total, 1);
});

test('Schritte: anlegen, einfügen, ändern, löschen', async () => {
  const { body: r } = await api('POST', '/api/recipes', { title: 'Brot' });
  const url = `/api/recipes/${r.id}/steps`;
  const s1 = await api('POST', url, { title: 'Teig', text: 'Kneten.' });
  assert.equal(s1.status, 201);
  assert.deepEqual(s1.body, { id: s1.body.id, position: 1, preparation: false, title: 'Teig', text: 'Kneten.' });
  const s2 = (await api('POST', url, { text: 'Backen.' })).body;
  const s0 = (await api('POST', url, { text: 'Ofen vorheizen.', position: 1 })).body;
  assert.deepEqual((await api('GET', `/api/recipes/${r.id}`)).body.steps.map((s) => s.text), ['Ofen vorheizen.', 'Kneten.', 'Backen.']);

  const p = await api('PATCH', `${url}/${s2.id}`, { text: 'Bei 220 °C backen.', position: 2 });
  assert.equal(p.body.position, 2);
  assert.equal((await api('PATCH', `${url}/${s1.body.id}`, { title: null })).body.title, null);
  assert.equal((await api('PATCH', `${url}/${s1.body.id}`, { text: ' ' })).status, 400);
  assert.equal((await api('POST', url, { title: 'ohne Text' })).status, 400);
  assert.equal((await api('PATCH', `${url}/99999`, { text: 'x' })).status, 404);

  assert.equal((await api('DELETE', `${url}/${s0.id}`)).status, 204);
  assert.deepEqual((await api('GET', `/api/recipes/${r.id}`)).body.steps.map((s) => [s.text, s.position]),
    [['Bei 220 °C backen.', 1], ['Kneten.', 2]]);
});

test('Schritte: optionale Vorbereitungen mit negativen Positionen', async () => {
  const { body: r } = await api('POST', '/api/recipes', { title: 'Gulasch' });
  const url = `/api/recipes/${r.id}/steps`;
  const steps = async () => (await api('GET', `/api/recipes/${r.id}`)).body.steps.map((s) => [s.position, s.text]);

  await api('POST', url, { text: 'Anbraten.' });
  await api('POST', url, { text: 'Schmoren.' });
  const p1 = await api('POST', url, { text: 'Zwiebeln würfeln.', preparation: true });
  assert.equal(p1.status, 201);
  assert.equal(p1.body.position, -1);
  assert.equal(p1.body.preparation, true);
  await api('POST', url, { text: 'Fleisch würfeln.', preparation: true });
  await api('POST', url, { text: 'Am Vortag marinieren.', position: -1 });
  assert.deepEqual(await steps(), [
    [-1, 'Am Vortag marinieren.'], [-2, 'Zwiebeln würfeln.'], [-3, 'Fleisch würfeln.'],
    [1, 'Anbraten.'], [2, 'Schmoren.'],
  ], 'erst Vorbereitungen, dann Arbeitsschritte');

  // Zwischen den Gruppen verschieben
  const moved = await api('PATCH', `${url}/${p1.body.id}`, { position: 1 });
  assert.equal(moved.body.position, 1);
  assert.equal(moved.body.preparation, false);
  const anbraten = (await api('GET', `/api/recipes/${r.id}`)).body.steps.find((s) => s.text === 'Anbraten.');
  assert.equal((await api('PATCH', `${url}/${anbraten.id}`, { preparation: true })).body.position, -3, 'ans Ende der Vorbereitungen');
  assert.deepEqual(await steps(), [
    [-1, 'Am Vortag marinieren.'], [-2, 'Fleisch würfeln.'], [-3, 'Anbraten.'],
    [1, 'Zwiebeln würfeln.'], [2, 'Schmoren.'],
  ]);

  // Löschen nummeriert beide Gruppen lückenlos
  const first = (await api('GET', `/api/recipes/${r.id}`)).body.steps[0];
  await api('DELETE', `${url}/${first.id}`);
  assert.deepEqual((await steps()).map(([p]) => p), [-1, -2, 1, 2]);

  // Fehler
  assert.equal((await api('POST', url, { text: 'x', position: 0 })).status, 400);
  assert.equal((await api('POST', url, { text: 'x', position: -2, preparation: false })).status, 400);
  assert.equal((await api('POST', url, { text: 'x', preparation: 'ja' })).status, 400);
});

test('Waren: anlegen, suchen, ändern, löschen nur ohne Verweise', async () => {
  const created = await api('POST', '/api/goods', { name: ' Crème fraîche ', description: 'Mind. 30 % Fett' });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body, { id: created.body.id, name: 'Crème fraîche', description: 'Mind. 30 % Fett' });
  const dup = await api('POST', '/api/goods', { name: 'Crème fraîche' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.details[0].field, 'name');
  assert.equal((await api('POST', '/api/goods', { description: 'ohne Namen' })).status, 400);

  const joghurt = await good('Joghurt');
  const list = await api('GET', '/api/goods?q=CRÈME');
  assert.deepEqual(list.body.items.map((g) => g.name), ['Crème fraîche']);
  assert.equal((await api('GET', '/api/goods?limit=0')).status, 400);
  const all = (await api('GET', '/api/goods?limit=500')).body;
  const names = all.items.map((g) => g.name);
  assert.deepEqual(names, [...names].sort((x, y) => x.localeCompare(y, 'de', { sensitivity: 'base' })), 'alphabetisch');

  const patched = await api('PATCH', `/api/goods/${created.body.id}`, { description: null });
  assert.equal(patched.body.description, null);
  assert.equal((await api('PATCH', `/api/goods/${created.body.id}`, { name: 'Joghurt' })).status, 409);
  assert.equal((await api('PATCH', `/api/goods/${created.body.id}`, { name: 'Crème fraîche' })).status, 200, 'eigener Name ist ok');
  assert.equal((await api('PATCH', '/api/goods/99999', { name: 'x' })).status, 404);

  // In Gebrauch: als Ware und als Ersatz
  const { body: r } = await api('POST', '/api/recipes', { title: 'Dip' });
  const ing = (await api('POST', `/api/recipes/${r.id}/ingredients`, { goodId: joghurt, commonReplacementIds: [created.body.id] })).body;
  const blocked = await api('DELETE', `/api/goods/${created.body.id}`);
  assert.equal(blocked.status, 409);
  assert.deepEqual(blocked.body.error.details.map((d) => d.field), ['commonReplacements']);
  assert.deepEqual((await api('DELETE', `/api/goods/${joghurt}`)).body.error.details.map((d) => d.field), ['ingredients']);

  // Umbenennen wirkt in der Zutat
  await api('PATCH', `/api/goods/${created.body.id}`, { name: 'Schmand' });
  assert.equal((await api('GET', `/api/recipes/${r.id}`)).body.ingredients[0].commonReplacements[0].name, 'Schmand');

  await api('PATCH', `/api/recipes/${r.id}/ingredients/${ing.id}`, { commonReplacementIds: [] });
  assert.equal((await api('DELETE', `/api/goods/${created.body.id}`)).status, 204);
  assert.equal((await api('DELETE', `/api/goods/${created.body.id}`)).status, 404);
});

test('Bilder hochladen, ändern, sortieren, löschen', async () => {
  const { body: r } = await api('POST', '/api/recipes', { title: 'Mit Bildern' });

  const one = await upload(r.id, [PNG], 'Fertige Pizza');
  assert.equal(one.status, 201);
  assert.equal(one.body.mimeType, 'image/png');
  assert.equal(one.body.caption, 'Fertige Pizza');
  assert.match(one.body.url, /^\/uploads\/[0-9a-f-]+\.png$/);

  const file = await fetch(base + one.body.url);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG);

  const many = await upload(r.id, [PNG, PNG]);
  assert.equal(many.body.length, 2);
  assert.deepEqual(many.body.map((i) => i.position), [2, 3]);

  let recipe = (await api('GET', `/api/recipes/${r.id}`)).body;
  assert.equal(recipe.images.length, 3);
  assert.equal(recipe.coverImage.id, one.body.id, 'erstes Bild ist Standard-Titelbild');

  // Titelbild setzen
  recipe = (await api('PATCH', `/api/recipes/${r.id}`, { coverImageId: many.body[1].id })).body;
  assert.equal(recipe.coverImage.id, many.body[1].id);

  // Fremdes Bild als Cover ablehnen
  const { body: other } = await api('POST', '/api/recipes', { title: 'Anderes' });
  assert.equal((await api('PATCH', `/api/recipes/${other.id}`, { coverImageId: one.body.id })).status, 400);
  assert.equal((await api('PATCH', `/api/recipes/${other.id}/images/${one.body.id}`, { caption: 'x' })).status, 404);

  // Reihenfolge + Caption
  const moved = await api('PATCH', `/api/recipes/${r.id}/images/${many.body[1].id}`, { position: 1, caption: 'Nahaufnahme' });
  assert.equal(moved.body.position, 1);
  assert.equal(moved.body.caption, 'Nahaufnahme');
  const order = (await api('GET', `/api/recipes/${r.id}/images`)).body.map((i) => i.id);
  assert.deepEqual(order, [many.body[1].id, one.body.id, many.body[0].id]);

  // Titelbild lässt sich nicht löschen, solange es als Titelbild gesetzt ist
  const blocked = await api('DELETE', `/api/recipes/${r.id}/images/${many.body[1].id}`);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'conflict');
  assert.equal((await fetch(base + moved.body.url)).status, 200, 'Datei ist noch da');

  // Titelbild zurücksetzen, dann klappt es; Titelbild fällt aufs erste Bild zurück
  await api('PATCH', `/api/recipes/${r.id}`, { coverImageId: null });
  assert.equal((await api('DELETE', `/api/recipes/${r.id}/images/${many.body[1].id}`)).status, 204);
  recipe = (await api('GET', `/api/recipes/${r.id}`)).body;
  assert.equal(recipe.coverImageId, null);
  assert.equal(recipe.coverImage.id, one.body.id);
  assert.deepEqual(recipe.images.map((i) => i.position), [1, 2]);
  assert.equal((await fetch(base + moved.body.url)).status, 404, 'Datei ist weg');
});

test('Bild-Upload: ungültige Dateien', async () => {
  const { body: r } = await api('POST', '/api/recipes', { title: 'Upload-Fehler' });
  const notImage = await upload(r.id, [Buffer.from('<?php echo "hallo"; ?>  ')]);
  assert.equal(notImage.status, 415);
  const tooBig = await upload(r.id, [Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)])]);
  assert.equal(tooBig.status, 413);
  assert.equal((await api('POST', `/api/recipes/${r.id}/images`, new FormData())).status, 400);
  assert.equal((await upload(99999, [PNG])).status, 404);
  assert.equal((await api('GET', `/api/recipes/${r.id}/images`)).body.length, 0);
});

test('Rezept löschen nur ohne Verweise (kein automatisches Mitlöschen)', async () => {
  const { body: r } = await api('POST', '/api/recipes', { title: 'Weg damit', tags: ['x'] });
  const ing = (await api('POST', `/api/recipes/${r.id}/ingredients`, { goodId: await good('Mehl') })).body;
  const step = (await api('POST', `/api/recipes/${r.id}/steps`, { text: 'Rühren' })).body;
  const img = (await upload(r.id, [PNG])).body;

  const blocked = await api('DELETE', `/api/recipes/${r.id}`);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'conflict');
  assert.deepEqual(blocked.body.error.details.map((d) => d.field), ['ingredients', 'steps', 'tags', 'images']);
  assert.equal((await api('GET', `/api/recipes/${r.id}`)).status, 200, 'Rezept ist unverändert da');
  assert.equal((await fetch(base + img.url)).status, 200, 'Bild ist unverändert da');

  // Verweise einzeln entfernen
  await api('PATCH', `/api/recipes/${r.id}`, { tags: [] });
  await api('DELETE', `/api/recipes/${r.id}/ingredients/${ing.id}`);
  const still = await api('DELETE', `/api/recipes/${r.id}`);
  assert.deepEqual(still.body.error.details.map((d) => d.field), ['steps', 'images']);
  await api('DELETE', `/api/recipes/${r.id}/steps/${step.id}`);
  assert.equal((await api('DELETE', `/api/recipes/${r.id}/images/${img.id}`)).status, 204);

  assert.equal((await api('DELETE', `/api/recipes/${r.id}`)).status, 204);
  assert.equal((await api('GET', `/api/recipes/${r.id}`)).status, 404);
  assert.equal((await fetch(base + img.url)).status, 404);
  assert.equal((await api('DELETE', `/api/recipes/${r.id}`)).status, 404);
});

test('CORS und OpenAPI', async () => {
  const pre = await fetch(base + '/api/recipes', { method: 'OPTIONS', headers: { origin: 'http://localhost:5173' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  const other = await fetch(base + '/api/health', { headers: { origin: 'http://evil.example' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);

  const spec = await api('GET', '/api/openapi.json');
  assert.equal(spec.body.openapi, '3.1.0');

  const yamlRes = await fetch(base + '/api/openapi.yaml');
  assert.equal(yamlRes.status, 200);
  assert.match(yamlRes.headers.get('content-type'), /^application\/yaml/);
  assert.match(await yamlRes.text(), /^openapi: 3\.1\.0/);
});

test('Änderungslog: erfolgreiche ändernde Aufrufe landen in changes', async () => {
  const before = db.prepare('SELECT MAX(id) AS id FROM changes').get().id ?? 0;
  const res = await fetch(`${base}/api/goods`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'X-User': 'Andy' }, body: JSON.stringify({ name: 'Logtest' }),
  });
  assert.equal(res.status, 201);
  const good = await res.json();
  await api('PATCH', `/api/goods/${good.id}?x=1`, { description: 'neu' });
  await api('GET', '/api/goods');
  await api('POST', '/api/goods', { name: 'Logtest' }); // 409 → kein Eintrag
  await api('DELETE', `/api/goods/${good.id}`);
  const { body: r } = await api('POST', '/api/recipes', { title: 'Log-Rezept' });
  const { body: s } = await api('POST', `/api/recipes/${r.id}/steps`, { text: 'Rühren.' });
  await api('PATCH', `/api/recipes/${r.id}/steps/${s.id}`, { text: 'Kräftig rühren.' });
  await new Promise((done) => setTimeout(done, 20));

  const rows = db.prepare('SELECT time, apicall, who, ref_recipe FROM changes WHERE id > ? ORDER BY id').all(before);
  assert.deepEqual(rows.map((x) => [x.apicall, x.who, x.ref_recipe]), [
    ['POST /api/goods', 'Andy', null],
    [`PATCH /api/goods/${good.id}`, null, null],
    [`DELETE /api/goods/${good.id}`, null, null],
    ['POST /api/recipes', null, r.id], // Rezept-ID aus dem Location-Header
    [`POST /api/recipes/${r.id}/steps`, null, r.id],
    [`PATCH /api/recipes/${r.id}/steps/${s.id}`, null, r.id],
  ]);
  assert.match(rows[0].time, /^\d{4}-\d\d-\d\dT/);

  const log = await api('GET', '/api/changes?limit=3');
  assert.equal(log.status, 200);
  assert.deepEqual(log.body.items.map((c) => c.apicall), rows.slice(-3).map((x) => x.apicall).reverse(), 'neueste zuerst');
  assert.equal(log.body.items[0].refRecipe, r.id);
  assert.equal(log.body.items[0].recipeTitle, 'Log-Rezept');
  const andy = await api('GET', '/api/changes?who=andy');
  assert.deepEqual(andy.body.items.map((c) => c.apicall), ['POST /api/goods']);
  assert.equal(andy.body.items[0].recipeTitle, null);
  const forRecipe = await api('GET', `/api/changes?recipe=${r.id}`);
  assert.equal(forRecipe.body.total, 3);
  assert.equal((await api('GET', '/api/changes?recipe=abc')).status, 400);

  // Rezept löschen: Log-Einträge bleiben, Titel ist dann null
  await api('DELETE', `/api/recipes/${r.id}/steps/${s.id}`);
  assert.equal((await api('DELETE', `/api/recipes/${r.id}`)).status, 204);
  await new Promise((done) => setTimeout(done, 20));
  const after = await api('GET', `/api/changes?recipe=${r.id}`);
  assert.equal(after.body.total, 5);
  assert.deepEqual([...new Set(after.body.items.map((c) => c.recipeTitle))], [null]);

  assert.throws(() => db.exec('DELETE FROM changes'), /nur anfügbar/);
  assert.throws(() => db.exec("UPDATE changes SET who = 'x'"), /nur anfügbar/);
});
