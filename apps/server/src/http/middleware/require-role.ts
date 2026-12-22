// Role guard (AUTHENTICATION.md §7). Runs after requireAuth; req.user.role comes from the database.
import type { Role } from '@krikbuzz/shared';
import type { RequestHandler } from 'express';
import { AppError } from '../errors.js';
import { unauthorized } from './require-auth.js';

export const requireRole =
  (role: Role): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) throw unauthorized();
    if (req.user.role !== role) {
      req.log.info({ msg: 'auth_forbidden', userId: req.user.id, route: req.originalUrl });
      throw new AppError('FORBIDDEN', "You don't have access to this.");
    }
    next();
  };
