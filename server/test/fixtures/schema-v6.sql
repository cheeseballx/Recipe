-- Schema v6 (Commit 55a0093), für den Migrationstest
CREATE TABLE goods (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
  description TEXT
);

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

CREATE TABLE changes (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  time    TEXT    NOT NULL,                                -- Zeitpunkt (ISO 8601, UTC)
  apicall TEXT    NOT NULL CHECK (length(trim(apicall)) > 0), -- z. B. "PATCH /api/recipes/3"
  who     TEXT                                             -- wer (Header X-User), leer = unbekannt
);

CREATE TRIGGER changes_no_update BEFORE UPDATE ON changes
BEGIN SELECT RAISE(ABORT, 'changes ist nur anfügbar'); END;

CREATE TRIGGER changes_no_delete BEFORE DELETE ON changes
BEGIN SELECT RAISE(ABORT, 'changes ist nur anfügbar'); END;
