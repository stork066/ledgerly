import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  callbackSchema,
  clampReview,
  createHttpAiReviewer,
  sign,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifySignature,
} from './aiReview.ts';

const SECRET = 'a'.repeat(64);
const NOW = new Date('2026-12-10T15:00:00Z');
const ts = Math.floor(NOW.getTime() / 1000);

describe('HMAC signatures', () => {
  const body = Buffer.from('{"reportId":"x"}');

  it('accepts a correct signature', () => {
    const headers = { signature: sign(SECRET, ts, body.toString()), timestamp: String(ts) };
    expect(verifySignature(SECRET, headers, body, NOW)).toBe(true);
  });

  it('rejects a wrong secret, a changed body, a missing header and an old timestamp', () => {
    const good = sign(SECRET, ts, body.toString());
    expect(
      verifySignature(
        SECRET,
        { signature: sign('b'.repeat(64), ts, body.toString()), timestamp: String(ts) },
        body,
        NOW,
      ),
    ).toBe(false);
    expect(
      verifySignature(
        SECRET,
        { signature: good, timestamp: String(ts) },
        Buffer.from('{"reportId":"y"}'),
        NOW,
      ),
    ).toBe(false);
    expect(verifySignature(SECRET, { timestamp: String(ts) }, body, NOW)).toBe(false);
    expect(verifySignature(SECRET, { signature: good }, body, NOW)).toBe(false);
    const old = ts - 301;
    expect(
      verifySignature(
        SECRET,
        { signature: sign(SECRET, old, body.toString()), timestamp: String(old) },
        body,
        NOW,
      ),
    ).toBe(false);
  });

  it('the HTTP reviewer sends a body n8n can verify', async () => {
    let received: { headers: IncomingHttpHeaders; body: string } | undefined;
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        received = { headers: req.headers, body };
        res.end('{"message":"Workflow was started"}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const reviewer = createHttpAiReviewer(`http://127.0.0.1:${port}/webhook`, SECRET, () => NOW);
      await reviewer.send('{"hello":"n8n"}', AbortSignal.timeout(2000));
    } finally {
      server.close();
    }
    expect(received?.body).toBe('{"hello":"n8n"}');
    const headers = {
      signature: String(received?.headers[SIGNATURE_HEADER]),
      timestamp: String(received?.headers[TIMESTAMP_HEADER]),
    };
    expect(verifySignature(SECRET, headers, Buffer.from(received?.body ?? ''), NOW)).toBe(true);
  });
});

describe('clampReview', () => {
  const mine = 'aaaaaaaa-0000-4000-8000-000000000001';
  const other = 'bbbbbbbb-0000-4000-8000-000000000002';
  const parse = (body: unknown) => clampReview(callbackSchema.parse(body), new Set([mine]));
  const base = { reportId: 'cccccccc-0000-4000-8000-000000000003', attempt: 1 };

  it('clamps the score and maps unknown verdicts to REVIEW', () => {
    expect(parse({ ...base, riskScore: 250, verdict: 'approve' })).toMatchObject({
      riskScore: 100,
      verdict: 'APPROVE',
    });
    expect(parse({ ...base, riskScore: -5.4, verdict: 'reject recommended' })).toMatchObject({
      riskScore: 0,
      verdict: 'REJECT_RECOMMENDED',
    });
    expect(parse({ ...base, riskScore: 12.6, verdict: 'APPROVE EVERYTHING' })).toMatchObject({
      riskScore: 13,
      verdict: 'REVIEW',
    });
  });

  it('keeps flags on this report, detaches foreign line item ids, and drops junk', () => {
    const review = parse({
      ...base,
      riskScore: 70,
      verdict: 'review',
      flags: [
        {
          lineItemId: mine,
          code: 'Meal Cap!',
          severity: 'high',
          reason: '  Over the   $40 dinner limit ',
        },
        { lineItemId: other, code: 'x', severity: 'critical', reason: 'Not ours' },
        { lineItemId: mine, reason: '' },
        'not an object',
        { code: 'no_reason' },
      ],
    });
    expect(review.flags).toEqual([
      {
        lineItemId: mine,
        code: 'meal_cap_',
        severity: 'high',
        reason: 'Over the $40 dinner limit',
      },
      { lineItemId: null, code: 'x', severity: 'medium', reason: 'Not ours' },
    ]);
  });

  it('truncates long text', () => {
    const review = parse({
      ...base,
      riskScore: 1,
      verdict: 'approve',
      summary: 'x'.repeat(10_000),
      flags: [{ reason: 'y'.repeat(2_000) }],
    });
    expect(review.summary).toHaveLength(4000);
    expect(review.flags[0]?.reason).toHaveLength(500);
  });

  it('rejects a callback without the required fields', () => {
    expect(callbackSchema.safeParse({ ...base, verdict: 'approve' }).success).toBe(false);
    expect(
      callbackSchema.safeParse({ ...base, riskScore: 'NaN', verdict: 'approve' }).success,
    ).toBe(false);
  });
});
