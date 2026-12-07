/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  // Build-time only: the Blob Storage origin added to the CSP for receipt upload and viewing.
  readonly VITE_RECEIPTS_ORIGIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
