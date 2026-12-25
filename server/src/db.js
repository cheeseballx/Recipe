import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Aktuelle Schema-Version (steht in PRAGMA user_version). */
export const SCHEMA_VERSION = 7;

/*
 * Schema v7
 *
 * - Keine automatischen Löschketten (kein ON DELETE CASCADE / SET NULL).
 *   Alle Fremdschlüssel sind RESTRICT: Eine Zeile lässt sich erst löschen,
 *   wenn nichts mehr auf sie verweist.
 * - Das Titelbild muss zum selben Rezept gehören (zusammengesetzter Fremdschlüssel).
 * - Positionen sind je Rezept eindeutig und >= 1 – außer bei Schritten (siehe STEPS).
 * - Wertebereiche werden per CHECK von der Datenbank selbst geprüft.
 * - Zutaten verweisen auf Waren (goods) statt einen eigenen Namen zu speichern.
 * - changes ist das Änderungslog der API (siehe CHANGES).
 */
const GOODS = `
CREATE TABLE goods (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
  description TEXT
);
`;

const INGREDIENTS = `
CREATE TABLE ingredients (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id              INTEGER NOT NULL REFERENCES recipes (id) ON DELETE RESTRICT,
  position               INTEGER NOT NULL CHECK (position >= 1),
  ref_good               INTEGER NOT NULL REFERENCES goods (id) ON DELETE RESTRICT,
  amount                 REAL    CHECK (amount >= 0),
  unit                   TEXT,
  note                   TEXT,
  -- Bis zu 4 Ersatz-Waren, die man eher im Haus hat (1 = beste Wahl)
  ref_common_replacement_1 INTEGER REFERENCES goods (id) ON DELETE RESTRICT,
  ref_common_replacement_2 INTEGER REFERENCES goods (id) ON DELETE RESTRICT,
  ref_common_replacement_3 INTEGER REFERENCES goods (id) ON DELETE RESTRICT,
  ref_common_replacement_4 INTEGER REFERENCES goods (id) ON DELETE RESTRICT,
  UNIQUE (recipe_id, position),
  -- Ohne Lücken: 2 nur mit 1, 3 nur mit 2, 4 nur mit 3
  CHECK (ref_common_replacement_2 IS NULL OR ref_common_replacement_1 IS NOT NULL),
  CHECK (ref_common_replacement_3 IS NULL OR ref_common_replacement_2 IS NOT NULL),
  CHECK (ref_common_replacement_4 IS NULL OR ref_common_replacement_3 IS NOT NULL),
  -- Kein Ersatz ist die Ware selbst, und keiner kommt doppelt vor
  CHECK (ref_common_replacement_1 <> ref_good AND ref_common_replacement_2 <> ref_good
     AND ref_common_replacement_3 <> ref_good AND ref_common_replacement_4 <> ref_good),
  CHECK (ref_common_replacement_1 <> ref_common_replacement_2 AND ref_common_replacement_1 <> ref_common_replacement_3
     AND ref_common_replacement_1 <> ref_common_replacement_4 AND ref_common_replacement_2 <> ref_common_replacement_3
     AND ref_common_replacement_2 <> ref_common_replacement_4 AND ref_common_replacement_3 <> ref_common_replacement_4)
);
CREATE INDEX idx_ingredients_good ON ingredients (ref_good);
CREATE INDEX idx_ingredients_replacement_1 ON ingredients (ref_common_replacement_1);
CREATE INDEX idx_ingredients_replacement_2 ON ingredients (ref_common_replacement_2);
CREATE INDEX idx_ingredients_replacement_3 ON ingredients (ref_common_replacement_3);
CREATE INDEX idx_ingredients_replacement_4 ON ingredients (ref_common_replacement_4);
`;

const STEPS = `
CREATE TABLE steps (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes (id) ON DELETE RESTRICT,
  -- Position > 0: Arbeitsschritt 1, 2, 3 …
  -- Position < 0: optionale Vorbereitung, die man vorab erledigen kann: -1 = erste, -2 = zweite …
  -- 0 gibt es nicht. Beide Gruppen sind je Rezept lückenlos nummeriert (sorgt die API).
  position  INTEGER NOT NULL CHECK (position <> 0),
  title     TEXT,
  text      TEXT    NOT NULL CHECK (length(trim(text)) > 0),
  UNIQUE (recipe_id, position)
);
`;

const CHANGES_TRIGGERS = `
CREATE TRIGGER changes_no_update BEFORE UPDATE ON changes
BEGIN SELECT RAISE(ABORT, 'changes ist nur anfügbar'); END;
CREATE TRIGGER changes_no_delete BEFORE DELETE ON changes
BEGIN SELECT RAISE(ABORT, 'changes ist nur anfügbar'); END;
`;

const CHANGES = `
-- Änderungslog: eine Zeile je erfolgreichem ändernden API-Aufruf (POST, PATCH, DELETE).
-- Wird nur von der API geschrieben; Zeilen können nicht geändert oder gelöscht werden.
CREATE TABLE changes (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  time    TEXT    NOT NULL,                                -- Zeitpunkt (ISO 8601, UTC)
  apicall TEXT    NOT NULL CHECK (length(trim(apicall)) > 0), -- z. B. "PATCH /api/recipes/3"
  who     TEXT,                                            -- wer (Header X-User), leer = unbekannt
  -- An welchem Rezept gearbeitet wurde (leer z. B. bei Waren). Bewusst OHNE Fremdschlüssel:
  -- Der Eintrag bleibt stehen, auch wenn das Rezept später gelöscht wird.
  ref_recipe INTEGER
);
CREATE INDEX idx_changes_recipe ON changes (ref_recipe);
` + CHANGES_TRIGGERS + `
`;


const SCHEMA = GOODS + `
CREATE TABLE recipes (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT    NOT NULL CHECK (length(trim(title)) > 0),
  subtitle        TEXT,
  description     TEXT,
  -- Freier Text, z. B. "Noch nicht gemacht", "Oft gekocht", "Selten"
  status          TEXT    CHECK (length(trim(status)) > 0),
  servings        INTEGER CHECK (servings >= 1),
  -- Zeiten in Minuten:
  --   Gesamtzeit    = working_minutes + wait_minutes (wird berechnet, nicht gespeichert)
  --   schnelle Zeit = Gesamtzeit - prep_minutes      (nur im Frontend berechnet)
  -- Vorbereitungszeit: der Teil der Arbeitszeit, der sich durch Vorbereitung vorab erledigen
  -- und damit abziehen lässt (z. B. Gemüse am Vortag schneiden, Teig vorher ansetzen)
  prep_minutes    INTEGER CHECK (prep_minutes >= 0),
  -- Arbeitszeit: aktive Zeit am Herd/Tisch (kneten, schneiden, rühren …), inkl. Vorbereitung
  working_minutes INTEGER CHECK (working_minutes >= 0),
  -- Wartezeit: Ruhen, Gehen lassen, Backen, Kühlen …
  wait_minutes    INTEGER CHECK (wait_minutes >= 0),
  cover_image_id  INTEGER,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  FOREIGN KEY (id, cover_image_id) REFERENCES images (recipe_id, id) ON DELETE RESTRICT
);

` + INGREDIENTS + `
` + STEPS + `
CREATE TABLE tags (
  recipe_id INTEGER NOT NULL REFERENCES recipes (id) ON DELETE RESTRICT,
  name      TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  PRIMARY KEY (recipe_id, name)
);
CREATE INDEX idx_tags_name ON tags (name);

CREATE TABLE images (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id     INTEGER NOT NULL REFERENCES recipes (id) ON DELETE RESTRICT,
  filename      TEXT    NOT NULL UNIQUE,
  original_name TEXT,
  mime_type     TEXT    NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif')),
  size          INTEGER NOT NULL CHECK (size >= 0),
  caption       TEXT,
  position      INTEGER NOT NULL CHECK (position >= 1),
  created_at    TEXT    NOT NULL,
  UNIQUE (recipe_id, position),
  UNIQUE (recipe_id, id)
);
` + CHANGES;

/** Groß-/Kleinschreibung für die Suche angleichen (auch Umlaute). */
export const fold = (value) => (value == null ? null : String(value).toLocaleLowerCase('de'));

/** Sortierschlüssel nach deutscher Art: „Äpfel“ vor „Birne“, Groß-/Kleinschreibung egal. */
export const sortKey = (value) =>
  value == null ? null : fold(value).replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}/gu, '');

export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.function('fold', { deterministic: true }, fold);
  db.function('sort_key', { deterministic: true }, sortKey);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

/** Bringt eine neue oder ältere Datenbank auf SCHEMA_VERSION. */
export function migrate(db) {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  const hasRecipes = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'recipes'").get();

  if (version === SCHEMA_VERSION) return;
  if (version > SCHEMA_VERSION) {
    throw new Error(`Datenbank hat Schema-Version ${version}, diese API kennt nur bis ${SCHEMA_VERSION}`);
  }

  // Tabellen-Umbau nach SQLite-Anleitung: Fremdschlüssel aus, alles in einer Transaktion
  db.exec('PRAGMA foreign_keys = OFF;');
  transaction(db, () => {
    if (!hasRecipes) {
      db.exec(SCHEMA);
    } else if (version < 2) {
      migrateV1(db); // baut alle Tabellen direkt im aktuellen SCHEMA neu
    } else {
      if (version < 4) migrateV2V3toV4(db);
      if (version < 5) migrateV4toV5(db);
      if (version < 6) db.exec(CHANGES); // v5 → v6 (gleich mit ref_recipe)
      else if (version < 7) migrateV6toV7(db);
    }
    const problems = db.prepare('PRAGMA foreign_key_check').all();
    if (problems.length) throw new Error(`Fremdschlüssel verletzt nach Migration: ${JSON.stringify(problems)}`);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  });
}

/**
 * v1 → aktuell
 * - Neue Spalte working_minutes. Das alte prep_minutes war als "Arbeitszeit" beschrieben,
 *   daher wandert der Wert nach working_minutes; prep_minutes (Vorbereitung) ist danach leer.
 * - CASCADE / SET NULL entfernt, CHECKs und eindeutige Positionen ergänzt.
 * - Tags ohne COLLATE NOCASE (Duplikate verhindert die API).
 * - Zutaten-Namen werden zu Waren (siehe copyIngredients).
 */
function migrateV1(db) {
  for (const t of ['recipes', 'ingredients', 'steps', 'tags', 'images']) {
    db.exec(`ALTER TABLE ${t} RENAME TO old_${t};`);
  }
  // Alte Indizes hängen an den umbenannten Tabellen und würden die neuen Namen blockieren
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'").all()) {
    db.exec(`DROP INDEX ${name};`);
  }
  db.exec(SCHEMA);
  db.exec(`
    INSERT INTO images (id, recipe_id, filename, original_name, mime_type, size, caption, position, created_at)
      SELECT id, recipe_id, filename, original_name, mime_type, size, caption,
             ROW_NUMBER() OVER (PARTITION BY recipe_id ORDER BY position, id), created_at
      FROM old_images;
    INSERT INTO recipes (id, title, subtitle, description, servings, prep_minutes, working_minutes, wait_minutes,
                         cover_image_id, created_at, updated_at)
      SELECT r.id, r.title, r.subtitle, r.description, r.servings, NULL, r.prep_minutes, r.wait_minutes,
             (SELECT i.id FROM old_images i WHERE i.id = r.cover_image_id AND i.recipe_id = r.id),
             r.created_at, r.updated_at
      FROM old_recipes r;
    INSERT INTO steps (id, recipe_id, position, title, text)
      SELECT id, recipe_id, ROW_NUMBER() OVER (PARTITION BY recipe_id ORDER BY position, id), title, text
      FROM old_steps;
    INSERT OR IGNORE INTO tags (recipe_id, name) SELECT recipe_id, name FROM old_tags;
  `);
  copyIngredients(db, false);
  for (const t of ['tags', 'steps', 'recipes', 'images']) db.exec(`DROP TABLE old_${t};`);
}

/** v2/v3 → v4: Status am Rezept; Zutaten verweisen auf Waren statt eigene Namen zu speichern. */
function migrateV2V3toV4(db) {
  db.exec('ALTER TABLE recipes ADD COLUMN status TEXT CHECK (length(trim(status)) > 0);');
  const hasReplacements = db.prepare('PRAGMA table_info(ingredients)').all().some((c) => c.name === 'common_replacements');
  db.exec('ALTER TABLE ingredients RENAME TO old_ingredients;');
  db.exec(GOODS + INGREDIENTS);
  copyIngredients(db, hasReplacements);
}

/**
 * v6 → v7: changes bekommt ref_recipe. Bestehende Einträge werden aus dem Pfad befüllt
 * (/api/recipes/<id>…); dafür werden die Nur-Anfügen-Trigger kurz entfernt.
 */
function migrateV6toV7(db) {
  db.exec(`
    DROP TRIGGER changes_no_update;
    DROP TRIGGER changes_no_delete;
    ALTER TABLE changes ADD COLUMN ref_recipe INTEGER;
    CREATE INDEX idx_changes_recipe ON changes (ref_recipe);
  `);
  const upd = db.prepare('UPDATE changes SET ref_recipe = ? WHERE id = ?');
  for (const row of db.prepare('SELECT id, apicall FROM changes').all()) {
    const id = recipeIdFromPath(row.apicall.split(' ')[1] ?? '');
    if (id) upd.run(id, row.id);
  }
  db.exec(CHANGES_TRIGGERS);
}

/** "/api/recipes/3/steps/9" → 3, sonst null */
export function recipeIdFromPath(path) {
  const m = /^\/api\/recipes\/(\d+)(?:\/|$)/.exec(path);
  return m ? Number(m[1]) : null;
}

/** v4 → v5: Schritte dürfen negative Positionen haben (optionale Vorbereitungen). */
function migrateV4toV5(db) {
  db.exec(`
    ALTER TABLE steps RENAME TO old_steps;
    ${STEPS}
    INSERT INTO steps (id, recipe_id, position, title, text) SELECT id, recipe_id, position, title, text FROM old_steps;
    DROP TABLE old_steps;
  `);
}

/**
 * Kopiert old_ingredients in die neue Tabelle und löscht sie danach.
 * Jeder Zutaten-Name (und jeder Ersatz-Text) wird zu einer Ware; gleiche Namen
 * werden zu einer Ware zusammengefasst. Positionen werden lückenlos neu nummeriert.
 */
function copyIngredients(db, hasReplacements) {
  db.exec(`
    INSERT OR IGNORE INTO goods (name) SELECT trim(name) FROM old_ingredients ORDER BY id;
    ${hasReplacements ? `INSERT OR IGNORE INTO goods (name) SELECT trim(common_replacements) FROM old_ingredients
      WHERE length(trim(common_replacements)) > 0 ORDER BY id;` : ''}
    INSERT INTO ingredients (id, recipe_id, position, ref_good, amount, unit, note, ref_common_replacement_1)
      SELECT o.id, o.recipe_id, ROW_NUMBER() OVER (PARTITION BY o.recipe_id ORDER BY o.position, o.id),
             g.id, o.amount, o.unit, o.note,
             ${hasReplacements ? 'CASE WHEN r.id = g.id THEN NULL ELSE r.id END' : 'NULL'}
      FROM old_ingredients o
      JOIN goods g ON g.name = trim(o.name)
      ${hasReplacements ? 'LEFT JOIN goods r ON r.name = trim(o.common_replacements)' : ''};
    DROP TABLE old_ingredients;
  `);
}

/** Führt fn in einer Transaktion aus (Rollback bei Fehler). */
export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
