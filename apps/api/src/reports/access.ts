import { hasAnyRole, type ReportStatus, type Role } from '@ledgerly/shared';

export interface Viewer {
  id: string;
  roles: readonly Role[];
}

export interface ReportOwnership {
  submitterId: string;
  submitterManagerId: string | null;
  status: ReportStatus;
}

// Only the submitter changes a report, and only before it is submitted or after it is returned.
export const EDITABLE_STATUSES: readonly ReportStatus[] = ['DRAFT', 'RETURNED'];

// Who may see a report. Drafts are private to their submitter.
export function canReadReport(viewer: Viewer, report: ReportOwnership): boolean {
  if (report.submitterId === viewer.id) return true;
  if (report.status === 'DRAFT') return false;
  if (hasAnyRole(viewer.roles, ['Finance', 'Admin'])) return true;
  return report.submitterManagerId === viewer.id && viewer.roles.includes('Manager');
}

export function canEditReport(viewer: Viewer, report: ReportOwnership): boolean {
  return report.submitterId === viewer.id && EDITABLE_STATUSES.includes(report.status);
}
