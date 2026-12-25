// Prüft die Regeln, die die Datenbank selbst durchsetzt (ohne API),
// und die Migration älterer Datenbanken (v1, v3) auf die aktuelle Version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, SCHEMA_VERSION } from '../src/db.js';

const fixture = (name) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8');
const V1_SCHEMA = fixture('schema-v1.sql');
const V3_SCHEMA = fixture('schema-v3.sql');
const V4_SCHEMA = fixture('schema-v4.sql');
const V6_SCHEMA = fixture('schema-v6.sql');
const NOW = '2026-01-01T00:00:00.000Z';

function fails(db, sql, pattern) {
  assert.throws(() => db.exec(sql), pattern, sql);
}

function seed(db) {
  db.exec(`
    INSERT INTO recipes (id, title, created_at, updated_at) VALUES (1, 'Eins', '${NOW}', '${NOW}'), (2, 'Zwei', '${NOW}', '${NOW}');
    INSERT INTO images (id, recipe_id, filename, mime_type, size, position, created_at)
      VALUES (10, 1, 'a.png', 'image/png', 1, 1, '${NOW}'), (20, 2, 'b.png', 'image/png', 1, 1, '${NOW}');
    INSERT INTO goods (id, name) VALUES (1, 'Mehl'), (2, 'Dinkelmehl'), (3, 'Speisestärke'), (4, 'Grieß'), (5, 'Hafer');
    INSERT INTO ingredients (recipe_id, position, ref_good) VALUES (1, 1, 1);
  `);
}

test('neue Datenbank: Schema-Version und Fremdschlüssel aktiv', () => {
  const db = openDatabase(':memory:');
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  const cols = db.prepare('PRAGMA table_info(recipes)').all().map((c) => c.name);
  assert.ok(cols.includes('working_minutes'));
  // Kein CASCADE / SET NULL mehr irgendwo
  assert.ok(db.prepare('PRAGMA table_info(recipes)').all().some((c) => c.name === 'status'));
  for (const t of ['goods', 'recipes', 'ingredients', 'steps', 'tags', 'images']) {
    for (const fk of db.prepare(`PRAGMA foreign_key_list(${t})`).all()) {
      assert.equal(fk.on_delete, 'RESTRICT', `${t}.${fk.from}`);
    }
  }
});

test('Löschen nur ohne Verweise (RESTRICT)', () => {
  const db = openDatabase(':memory:');
  seed(db);
  fails(db, 'DELETE FROM recipes WHERE id = 1', /FOREIGN KEY/);
  db.exec('DELETE FROM ingredients WHERE recipe_id = 1');
  fails(db, 'DELETE FROM recipes WHERE id = 1', /FOREIGN KEY/); // Bild hängt noch dran
  db.exec('DELETE FROM images WHERE recipe_id = 1');
  db.exec('DELETE FROM recipes WHERE id = 1');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipes').get().n, 1);
});

test('Titelbild: nur eigenes Bild, und gesetztes Titelbild nicht löschbar', () => {
  const db = openDatabase(':memory:');
  seed(db);
  fails(db, 'UPDATE recipes SET cover_image_id = 20 WHERE id = 1', /FOREIGN KEY/); // Bild von Rezept 2
  fails(db, 'UPDATE recipes SET cover_image_id = 999 WHERE id = 1', /FOREIGN KEY/);
  db.exec('UPDATE recipes SET cover_image_id = 10 WHERE id = 1');
  fails(db, 'DELETE FROM images WHERE id = 10', /FOREIGN KEY/);
  db.exec('UPDATE recipes SET cover_image_id = NULL WHERE id = 1');
  db.exec('DELETE FROM images WHERE id = 10');
});

test('CHECK- und UNIQUE-Regeln', () => {
  const db = openDatabase(':memory:');
  seed(db);
  const ins = (cols, vals) => `INSERT INTO recipes (title, created_at, updated_at${cols}) VALUES ('x', '${NOW}', '${NOW}'${vals})`;
  fails(db, `INSERT INTO recipes (title, created_at, updated_at) VALUES ('  ', '${NOW}', '${NOW}')`, /CHECK/);
  fails(db, ins(', servings', ', 0'), /CHECK/);
  fails(db, ins(', prep_minutes', ', -1'), /CHECK/);
  fails(db, ins(', working_minutes', ', -1'), /CHECK/);
  fails(db, ins(', wait_minutes', ', -1'), /CHECK/);
  fails(db, ins(', status', ", '  '"), /CHECK/);
  fails(db, 'INSERT INTO ingredients (recipe_id, position, ref_good) VALUES (1, 1, 2)', /UNIQUE/);
  fails(db, 'INSERT INTO ingredients (recipe_id, position, ref_good) VALUES (1, 0, 2)', /CHECK/);
  fails(db, 'INSERT INTO ingredients (recipe_id, position, ref_good, amount) VALUES (1, 2, 2, -1)', /CHECK/);
  fails(db, "INSERT INTO steps (recipe_id, position, text) VALUES (1, 1, '')", /CHECK/);
  fails(db, "INSERT INTO steps (recipe_id, position, text) VALUES (1, 0, 'Null')", /CHECK/);
  db.exec("INSERT INTO steps (recipe_id, position, text) VALUES (1, -1, 'Vorbereitung'), (1, 1, 'Schritt')");
  fails(db, "INSERT INTO steps (recipe_id, position, text) VALUES (1, -1, 'Doppelt')", /UNIQUE/);
  fails(db, 'INSERT INTO ingredients (recipe_id, position, ref_good) VALUES (99, 1, 1)', /FOREIGN KEY/);
  fails(db, 'INSERT INTO ingredients (recipe_id, position, ref_good) VALUES (1, 2, 99)', /FOREIGN KEY/);
  fails(db, "INSERT INTO goods (name) VALUES ('Mehl')", /UNIQUE/);
  fails(db, "INSERT INTO goods (name) VALUES (' ')", /CHECK/);
  fails(db, `INSERT INTO images (recipe_id, filename, mime_type, size, position, created_at) VALUES (1, 'c.exe', 'application/x-msdownload', 1, 2, '${NOW}')`, /CHECK/);
  fails(db, `INSERT INTO images (recipe_id, filename, mime_type, size, position, created_at) VALUES (1, 'a.png', 'image/png', 1, 2, '${NOW}')`, /UNIQUE/);
  db.exec("INSERT INTO tags (recipe_id, name) VALUES (1, 'Süß')");
  fails(db, "INSERT INTO tags (recipe_id, name) VALUES (1, 'Süß')", /UNIQUE/);
});

test('Waren: Ersatz-Regeln und Löschen nur ohne Verweise', () => {
  const db = openDatabase(':memory:');
  seed(db);
  const ing = (reps) => `INSERT INTO ingredients (recipe_id, position, ref_good${reps.map((_, i) => `, ref_common_replacement_${i + 1}`).join('')})
    VALUES (2, 1, 1${reps.map((r) => `, ${r ?? 'NULL'}`).join('')})`;
  fails(db, ing([1]), /CHECK/); // Ersatz = Ware selbst
  fails(db, ing([2, 2]), /CHECK/); // doppelt
  fails(db, ing([null, 2]), /CHECK/); // Lücke
  fails(db, ing([99]), /FOREIGN KEY/);
  db.exec(ing([2, 3, 4, 5]));
  fails(db, 'DELETE FROM goods WHERE id = 1', /FOREIGN KEY/); // als Ware
  fails(db, 'DELETE FROM goods WHERE id = 5', /FOREIGN KEY/); // als 4. Ersatz
  db.exec('UPDATE ingredients SET ref_common_replacement_4 = NULL WHERE recipe_id = 2');
  db.exec('DELETE FROM goods WHERE id = 5');
});

test('Migration v1 → aktuell übernimmt alle Daten', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-mig-'));
  const file = path.join(dir, 'recipes.db');
  try {
    // Alte Datenbank wie im Commit d0ffc49 anlegen
    const old = new DatabaseSync(file);
    old.exec('PRAGMA foreign_keys = ON;');
    old.exec(V1_SCHEMA);
    old.exec(`
      INSERT INTO recipes (id, title, servings, prep_minutes, wait_minutes, created_at, updated_at)
        VALUES (1, 'Pfannkuchen', 2, 15, 10, '${NOW}', '${NOW}'), (5, 'Leer', NULL, NULL, NULL, '${NOW}', '${NOW}');
      INSERT INTO images (id, recipe_id, filename, mime_type, size, caption, position, created_at)
        VALUES (3, 1, 'x.png', 'image/png', 70, 'Fertig', 1, '${NOW}'), (4, 1, 'y.png', 'image/png', 70, NULL, 2, '${NOW}');
      UPDATE recipes SET cover_image_id = 4 WHERE id = 1;
      INSERT INTO ingredients (recipe_id, position, name, amount, unit) VALUES (1, 1, 'Mehl', 200, 'g'), (1, 2, 'Milch', 300, 'ml');
      INSERT INTO steps (recipe_id, position, title, text) VALUES (1, 1, 'Teig', 'Rühren'), (1, 2, NULL, 'Backen');
      INSERT INTO tags (recipe_id, name) VALUES (1, 'Frühstück'), (1, 'Süß');
    `);
    old.close();

    const db = openDatabase(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');

    const r = { ...db.prepare('SELECT * FROM recipes WHERE id = 1').get() };
    assert.equal(r.title, 'Pfannkuchen');
    assert.equal(r.prep_minutes, null, 'altes prep_minutes war die Arbeitszeit');
    assert.equal(r.working_minutes, 15);
    assert.equal(r.wait_minutes, 10);
    assert.equal(r.cover_image_id, 4);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipes').get().n, 2);
    assert.deepEqual(db.prepare(`SELECT g.name, i.amount, i.unit, i.position FROM ingredients i JOIN goods g ON g.id = i.ref_good
      ORDER BY i.position`).all().map((x) => ({ ...x })), [
      { name: 'Mehl', amount: 200, unit: 'g', position: 1 },
      { name: 'Milch', amount: 300, unit: 'ml', position: 2 },
    ]);
    assert.equal(r.status, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM steps').get().n, 2);
    assert.deepEqual(db.prepare('SELECT name FROM tags ORDER BY name').all().map((t) => t.name), ['Frühstück', 'Süß']);
    assert.deepEqual(db.prepare('SELECT id, caption, position FROM images ORDER BY position').all().map((x) => ({ ...x })), [
      { id: 3, caption: 'Fertig', position: 1 },
      { id: 4, caption: null, position: 2 },
    ]);
    // Neue IDs laufen nach den alten weiter
    db.exec(`INSERT INTO recipes (title, created_at, updated_at) VALUES ('Neu', '${NOW}', '${NOW}')`);
    assert.equal(db.prepare("SELECT id FROM recipes WHERE title = 'Neu'").get().id, 6);
    // Neue Regeln gelten
    fails(db, 'DELETE FROM recipes WHERE id = 1', /FOREIGN KEY/);
    fails(db, 'DELETE FROM images WHERE id = 4', /FOREIGN KEY/);
    db.close();

    // Erneutes Öffnen ändert nichts mehr
    const again = openDatabase(file);
    assert.equal(again.prepare('SELECT working_minutes FROM recipes WHERE id = 1').get().working_minutes, 15);
    again.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Migration v3 → aktuell: Namen und Ersatz-Texte werden zu Waren', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-mig-'));
  const file = path.join(dir, 'recipes.db');
  try {
    const old = new DatabaseSync(file);
    old.exec(V3_SCHEMA);
    old.exec(`
      PRAGMA user_version = 3;
      INSERT INTO recipes (id, title, created_at, updated_at) VALUES (1, 'A', '${NOW}', '${NOW}'), (2, 'B', '${NOW}', '${NOW}');
      INSERT INTO ingredients (recipe_id, position, name, amount, unit, common_replacements) VALUES
        (1, 1, 'Sahne', 200, 'ml', 'Milch'), (1, 2, ' Mehl ', 100, 'g', NULL), (2, 1, 'Mehl', 50, 'g', 'Mehl'),
        (2, 2, 'Milch', 1, 'l', 'Sahne');
    `);
    old.close();

    const db = openDatabase(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(db.prepare('SELECT name FROM goods ORDER BY name').all().map((g) => g.name), ['Mehl', 'Milch', 'Sahne']);
    const rows = db.prepare(`SELECT i.recipe_id AS r, g.name AS good, rg.name AS rep FROM ingredients i
      JOIN goods g ON g.id = i.ref_good LEFT JOIN goods rg ON rg.id = i.ref_common_replacement_1 ORDER BY i.recipe_id, i.position`).all();
    assert.deepEqual(rows.map((x) => ({ ...x })), [
      { r: 1, good: 'Sahne', rep: 'Milch' },
      { r: 1, good: 'Mehl', rep: null },
      { r: 2, good: 'Mehl', rep: null }, // Ersatz = Ware selbst fällt weg
      { r: 2, good: 'Milch', rep: 'Sahne' },
    ]);
    assert.ok(db.prepare('PRAGMA table_info(recipes)').all().some((c) => c.name === 'status'));
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Migration v4 → aktuell: Schritte bleiben, negative Positionen erlaubt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-mig-'));
  const file = path.join(dir, 'recipes.db');
  try {
    const old = new DatabaseSync(file);
    old.exec(V4_SCHEMA);
    old.exec(`
      PRAGMA user_version = 4;
      INSERT INTO recipes (id, title, created_at, updated_at) VALUES (1, 'A', '${NOW}', '${NOW}');
      INSERT INTO steps (id, recipe_id, position, title, text) VALUES (7, 1, 1, 'Teig', 'Rühren'), (8, 1, 2, NULL, 'Backen');
    `);
    assert.throws(() => old.exec("INSERT INTO steps (recipe_id, position, text) VALUES (1, -1, 'x')"), /CHECK/, 'v4 erlaubt noch keine negativen');
    old.close();

    const db = openDatabase(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.deepEqual(db.prepare('SELECT id, position, title, text FROM steps ORDER BY position').all().map((x) => ({ ...x })), [
      { id: 7, position: 1, title: 'Teig', text: 'Rühren' },
      { id: 8, position: 2, title: null, text: 'Backen' },
    ]);
    db.exec("INSERT INTO steps (recipe_id, position, text) VALUES (1, -1, 'Vorbereitung')");
    db.exec("INSERT INTO changes (time, apicall) VALUES ('2026-01-01T00:00:00Z', 'POST /api/goods')");
    fails(db, "INSERT INTO steps (recipe_id, position, text) VALUES (1, 0, 'x')", /CHECK/);
    fails(db, 'DELETE FROM recipes WHERE id = 1', /FOREIGN KEY/);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Migration v6 → aktuell: changes bekommt ref_recipe aus dem Pfad', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-mig-'));
  const file = path.join(dir, 'recipes.db');
  try {
    const old = new DatabaseSync(file);
    old.exec(V6_SCHEMA);
    old.exec(`
      PRAGMA user_version = 6;
      INSERT INTO changes (time, apicall, who) VALUES
        ('${NOW}', 'POST /api/recipes', 'Andy'),
        ('${NOW}', 'PATCH /api/recipes/3', NULL),
        ('${NOW}', 'POST /api/recipes/12/steps', NULL),
        ('${NOW}', 'POST /api/goods', NULL);
    `);
    old.close();

    const db = openDatabase(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.deepEqual(db.prepare('SELECT apicall, who, ref_recipe FROM changes ORDER BY id').all().map((x) => ({ ...x })), [
      { apicall: 'POST /api/recipes', who: 'Andy', ref_recipe: null },
      { apicall: 'PATCH /api/recipes/3', who: null, ref_recipe: 3 },
      { apicall: 'POST /api/recipes/12/steps', who: null, ref_recipe: 12 },
      { apicall: 'POST /api/goods', who: null, ref_recipe: null },
    ]);
    fails(db, 'DELETE FROM changes', /nur anfügbar/);
    fails(db, 'UPDATE changes SET ref_recipe = 1', /nur anfügbar/);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('neuere Schema-Version wird abgelehnt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-mig-'));
  const file = path.join(dir, 'recipes.db');
  try {
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1};`);
    db.close();
    assert.throws(() => openDatabase(file), /Schema-Version/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
