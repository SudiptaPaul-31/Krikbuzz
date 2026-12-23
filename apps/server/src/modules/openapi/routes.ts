// GET /api/openapi.json (API.md §1.1): the generated document, cached for an hour.
import { Router } from 'express';
import { openApiJson } from './document.js';

export function openApiRoutes({ version }: { version: string }): Router {
  const router = Router();
  router.get('/openapi.json', (_req, res) => {
    res
      .set('Cache-Control', 'public, max-age=3600')
      .type('application/json')
      .send(openApiJson(version));
  });
  return router;
}
