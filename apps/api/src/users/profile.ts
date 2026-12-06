import type { MeResponse } from '@ledgerly/shared';
import type { PrismaClient } from '../db.ts';

export function getProfile(prisma: PrismaClient, userId: string): Promise<MeResponse | null> {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      department: true,
      roles: true,
      manager: { select: { id: true, name: true } },
    },
  });
}
