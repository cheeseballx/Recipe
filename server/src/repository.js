import { transaction, fold } from './db.js';
import { badRequest, conflict } from './errors.js';

const now = () => new Date().toISOString();

const SORTS = {
  newest: 'r.created_at DESC, r.id DESC',
  oldest: 'r.created_at ASC, r.id ASC',
  updated: 'r.updated_at DESC, r.id DESC',
  title: 'sort_key(r.title) ASC, r.id ASC',
};
export const SORT_KEYS = Object.keys(SORTS);

function imageDto(row) {
  return {
    id: row.id,
    url: `/uploads/${row.filename}`,
    caption: row.caption,
    position: row.position,
    mimeType: row.mime_type,
    size: row.size,
    originalName: row.original_name,
    createdAt: row.created_at,
  };
}

const stepDto = (row) => ({ id: row.id, position: row.position, preparation: row.position < 0, title: row.title, text: row.text });

/** Erst die Vorbereitungen (-1, -2, …), dann die Arbeitsschritte (1, 2, …) */
const STEP_ORDER = 'position > 0, abs(position)';
const goodDto = (row) => ({ id: row.id, name: row.name, description: row.description });

/** Spalten der bis zu 4 Ersatz-Waren einer Zutat, in Reihenfolge */
const REPLACEMENT_COLS = [1, 2, 3, 4].map((n) => `ref_common_replacement_${n}`);

export class RecipeRepository {
  /** @param {import('node:sqlite').DatabaseSync} db */
  constructor(db) {
    this.db = db;
  }

  // ---------- Lesen ----------

  list({ q, tag, sort = 'newest', limit = 50, offset = 0 } = {}) {
    const where = [];
    const params = {};
    if (q) {
      // fold() = Unicode-fähiges lowercase (siehe db.js), damit "äpfel" auch "Äpfel" findet
      const has = (col) => `instr(fold(${col}), :q) > 0`;
      where.push(`(${has('r.title')} OR ${has('r.subtitle')} OR ${has('r.description')}
        OR EXISTS (SELECT 1 FROM ingredients i JOIN goods g ON g.id = i.ref_good
                   WHERE i.recipe_id = r.id AND ${has('g.name')})
        OR EXISTS (SELECT 1 FROM tags t WHERE t.recipe_id = r.id AND ${has('t.name')}))`);
      params.q = fold(q);
    }
    if (tag) {
      where.push('EXISTS (SELECT 1 FROM tags t WHERE t.recipe_id = r.id AND fold(t.name) = :tag)');
      params.tag = fold(tag);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM recipes r ${whereSql}`).get(params).n;
    const rows = this.db
      .prepare(`SELECT r.* FROM recipes r ${whereSql} ORDER BY ${SORTS[sort] ?? SORTS.newest} LIMIT :limit OFFSET :offset`)
      .all({ ...params, limit, offset });

    return { items: rows.map((r) => this.#summary(r)), total, limit, offset };
  }

  get(id) {
    const row = this.db.prepare('SELECT * FROM recipes WHERE id = ?').get(id);
    if (!row) return null;
    const images = this.#images(id);
    return {
      ...this.#base(row, images),
      ingredients: this.db
        .prepare('SELECT * FROM ingredients WHERE recipe_id = ? ORDER BY position')
        .all(id)
        .map((row) => this.#ingredientDto(row)),
      steps: this.db
        .prepare(`SELECT * FROM steps WHERE recipe_id = ? ORDER BY ${STEP_ORDER}`)
        .all(id)
        .map(stepDto),
      images,
    };
  }

  exists(id) {
    return !!this.db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(id);
  }

  tags() {
    return this.db
      .prepare('SELECT MIN(name) AS name, COUNT(*) AS count FROM tags GROUP BY fold(name) ORDER BY count DESC, fold(name)')
      .all()
      .map((t) => ({ name: t.name, count: t.count }));
  }

  // ---------- Schreiben ----------

  create(input) {
    return transaction(this.db, () => {
      const ts = now();
      const { lastInsertRowid } = this.db
        .prepare(`INSERT INTO recipes (title, subtitle, description, status, servings, prep_minutes, working_minutes,
                                       wait_minutes, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(input.title, input.subtitle ?? null, input.description ?? null, input.status ?? null, input.servings ?? null,
          input.prepMinutes ?? null, input.workingMinutes ?? null, input.waitMinutes ?? null, ts, ts);
      const id = Number(lastInsertRowid);
      if (input.coverImageId != null) this.#assertImageOfRecipe(id, input.coverImageId);
      this.#replaceTags(id, input);
      return id;
    });
  }

  /** Aktualisiert nur die übergebenen Felder. tags wird komplett ersetzt. */
  update(id, input) {
    return transaction(this.db, () => {
      const columns = {
        title: 'title', subtitle: 'subtitle', description: 'description', status: 'status', servings: 'servings',
        prepMinutes: 'prep_minutes', workingMinutes: 'working_minutes', waitMinutes: 'wait_minutes', coverImageId: 'cover_image_id',
      };
      if (input.coverImageId != null) this.#assertImageOfRecipe(id, input.coverImageId);

      const sets = [];
      const values = [];
      for (const [key, col] of Object.entries(columns)) {
        if (Object.hasOwn(input, key)) {
          sets.push(`${col} = ?`);
          values.push(input[key] ?? null);
        }
      }
      sets.push('updated_at = ?');
      values.push(now());
      this.db.prepare(`UPDATE recipes SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
      this.#replaceTags(id, input);
    });
  }

  /** Was verweist noch auf das Rezept? Leere Liste = darf gelöscht werden. */
  references(id) {
    const count = (table) => this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE recipe_id = ?`).get(id).n;
    const labels = { ingredients: 'Zutaten', steps: 'Schritte', tags: 'Tags', images: 'Bilder' };
    return Object.entries(labels)
      .map(([field, label]) => ({ field, count: count(field), label }))
      .filter((r) => r.count > 0)
      .map((r) => ({ field: r.field, message: `${r.count} ${r.label} verweisen noch auf das Rezept` }));
  }

  /**
   * Löscht ein Rezept – aber nur, wenn nichts mehr darauf verweist.
   * Gibt false zurück, wenn es das Rezept nicht gibt.
   */
  delete(id) {
    return transaction(this.db, () => {
      if (!this.exists(id)) return false;
      const refs = this.references(id);
      if (refs.length) {
        throw conflict('Rezept kann nicht gelöscht werden, solange noch Zutaten, Schritte, Tags oder Bilder daran hängen', refs);
      }
      this.db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
      return true;
    });
  }

  // ---------- Bilder ----------

  listImages(recipeId) {
    return this.#images(recipeId);
  }

  getImage(recipeId, imageId) {
    const row = this.db.prepare('SELECT * FROM images WHERE id = ? AND recipe_id = ?').get(imageId, recipeId);
    return row ? imageDto(row) : null;
  }

  addImage(recipeId, { filename, originalName, mimeType, size, caption }) {
    return transaction(this.db, () => {
      const { next } = this.db
        .prepare('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM images WHERE recipe_id = ?')
        .get(recipeId);
      const { lastInsertRowid } = this.db
        .prepare(`INSERT INTO images (recipe_id, filename, original_name, mime_type, size, caption, position, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(recipeId, filename, originalName ?? null, mimeType, size, caption ?? null, next, now());
      this.#touch(recipeId);
      return Number(lastInsertRowid);
    });
  }

  updateImage(recipeId, imageId, { caption, position }) {
    transaction(this.db, () => {
      if (caption !== undefined) {
        this.db.prepare('UPDATE images SET caption = ? WHERE id = ?').run(caption, imageId);
      }
      if (position != null) {
        const ids = this.db
          .prepare('SELECT id FROM images WHERE recipe_id = ? AND id != ? ORDER BY position')
          .all(recipeId, imageId)
          .map((r) => r.id);
        ids.splice(Math.min(position, ids.length + 1) - 1, 0, imageId);
        this.#renumberImages(ids);
      }
      this.#touch(recipeId);
    });
  }

  /** Löscht ein Bild und gibt dessen Dateinamen zurück. */
  deleteImage(recipeId, imageId) {
    return transaction(this.db, () => {
      const row = this.db.prepare('SELECT filename FROM images WHERE id = ? AND recipe_id = ?').get(imageId, recipeId);
      if (!row) return null;
      const isCover = this.db.prepare('SELECT 1 FROM recipes WHERE id = ? AND cover_image_id = ?').get(recipeId, imageId);
      if (isCover) {
        throw conflict('Bild ist das Titelbild des Rezepts und kann nicht gelöscht werden', [
          { field: 'coverImageId', message: 'zuerst am Rezept ein anderes Titelbild setzen oder coverImageId auf null' },
        ]);
      }
      this.db.prepare('DELETE FROM images WHERE id = ?').run(imageId);
      this.#renumberImages(
        this.db.prepare('SELECT id FROM images WHERE recipe_id = ? ORDER BY position').all(recipeId).map((r) => r.id),
      );
      this.#touch(recipeId);
      return row.filename;
    });
  }

  // ---------- Zutaten ----------

  getIngredient(recipeId, ingredientId) {
    const row = this.db.prepare('SELECT * FROM ingredients WHERE id = ? AND recipe_id = ?').get(ingredientId, recipeId);
    return row ? this.#ingredientDto(row) : null;
  }

  createIngredient(recipeId, input) {
    return transaction(this.db, () => {
      this.#assertGoods(input.goodId, input.commonReplacementIds ?? []);
      const reps = this.#replacementValues(input.commonReplacementIds ?? []);
      const { lastInsertRowid } = this.db
        .prepare(`INSERT INTO ingredients (recipe_id, position, ref_good, amount, unit, note, ${REPLACEMENT_COLS.join(', ')})
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(recipeId, this.#nextPosition('ingredients', recipeId), input.goodId,
          input.amount ?? null, input.unit ?? null, input.note ?? null, ...reps);
      const id = Number(lastInsertRowid);
      this.#place('ingredients', recipeId, id, input.position);
      this.#touch(recipeId);
      return id;
    });
  }

  updateIngredient(recipeId, ingredientId, input) {
    transaction(this.db, () => {
      const row = this.db.prepare('SELECT * FROM ingredients WHERE id = ?').get(ingredientId);
      const goodId = input.goodId ?? row.ref_good;
      const replacementIds = input.commonReplacementIds ?? REPLACEMENT_COLS.map((c) => row[c]).filter((v) => v != null);
      this.#assertGoods(goodId, replacementIds);

      const sets = ['ref_good = ?', ...REPLACEMENT_COLS.map((c) => `${c} = ?`)];
      const values = [goodId, ...this.#replacementValues(replacementIds)];
      for (const key of ['amount', 'unit', 'note']) {
        if (Object.hasOwn(input, key)) {
          sets.push(`${key} = ?`);
          values.push(input[key] ?? null);
        }
      }
      this.db.prepare(`UPDATE ingredients SET ${sets.join(', ')} WHERE id = ?`).run(...values, ingredientId);
      if (input.position != null) this.#place('ingredients', recipeId, ingredientId, input.position);
      this.#touch(recipeId);
    });
  }

  /** Gibt false zurück, wenn es die Zutat (an diesem Rezept) nicht gibt. */
  deleteIngredient(recipeId, ingredientId) {
    return this.#deleteChild('ingredients', recipeId, ingredientId);
  }

  // ---------- Schritte ----------

  getStep(recipeId, stepId) {
    const row = this.db.prepare('SELECT * FROM steps WHERE id = ? AND recipe_id = ?').get(stepId, recipeId);
    return row ? stepDto(row) : null;
  }

  /**
   * Neuer Schritt. position > 0: Arbeitsschritt an dieser Stelle, < 0: Vorbereitung an dieser Stelle.
   * Ohne position: ans Ende der Arbeitsschritte bzw. (preparation = true) der Vorbereitungen.
   */
  createStep(recipeId, input) {
    return transaction(this.db, () => {
      const sign = input.position != null ? Math.sign(input.position) : input.preparation ? -1 : 1;
      const end = sign * (this.#stepCount(recipeId, sign) + 1);
      const { lastInsertRowid } = this.db
        .prepare('INSERT INTO steps (recipe_id, position, title, text) VALUES (?, ?, ?, ?)')
        .run(recipeId, end, input.title ?? null, input.text);
      const id = Number(lastInsertRowid);
      if (input.position != null) this.#placeStep(recipeId, id, input.position);
      this.#touch(recipeId);
      return id;
    });
  }

  /** Ändert Texte; position (mit Vorzeichen) oder preparation verschiebt – auch zwischen den Gruppen. */
  updateStep(recipeId, stepId, input) {
    transaction(this.db, () => {
      for (const key of ['title', 'text']) {
        if (Object.hasOwn(input, key)) this.db.prepare(`UPDATE steps SET ${key} = ? WHERE id = ?`).run(input[key] ?? null, stepId);
      }
      let target = input.position;
      if (target == null && input.preparation != null) {
        const current = this.db.prepare('SELECT position FROM steps WHERE id = ?').get(stepId).position;
        const sign = input.preparation ? -1 : 1;
        if (Math.sign(current) !== sign) target = sign * (this.#stepCount(recipeId, sign) + 1);
      }
      if (target != null) this.#placeStep(recipeId, stepId, target);
      this.#touch(recipeId);
    });
  }

  deleteStep(recipeId, stepId) {
    return this.#deleteChild('steps', recipeId, stepId);
  }

  // ---------- Waren ----------

  listGoods({ q, limit = 100, offset = 0 } = {}) {
    const where = q ? 'WHERE instr(fold(name), :q) > 0' : '';
    const params = q ? { q: fold(q) } : {};
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM goods ${where}`).get(params).n;
    const items = this.db
      .prepare(`SELECT * FROM goods ${where} ORDER BY sort_key(name), id LIMIT :limit OFFSET :offset`)
      .all({ ...params, limit, offset })
      .map(goodDto);
    return { items, total, limit, offset };
  }

  /**
   * Änderungslog, neueste zuerst. who filtert exakt (Groß-/Kleinschreibung egal), recipe nach Rezept.
   * recipeTitle ist der aktuelle Titel – null, wenn das Rezept inzwischen gelöscht ist.
   */
  listChanges({ who, recipe, limit = 100, offset = 0 } = {}) {
    const conds = [];
    const params = {};
    if (who) { conds.push('fold(c.who) = :who'); params.who = fold(who); }
    if (recipe) { conds.push('c.ref_recipe = :recipe'); params.recipe = recipe; }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM changes c ${where}`).get(params).n;
    const items = this.db
      .prepare(`SELECT c.*, r.title AS recipe_title FROM changes c LEFT JOIN recipes r ON r.id = c.ref_recipe
                ${where} ORDER BY c.id DESC LIMIT :limit OFFSET :offset`)
      .all({ ...params, limit, offset })
      .map((r) => ({ id: r.id, time: r.time, apicall: r.apicall, who: r.who, refRecipe: r.ref_recipe, recipeTitle: r.recipe_title }));
    return { items, total, limit, offset };
  }

  getGood(id) {
    const row = this.db.prepare('SELECT * FROM goods WHERE id = ?').get(id);
    return row ? goodDto(row) : null;
  }

  createGood(input) {
    return transaction(this.db, () => {
      this.#assertGoodNameFree(input.name);
      const { lastInsertRowid } = this.db
        .prepare('INSERT INTO goods (name, description) VALUES (?, ?)')
        .run(input.name, input.description ?? null);
      return Number(lastInsertRowid);
    });
  }

  updateGood(id, input) {
    transaction(this.db, () => {
      if (input.name !== undefined) {
        this.#assertGoodNameFree(input.name, id);
        this.db.prepare('UPDATE goods SET name = ? WHERE id = ?').run(input.name, id);
      }
      if (Object.hasOwn(input, 'description')) {
        this.db.prepare('UPDATE goods SET description = ? WHERE id = ?').run(input.description ?? null, id);
      }
    });
  }

  /** Löscht eine Ware – nur, wenn keine Zutat darauf verweist. false = gibt es nicht. */
  deleteGood(id) {
    return transaction(this.db, () => {
      if (!this.getGood(id)) return false;
      const asGood = this.db.prepare('SELECT COUNT(*) AS n FROM ingredients WHERE ref_good = ?').get(id).n;
      const asReplacement = this.db
        .prepare(`SELECT COUNT(*) AS n FROM ingredients WHERE ${REPLACEMENT_COLS.map((c) => `${c} = :id`).join(' OR ')}`)
        .get({ id }).n;
      const details = [];
      if (asGood) details.push({ field: 'ingredients', message: `${asGood} Zutaten verwenden die Ware` });
      if (asReplacement) details.push({ field: 'commonReplacements', message: `${asReplacement} Zutaten nennen die Ware als Ersatz` });
      if (details.length) throw conflict('Ware kann nicht gelöscht werden, solange Zutaten darauf verweisen', details);
      this.db.prepare('DELETE FROM goods WHERE id = ?').run(id);
      return true;
    });
  }

  // ---------- intern ----------

  #ingredientDto(row) {
    const ref = (id) => {
      const g = this.db.prepare('SELECT id, name FROM goods WHERE id = ?').get(id);
      return { id: g.id, name: g.name };
    };
    return {
      id: row.id,
      position: row.position,
      good: ref(row.ref_good),
      amount: row.amount,
      unit: row.unit,
      note: row.note,
      commonReplacements: REPLACEMENT_COLS.map((c) => row[c]).filter((v) => v != null).map(ref),
    };
  }

  /** Ersatz-IDs auf genau 4 Spaltenwerte bringen (Rest null) */
  #replacementValues(ids) {
    return REPLACEMENT_COLS.map((_, i) => ids[i] ?? null);
  }

  /** Prüft, dass Ware und Ersatz-Waren existieren und der Ersatz nicht die Ware selbst ist. */
  #assertGoods(goodId, replacementIds) {
    const errors = [];
    const exists = this.db.prepare('SELECT 1 FROM goods WHERE id = ?');
    if (!exists.get(goodId)) errors.push({ field: 'goodId', message: `Ware ${goodId} gibt es nicht` });
    replacementIds.forEach((rid, i) => {
      if (!exists.get(rid)) errors.push({ field: `commonReplacementIds[${i}]`, message: `Ware ${rid} gibt es nicht` });
      else if (rid === goodId) errors.push({ field: `commonReplacementIds[${i}]`, message: 'darf nicht die Ware selbst sein' });
    });
    if (errors.length) throw badRequest('Ungültige Eingabe', errors);
  }

  #assertGoodNameFree(name, exceptId = null) {
    const row = this.db.prepare('SELECT id FROM goods WHERE name = ? AND id IS NOT ?').get(name, exceptId);
    if (row) throw conflict('Ware existiert bereits', [{ field: 'name', message: `„${name}“ gibt es schon (id ${row.id})` }]);
  }

  #stepCount(recipeId, sign) {
    return this.db.prepare(`SELECT COUNT(*) AS n FROM steps WHERE recipe_id = ? AND ${sign < 0 ? 'position < 0' : 'position > 0'}`)
      .get(recipeId).n;
  }

  /**
   * Nummeriert Arbeitsschritte (1, 2, …) und Vorbereitungen (-1, -2, …) lückenlos neu.
   * Mit id/target wird der Schritt vorher an die Zielstelle gebracht (Vorzeichen = Gruppe).
   */
  #placeStep(recipeId, id = null, target = null) {
    const rows = this.db.prepare(`SELECT id, position FROM steps WHERE recipe_id = ? ORDER BY ${STEP_ORDER}`).all(recipeId);
    const others = rows.filter((r) => r.id !== id);
    const work = others.filter((r) => r.position > 0).map((r) => r.id);
    const prep = others.filter((r) => r.position < 0).map((r) => r.id);
    if (id != null && target != null) {
      const group = target > 0 ? work : prep;
      group.splice(Math.min(Math.abs(target), group.length + 1) - 1, 0, id);
    }
    // Positionen sind je Rezept eindeutig: erst aus dem Weg schieben, dann final setzen
    const park = this.db.prepare('UPDATE steps SET position = 1000000 + id WHERE id = ?');
    const upd = this.db.prepare('UPDATE steps SET position = ? WHERE id = ?');
    for (const r of rows) park.run(r.id);
    work.forEach((sid, i) => upd.run(i + 1, sid));
    prep.forEach((sid, i) => upd.run(-(i + 1), sid));
  }

  #deleteChild(table, recipeId, id) {
    return transaction(this.db, () => {
      const row = this.db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND recipe_id = ?`).get(id, recipeId);
      if (!row) return false;
      this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      if (table === 'steps') this.#placeStep(recipeId);
      else this.#place(table, recipeId);
      this.#touch(recipeId);
      return true;
    });
  }

  #images(recipeId) {
    return this.db
      .prepare('SELECT * FROM images WHERE recipe_id = ? ORDER BY position')
      .all(recipeId)
      .map(imageDto);
  }

  #base(row, images) {
    const cover = images.find((i) => i.id === row.cover_image_id) ?? images[0] ?? null;
    // Gesamtzeit = Arbeitszeit + Wartezeit; die Vorbereitung ist Teil der Arbeitszeit
    const parts = [row.working_minutes, row.wait_minutes];
    const total = parts.every((m) => m == null) ? null : parts.reduce((sum, m) => sum + (m ?? 0), 0);
    return {
      id: row.id,
      title: row.title,
      subtitle: row.subtitle,
      description: row.description,
      status: row.status,
      servings: row.servings,
      prepMinutes: row.prep_minutes,
      workingMinutes: row.working_minutes,
      waitMinutes: row.wait_minutes,
      totalMinutes: total,
      tags: this.db.prepare('SELECT name FROM tags WHERE recipe_id = ? ORDER BY rowid').all(row.id).map((t) => t.name),
      coverImageId: row.cover_image_id,
      coverImage: cover && { id: cover.id, url: cover.url, caption: cover.caption },
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  #summary(row) {
    const images = this.#images(row.id);
    const { coverImageId, ...base } = this.#base(row, images);
    return { ...base, imageCount: images.length };
  }

  #replaceTags(id, input) {
    if (!input.tags) return;
    this.db.prepare('DELETE FROM tags WHERE recipe_id = ?').run(id);
    const ins = this.db.prepare('INSERT INTO tags (recipe_id, name) VALUES (?, ?)');
    for (const t of input.tags) ins.run(id, t);
  }

  #assertImageOfRecipe(recipeId, imageId) {
    if (!this.db.prepare('SELECT 1 FROM images WHERE id = ? AND recipe_id = ?').get(imageId, recipeId)) {
      throw badRequest('Ungültige Eingabe', [{ field: 'coverImageId', message: 'Bild gehört nicht zu diesem Rezept' }]);
    }
  }

  #renumberImages(ids) {
    this.#renumber('images', ids);
  }

  /** Setzt die Positionen in table auf 1..n in der Reihenfolge von ids. */
  #renumber(table, ids) {
    // Positionen sind je Rezept eindeutig: erst aus dem Weg schieben, dann final setzen
    const park = this.db.prepare(`UPDATE ${table} SET position = position + 1000000 WHERE id = ?`);
    const upd = this.db.prepare(`UPDATE ${table} SET position = ? WHERE id = ?`);
    for (const id of ids) park.run(id);
    ids.forEach((id, idx) => upd.run(idx + 1, id));
  }

  /**
   * Bringt einen Eintrag (Zutat/Schritt) an die gewünschte Stelle und nummeriert lückenlos neu.
   * position = undefined lässt die Reihenfolge, wie sie ist (nur Lücken werden geschlossen).
   */
  #place(table, recipeId, id, position) {
    const ids = this.db.prepare(`SELECT id FROM ${table} WHERE recipe_id = ? ORDER BY position`).all(recipeId).map((r) => r.id);
    if (id != null && position != null) {
      ids.splice(ids.indexOf(id), 1);
      ids.splice(Math.min(position, ids.length + 1) - 1, 0, id);
    }
    this.#renumber(table, ids);
  }

  #nextPosition(table, recipeId) {
    return this.db.prepare(`SELECT COALESCE(MAX(position), 0) + 1 AS next FROM ${table} WHERE recipe_id = ?`).get(recipeId).next;
  }

  #touch(recipeId) {
    this.db.prepare('UPDATE recipes SET updated_at = ? WHERE id = ?').run(now(), recipeId);
  }
}
