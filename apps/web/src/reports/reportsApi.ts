import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  receiptSchema,
  receiptUploadResponseSchema,
  receiptUrlResponseSchema,
  reportDetailSchema,
  reportListResponseSchema,
  type CreateReportRequest,
  type DecisionRequest,
  type LineItemInput,
  type Receipt,
  type ReportDetail,
  type ReportScope,
  type UpdateReportRequest,
} from '@ledgerly/shared';
import { api } from '@/lib/api';

export const reportKeys = {
  all: ['reports'] as const,
  list: (scope: ReportScope = 'mine') => ['reports', 'list', scope] as const,
  lists: () => ['reports', 'list'] as const,
  detail: (id: string) => ['reports', 'detail', id] as const,
};

export function useReports(scope: ReportScope = 'mine', options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: reportKeys.list(scope),
    queryFn: async () =>
      (await api(`/api/reports?scope=${scope}`, { schema: reportListResponseSchema })).reports,
    enabled: options.enabled ?? true,
  });
}

// While the AI review runs, poll every 2 seconds so the verdict appears without a reload.
export function useReport(id: string) {
  return useQuery({
    queryKey: reportKeys.detail(id),
    queryFn: () => api(`/api/reports/${id}`, { schema: reportDetailSchema }),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'SUBMITTED' || status === 'AI_REVIEW' ? 2000 : false;
    },
  });
}

// Every report mutation returns the updated report: cache it and refresh the list.
function useReportMutation<TVariables>(request: (variables: TVariables) => Promise<ReportDetail>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (report) => {
      queryClient.setQueryData(reportKeys.detail(report.id), report);
      void queryClient.invalidateQueries({ queryKey: reportKeys.lists() });
    },
  });
}

export function useCreateReport() {
  return useReportMutation((body: CreateReportRequest) =>
    api('/api/reports', { method: 'POST', body, schema: reportDetailSchema }),
  );
}

export function useUpdateReport(id: string) {
  return useReportMutation((body: UpdateReportRequest) =>
    api(`/api/reports/${id}`, { method: 'PATCH', body, schema: reportDetailSchema }),
  );
}

export function useSaveLineItem(reportId: string) {
  return useReportMutation(
    ({ lineItemId, input }: { lineItemId?: string; input: LineItemInput }) =>
      lineItemId
        ? api(`/api/reports/${reportId}/line-items/${lineItemId}`, {
            method: 'PUT',
            body: input,
            schema: reportDetailSchema,
          })
        : api(`/api/reports/${reportId}/line-items`, {
            method: 'POST',
            body: input,
            schema: reportDetailSchema,
          }),
  );
}

export function useDeleteLineItem(reportId: string) {
  return useReportMutation((lineItemId: string) =>
    api(`/api/reports/${reportId}/line-items/${lineItemId}`, {
      method: 'DELETE',
      schema: reportDetailSchema,
    }),
  );
}

export function useSubmitReport(id: string) {
  return useReportMutation(() =>
    api(`/api/reports/${id}/submit`, { method: 'POST', schema: reportDetailSchema }),
  );
}

export function useDecision(id: string) {
  return useReportMutation((body: DecisionRequest) =>
    api(`/api/reports/${id}/decision`, { method: 'POST', body, schema: reportDetailSchema }),
  );
}

export function useReimburse(id: string) {
  return useReportMutation(() =>
    api(`/api/reports/${id}/reimburse`, { method: 'POST', schema: reportDetailSchema }),
  );
}

export class ReceiptUploadError extends Error {}

// 1. ask the API for a short-lived upload URL, 2. upload straight to Blob Storage,
// 3. have the API check the file and read it with OCR.
export async function uploadReceipt(reportId: string, file: File): Promise<Receipt> {
  const upload = await api(`/api/reports/${reportId}/receipts/upload-url`, {
    method: 'POST',
    body: { contentType: file.type, sizeBytes: file.size },
    schema: receiptUploadResponseSchema,
  });

  let response: Response;
  try {
    response = await fetch(upload.uploadUrl, {
      method: 'PUT',
      headers: upload.headers,
      body: file,
    });
  } catch {
    throw new ReceiptUploadError(
      'The upload was interrupted. Check your connection and try again.',
    );
  }
  if (!response.ok) throw new ReceiptUploadError('The upload failed. Please try again.');

  return api(`/api/reports/${reportId}/receipts`, {
    method: 'POST',
    body: { blobPath: upload.blobPath, fileName: file.name.slice(0, 200) || 'receipt' },
    schema: receiptSchema,
  });
}

export async function getReceiptUrl(reportId: string, receiptId: string): Promise<string> {
  const { url } = await api(`/api/reports/${reportId}/receipts/${receiptId}/url`, {
    schema: receiptUrlResponseSchema,
  });
  return url;
}
