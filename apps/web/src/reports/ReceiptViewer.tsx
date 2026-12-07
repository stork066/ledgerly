import { useQuery } from '@tanstack/react-query';
import { ExternalLink, FileText } from 'lucide-react';
import type { Receipt } from '@ledgerly/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { getReceiptUrl } from '@/reports/reportsApi';

interface ReceiptViewerProps {
  reportId: string;
  receipt: Receipt | null;
  onClose: () => void;
}

// Fetches a 5-minute read URL each time it opens; the blob itself is never public.
export function ReceiptViewer({ reportId, receipt, onClose }: ReceiptViewerProps) {
  const {
    data: url,
    isPending,
    isError,
  } = useQuery({
    queryKey: ['receipt-url', receipt?.id],
    queryFn: () => getReceiptUrl(reportId, receipt?.id ?? ''),
    enabled: Boolean(receipt),
    staleTime: 4 * 60_000,
    gcTime: 4 * 60_000,
  });

  return (
    <Dialog open={Boolean(receipt)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Receipt</DialogTitle>
          <DialogDescription className="truncate">{receipt?.fileName}</DialogDescription>
        </DialogHeader>
        {isError ? (
          <Alert variant="destructive">
            <AlertDescription>Could not load the receipt. Please try again.</AlertDescription>
          </Alert>
        ) : isPending || !url ? (
          <Skeleton className="h-96 w-full" />
        ) : receipt?.contentType === 'application/pdf' ? (
          <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed py-12">
            <FileText className="size-10 text-muted-foreground" aria-hidden="true" />
            <Button asChild>
              <a href={url} target="_blank" rel="noopener noreferrer">
                <ExternalLink /> Open PDF in a new tab
              </a>
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <img
              src={url}
              alt={`Receipt ${receipt?.fileName ?? ''}`}
              className="max-h-[70svh] w-full rounded-md border bg-muted object-contain"
            />
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="self-end text-xs text-muted-foreground underline-offset-4 hover:underline"
            >
              Open full size
            </a>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
