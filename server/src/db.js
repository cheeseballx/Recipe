import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Aktuelle Schema-Version (steht in PRAGMA user_version). */
export const SCHEMA_VERSION = 3;

/*
 * Schema v3
 *
 * - Keine automatischen Löschketten (kein ON DELETE CASCADE / SET NULL).
 *   Alle Fremdschlüssel sind RESTRICT: Eine Zeile lässt sich erst löschen,
 *   wenn nichts mehr auf sie verweist.
 * - Das Titelbild muss zum selben Rezept gehören (zusammengesetzter Fremdschlüssel).
 * - Positionen sind je Rezept eindeutig und >= 1.
 * - Wertebereiche werden per CHECK von der Datenbank selbst geprüft.
 */
const SCHEMA = `
CREATE TABLE recipes (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT    NOT NULL CHECK (length(trim(title)) > 0),
  subtitle        TEXT,
  description     TEXT,
  servings        INTEGER CHECK (servings >= 1),
  prep_minutes    INTEGER CHECK (prep_minutes >= 0),
  working_minutes INTEGER CHECK (working_minutes >= 0),
  wait_minutes    INTEGER CHECK (wait_minutes >= 0),
  cover_image_id  INTEGER,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  FOREIGN KEY (id, cover_image_id) REFERENCES images (recipe_id, id) ON DELETE RESTRICT
);

CREATE TABLE ingredients (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes (id) ON DELETE RESTRICT,
  position  INTEGER NOT NULL CHECK (position >= 1),
  name      TEXT    NOT NULL CHECK (length(trim(name)) > 0),
  amount    REAL    CHECK (amount >= 0),
  unit      TEXT,
  note      TEXT,
  -- Was man eher im Haus hat und stattdessen nehmen kann, z. B. "Joghurt oder Crème fraîche"
  common_replacements TEXT CHECK (length(trim(common_replacements)) > 0),
  UNIQUE (recipe_id, position)
);

CREATE TABLE steps (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes (id) ON DELETE RESTRICT,
  position  INTEGER NOT NULL CHECK (position >= 1),
  title     TEXT,
  text      TEXT    NOT NULL CHECK (length(trim(text)) > 0),
  UNIQUE (recipe_id, position)
);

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
`;

/** Groß-/Kleinschreibung für die Suche angleichen (auch Umlaute). */
export const fold = (value) => (value == null ? null : String(value).toLocaleLowerCase('de'));

export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.function('fold', { deterministic: true }, fold);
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
      migrateV1toV2(db); // legt direkt das aktuelle SCHEMA an
    } else if (version === 2) {
      migrateV2toV3(db);
    }
    const problems = db.prepare('PRAGMA foreign_key_check').all();
    if (problems.length) throw new Error(`Fremdschlüssel verletzt nach Migration: ${JSON.stringify(problems)}`);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  });
}

/**
 * v1 → v2
 * - Neue Spalte working_minutes. Das alte prep_minutes war als "Arbeitszeit" beschrieben,
 *   daher wandert der Wert nach working_minutes; prep_minutes (Vorbereitung) ist danach leer.
 * - CASCADE / SET NULL entfernt, CHECKs und eindeutige Positionen ergänzt.
 * - Tags ohne COLLATE NOCASE (Duplikate verhindert die API).
 */
function migrateV1toV2(db) {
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
    INSERT INTO ingredients (id, recipe_id, position, name, amount, unit, note)
      SELECT id, recipe_id, ROW_NUMBER() OVER (PARTITION BY recipe_id ORDER BY position, id), name, amount, unit, note
      FROM old_ingredients;
    INSERT INTO steps (id, recipe_id, position, title, text)
      SELECT id, recipe_id, ROW_NUMBER() OVER (PARTITION BY recipe_id ORDER BY position, id), title, text
      FROM old_steps;
    INSERT OR IGNORE INTO tags (recipe_id, name) SELECT recipe_id, name FROM old_tags;
  `);
  for (const t of ['tags', 'steps', 'ingredients', 'recipes', 'images']) db.exec(`DROP TABLE old_${t};`);
}

/** v2 → v3: Ersatz-Zutaten bei den Zutaten. */
function migrateV2toV3(db) {
  db.exec('ALTER TABLE ingredients ADD COLUMN common_replacements TEXT CHECK (length(trim(common_replacements)) > 0);');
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
