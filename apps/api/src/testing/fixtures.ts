import { pino } from 'pino';
import type { ReportStatus, Role } from '@ledgerly/shared';
import { hashSecret, newSessionToken } from '../auth/secrets.ts';
import type { ReceiptStorage } from '../receipts/storage.ts';
import { createWorkflow, type WorkflowDeps } from '../workflow/service.ts';
import { prisma } from './testDb.ts';

let counter = 0;

// Creates a user and a session directly in the database, skipping the email sign-up flow.
export async function createUser(
  options: { roles?: Role[]; managerId?: string; name?: string } = {},
) {
  counter += 1;
  const user = await prisma.user.create({
    data: {
      email: `user${counter}@ledgerly.example`,
      name: options.name ?? `User ${counter}`,
      passwordHash: 'not-used-in-these-tests',
      roles: options.roles ?? ['Employee'],
      managerId: options.managerId,
    },
  });
  const token = newSessionToken();
  await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: hashSecret(token),
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return { ...user, token, auth: `Bearer ${token}` };
}

// In-memory stand-in for Blob Storage that records what the API asked for.
export function createMemoryStorage() {
  const blobs = new Map<string, Buffer>();
  const deleted: string[] = [];
  const storage: ReceiptStorage = {
    uploadUrl: async (blobPath, expiresAt) =>
      `https://blob.example/receipts/${blobPath}?sp=cw&se=${expiresAt.toISOString()}`,
    readUrl: async (blobPath, contentType, expiresAt) =>
      `https://blob.example/receipts/${blobPath}?sp=r&rsct=${contentType}&se=${expiresAt.toISOString()}`,
    async download(blobPath, maxBytes) {
      const bytes = blobs.get(blobPath);
      if (!bytes) return null;
      return bytes.length > maxBytes
        ? { sizeBytes: bytes.length }
        : { sizeBytes: bytes.length, bytes };
    },
    async delete(blobPath) {
      blobs.delete(blobPath);
      deleted.push(blobPath);
    },
    async upload(blobPath, bytes) {
      blobs.set(blobPath, bytes);
    },
  };
  return { storage, blobs, deleted };
}

export const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
export const PDF_BYTES = Buffer.from('%PDF-1.7\n%fake receipt\n');

// A workflow wired to the test database that records notifications instead of emailing.
export function createTestWorkflow(options: Partial<WorkflowDeps> = {}) {
  const notifications: { reportId: string; status: ReportStatus }[] = [];
  const workflow = createWorkflow({
    prisma,
    reviewer: null,
    receipts: null,
    notifier: {
      statusChanged: async (reportId, status) => {
        notifications.push({ reportId, status });
      },
    },
    logger: pino({ level: 'silent' }),
    now: () => new Date(),
    reviewTimeoutMs: 60_000,
    ...options,
  });
  return { workflow, notifications };
}
