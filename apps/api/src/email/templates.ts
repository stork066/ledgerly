import type { EmailMessage } from './emailSender.ts';

// These emails contain no user-supplied text on purpose: the sign-up form cannot be used to
// send attacker-written content to someone else's inbox.

function codeEmail(to: string, subject: string, intro: string, code: string): EmailMessage {
  const footer =
    'This code expires in 15 minutes and can be used once. If you did not request it, you can ignore this email; nothing will change.';

  return {
    to,
    subject,
    text: `${intro}\n\n    ${code}\n\n${footer}\n\nLedgerly`,
    html: `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;">
            <tr>
              <td style="padding:32px;">
                <p style="margin:0 0 24px;font-size:18px;font-weight:bold;">Ledgerly</p>
                <p style="margin:0 0 16px;font-size:15px;line-height:22px;">${intro}</p>
                <p style="margin:0 0 24px;padding:16px;background:#f4f4f5;border-radius:8px;text-align:center;font-size:30px;font-weight:bold;letter-spacing:8px;">${code}</p>
                <p style="margin:0;font-size:13px;line-height:20px;color:#71717a;">${footer}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  };
}

export function verificationEmail(to: string, code: string): EmailMessage {
  return codeEmail(
    to,
    'Your Ledgerly verification code',
    'Enter this code to verify your email address and finish creating your Ledgerly account:',
    code,
  );
}

export function passwordResetEmail(to: string, code: string): EmailMessage {
  return codeEmail(
    to,
    'Reset your Ledgerly password',
    'Enter this code to choose a new password for your Ledgerly account:',
    code,
  );
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Sent between colleagues about a report. The title is the only user-written text, and it is escaped.
export function reportUpdateEmail(
  to: string,
  update: { subject: string; intro: string; reportLabel: string; url: string },
): EmailMessage {
  const { subject, intro, reportLabel, url } = update;
  return {
    to,
    subject,
    text: `${intro}\n\n${reportLabel}\n\nOpen it in Ledgerly: ${url}\n\nLedgerly`,
    html: `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;">
            <tr>
              <td style="padding:32px;">
                <p style="margin:0 0 24px;font-size:18px;font-weight:bold;">Ledgerly</p>
                <p style="margin:0 0 16px;font-size:15px;line-height:22px;">${escapeHtml(intro)}</p>
                <p style="margin:0 0 24px;padding:16px;background:#f4f4f5;border-radius:8px;font-size:15px;font-weight:bold;">${escapeHtml(reportLabel)}</p>
                <a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background:#18181b;color:#ffffff;border-radius:8px;font-size:14px;text-decoration:none;">Open in Ledgerly</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  };
}
