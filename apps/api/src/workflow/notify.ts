import type { Logger } from 'pino';
import { formatReportNumber, type ReportStatus } from '@ledgerly/shared';
import type { PrismaClient } from '../db.ts';
import type { EmailSender } from '../email/emailSender.ts';
import { reportUpdateEmail } from '../email/templates.ts';

export interface Notifier {
  // Never throws: a failed email is logged and the workflow carries on.
  statusChanged(reportId: string, status: ReportStatus): Promise<void>;
}

const SUBMITTER_MESSAGES: Partial<Record<ReportStatus, { subject: string; intro: string }>> = {
  APPROVED: {
    subject: 'Your expense report was approved',
    intro: 'Your expense report was approved and is with Finance for reimbursement.',
  },
  RETURNED: {
    subject: 'Your expense report needs changes',
    intro:
      'Your expense report was returned to you. Open it to see the comment, fix it, and resubmit.',
  },
  REJECTED: {
    subject: 'Your expense report was rejected',
    intro: 'Your expense report was rejected. Open it to see the reason.',
  },
  REIMBURSED: {
    subject: 'Your expense report was reimbursed',
    intro: 'Finance marked your expense report as reimbursed.',
  },
};

// Demo accounts use the reserved .example domain; sending there would only bounce.
const deliverable = (address: string) => !address.toLowerCase().endsWith('.example');

export function createEmailNotifier(deps: {
  prisma: PrismaClient;
  email: EmailSender;
  webOrigin: string;
  logger: Logger;
}): Notifier {
  const { prisma, email, webOrigin, logger } = deps;

  return {
    async statusChanged(reportId, status) {
      try {
        const report = await prisma.expenseReport.findUnique({
          where: { id: reportId },
          select: {
            reportNumber: true,
            title: true,
            submitter: {
              select: {
                name: true,
                email: true,
                manager: { select: { email: true, roles: true } },
              },
            },
          },
        });
        if (!report) return;
        const reportLabel = `${formatReportNumber(report.reportNumber)}: ${report.title}`;
        const url = `${webOrigin}/reports/${reportId}`;

        if (status === 'PENDING_MANAGER') {
          const manager = report.submitter.manager;
          if (!manager?.roles.includes('Manager') || !deliverable(manager.email)) return;
          await email.send(
            reportUpdateEmail(manager.email, {
              subject: `Expense report from ${report.submitter.name} needs your approval`,
              intro: `${report.submitter.name} submitted an expense report. It is waiting for your decision.`,
              reportLabel,
              url,
            }),
          );
          return;
        }

        const message = SUBMITTER_MESSAGES[status];
        if (message && deliverable(report.submitter.email)) {
          await email.send(
            reportUpdateEmail(report.submitter.email, { ...message, reportLabel, url }),
          );
        }
      } catch (err) {
        logger.warn({ err, reportId, status }, 'status notification email failed');
      }
    },
  };
}
