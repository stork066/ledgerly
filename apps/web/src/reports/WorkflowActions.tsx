import { Banknote, Check, CornerUpLeft, Send, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { formatCents, type ReportDetail } from '@ledgerly/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ApiRequestError } from '@/lib/api';
import { useDecision, useReimburse, useSubmitReport } from '@/reports/reportsApi';

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiRequestError ? error.message : fallback;

export function SubmitButton({ report }: { report: ReportDetail }) {
  const [open, setOpen] = useState(false);
  const submit = useSubmitReport(report.id);
  const missingReceipts = report.lineItems.filter((item) => !item.receipt).length;

  async function confirm() {
    try {
      await submit.mutateAsync();
      toast.success('Report submitted. The AI review has started.');
      setOpen(false);
    } catch (error) {
      toast.error(errorMessage(error, 'Could not submit the report'));
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={!report.permissions.canSubmit}>
        <Send /> Submit for approval
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit this report?</DialogTitle>
            <DialogDescription>
              {report.lineItemCount} {report.lineItemCount === 1 ? 'expense' : 'expenses'},{' '}
              {formatCents(report.totalCents, report.currency)}. The AI agent reviews it first, then
              it is routed for approval. You cannot edit it unless it is returned to you.
            </DialogDescription>
          </DialogHeader>
          {missingReceipts > 0 && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              {missingReceipts} {missingReceipts === 1 ? 'expense has' : 'expenses have'} no
              receipt. Receipts are required for items over $25.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void confirm()} disabled={submit.isPending}>
              {submit.isPending ? 'Submitting...' : 'Submit'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

type Choice = 'APPROVE' | 'RETURN' | 'REJECT';

const CHOICES: Record<Choice, { title: string; verb: string; done: string; required: boolean }> = {
  APPROVE: {
    title: 'Approve this report',
    verb: 'Approve',
    done: 'Report approved',
    required: false,
  },
  RETURN: {
    title: 'Return for changes',
    verb: 'Return',
    done: 'Report returned to the submitter',
    required: true,
  },
  REJECT: { title: 'Reject this report', verb: 'Reject', done: 'Report rejected', required: true },
};

// Mounted fresh each time the dialog opens, so the comment always starts empty.
function DecisionForm({
  report,
  choice,
  onDone,
}: {
  report: ReportDetail;
  choice: Choice;
  onDone: () => void;
}) {
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const decide = useDecision(report.id);
  const meta = CHOICES[choice];

  async function send() {
    if (meta.required && !comment.trim()) {
      setError('Add a comment so the submitter knows why.');
      return;
    }
    try {
      await decide.mutateAsync({ decision: choice, comment: comment.trim() });
      toast.success(meta.done);
      onDone();
    } catch (err) {
      toast.error(errorMessage(err, 'Could not record the decision'));
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{meta.title}</DialogTitle>
        <DialogDescription>
          {report.title}, {formatCents(report.totalCents, report.currency)} from{' '}
          {report.submitter.name}.
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-2">
        <Label htmlFor="decision-comment">
          Comment {meta.required ? '(required)' : '(optional)'}
        </Label>
        <Textarea
          id="decision-comment"
          rows={4}
          maxLength={1000}
          value={comment}
          onChange={(event) => {
            setComment(event.target.value);
            setError(null);
          }}
          aria-invalid={Boolean(error)}
        />
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button
          variant={choice === 'REJECT' ? 'destructive' : 'default'}
          onClick={() => void send()}
          disabled={decide.isPending}
        >
          {decide.isPending ? 'Saving...' : meta.verb}
        </Button>
      </DialogFooter>
    </>
  );
}

export function DecisionPanel({ report }: { report: ReportDetail }) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const step = report.permissions.decisionStep;
  if (!step) return null;

  return (
    <Card className="border-primary/30">
      <CardHeader>
        <CardTitle>Your decision</CardTitle>
        <CardDescription>
          {step === 'MANAGER'
            ? 'You are the approving manager for this report. Review the AI flags and receipts below.'
            : 'This report is over the finance threshold and needs a Finance approval.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <Button onClick={() => setChoice('APPROVE')}>
          <Check /> Approve
        </Button>
        <Button variant="outline" onClick={() => setChoice('RETURN')}>
          <CornerUpLeft /> Return for changes
        </Button>
        <Button variant="outline" className="text-destructive" onClick={() => setChoice('REJECT')}>
          <X /> Reject
        </Button>
      </CardContent>
      <Dialog open={choice !== null} onOpenChange={(open) => !open && setChoice(null)}>
        <DialogContent>
          {choice && (
            <DecisionForm report={report} choice={choice} onDone={() => setChoice(null)} />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export function ReimburseButton({ report }: { report: ReportDetail }) {
  const reimburse = useReimburse(report.id);
  if (!report.permissions.canReimburse) return null;

  async function confirm() {
    try {
      await reimburse.mutateAsync();
      toast.success('Marked as reimbursed');
    } catch (error) {
      toast.error(errorMessage(error, 'Could not mark the report reimbursed'));
    }
  }

  return (
    <Button onClick={() => void confirm()} disabled={reimburse.isPending}>
      <Banknote /> {reimburse.isPending ? 'Saving...' : 'Mark reimbursed'}
    </Button>
  );
}
