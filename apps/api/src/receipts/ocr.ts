import { DefaultAzureCredential } from '@azure/identity';
import { z } from 'zod';
import { MAX_AMOUNT_CENTS, type OcrFields } from '@ledgerly/shared';

export interface OcrResult {
  fields: OcrFields;
  // The extracted document as Document Intelligence returned it, kept for the audit trail.
  raw: unknown;
}

export interface ReceiptOcr {
  analyze(bytes: Buffer, signal: AbortSignal): Promise<OcrResult>;
}

const API_VERSION = '2024-11-30';

// Only the parts we read. Everything else in the response is ignored.
const currencyField = z.object({
  valueCurrency: z.object({ amount: z.number(), currencyCode: z.string().optional() }).optional(),
});
const analyzeResultSchema = z.object({
  status: z.enum(['notStarted', 'running', 'succeeded', 'failed', 'canceled']),
  analyzeResult: z
    .object({
      documents: z
        .array(
          z.object({
            confidence: z.number().optional(),
            fields: z
              .object({
                MerchantName: z
                  .object({ valueString: z.string().optional(), content: z.string().optional() })
                  .optional(),
                TransactionDate: z.object({ valueDate: z.string().optional() }).optional(),
                MerchantAddress: z
                  .object({ valueAddress: z.object({ city: z.string().optional() }).optional() })
                  .optional(),
                Total: currencyField.optional(),
                TotalTax: currencyField.optional(),
              })
              .loose()
              .default({}),
          }),
        )
        .default([]),
    })
    .optional(),
});

function toCents(amount: number | undefined): number | null {
  if (amount === undefined || !Number.isFinite(amount)) return null;
  const cents = Math.round(amount * 100);
  return cents > 0 && cents <= MAX_AMOUNT_CENTS ? cents : null;
}

// Receipt text is untrusted: everything is clamped to the shapes our form accepts.
export function parseReceiptResult(body: unknown): OcrResult | null {
  const parsed = analyzeResultSchema.safeParse(body);
  const document = parsed.success ? parsed.data.analyzeResult?.documents[0] : undefined;
  if (!document) return null;

  const { MerchantName, MerchantAddress, TransactionDate, Total, TotalTax } = document.fields;
  const merchant = (MerchantName?.valueString ?? MerchantName?.content ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const city = (MerchantAddress?.valueAddress?.city ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const date = TransactionDate?.valueDate ?? '';
  const currency = Total?.valueCurrency?.currencyCode?.toUpperCase() ?? '';
  const confidence = document.confidence;

  return {
    fields: {
      merchant: merchant || null,
      city: city || null,
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) ? date : null,
      totalCents: toCents(Total?.valueCurrency?.amount),
      taxCents: toCents(TotalTax?.valueCurrency?.amount),
      currency: /^[A-Z]{3}$/.test(currency) ? currency : null,
      confidence:
        confidence !== undefined && confidence >= 0 && confidence <= 1 ? confidence : null,
    },
    raw: document,
  };
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    });
  });

// Azure AI Document Intelligence prebuilt-receipt, authenticated with the API's managed identity.
export function createDocumentIntelligenceOcr(endpoint: string): ReceiptOcr {
  const credential = new DefaultAzureCredential();
  const base = endpoint.replace(/\/$/, '');

  return {
    async analyze(bytes, signal) {
      const token = await credential.getToken('https://cognitiveservices.azure.com/.default');
      const headers = { Authorization: `Bearer ${token.token}` };

      const start = await fetch(
        `${base}/documentintelligence/documentModels/prebuilt-receipt:analyze?api-version=${API_VERSION}`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ base64Source: bytes.toString('base64') }),
          signal,
        },
      );
      const operation = start.headers.get('operation-location');
      if (start.status !== 202 || !operation?.startsWith(`${base}/`)) {
        throw new Error(`Document Intelligence returned ${start.status}`);
      }

      // Analysis is asynchronous: poll until it finishes or the caller's signal aborts.
      for (;;) {
        await sleep(1000, signal);
        const poll = await fetch(operation, { headers, signal });
        if (!poll.ok) throw new Error(`Document Intelligence poll returned ${poll.status}`);
        const body: unknown = await poll.json();
        const status = analyzeResultSchema.shape.status.safeParse(
          (body as { status?: unknown } | null)?.status,
        );
        if (!status.success || status.data === 'failed' || status.data === 'canceled') {
          throw new Error('Document Intelligence analysis failed');
        }
        if (status.data === 'succeeded') {
          const result = parseReceiptResult(body);
          if (!result) throw new Error('Document Intelligence found no receipt');
          return result;
        }
      }
    },
  };
}
