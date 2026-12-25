import fs from 'node:fs';
import express from 'express';
import { ApiError } from './errors.js';
import { RecipeRepository } from './repository.js';
import { recipesRouter } from './routes/recipes.js';
import { imagesRouter } from './routes/images.js';
import { ingredientsRouter } from './routes/ingredients.js';
import { stepsRouter } from './routes/steps.js';
import { recipeIdFromPath } from './db.js';
import { changesRouter } from './routes/changes.js';
import { goodsRouter } from './routes/goods.js';
import { loadOpenApi } from './openapi.js';

/**
 * Baut die Express-App. Wird von index.js und den Tests verwendet.
 * @param {{ db: import('node:sqlite').DatabaseSync, images: import('./images.js').ImageStore,
 *           maxImageBytes?: number, corsOrigins?: string[], frontendDir?: string }} options
 */
export function createApp({ db, images, maxImageBytes = 10 * 1024 * 1024, corsOrigins = [], frontendDir }) {
  const app = express();
  const repo = new RecipeRepository(db);
  const openapi = loadOpenApi();

  app.disable('x-powered-by');
  app.set('json spaces', 2);

  // Minimal-CORS, damit ein späteres Frontend (z. B. Vite auf :5173) zugreifen kann
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (corsOrigins.includes('*') || corsOrigins.includes(origin))) {
      res.set('Access-Control-Allow-Origin', corsOrigins.includes('*') ? '*' : origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Content-Type, X-User');
      res.set('Access-Control-Expose-Headers', 'Location');
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  // Änderungslog: jeder erfolgreiche ändernde API-Aufruf landet in der Tabelle changes
  const logChange = db.prepare('INSERT INTO changes (time, apicall, who, ref_recipe) VALUES (?, ?, ?, ?)');
  app.use('/api', (req, res, next) => {
    if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
      const path = req.originalUrl.split('?')[0];
      const apicall = `${req.method} ${path}`;
      const who = String(req.get('X-User') ?? '').trim().slice(0, 100) || null;
      res.on('finish', () => {
        if (res.statusCode >= 400) return;
        // Rezept aus dem Pfad; beim Anlegen (POST /api/recipes) aus dem Location-Header der Antwort
        const recipe = recipeIdFromPath(path) ?? recipeIdFromPath(String(res.get('Location') ?? ''));
        try {
          logChange.run(new Date().toISOString(), apicall, who, recipe);
        } catch (err) {
          console.error('Änderungslog fehlgeschlagen:', apicall, err);
        }
      });
    }
    next();
  });

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.get('/api/openapi.yaml', (req, res) => res.type('application/yaml; charset=utf-8').send(openapi.yaml));
  app.get('/api/openapi.json', (req, res) => res.json(openapi.json));
  app.get('/api/tags', (req, res) => res.json(repo.tags()));
  app.use('/api/recipes/:id/images', imagesRouter({ repo, images, maxImageBytes }));
  app.use('/api/recipes/:id/ingredients', ingredientsRouter({ repo }));
  app.use('/api/recipes/:id/steps', stepsRouter({ repo }));
  app.use('/api/goods', goodsRouter({ repo }));
  app.use('/api/changes', changesRouter({ repo }));
  app.use('/api/recipes', recipesRouter({ repo }));

  // Hochgeladene Bilder ausliefern
  app.use('/uploads', express.static(images.dir, {
    immutable: true,
    maxAge: '365d',
    fallthrough: false,
    setHeaders: (res) => res.set('X-Content-Type-Options', 'nosniff'),
  }));

  // Frontend (statische Dateien, ohne Build-Schritt). no-cache: Browser fragt nach, ob es Neues gibt (ETag)
  if (frontendDir && fs.existsSync(`${frontendDir}/index.html`)) {
    app.use(express.static(frontendDir, { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  }

  app.use('/api', (req, res, next) => next(new ApiError(404, 'not_found', `Route ${req.method} ${req.originalUrl} existiert nicht`)));

  // Zentrale Fehlerbehandlung – alle Fehler als { error: { code, message, details? } }
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let apiErr = err;
    if (!(err instanceof ApiError)) {
      if (err.type === 'entity.parse.failed') apiErr = new ApiError(400, 'invalid_json', 'Request-Body ist kein gültiges JSON');
      else if (err.type === 'entity.too.large') apiErr = new ApiError(413, 'payload_too_large', 'Request-Body ist zu groß');
      // Sicherheitsnetz: Regel der Datenbank verletzt (FOREIGN KEY, CHECK, UNIQUE)
      else if (err.code === 'ERR_SQLITE_ERROR' && (err.errcode & 0xff) === 19) {
        apiErr = new ApiError(409, 'conflict', 'Änderung verletzt eine Regel der Datenbank', [{ field: 'database', message: err.errstr ?? err.message }]);
      }
      else if (err.status === 404 || err.statusCode === 404) apiErr = new ApiError(404, 'not_found', 'Datei nicht gefunden');
      else {
        console.error(err);
        apiErr = new ApiError(500, 'internal_error', 'Interner Serverfehler');
      }
    }
    res.status(apiErr.status).json({
      error: { code: apiErr.code, message: apiErr.message, ...(apiErr.details && { details: apiErr.details }) },
    });
  });

  return app;
}
