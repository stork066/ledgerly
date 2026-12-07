import 'dotenv/config';
import { z } from 'zod';
import { emailSchema } from '@ledgerly/shared';

// Treats an empty value (KEY= in a .env file) the same as an unset one.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(8080),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.string().min(1),
    WEB_ORIGINS: z
      .string()
      .min(1)
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    // Azure Communication Services endpoint and sender for verification emails.
    // When unset (local development) emails are written to the API log instead.
    ACS_ENDPOINT: optional(z.url()),
    EMAIL_SENDER_ADDRESS: optional(z.string().min(3)),
    // The account that registers with this email becomes the first Admin.
    BOOTSTRAP_ADMIN_EMAIL: optional(emailSchema),
    // Receipt blob storage. In Azure: the account's blob endpoint, used with the managed identity.
    // Unset in development: Azurite from docker-compose. Unset in production: uploads are disabled.
    STORAGE_BLOB_ENDPOINT: optional(z.url()),
    RECEIPTS_CONTAINER: z.string().min(3).default('receipts'),
    // Azure AI Document Intelligence endpoint for receipt OCR. Unset: no auto-fill.
    DOCUMENT_INTELLIGENCE_ENDPOINT: optional(z.url()),
    // n8n review workflow. Unset: submissions skip the AI and go to the manager as "AI unavailable".
    AI_REVIEW_WEBHOOK_URL: optional(z.url()),
    // Shared HMAC-SHA256 secret for both directions (Key Vault secret ai-webhook-secret).
    AI_WEBHOOK_SECRET: optional(z.string().min(32)),
    AI_REVIEW_TIMEOUT_MS: z.coerce.number().int().min(5_000).default(60_000),
    GIT_SHA: z.string().default('dev'),
  })
  .refine(
    (env) => env.NODE_ENV !== 'production' || (env.ACS_ENDPOINT && env.EMAIL_SENDER_ADDRESS),
    { message: 'ACS_ENDPOINT and EMAIL_SENDER_ADDRESS are required in production' },
  );

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
  process.exit(1);
}

export const config = parsed.data;
