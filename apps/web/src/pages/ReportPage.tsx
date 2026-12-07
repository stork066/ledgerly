import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, Paperclip, Pencil, Plus, Receipt as ReceiptIcon, Trash2 } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  EXPENSE_CATEGORY_LABELS,
  formatCents,
  formatReportNumber,
  updateReportRequestSchema,
  type LineItem,
  type Receipt,
  type ReportDetail,
} from '@ledgerly/shared';
import { Field } from '@/components/Field';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { ApiRequestError } from '@/lib/api';
import { AiReviewCard, FlagList } from '@/reports/AiReview';
import { LineItemDialog } from '@/reports/LineItemDialog';
import { ReceiptViewer } from '@/reports/ReceiptViewer';
import { useDeleteLineItem, useReport, useUpdateReport } from '@/reports/reportsApi';
import { StatusBadge } from '@/reports/StatusBadge';
import { Timeline } from '@/reports/Timeline';
import { DecisionPanel, ReimburseButton, SubmitButton } from '@/reports/WorkflowActions';
import { cn } from '@/lib/utils';
import { NotFoundPage } from '@/pages/NotFoundPage';

const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const formatDate = (isoDate: string) => dateFormat.format(new Date(`${isoDate}T00:00:00Z`));

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiRequestError ? error.message : fallback;

type DetailsInput = z.input<typeof updateReportRequestSchema>;

function EditDetailsDialog({
  report,
  open,
  onOpenChange,
}: {
  report: ReportDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useUpdateReport(report.id);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<DetailsInput>({ resolver: zodResolver(updateReportRequestSchema) });

  useEffect(() => {
    if (open) reset({ title: report.title, businessPurpose: report.businessPurpose });
  }, [open, report, reset]);

  async function onSubmit(values: DetailsInput) {
    try {
      await update.mutateAsync(values);
      toast.success('Report updated');
      onOpenChange(false);
    } catch (error) {
      toast.error(errorMessage(error, 'Could not update the report'));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit report details</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
          <Field label="Title" error={errors.title?.message} {...register('title')} />
          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-purpose">Business purpose</Label>
            <Textarea id="edit-purpose" rows={3} {...register('businessPurpose')} />
            {errors.businessPurpose && (
              <p role="alert" className="text-xs text-destructive">
                {errors.businessPurpose.message}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Saving...' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  reportId,
  item,
  onClose,
}: {
  reportId: string;
  item: LineItem | null;
  onClose: () => void;
}) {
  const remove = useDeleteLineItem(reportId);
  async function confirm() {
    if (!item) return;
    try {
      await remove.mutateAsync(item.id);
      toast.success('Expense removed');
      onClose();
    } catch (error) {
      toast.error(errorMessage(error, 'Could not remove the expense'));
    }
  }
  return (
    <Dialog open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove this expense?</DialogTitle>
          <DialogDescription>
            {item &&
              `${item.merchant}, ${formatCents(item.amountCents)}. Its receipt stays on the report.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void confirm()} disabled={remove.isPending}>
            {remove.isPending ? 'Removing...' : 'Remove'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReportPage() {
  const { reportId = '' } = useParams();
  const { data: report, isPending, error, refetch } = useReport(reportId);
  const [itemDialog, setItemDialog] = useState<{ open: boolean; item?: LineItem }>({
    open: false,
  });
  const [editingDetails, setEditingDetails] = useState(false);
  const [deleting, setDeleting] = useState<LineItem | null>(null);
  const [viewing, setViewing] = useState<Receipt | null>(null);

  if (error instanceof ApiRequestError && error.status === 404) return <NotFoundPage />;

  if (error) {
    return (
      <Alert variant="destructive" className="mx-auto max-w-xl">
        <AlertTitle>Could not load this report</AlertTitle>
        <AlertDescription className="flex flex-col items-start gap-2">
          <p>Please try again in a moment.</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (isPending) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-10 w-96" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  const canEdit = report.permissions.canEdit;
  const money = (cents: number) => formatCents(cents, report.currency);
  const flagsFor = (lineItemId: string) =>
    report.aiReview?.flags.filter((flag) => flag.lineItemId === lineItemId) ?? [];
  const lastReturn = report.approvals.findLast((approval) => approval.decision === 'RETURNED');
  const lastRejection = report.approvals.findLast((approval) => approval.decision === 'REJECTED');
  const autoApproved =
    (report.status === 'APPROVED' || report.status === 'REIMBURSED') &&
    !report.approvals.some((approval) => approval.decision === 'APPROVED');
  const columns = canEdit ? 7 : 6;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <Link
        to="/"
        className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to dashboard
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm text-muted-foreground">
              {formatReportNumber(report.reportNumber)}
            </span>
            <StatusBadge status={report.status} />
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight break-words">{report.title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">Submitted by {report.submitter.name}</p>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Total
            </p>
            <p className="text-2xl font-semibold tabular-nums">{money(report.totalCents)}</p>
          </div>
          {canEdit && <SubmitButton report={report} />}
          <ReimburseButton report={report} />
        </div>
      </div>

      {report.status === 'RETURNED' && lastReturn && (
        <Alert className="border-orange-300 bg-orange-50 text-orange-900 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-200">
          <AlertTitle>Returned by {lastReturn.approver.name}</AlertTitle>
          <AlertDescription className="whitespace-pre-wrap text-orange-900/90 dark:text-orange-200/90">
            {lastReturn.comment}
          </AlertDescription>
        </Alert>
      )}
      {report.status === 'REJECTED' && lastRejection && (
        <Alert variant="destructive">
          <AlertTitle>Rejected by {lastRejection.approver.name}</AlertTitle>
          <AlertDescription className="whitespace-pre-wrap">
            {lastRejection.comment}
          </AlertDescription>
        </Alert>
      )}

      <DecisionPanel report={report} />
      <AiReviewCard review={report.aiReview} autoApproved={autoApproved} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle>Business purpose</CardTitle>
                <CardDescription className="mt-2 whitespace-pre-wrap text-foreground">
                  {report.businessPurpose}
                </CardDescription>
              </div>
              {canEdit && (
                <Button variant="outline" size="sm" onClick={() => setEditingDetails(true)}>
                  <Pencil /> Edit
                </Button>
              )}
            </CardHeader>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4">
              <div>
                <CardTitle>Expenses</CardTitle>
                <CardDescription>
                  {report.lineItems.length === 0
                    ? 'No expenses yet.'
                    : `${report.lineItems.length} ${report.lineItems.length === 1 ? 'expense' : 'expenses'}`}
                </CardDescription>
              </div>
              {canEdit && (
                <Button onClick={() => setItemDialog({ open: true })}>
                  <Plus /> Add expense
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {report.lineItems.length === 0 ? (
                <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-12 text-center">
                  <span className="flex size-10 items-center justify-center rounded-full bg-muted">
                    <ReceiptIcon className="size-5 text-muted-foreground" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="font-medium">Add your first expense</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Upload a receipt and Ledgerly fills in the merchant, date and amount.
                    </p>
                  </div>
                  {canEdit && (
                    <Button size="sm" onClick={() => setItemDialog({ open: true })}>
                      <Plus /> Add expense
                    </Button>
                  )}
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Merchant</TableHead>
                      <TableHead className="hidden lg:table-cell">Description</TableHead>
                      <TableHead>Receipt</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      {canEdit && <TableHead className="w-20" />}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.lineItems.map((item) => {
                      const flags = flagsFor(item.id);
                      return (
                        <Fragment key={item.id}>
                          <TableRow
                            className={cn(
                              flags.length > 0 && 'border-b-0 bg-amber-50/60 dark:bg-amber-950/30',
                            )}
                          >
                            <TableCell className="whitespace-nowrap">
                              {formatDate(item.expenseDate)}
                            </TableCell>
                            <TableCell>{EXPENSE_CATEGORY_LABELS[item.category]}</TableCell>
                            <TableCell className="max-w-48 truncate font-medium">
                              {item.merchant}
                            </TableCell>
                            <TableCell className="hidden max-w-64 truncate text-muted-foreground lg:table-cell">
                              {item.description}
                            </TableCell>
                            <TableCell>
                              {item.receipt ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setViewing(item.receipt)}
                                  aria-label={`View receipt for ${item.merchant}`}
                                >
                                  <Paperclip /> View
                                </Button>
                              ) : (
                                <span className="text-xs text-muted-foreground">Missing</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {money(item.amountCents)}
                            </TableCell>
                            {canEdit && (
                              <TableCell>
                                <div className="flex justify-end gap-1">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Edit ${item.merchant}`}
                                    onClick={() => setItemDialog({ open: true, item })}
                                  >
                                    <Pencil />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Remove ${item.merchant}`}
                                    onClick={() => setDeleting(item)}
                                  >
                                    <Trash2 />
                                  </Button>
                                </div>
                              </TableCell>
                            )}
                          </TableRow>
                          {flags.length > 0 && (
                            <TableRow className="bg-amber-50/60 hover:bg-amber-50/60 dark:bg-amber-950/30">
                              <TableCell colSpan={columns} className="pt-0 whitespace-normal">
                                <FlagList flags={flags} />
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      );
                    })}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={5} className="font-medium">
                        Total
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {money(report.totalCents)}
                      </TableCell>
                      {canEdit && <TableCell />}
                    </TableRow>
                  </TableFooter>
                </Table>
              )}
            </CardContent>
          </Card>

          {report.unattachedReceipts.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Unattached receipts</CardTitle>
                <CardDescription>
                  Uploaded to this report but not linked to an expense.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {report.unattachedReceipts.map((receipt) => (
                  <Button
                    key={receipt.id}
                    variant="outline"
                    size="sm"
                    onClick={() => setViewing(receipt)}
                  >
                    <Paperclip /> {receipt.fileName}
                  </Button>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          {report.timeline.length > 0 && <Timeline events={report.timeline} />}
        </div>
      </div>

      <LineItemDialog
        reportId={report.id}
        open={itemDialog.open}
        item={itemDialog.item}
        onOpenChange={(open) => setItemDialog((state) => ({ ...state, open }))}
      />
      <EditDetailsDialog report={report} open={editingDetails} onOpenChange={setEditingDetails} />
      <DeleteDialog reportId={report.id} item={deleting} onClose={() => setDeleting(null)} />
      <ReceiptViewer reportId={report.id} receipt={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
