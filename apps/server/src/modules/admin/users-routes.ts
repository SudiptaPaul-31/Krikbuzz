// GET and DELETE /api/admin/users (API.md §4.11, AUTHENTICATION.md §8.3). Moderation only: listing
// accounts and removing an abusive fan are the only admin powers over people.
import { AdminUsersQuery } from '@krikbuzz/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { AuthMiddleware } from '../../http/middleware/require-auth.js';
import { requireRole } from '../../http/middleware/require-role.js';
import { inputOf, validate } from '../../http/validate.js';
import type { AuthService } from '../auth/service.js';

const Params = z.object({ id: z.uuid('No such user.') });

export function adminUsersRoutes({
  service,
  auth,
}: {
  service: AuthService;
  auth: AuthMiddleware;
}): Router {
  const router = Router();
  router.use('/admin', auth.requireAuth, requireRole('admin'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/admin/users', validate({ query: AdminUsersQuery }), async (_req, res) => {
    const { query } = inputOf<{ query: typeof AdminUsersQuery }>(res);
    res.json(await service.listUsers(query));
  });

  router.delete('/admin/users/:id', validate({ params: Params }), async (req, res) => {
    const { params } = inputOf<{ params: typeof Params }>(res);
    await service.adminDeleteUser(req.user!.id, params.id);
    res.status(204).end();
  });

  return router;
}
