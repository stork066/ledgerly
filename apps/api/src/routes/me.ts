import { Router } from 'express';
import { notFound, unauthorized } from '../errors.ts';
import type { UserStore } from '../users/userStore.ts';

export function meRoutes(users: UserStore): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    if (!req.user) throw unauthorized();
    const profile = await users.getProfile(req.user.id);
    if (!profile) throw notFound('User profile not found');
    // Roles come from the token just verified, not from the database cache.
    res.json({ ...profile, roles: req.user.roles });
  });

  return router;
}
