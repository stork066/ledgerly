import type { MeResponse } from '@ledgerly/shared';
import type { AuthUser } from '../auth/middleware.ts';
import type { VerifiedIdentity } from '../auth/tokenVerifier.ts';
import type { PrismaClient } from '../db.ts';

export interface UserStore {
  // Finds the user for a verified token, creating or refreshing the row (name, email, roles) as needed.
  syncFromIdentity(identity: VerifiedIdentity): Promise<AuthUser>;
  getProfile(userId: string): Promise<MeResponse | null>;
}

export function createPrismaUserStore(prisma: PrismaClient): UserStore {
  return {
    async syncFromIdentity(identity) {
      const { entraObjectId, name, email, roles } = identity;
      const existing = await prisma.user.findUnique({ where: { entraObjectId } });

      const unchanged =
        existing &&
        existing.name === name &&
        existing.email === email &&
        existing.roles.length === roles.length &&
        roles.every((role) => existing.roles.includes(role));

      const user = unchanged
        ? existing
        : await prisma.user.upsert({
            where: { entraObjectId },
            create: { entraObjectId, name, email, roles },
            update: { name, email, roles },
          });

      return { id: user.id, entraObjectId, name: user.name, email: user.email, roles };
    },

    async getProfile(userId) {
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
    },
  };
}
