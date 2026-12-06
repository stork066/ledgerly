import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

// 256 bits from the OS random source: unguessable, so no signature is needed.
export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function newEmailCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

// Session tokens and email codes are stored only as SHA-256 hashes, so a database leak
// does not hand out working credentials.
export function hashSecret(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function hashesEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
