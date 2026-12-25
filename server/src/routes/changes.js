import { Router } from 'express';
import { parsePaging } from '../validation.js';

/**
 * Änderungslog lesen: /api/changes (neueste zuerst)
 * @param {{ repo: import('../repository.js').RecipeRepository }} deps
 */
export function changesRouter({ repo }) {
  const router = Router();
  router.get('/', (req, res) => {
    const who = typeof req.query.who === 'string' ? req.query.who.trim() : undefined;
    const { limit, offset } = parsePaging(req.query, { defaultLimit: 100, maxLimit: 500 });
    res.json(repo.listChanges({ who: who || undefined, limit, offset }));
  });
  return router;
}
