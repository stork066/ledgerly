import type { ReportStatus } from '@ledgerly/shared';
import type { Prisma } from '../generated/prisma/client.ts';
import type { ReportOwnership } from './access.ts';

export interface LockedReport extends ReportOwnership {
  totalCents: number;
}

// Locks the report row until the transaction ends, so edits, submit, the AI callback and
// approvals on the same report run one at a time.
export async function lockReport(
  tx: Prisma.TransactionClient,
  reportId: string,
): Promise<LockedReport | null> {
  const rows = await tx.$queryRaw<
    { status: ReportStatus; submitterId: string; managerId: string | null; totalCents: number }[]
  >`
    SELECT r."status"::text AS "status", r."submitterId"::text AS "submitterId",
           u."managerId"::text AS "managerId", r."totalCents"
    FROM "ExpenseReport" r JOIN "User" u ON u."id" = r."submitterId"
    WHERE r."id" = ${reportId}::uuid
    FOR UPDATE OF r`;
  const row = rows[0];
  if (!row) return null;
  return {
    status: row.status,
    submitterId: row.submitterId,
    submitterManagerId: row.managerId,
    totalCents: row.totalCents,
  };
}
