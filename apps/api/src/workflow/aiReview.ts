import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AI_VERDICTS, FLAG_SEVERITIES, type AiFlag, type AiVerdict } from '@ledgerly/shared';

// The contract with the n8n review workflow. Both directions are signed with HMAC-SHA256 over
// `${timestamp}.${body}` using a shared secret from Key Vault.

export const SIGNATURE_HEADER = 'x-ledgerly-signature';
export const TIMESTAMP_HEADER = 'x-ledgerly-timestamp';
const MAX_CLOCK_SKEW_S = 5 * 60;

export function sign(secret: string, timestamp: number, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

// Rejects bad signatures and anything older than five minutes (replays).
export function verifySignature(
  secret: string,
  headers: { signature?: string; timestamp?: string },
  rawBody: Buffer,
  now: Date,
): boolean {
  const timestamp = Number(headers.timestamp);
  if (!headers.signature || !Number.isInteger(timestamp)) return false;
  if (Math.abs(now.getTime() / 1000 - timestamp) > MAX_CLOCK_SKEW_S) return false;
  const expected = Buffer.from(sign(secret, timestamp, rawBody.toString('utf8')));
  const actual = Buffer.from(headers.signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ------------------------------------------------------------------ callback from n8n

const MAX_FLAGS = 50;

const text = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\s+/g, ' ').trim().slice(0, max))
    .pipe(z.string().min(1));

// Lenient on purpose: a flag we cannot read is dropped instead of failing the whole review.
const rawFlagSchema = z.object({
  lineItemId: z.string().nullish(),
  code: z.string().nullish(),
  severity: z.string().nullish(),
  reason: text(500),
});

export const callbackSchema = z.object({
  reportId: z.uuid(),
  attempt: z.int().min(1).max(10_000),
  riskScore: z.number().refine(Number.isFinite),
  verdict: z.string(),
  summary: z.string().nullish(),
  flags: z.array(z.unknown()).max(500).default([]),
});
export type AiCallback = z.infer<typeof callbackSchema>;

export interface ClampedReview {
  riskScore: number;
  verdict: AiVerdict;
  summary: string | null;
  flags: AiFlag[];
}

function toVerdict(value: string): AiVerdict {
  const upper = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return (AI_VERDICTS as readonly string[]).includes(upper) ? (upper as AiVerdict) : 'REVIEW';
}

// Everything n8n returns is untrusted: clamp the score, map unknown verdicts to REVIEW, and keep
// only flags that point at this report's own line items.
export function clampReview(callback: AiCallback, lineItemIds: ReadonlySet<string>): ClampedReview {
  const flags: AiFlag[] = [];
  for (const raw of callback.flags) {
    const parsed = rawFlagSchema.safeParse(raw);
    if (!parsed.success) continue;
    const flag = parsed.data;
    const severity = (FLAG_SEVERITIES as readonly string[]).includes(flag.severity ?? '')
      ? (flag.severity as AiFlag['severity'])
      : 'medium';
    const code =
      (flag.code ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .slice(0, 40) || 'policy';
    flags.push({
      lineItemId: flag.lineItemId && lineItemIds.has(flag.lineItemId) ? flag.lineItemId : null,
      code,
      severity,
      reason: flag.reason,
    });
    if (flags.length === MAX_FLAGS) break;
  }

  const summary = callback.summary?.trim().slice(0, 4000) || null;
  return {
    riskScore: Math.round(Math.min(100, Math.max(0, callback.riskScore))),
    verdict: toVerdict(callback.verdict),
    summary,
    flags,
  };
}

// ------------------------------------------------------------------ request to n8n

export interface AiReviewer {
  // Resolves once n8n has accepted the request; the verdict arrives later on the callback.
  send(body: string, signal: AbortSignal): Promise<void>;
}

export function createHttpAiReviewer(
  webhookUrl: string,
  secret: string,
  now: () => Date = () => new Date(),
): AiReviewer {
  return {
    async send(body, signal) {
      const timestamp = Math.floor(now().getTime() / 1000);
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [TIMESTAMP_HEADER]: String(timestamp),
          [SIGNATURE_HEADER]: sign(secret, timestamp, body),
        },
        body,
        signal,
      });
      if (!response.ok) throw new Error(`n8n webhook answered ${response.status}`);
    },
  };
}
