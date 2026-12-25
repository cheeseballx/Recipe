import { badRequest } from './errors.js';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function text(errors, field, value, { required = false, max = 1000 } = {}) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    if (required) errors.push({ field, message: 'ist ein Pflichtfeld' });
    return null;
  }
  if (typeof value !== 'string') {
    errors.push({ field, message: 'muss ein Text sein' });
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length > max) errors.push({ field, message: `darf höchstens ${max} Zeichen lang sein` });
  return trimmed;
}

function integer(errors, field, value, { min = 0, max = 1_000_000 } = {}) {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'string' ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) {
    errors.push({ field, message: `muss eine ganze Zahl zwischen ${min} und ${max} sein` });
    return null;
  }
  return n;
}

function number(errors, field, value) {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'string' ? Number(value.replace(',', '.')) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
    errors.push({ field, message: 'muss eine positive Zahl sein' });
    return null;
  }
  return n;
}

function list(errors, field, value, max, mapItem) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    errors.push({ field, message: 'muss eine Liste sein' });
    return [];
  }
  if (value.length > max) errors.push({ field, message: `darf höchstens ${max} Einträge haben` });
  return value.slice(0, max).map((item, i) => mapItem(item, `${field}[${i}]`));
}

const RECIPE_FIELDS = [
  'title', 'subtitle', 'description', 'status', 'servings', 'prepMinutes', 'workingMinutes', 'waitMinutes',
  'tags', 'coverImageId',
];
// Felder aus einer Antwort: werden angenommen und ignoriert (Zutaten/Schritte haben eigene Endpunkte)
const READ_ONLY_FIELDS = ['id', 'ingredients', 'steps', 'images', 'coverImage', 'createdAt', 'updatedAt', 'totalMinutes'];

/**
 * Prüft und normalisiert einen Rezept-Body.
 * partial = true (PATCH): nur übergebene Felder werden zurückgegeben.
 */
export function parseRecipeInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) throw badRequest('Request-Body muss ein JSON-Objekt sein');

  const errors = [];
  const unknown = Object.keys(body).filter((k) => !RECIPE_FIELDS.includes(k) && !READ_ONLY_FIELDS.includes(k));
  for (const k of unknown) errors.push({ field: k, message: 'unbekanntes Feld' });

  const has = (k) => !partial || Object.hasOwn(body, k);
  const out = {};

  if (has('title')) out.title = text(errors, 'title', body.title, { required: true, max: 200 });
  if (has('subtitle')) out.subtitle = text(errors, 'subtitle', body.subtitle, { max: 300 });
  if (has('description')) out.description = text(errors, 'description', body.description, { max: 20_000 });
  if (has('status')) out.status = text(errors, 'status', body.status, { max: 100 });
  if (has('servings')) out.servings = integer(errors, 'servings', body.servings, { min: 1, max: 1000 });
  if (has('prepMinutes')) out.prepMinutes = integer(errors, 'prepMinutes', body.prepMinutes);
  if (has('workingMinutes')) out.workingMinutes = integer(errors, 'workingMinutes', body.workingMinutes);
  if (has('waitMinutes')) out.waitMinutes = integer(errors, 'waitMinutes', body.waitMinutes);
  if (has('coverImageId')) out.coverImageId = integer(errors, 'coverImageId', body.coverImageId, { min: 1, max: Number.MAX_SAFE_INTEGER });

  if (has('tags')) {
    const tags = list(errors, 'tags', body.tags, 30, (t, f) => text(errors, f, t, { required: true, max: 50 }));
    // Duplikate (case-insensitive) entfernen
    const seen = new Set();
    out.tags = tags.filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
  }

  if (errors.length) throw badRequest('Ungültige Eingabe', errors);
  return out;
}

/** Gemeinsamer Rahmen: Objekt prüfen, unbekannte Felder melden, Fehler sammeln. */
function parseObject(body, allowed, fn) {
  if (!isPlainObject(body)) throw badRequest('Request-Body muss ein JSON-Objekt sein');
  const errors = [];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) errors.push({ field: k, message: 'unbekanntes Feld' });
  const out = fn(errors);
  if (errors.length) throw badRequest('Ungültige Eingabe', errors);
  return out;
}

const MAX_ID = Number.MAX_SAFE_INTEGER;

/** Zutat für POST (partial = false, goodId Pflicht) oder PATCH (partial = true). */
export function parseIngredientInput(body, { partial = false } = {}) {
  const fields = ['goodId', 'amount', 'unit', 'note', 'commonReplacementIds', 'position'];
  return parseObject(body, fields, (errors) => {
    const has = (k) => Object.hasOwn(body, k);
    const out = {};
    if (!partial || has('goodId')) {
      out.goodId = integer(errors, 'goodId', body.goodId, { min: 1, max: MAX_ID });
      if (out.goodId == null && !errors.some((e) => e.field === 'goodId')) errors.push({ field: 'goodId', message: 'ist ein Pflichtfeld' });
    }
    if (has('amount')) out.amount = number(errors, 'amount', body.amount);
    if (has('unit')) out.unit = text(errors, 'unit', body.unit, { max: 50 });
    if (has('note')) out.note = text(errors, 'note', body.note, { max: 500 });
    if (has('commonReplacementIds')) {
      const ids = list(errors, 'commonReplacementIds', body.commonReplacementIds, 4,
        (v, f) => (v == null ? (errors.push({ field: f, message: 'muss eine Waren-ID sein' }), null)
          : integer(errors, f, v, { min: 1, max: MAX_ID })));
      ids.forEach((v, i) => {
        if (v != null && ids.indexOf(v) !== i) errors.push({ field: `commonReplacementIds[${i}]`, message: 'kommt doppelt vor' });
      });
      out.commonReplacementIds = ids;
    }
    if (has('position')) out.position = integer(errors, 'position', body.position, { min: 1, max: 10_000 }) ?? undefined;
    return out;
  });
}

/**
 * Schritt für POST (text Pflicht) oder PATCH.
 * position > 0 = Arbeitsschritt, < 0 = optionale Vorbereitung, 0 gibt es nicht.
 * preparation (true/false) wählt die Gruppe, wenn keine position angegeben ist.
 */
export function parseStepInput(body, { partial = false } = {}) {
  return parseObject(body, ['title', 'text', 'position', 'preparation'], (errors) => {
    const has = (k) => Object.hasOwn(body, k);
    const out = {};
    if (has('title')) out.title = text(errors, 'title', body.title, { max: 200 });
    if (!partial || has('text')) out.text = text(errors, 'text', body.text, { required: true, max: 10_000 });
    if (has('position') && body.position != null) {
      out.position = integer(errors, 'position', body.position, { min: -10_000, max: 10_000 }) ?? undefined;
      if (out.position === 0) {
        errors.push({ field: 'position', message: 'darf nicht 0 sein (> 0 Arbeitsschritt, < 0 Vorbereitung)' });
        out.position = undefined;
      }
    }
    if (has('preparation') && body.preparation != null) {
      if (typeof body.preparation !== 'boolean') errors.push({ field: 'preparation', message: 'muss true oder false sein' });
      else out.preparation = body.preparation;
    }
    if (out.position != null && out.preparation != null && (out.position < 0) !== out.preparation) {
      errors.push({ field: 'preparation', message: 'passt nicht zum Vorzeichen von position' });
    }
    return out;
  });
}

/** Ware für POST (name Pflicht) oder PATCH. */
export function parseGoodInput(body, { partial = false } = {}) {
  return parseObject(body, ['name', 'description'], (errors) => {
    const has = (k) => Object.hasOwn(body, k);
    const out = {};
    if (!partial || has('name')) out.name = text(errors, 'name', body.name, { required: true, max: 200 });
    if (has('description')) out.description = text(errors, 'description', body.description, { max: 2000 });
    return out;
  });
}

/** limit/offset aus der Query (mit Grenzen) */
export function parsePaging(query, { defaultLimit, maxLimit }) {
  const limit = query.limit === undefined ? defaultLimit : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) throw badRequest(`limit muss zwischen 1 und ${maxLimit} liegen`);
  if (!Number.isInteger(offset) || offset < 0) throw badRequest('offset muss >= 0 sein');
  return { limit, offset };
}

export function parseImageInput(body, { partial = true } = {}) {
  if (!isPlainObject(body)) throw badRequest('Request-Body muss ein JSON-Objekt sein');
  const errors = [];
  const out = {};
  const has = (k) => !partial || Object.hasOwn(body, k);
  if (has('caption')) out.caption = text(errors, 'caption', body.caption, { max: 500 });
  if (has('position')) out.position = integer(errors, 'position', body.position, { min: 1, max: 10_000 });
  for (const k of Object.keys(body)) {
    if (!['caption', 'position', 'id', 'url', 'filename', 'mimeType', 'size', 'createdAt', 'originalName'].includes(k)) {
      errors.push({ field: k, message: 'unbekanntes Feld' });
    }
  }
  if (errors.length) throw badRequest('Ungültige Eingabe', errors);
  return out;
}

export function parseId(value, what = 'ID') {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw badRequest(`${what} muss eine positive ganze Zahl sein`);
  return n;
}
