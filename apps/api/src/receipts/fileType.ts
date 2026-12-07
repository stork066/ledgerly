import type { ReceiptContentType } from '@ledgerly/shared';

const SIGNATURES: [ReceiptContentType, number[]][] = [
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  ['application/pdf', [0x25, 0x50, 0x44, 0x46, 0x2d]], // %PDF-
];

// The real file type from its first bytes. The browser's claimed type is never trusted,
// so a renamed HTML or script file cannot be stored and later served as a "receipt".
export function detectReceiptType(bytes: Buffer): ReceiptContentType | null {
  for (const [type, signature] of SIGNATURES) {
    if (signature.every((byte, i) => bytes[i] === byte)) return type;
  }
  return null;
}
