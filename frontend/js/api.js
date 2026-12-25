// Dünne Hülle um fetch für die Rezepte-API.
// Fehler der API ({ error: { code, message, details } }) werden als ApiError geworfen.

export class ApiError extends Error {
  constructor(status, error) {
    super(error?.message ?? `HTTP ${status}`);
    this.status = status;
    this.code = error?.code;
    this.details = error?.details ?? [];
  }

  /** Lesbarer Text inkl. Details, z. B. für eine Fehlermeldung im Formular */
  get text() {
    return [this.message, ...this.details.map((d) => `${d.field}: ${d.message}`)].join('\n');
  }
}

async function request(method, url, body) {
  const init = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error);
  return data;
}

const qs = (params) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

const R = '/api/recipes';

export const api = {
  // Rezepte
  listRecipes: (params) => request('GET', `${R}${qs(params)}`),
  getRecipe: (id) => request('GET', `${R}/${id}`),
  createRecipe: (data) => request('POST', R, data),
  updateRecipe: (id, data) => request('PATCH', `${R}/${id}`, data),
  deleteRecipe: (id) => request('DELETE', `${R}/${id}`),
  tags: () => request('GET', '/api/tags'),

  // Zutaten
  addIngredient: (rid, data) => request('POST', `${R}/${rid}/ingredients`, data),
  updateIngredient: (rid, id, data) => request('PATCH', `${R}/${rid}/ingredients/${id}`, data),
  deleteIngredient: (rid, id) => request('DELETE', `${R}/${rid}/ingredients/${id}`),

  // Schritte
  addStep: (rid, data) => request('POST', `${R}/${rid}/steps`, data),
  updateStep: (rid, id, data) => request('PATCH', `${R}/${rid}/steps/${id}`, data),
  deleteStep: (rid, id) => request('DELETE', `${R}/${rid}/steps/${id}`),

  // Bilder
  uploadImages: (rid, files, caption) => {
    const form = new FormData();
    for (const f of files) form.append('image', f);
    if (caption) form.append('caption', caption);
    return request('POST', `${R}/${rid}/images`, form);
  },
  updateImage: (rid, id, data) => request('PATCH', `${R}/${rid}/images/${id}`, data),
  deleteImage: (rid, id) => request('DELETE', `${R}/${rid}/images/${id}`),

  // Waren
  listChanges: (params) => request('GET', `/api/changes${qs(params)}`),
  listGoods: (params) => request('GET', `/api/goods${qs(params)}`),
  createGood: (data) => request('POST', '/api/goods', data),
  updateGood: (id, data) => request('PATCH', `/api/goods/${id}`, data),
  deleteGood: (id) => request('DELETE', `/api/goods/${id}`),
};
