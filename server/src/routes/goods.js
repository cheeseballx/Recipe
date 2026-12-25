import { Router } from 'express';
import { notFound } from '../errors.js';
import { parseId, parseGoodInput, parsePaging } from '../validation.js';

/**
 * Waren: /api/goods
 * @param {{ repo: import('../repository.js').RecipeRepository }} deps
 */
export function goodsRouter({ repo }) {
  const router = Router();

  router.get('/', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : undefined;
    const { limit, offset } = parsePaging(req.query, { defaultLimit: 100, maxLimit: 500 });
    res.json(repo.listGoods({ q: q || undefined, limit, offset }));
  });

  router.post('/', (req, res) => {
    const id = repo.createGood(parseGoodInput(req.body));
    res.status(201).location(`${req.baseUrl}/${id}`).json(repo.getGood(id));
  });

  router.patch('/:goodId', (req, res) => {
    const id = parseId(req.params.goodId, 'Waren-ID');
    if (!repo.getGood(id)) throw notFound('Ware');
    repo.updateGood(id, parseGoodInput(req.body, { partial: true }));
    res.json(repo.getGood(id));
  });

  // Löschen nur, wenn keine Zutat mehr auf die Ware verweist (sonst 409)
  router.delete('/:goodId', (req, res) => {
    if (!repo.deleteGood(parseId(req.params.goodId, 'Waren-ID'))) throw notFound('Ware');
    res.status(204).end();
  });

  return router;
}
