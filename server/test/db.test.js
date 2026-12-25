// Prüft die Regeln, die die Datenbank selbst durchsetzt (ohne API),
// und die Migration einer bestehenden v1-Datenbank auf v2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase, SCHEMA_VERSION } from '../src/db.js';

const V1_SCHEMA = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'schema-v1.sql'), 'utf8');
const NOW = '2026-01-01T00:00:00.000Z';

function fails(db, sql, pattern) {
  assert.throws(() => db.exec(sql), pattern, sql);
}

function seed(db) {
  db.exec(`
    INSERT INTO recipes (id, title, created_at, updated_at) VALUES (1, 'Eins', '${NOW}', '${NOW}'), (2, 'Zwei', '${NOW}', '${NOW}');
    INSERT INTO images (id, recipe_id, filename, mime_type, size, position, created_at)
      VALUES (10, 1, 'a.png', 'image/png', 1, 1, '${NOW}'), (20, 2, 'b.png', 'image/png', 1, 1, '${NOW}');
    INSERT INTO ingredients (recipe_id, position, name) VALUES (1, 1, 'Mehl');
  `);
}

test('neue Datenbank: Schema-Version und Fremdschlüssel aktiv', () => {
  const db = openDatabase(':memory:');
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  const cols = db.prepare('PRAGMA table_info(recipes)').all().map((c) => c.name);
  assert.ok(cols.includes('working_minutes'));
  // Kein CASCADE / SET NULL mehr irgendwo
  for (const t of ['recipes', 'ingredients', 'steps', 'tags', 'images']) {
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
  fails(db, "INSERT INTO ingredients (recipe_id, position, name) VALUES (1, 1, 'Doppelt')", /UNIQUE/);
  fails(db, "INSERT INTO ingredients (recipe_id, position, name) VALUES (1, 0, 'Null')", /CHECK/);
  fails(db, "INSERT INTO ingredients (recipe_id, position, name, amount) VALUES (1, 2, 'Minus', -1)", /CHECK/);
  fails(db, "INSERT INTO steps (recipe_id, position, text) VALUES (1, 1, '')", /CHECK/);
  fails(db, "INSERT INTO ingredients (recipe_id, position, name) VALUES (99, 1, 'Waise')", /FOREIGN KEY/);
  fails(db, `INSERT INTO images (recipe_id, filename, mime_type, size, position, created_at) VALUES (1, 'c.exe', 'application/x-msdownload', 1, 2, '${NOW}')`, /CHECK/);
  fails(db, `INSERT INTO images (recipe_id, filename, mime_type, size, position, created_at) VALUES (1, 'a.png', 'image/png', 1, 2, '${NOW}')`, /UNIQUE/);
  db.exec("INSERT INTO tags (recipe_id, name) VALUES (1, 'Süß')");
  fails(db, "INSERT INTO tags (recipe_id, name) VALUES (1, 'Süß')", /UNIQUE/);
});

test('Migration v1 → v2 übernimmt alle Daten', () => {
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
    assert.deepEqual(db.prepare('SELECT name, amount, unit, position FROM ingredients ORDER BY position').all().map((x) => ({ ...x })), [
      { name: 'Mehl', amount: 200, unit: 'g', position: 1 },
      { name: 'Milch', amount: 300, unit: 'ml', position: 2 },
    ]);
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
