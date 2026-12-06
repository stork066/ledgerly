import { Router } from 'express';
import type { PrismaClient } from '../db.ts';
import { notFound, unauthorized } from '../errors.ts';
import { getProfile } from '../users/profile.ts';

export function meRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    if (!req.user) throw unauthorized();
    const profile = await getProfile(prisma, req.user.id);
    if (!profile) throw notFound('User profile not found');
    res.json(profile);
  });

  return router;
}
