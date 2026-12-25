import { Router } from 'express';
import { notFound } from '../errors.js';
import { parseId, parseIngredientInput } from '../validation.js';

/**
 * Zutaten eines Rezepts: /api/recipes/:id/ingredients
 * @param {{ repo: import('../repository.js').RecipeRepository }} deps
 */
export function ingredientsRouter({ repo }) {
  const router = Router({ mergeParams: true });

  const recipeId = (req) => {
    const id = parseId(req.params.id);
    if (!repo.exists(id)) throw notFound('Rezept');
    return id;
  };
  const ingredientId = (req, rid) => {
    const id = parseId(req.params.ingredientId, 'Zutaten-ID');
    if (!repo.getIngredient(rid, id)) throw notFound('Zutat');
    return id;
  };

  router.post('/', (req, res) => {
    const rid = recipeId(req);
    const id = repo.createIngredient(rid, parseIngredientInput(req.body));
    res.status(201).location(`${req.baseUrl}/${id}`).json(repo.getIngredient(rid, id));
  });

  router.patch('/:ingredientId', (req, res) => {
    const rid = recipeId(req);
    const id = ingredientId(req, rid);
    repo.updateIngredient(rid, id, parseIngredientInput(req.body, { partial: true }));
    res.json(repo.getIngredient(rid, id));
  });

  router.delete('/:ingredientId', (req, res) => {
    const rid = recipeId(req);
    if (!repo.deleteIngredient(rid, parseId(req.params.ingredientId, 'Zutaten-ID'))) throw notFound('Zutat');
    res.status(204).end();
  });

  return router;
}
