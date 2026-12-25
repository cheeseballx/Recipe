-- Schema v3 (Commit eb7439e), für den Migrationstest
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
