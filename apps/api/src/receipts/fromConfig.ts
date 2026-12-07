import type { Logger } from 'pino';
import { config } from '../config.ts';
import {
  createAzureReceiptStorage,
  createAzuriteReceiptStorage,
  type ReceiptStorage,
} from './storage.ts';

// Azure Blob with the managed identity when configured; Azurite in development; otherwise none.
export async function receiptStorageFromConfig(logger: Logger): Promise<ReceiptStorage | null> {
  if (config.STORAGE_BLOB_ENDPOINT) {
    return createAzureReceiptStorage(config.STORAGE_BLOB_ENDPOINT, config.RECEIPTS_CONTAINER);
  }
  if (config.NODE_ENV !== 'development') return null;
  try {
    return await createAzuriteReceiptStorage(config.RECEIPTS_CONTAINER, config.WEB_ORIGINS);
  } catch (err) {
    logger.warn({ err }, 'Azurite is not reachable (npm run db:up); receipt upload is disabled');
    return null;
  }
}
