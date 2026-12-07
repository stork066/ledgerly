import {
  BlobSASPermissions,
  BlobServiceClient,
  SASProtocol,
  type BlobClient,
  type UserDelegationKey,
} from '@azure/storage-blob';
import { DefaultAzureCredential } from '@azure/identity';

// Receipts live in a private container. Browsers never get more than a short-lived SAS URL
// for one blob; the API reads blobs itself to validate them and run OCR.
export interface ReceiptStorage {
  // Lets the holder create this one blob (write only, no read) until expiresAt.
  uploadUrl(blobPath: string, expiresAt: Date): Promise<string>;
  // Lets the holder read this one blob until expiresAt, served with our content type.
  readUrl(blobPath: string, contentType: string, expiresAt: Date): Promise<string>;
  // Returns the blob, or only its size when it is larger than maxBytes. Null when missing.
  download(
    blobPath: string,
    maxBytes: number,
  ): Promise<{ sizeBytes: number; bytes?: Buffer } | null>;
  delete(blobPath: string): Promise<void>;
  // Server-side upload; used only by the seed script.
  upload(blobPath: string, bytes: Buffer, contentType: string): Promise<void>;
}

const KEY_LIFETIME_MS = 60 * 60_000;
const KEY_REFRESH_MARGIN_MS = 10 * 60_000;

function createStorage(
  service: BlobServiceClient,
  containerName: string,
  sign: (
    blob: BlobClient,
    permissions: string,
    expiresAt: Date,
    contentType?: string,
  ) => Promise<string>,
): ReceiptStorage {
  const container = service.getContainerClient(containerName);

  return {
    uploadUrl: (blobPath, expiresAt) => sign(container.getBlobClient(blobPath), 'cw', expiresAt),
    readUrl: (blobPath, contentType, expiresAt) =>
      sign(container.getBlobClient(blobPath), 'r', expiresAt, contentType),

    async download(blobPath, maxBytes) {
      const blob = container.getBlobClient(blobPath);
      try {
        const { contentLength = 0 } = await blob.getProperties();
        if (contentLength > maxBytes) return { sizeBytes: contentLength };
        const bytes = await blob.downloadToBuffer();
        return { sizeBytes: bytes.length, bytes };
      } catch (err) {
        if ((err as { statusCode?: number }).statusCode === 404) return null;
        throw err;
      }
    },

    async delete(blobPath) {
      await container.getBlobClient(blobPath).deleteIfExists();
    },

    async upload(blobPath, bytes, contentType) {
      await container
        .getBlockBlobClient(blobPath)
        .uploadData(bytes, { blobHTTPHeaders: { blobContentType: contentType } });
    },
  };
}

// Azure: the API's managed identity signs user-delegation SAS URLs (account keys are disabled).
export function createAzureReceiptStorage(
  blobEndpoint: string,
  containerName: string,
): ReceiptStorage {
  const service = new BlobServiceClient(blobEndpoint, new DefaultAzureCredential());
  let key: Promise<UserDelegationKey> | undefined;
  let keyExpiresAt = 0;

  // One delegation key is reused for an hour instead of fetching one per SAS.
  function delegationKey(sasExpiresAt: Date): Promise<UserDelegationKey> {
    if (!key || keyExpiresAt - KEY_REFRESH_MARGIN_MS < sasExpiresAt.getTime()) {
      const startsOn = new Date(Date.now() - 5 * 60_000);
      keyExpiresAt = Date.now() + KEY_LIFETIME_MS;
      key = service.getUserDelegationKey(startsOn, new Date(keyExpiresAt));
      key.catch(() => {
        key = undefined;
      });
    }
    return key;
  }

  return createStorage(service, containerName, async (blob, permissions, expiresOn, contentType) =>
    blob.generateUserDelegationSasUrl(
      {
        permissions: BlobSASPermissions.parse(permissions),
        expiresOn,
        protocol: SASProtocol.Https,
        contentType,
        contentDisposition: contentType ? 'inline' : undefined,
      },
      await delegationKey(expiresOn),
    ),
  );
}

// Local development: Azurite with its well-known development account.
export async function createAzuriteReceiptStorage(
  containerName: string,
  webOrigins: string[],
): Promise<ReceiptStorage> {
  const service = BlobServiceClient.fromConnectionString('UseDevelopmentStorage=true');
  await service.getContainerClient(containerName).createIfNotExists();
  // Same CORS rule infra/main.bicep sets on the real account.
  await service.setProperties({
    cors: [
      {
        allowedOrigins: webOrigins.join(','),
        allowedMethods: 'GET,PUT',
        allowedHeaders: 'content-type,x-ms-blob-type,x-ms-version',
        exposedHeaders: 'etag',
        maxAgeInSeconds: 600,
      },
    ],
  });

  return createStorage(service, containerName, (blob, permissions, expiresOn, contentType) =>
    blob.generateSasUrl({
      permissions: BlobSASPermissions.parse(permissions),
      expiresOn,
      contentType,
      contentDisposition: contentType ? 'inline' : undefined,
    }),
  );
}
