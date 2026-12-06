import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/middleware.ts';
import type { UserStore } from '../users/userStore.ts';

// In-memory stand-in for the Prisma-backed store so authz tests run without a database.
export function createInMemoryUserStore(): UserStore {
  const byObjectId = new Map<string, AuthUser>();

  return {
    async syncFromIdentity(identity) {
      const id = byObjectId.get(identity.entraObjectId)?.id ?? randomUUID();
      const user: AuthUser = { id, ...identity };
      byObjectId.set(identity.entraObjectId, user);
      return user;
    },

    async getProfile(userId) {
      const user = [...byObjectId.values()].find((candidate) => candidate.id === userId);
      if (!user) return null;
      const { id, name, email, roles } = user;
      return { id, name, email, roles, department: null, manager: null };
    },
  };
}
