// Prüft, dass openapi.yaml gültig ist und zur tatsächlichen API passt:
// Jede getestete Antwort wird gegen das Schema aus der YAML validiert.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { openDatabase } from '../src/db.js';
import { ImageStore } from '../src/images.js';
import { createApp } from '../src/app.js';
import { loadOpenApi } from '../src/openapi.js';

const { json: spec } = loadOpenApi();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ ...spec, $id: 'spec' });

const pointer = (...parts) => parts.map((p) => String(p).replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
const resolve = (obj) => {
  while (obj?.$ref) {
    obj = obj.$ref.slice(2).split('/').reduce((o, k) => o[k.replaceAll('~1', '/').replaceAll('~0', '~')], spec);
  }
  return obj;
};

/** Validiert einen Body gegen das Schema einer Response aus der Spezifikation. */
function assertMatchesSpec(method, route, status, body) {
  const op = spec.paths[route]?.[method];
  assert.ok(op, `${method.toUpperCase()} ${route} fehlt in openapi.yaml`);
  const responseRef = op.responses[status];
  assert.ok(responseRef, `${method.toUpperCase()} ${route}: Status ${status} ist nicht dokumentiert`);
  const response = resolve(responseRef);
  if (body === null) {
    assert.equal(response.content, undefined, `${route} ${status} sollte keinen Body dokumentieren`);
    return;
  }
  const schemaPath = responseRef.$ref
    ? `spec#/${responseRef.$ref.slice(2)}/content/${pointer('application/json')}/schema`
    : `spec#/${pointer('paths', route, method, 'responses', status, 'content', 'application/json', 'schema')}`;
  const validate = ajv.getSchema(schemaPath) ?? ajv.compile({ $ref: schemaPath });
  assert.ok(validate(body), `${method.toUpperCase()} ${route} ${status}: ${ajv.errorsText(validate.errors)}\n${JSON.stringify(body, null, 2)}`);
}

function assertRequestValid(route, method, body, contentType = 'application/json') {
  const p = `spec#/${pointer('paths', route, method, 'requestBody', 'content', contentType, 'schema')}`;
  const validate = ajv.compile({ $ref: p });
  return validate(body) ? null : ajv.errorsText(validate.errors);
}

let server, base, tmp;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-oas-'));
  const images = new ImageStore(path.join(tmp, 'uploads'));
  await images.init();
  server = createApp({ db: openDatabase(':memory:'), images, maxImageBytes: 100_000 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function call(method, url, route, body) {
  const init = { method: method.toUpperCase(), headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(base + url, init);
  const text = await res.text();
  const parsed = text ? JSON.parse(text) : null;
  assertMatchesSpec(method, route, String(res.status), parsed);
  return { status: res.status, body: parsed };
}

test('openapi.yaml: Grundstruktur und alle $refs auflösbar', () => {
  assert.equal(spec.openapi, '3.1.0');
  const ids = new Set();
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node && typeof node === 'object') {
      if (typeof node.$ref === 'string') assert.ok(resolve({ $ref: node.$ref }), `$ref ${node.$ref} nicht auflösbar`);
      Object.values(node).forEach(walk);
    }
  };
  walk(spec);
  for (const [route, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (method === 'parameters') continue;
      assert.ok(op.operationId, `${method} ${route} ohne operationId`);
      assert.ok(!ids.has(op.operationId), `operationId ${op.operationId} doppelt`);
      ids.add(op.operationId);
    }
  }
  // Alle Schemas kompilierbar
  for (const name of Object.keys(spec.components.schemas)) ajv.compile({ $ref: `spec#/components/schemas/${name}` });
});

test('openapi.yaml: Beispiele passen zu den Request-Schemas', () => {
  const ex = (name) => resolve(spec.paths['/api/recipes'].post.requestBody.content['application/json'].examples[name]).value;
  assert.equal(assertRequestValid('/api/recipes', 'post', ex('vollständig')), null);
  assert.equal(assertRequestValid('/api/recipes', 'post', ex('minimal')), null);
  for (const e of Object.values(spec.paths['/api/recipes/{id}'].patch.requestBody.content['application/json'].examples)) {
    assert.equal(assertRequestValid('/api/recipes/{id}', 'patch', e.value), null);
  }
  // Negativ: Titel fehlt bei POST, aber nicht bei PATCH
  assert.notEqual(assertRequestValid('/api/recipes', 'post', { servings: 2 }), null);
  assert.equal(assertRequestValid('/api/recipes/{id}', 'patch', { servings: 2 }), null);
  assert.notEqual(assertRequestValid('/api/recipes/{id}', 'patch', { unbekannt: 1 }), null);

  // Beispiele der Einzel-Endpunkte (Zutaten, Schritte, Waren)
  for (const [route, item] of Object.entries(spec.paths)) {
    for (const method of ['post', 'patch']) {
      const content = item[method]?.requestBody?.content?.['application/json'];
      if (content?.example !== undefined) assert.equal(assertRequestValid(route, method, content.example), null, `${method} ${route}`);
      for (const [name, ex] of Object.entries(content?.examples ?? {})) {
        assert.equal(assertRequestValid(route, method, resolve(ex).value), null, `${method} ${route} Beispiel ${name}`);
      }
    }
  }
  assert.notEqual(assertRequestValid('/api/recipes/{id}/ingredients', 'post', { amount: 1 }), null, 'goodId Pflicht');
  assert.notEqual(assertRequestValid('/api/recipes/{id}/ingredients', 'post', { goodId: 1, commonReplacementIds: [2, 3, 4, 5, 6] }), null);
  assert.notEqual(assertRequestValid('/api/recipes/{id}/steps', 'post', { title: 'x' }), null, 'text Pflicht');
  assert.notEqual(assertRequestValid('/api/recipes/{id}/steps', 'post', { text: 'x', position: 0 }), null, 'Position 0 verboten');
  assert.notEqual(assertRequestValid('/api/goods', 'post', { description: 'x' }), null, 'name Pflicht');
});

test('Antworten der API entsprechen openapi.yaml', async () => {
  const example = resolve(spec.components.examples.Pfannkuchen).value;
  const R = '/api/recipes';
  const RID = '/api/recipes/{id}';
  const IMG = '/api/recipes/{id}/images';
  const IMGID = '/api/recipes/{id}/images/{imageId}';

  const created = await call('post', R, R, example);
  assert.equal(created.status, 201);
  const id = created.body.id;
  await call('post', R, R, { title: '' });
  await call('get', `${R}?q=mehl&tag=Süß&sort=title&limit=5`, R);
  await call('get', `${R}?limit=0`, R);
  await call('get', `${R}/${id}`, RID);
  await call('get', `${R}/999`, RID);
  await call('get', `${R}/abc`, RID);
  await call('patch', `${R}/${id}`, RID, { subtitle: null, status: 'Noch nicht gemacht' });
  await call('patch', `${R}/999`, RID, { title: 'x' });

  // Waren
  const G = '/api/goods';
  const GID = '/api/goods/{goodId}';
  const mehl = (await call('post', G, G, { name: 'Mehl', description: 'Type 405' })).body;
  const griess = (await call('post', G, G, { name: 'Grieß' })).body;
  assert.equal((await call('post', G, G, { name: 'Mehl' })).status, 409);
  await call('post', G, G, {});
  await call('get', `${G}?q=me&limit=10`, G);
  await call('get', `${G}?offset=-1`, G);
  await call('patch', `${G}/${griess.id}`, GID, { description: 'Hartweizen' });
  assert.equal((await call('patch', `${G}/${griess.id}`, GID, { name: 'Mehl' })).status, 409);
  await call('patch', `${G}/999`, GID, { name: 'x' });
  await call('patch', `${G}/abc`, GID, { name: 'x' });

  // Zutaten
  const ING = '/api/recipes/{id}/ingredients';
  const INGID = '/api/recipes/{id}/ingredients/{ingredientId}';
  const ing = (await call('post', `${R}/${id}/ingredients`, ING, { goodId: mehl.id, amount: 200, unit: 'g', commonReplacementIds: [griess.id] })).body;
  await call('post', `${R}/${id}/ingredients`, ING, { goodId: griess.id, position: 1 });
  await call('post', `${R}/${id}/ingredients`, ING, { goodId: 999 });
  await call('post', `${R}/999/ingredients`, ING, { goodId: mehl.id });
  await call('patch', `${R}/${id}/ingredients/${ing.id}`, INGID, { note: 'gesiebt', position: 1 });
  await call('patch', `${R}/${id}/ingredients/${ing.id}`, INGID, { commonReplacementIds: [mehl.id] });
  await call('patch', `${R}/${id}/ingredients/999`, INGID, { note: 'x' });
  assert.equal((await call('delete', `${G}/${griess.id}`, GID)).status, 409);

  // Schritte
  const ST = '/api/recipes/{id}/steps';
  const STID = '/api/recipes/{id}/steps/{stepId}';
  const step = (await call('post', `${R}/${id}/steps`, ST, { title: 'Teig', text: 'Rühren.' })).body;
  await call('post', `${R}/${id}/steps`, ST, { text: 'Vorher: Ofen an.', position: 1 });
  const prep = (await call('post', `${R}/${id}/steps`, ST, { text: 'Am Vortag: Zwiebeln würfeln.', preparation: true })).body;
  assert.equal(prep.position, -1);
  await call('post', `${R}/${id}/steps`, ST, { text: 'x', position: 0 });
  await call('patch', `${R}/${id}/steps/${prep.id}`, STID, { position: 2 });
  await call('patch', `${R}/${id}/steps/${prep.id}`, STID, { preparation: true });
  await call('post', `${R}/${id}/steps`, ST, {});
  await call('patch', `${R}/${id}/steps/${step.id}`, STID, { title: null, position: 1 });
  await call('patch', `${R}/${id}/steps/999`, STID, { text: 'x' });

  // Rezept mit Zutaten und Schritten lesen; gelesenes Rezept per PATCH zurückschicken (Nur-Lese-Felder werden ignoriert)
  const full = await call('get', `${R}/${id}`, RID);
  assert.equal(full.body.ingredients.length, 2);
  await call('patch', `${R}/${id}`, RID, full.body);

  const form = new FormData();
  form.append('image', new Blob([PNG]), 'a.png');
  form.append('caption', 'Eins');
  const one = await call('post', `${R}/${id}/images`, IMG, form);
  assert.equal(one.status, 201);
  const form2 = new FormData();
  form2.append('image', new Blob([PNG]), 'b.png');
  form2.append('image', new Blob([PNG]), 'c.png');
  const two = await call('post', `${R}/${id}/images`, IMG, form2);
  const bad = new FormData();
  bad.append('image', new Blob(['kein Bild, nur Text']), 'x.png');
  assert.equal((await call('post', `${R}/${id}/images`, IMG, bad)).status, 415);
  const big = new FormData();
  big.append('image', new Blob([PNG, Buffer.alloc(200_000)]), 'big.png');
  assert.equal((await call('post', `${R}/${id}/images`, IMG, big)).status, 413);
  assert.equal((await call('post', `${R}/${id}/images`, IMG, new FormData())).status, 400);

  await call('get', `${R}/${id}/images`, IMG);
  await call('patch', `${R}/${id}/images/${two.body[1].id}`, IMGID, { position: 1, caption: null });
  await call('patch', `${R}/${id}/images/${one.body.id}`, IMGID, { position: 0 });
  await call('patch', `${R}/${id}`, RID, { coverImageId: two.body[0].id });
  await call('get', `${R}?sort=updated`, R);
  await call('delete', `${R}/${id}/images/${one.body.id}`, IMGID);
  await call('delete', `${R}/${id}/images/${one.body.id}`, IMGID);

  // Titelbild ist geschützt
  assert.equal((await call('delete', `${R}/${id}/images/${two.body[0].id}`, IMGID)).status, 409);

  await call('get', '/api/tags', '/api/tags');
  await call('get', '/api/changes?limit=5', '/api/changes');
  await call('get', '/api/changes?who=claude', '/api/changes');
  await call('get', '/api/changes?recipe=1', '/api/changes');
  await call('get', '/api/changes?limit=0', '/api/changes');
  await call('get', '/api/health', '/api/health');

  // Rezept mit Verweisen lässt sich nicht löschen
  assert.equal((await call('delete', `${R}/${id}`, RID)).status, 409);
  await call('patch', `${R}/${id}`, RID, { coverImageId: null, tags: [] });
  for (const i of (await call('get', `${R}/${id}`, RID)).body.ingredients) await call('delete', `${R}/${id}/ingredients/${i.id}`, INGID);
  for (const st of (await call('get', `${R}/${id}`, RID)).body.steps) await call('delete', `${R}/${id}/steps/${st.id}`, STID);
  await call('delete', `${R}/${id}/steps/${step.id}`, STID);
  assert.equal((await call('delete', `${G}/${griess.id}`, GID)).status, 204);
  await call('delete', `${G}/${griess.id}`, GID);
  for (const img of (await call('get', `${R}/${id}/images`, IMG)).body) await call('delete', `${R}/${id}/images/${img.id}`, IMGID);
  assert.equal((await call('delete', `${R}/${id}`, RID)).status, 204);
  assert.equal((await call('delete', `${R}/${id}`, RID)).status, 404);
});
