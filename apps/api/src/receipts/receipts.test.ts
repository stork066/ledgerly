import { describe, expect, it } from 'vitest';
import { centsToInput, parseMoneyToCents } from '@ledgerly/shared';
import { canEditReport, canReadReport } from '../reports/access.ts';
import { detectReceiptType } from './fileType.ts';
import { parseReceiptResult } from './ocr.ts';

describe('detectReceiptType', () => {
  it('recognises JPEG, PNG and PDF by their first bytes', () => {
    expect(detectReceiptType(Buffer.from([0xff, 0xd8, 0xff, 0xdb]))).toBe('image/jpeg');
    expect(
      detectReceiptType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])),
    ).toBe('image/png');
    expect(detectReceiptType(Buffer.from('%PDF-1.4'))).toBe('application/pdf');
  });

  it('rejects everything else', () => {
    expect(detectReceiptType(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(detectReceiptType(Buffer.from('GIF89a'))).toBeNull();
    expect(detectReceiptType(Buffer.alloc(0))).toBeNull();
  });
});

describe('parseReceiptResult', () => {
  const body = (fields: Record<string, unknown>, confidence = 0.9) => ({
    status: 'succeeded',
    analyzeResult: { documents: [{ docType: 'receipt', confidence, fields }] },
  });

  it('maps merchant, city, date, total and tax to cents', () => {
    const result = parseReceiptResult(
      body({
        MerchantName: { valueString: 'Blue  Door\nBistro' },
        MerchantAddress: { valueAddress: { city: ' Chicago ' } },
        TransactionDate: { valueDate: '2026-11-30' },
        Total: { valueCurrency: { amount: 42.5, currencyCode: 'usd' } },
        TotalTax: { valueCurrency: { amount: 3.499 } },
      }),
    );
    expect(result?.fields).toEqual({
      merchant: 'Blue Door Bistro',
      city: 'Chicago',
      date: '2026-11-30',
      totalCents: 4250,
      taxCents: 350,
      currency: 'USD',
      confidence: 0.9,
    });
  });

  it('drops values outside what the form accepts', () => {
    const result = parseReceiptResult(
      body(
        {
          MerchantName: { valueString: 'x'.repeat(500) },
          TransactionDate: { valueDate: 'yesterday' },
          Total: { valueCurrency: { amount: -5 } },
          TotalTax: { valueCurrency: { amount: 1e12 } },
        },
        7,
      ),
    );
    expect(result?.fields).toMatchObject({
      date: null,
      totalCents: null,
      taxCents: null,
      confidence: null,
    });
    expect(result?.fields.merchant).toHaveLength(120);
  });

  it('returns null when there is no document', () => {
    expect(
      parseReceiptResult({ status: 'succeeded', analyzeResult: { documents: [] } }),
    ).toBeNull();
    expect(parseReceiptResult('garbage')).toBeNull();
  });
});

describe('report access rules', () => {
  const owner = { id: 'owner', roles: ['Employee'] as const };
  const manager = { id: 'boss', roles: ['Employee', 'Manager'] as const };
  const finance = { id: 'fin', roles: ['Finance'] as const };
  const other = { id: 'other', roles: ['Employee', 'Manager'] as const };
  const report = (status: 'DRAFT' | 'PENDING_MANAGER' | 'RETURNED') => ({
    submitterId: 'owner',
    submitterManagerId: 'boss',
    status,
  });

  it('drafts are visible only to the submitter', () => {
    expect(canReadReport(owner, report('DRAFT'))).toBe(true);
    expect(canReadReport(manager, report('DRAFT'))).toBe(false);
    expect(canReadReport(finance, report('DRAFT'))).toBe(false);
  });

  it('submitted reports are visible to the direct manager and Finance, not other managers', () => {
    expect(canReadReport(manager, report('PENDING_MANAGER'))).toBe(true);
    expect(canReadReport(finance, report('PENDING_MANAGER'))).toBe(true);
    expect(canReadReport(other, report('PENDING_MANAGER'))).toBe(false);
  });

  it('only the submitter edits, and only drafts and returned reports', () => {
    expect(canEditReport(owner, report('DRAFT'))).toBe(true);
    expect(canEditReport(owner, report('RETURNED'))).toBe(true);
    expect(canEditReport(owner, report('PENDING_MANAGER'))).toBe(false);
    expect(canEditReport(manager, report('RETURNED'))).toBe(false);
  });
});

describe('money helpers', () => {
  it('parses dollars to integer cents without floating point', () => {
    expect(parseMoneyToCents('42.5')).toBe(4250);
    expect(parseMoneyToCents('$1,234.56')).toBe(123456);
    expect(parseMoneyToCents('0.29')).toBe(29);
    expect(parseMoneyToCents('12.345')).toBeNull();
    expect(parseMoneyToCents('abc')).toBeNull();
    expect(centsToInput(123405)).toBe('1234.05');
  });
});
