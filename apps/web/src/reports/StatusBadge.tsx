import { REPORT_STATUS_LABELS, type ReportStatus } from '@ledgerly/shared';
import { cn } from '@/lib/utils';

const STYLES: Record<ReportStatus, string> = {
  DRAFT: 'bg-muted text-muted-foreground',
  SUBMITTED: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300',
  AI_REVIEW: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300',
  PENDING_MANAGER: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  PENDING_FINANCE: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  RETURNED: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300',
  REJECTED: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  APPROVED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  REIMBURSED: 'bg-emerald-600 text-white dark:bg-emerald-700',
};

export function StatusBadge({ status, className }: { status: ReportStatus; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        STYLES[status],
        className,
      )}
    >
      {REPORT_STATUS_LABELS[status]}
    </span>
  );
}
