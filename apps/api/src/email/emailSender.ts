import { EmailClient } from '@azure/communication-email';
import { DefaultAzureCredential } from '@azure/identity';
import type { Logger } from 'pino';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

// Production: Azure Communication Services, authenticated with the API's managed identity.
export function createAcsEmailSender(endpoint: string, senderAddress: string): EmailSender {
  const client = new EmailClient(endpoint, new DefaultAzureCredential());

  return {
    async send({ to, subject, text, html }) {
      // Resolves once Azure has accepted the message; delivery continues in the background.
      await client.beginSend({
        senderAddress,
        recipients: { to: [{ address: to }] },
        content: { subject, plainText: text, html },
      });
    },
  };
}

// Local development only: prints the email (including the code) to the API log.
export function createConsoleEmailSender(logger: Logger): EmailSender {
  return {
    async send({ to, subject, text }) {
      logger.info({ to, subject }, `email not sent (no ACS_ENDPOINT configured):\n${text}`);
    },
  };
}
