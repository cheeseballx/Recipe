import { Router } from 'express';
import { notFound } from '../errors.js';
import { parseId, parseStepInput } from '../validation.js';

/**
 * Arbeitsschritte eines Rezepts: /api/recipes/:id/steps
 * @param {{ repo: import('../repository.js').RecipeRepository }} deps
 */
export function stepsRouter({ repo }) {
  const router = Router({ mergeParams: true });

  const recipeId = (req) => {
    const id = parseId(req.params.id);
    if (!repo.exists(id)) throw notFound('Rezept');
    return id;
  };

  router.post('/', (req, res) => {
    const rid = recipeId(req);
    const id = repo.createStep(rid, parseStepInput(req.body));
    res.status(201).location(`${req.baseUrl}/${id}`).json(repo.getStep(rid, id));
  });

  router.patch('/:stepId', (req, res) => {
    const rid = recipeId(req);
    const id = parseId(req.params.stepId, 'Schritt-ID');
    if (!repo.getStep(rid, id)) throw notFound('Schritt');
    repo.updateStep(rid, id, parseStepInput(req.body, { partial: true }));
    res.json(repo.getStep(rid, id));
  });

  router.delete('/:stepId', (req, res) => {
    const rid = recipeId(req);
    if (!repo.deleteStep(rid, parseId(req.params.stepId, 'Schritt-ID'))) throw notFound('Schritt');
    res.status(204).end();
  });

  return router;
}
