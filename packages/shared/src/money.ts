// Money is always integer cents; these helpers convert at the edges (forms and display).

export const MAX_AMOUNT_CENTS = 10_000_000; // $100,000 per line item

// "1,234.5" -> 123450. Uses string math, never floating point. Returns null if not a valid amount.
export function parseMoneyToCents(input: string): number | null {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(input.trim().replace(/[$,\s]/g, ''));
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  return whole * 100 + fraction;
}

// 123450 -> "1234.50" (for prefilling inputs).
export function centsToInput(cents: number): string {
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

export function formatCents(cents: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
}
