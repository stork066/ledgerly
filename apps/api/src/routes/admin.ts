import { Router } from 'express';
import { z } from 'zod';
import {
  EXPENSE_CATEGORIES,
  updatePolicyRequestSchema,
  updateUserRequestSchema,
  type AdminUser,
  type Policy,
} from '@ledgerly/shared';
import type { PrismaClient } from '../db.ts';
import { HttpError, notFound, unauthorized } from '../errors.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { loadPolicy } from '../workflow/service.ts';

const userSelect = {
  id: true,
  name: true,
  email: true,
  department: true,
  roles: true,
  manager: { select: { id: true, name: true } },
} satisfies Prisma.UserSelect;

const invalid = (message: string) => new HttpError(400, 'invalid_change', message);

async function readPolicy(db: PrismaClient | Prisma.TransactionClient): Promise<Policy> {
  const settings = await loadPolicy(db);
  const rules = await db.policyRule.findMany({
    select: { category: true, perItemLimitCents: true },
  });
  const limits = Object.fromEntries(
    EXPENSE_CATEGORIES.map((category) => [category, null]),
  ) as Policy['categoryLimitsCents'];
  for (const rule of rules) limits[rule.category] = rule.perItemLimitCents;
  return { ...settings, categoryLimitsCents: limits };
}

// Mounted behind authenticate + requireRole('Admin'). Every change is written to the audit log.
export function adminRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/users', async (_req, res) => {
    const users: AdminUser[] = await prisma.user.findMany({
      orderBy: { name: 'asc' },
      take: 500,
      select: userSelect,
    });
    res.json({ users });
  });

  router.patch('/users/:userId', async (req, res) => {
    if (!req.user) throw unauthorized();
    const actor = req.user;
    const parsedId = z.uuid().safeParse(req.params.userId);
    if (!parsedId.success) throw notFound();
    const userId = parsedId.data;
    const input = updateUserRequestSchema.parse(req.body);

    const user = await prisma.$transaction(async (tx) => {
      const before = await tx.user.findUnique({ where: { id: userId }, select: userSelect });
      if (!before) throw notFound();
      if (userId === actor.id && !input.roles.includes('Admin')) {
        throw invalid('You cannot remove your own Admin role');
      }
      if (input.managerId) {
        if (input.managerId === userId) throw invalid('Someone cannot be their own manager');
        const manager = await tx.user.findUnique({
          where: { id: input.managerId },
          select: { roles: true },
        });
        if (!manager) throw invalid('That manager does not exist');
        if (!manager.roles.includes('Manager')) throw invalid('The manager needs the Manager role');
        // Walk up the chain: assigning someone below this person as their manager is a loop.
        let cursor: string | null = input.managerId;
        for (let depth = 0; cursor && depth < 50; depth += 1) {
          if (cursor === userId) throw invalid('That would create a management loop');
          const next: { managerId: string | null } | null = await tx.user.findUnique({
            where: { id: cursor },
            select: { managerId: true },
          });
          cursor = next?.managerId ?? null;
        }
      }

      const after = await tx.user.update({
        where: { id: userId },
        data: { roles: input.roles, managerId: input.managerId, department: input.department },
        select: userSelect,
      });
      await tx.auditEvent.create({
        data: {
          actorId: actor.id,
          action: 'user.updated',
          before: {
            roles: before.roles,
            managerId: before.manager?.id ?? null,
            department: before.department,
          },
          after: {
            userId,
            roles: after.roles,
            managerId: input.managerId,
            department: after.department,
          },
          correlationId: String(req.id),
        },
      });
      return after;
    });
    res.json(user);
  });

  router.get('/policy', async (_req, res) => {
    res.json(await readPolicy(prisma));
  });

  router.put('/policy', async (req, res) => {
    if (!req.user) throw unauthorized();
    const actorId = req.user.id;
    const input = updatePolicyRequestSchema.parse(req.body);

    const policy = await prisma.$transaction(async (tx) => {
      const before = await readPolicy(tx);
      await tx.policySettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          autoApproveThresholdCents: input.autoApproveThresholdCents,
          autoApproveMaxRiskScore: input.autoApproveMaxRiskScore,
          financeThresholdCents: input.financeThresholdCents,
        },
        update: {
          autoApproveThresholdCents: input.autoApproveThresholdCents,
          autoApproveMaxRiskScore: input.autoApproveMaxRiskScore,
          financeThresholdCents: input.financeThresholdCents,
        },
      });
      for (const [category, limit] of Object.entries(input.categoryLimitsCents)) {
        const cat = category as (typeof EXPENSE_CATEGORIES)[number];
        await tx.policyRule.upsert({
          where: { category: cat },
          create: { category: cat, perItemLimitCents: limit },
          update: { perItemLimitCents: limit },
        });
      }
      const after = await readPolicy(tx);
      await tx.auditEvent.create({
        data: { actorId, action: 'policy.updated', before, after, correlationId: String(req.id) },
      });
      return after;
    });
    res.json(policy);
  });

  return router;
}
