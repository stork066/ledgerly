import { hasAnyRole, type ApprovalStep, type ReportStatus, type Role } from '@ledgerly/shared';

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

// Nobody decides on their own report. The manager step belongs to the submitter's direct manager;
// if the submitter has no manager, any Admin can take it. The finance step belongs to Finance.
export function decisionStepFor(viewer: Viewer, report: ReportOwnership): ApprovalStep | null {
  if (report.submitterId === viewer.id) return null;
  if (report.status === 'PENDING_MANAGER') {
    const isManager = report.submitterManagerId === viewer.id && viewer.roles.includes('Manager');
    const adminFallback = report.submitterManagerId === null && viewer.roles.includes('Admin');
    return isManager || adminFallback ? 'MANAGER' : null;
  }
  if (report.status === 'PENDING_FINANCE' && viewer.roles.includes('Finance')) return 'FINANCE';
  return null;
}

export function canReimburse(viewer: Viewer, report: ReportOwnership): boolean {
  return (
    report.status === 'APPROVED' &&
    report.submitterId !== viewer.id &&
    viewer.roles.includes('Finance')
  );
}
