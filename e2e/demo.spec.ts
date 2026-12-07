import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';

// The 8-step demo script from docs/requirements.md, as the four seeded people.
// E2E_EXPECT_AI=1 / E2E_EXPECT_OCR=1 also require a real n8n verdict and OCR auto-fill
// (set them against the live site; locally both may be unavailable).

const PASSWORD = process.env.E2E_PASSWORD ?? '';
const EXPECT_AI = process.env.E2E_EXPECT_AI === '1';
const EXPECT_OCR = process.env.E2E_EXPECT_OCR === '1';
const RECEIPT = new URL('../apps/api/seed/receipts/blue-door-bistro.png', import.meta.url).pathname;

const DANA = 'dana.brooks@ledgerly.example';
const JORDAN = 'jordan.patel@ledgerly.example';
const RILEY = 'riley.morgan@ledgerly.example';
const AVERY = 'avery.chen@ledgerly.example';

const consoleErrors: string[] = [];

async function signIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(`${email}: ${m.text()}`));
  page.on('pageerror', (e) => consoleErrors.push(`${email}: ${e.message}`));
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Welcome back')).toBeVisible();
  return page;
}

async function fillIfEmpty(page: Page, label: string, value: string) {
  const input = page.getByRole('dialog').getByLabel(label, { exact: true });
  if (!(await input.inputValue())) await input.fill(value);
}

test('demo script: submit, AI review, approve, reimburse, export, admin', async ({ browser }) => {
  test.skip(!PASSWORD, 'Set E2E_PASSWORD to the demo account password');
  const title = `Chicago follow-up ${Date.now().toString(36)}`;
  let reportUrl = '';

  await test.step('1-2. Employee creates a report and adds an expense from a receipt', async () => {
    const dana = await signIn(browser, DANA);
    await dana.getByRole('link', { name: 'New report' }).first().click();
    await dana.getByLabel('Title').fill(title);
    await dana.getByLabel('Business purpose').fill('Follow-up dinner with the Acme team.');
    await dana.getByRole('button', { name: 'Create report' }).click();
    await dana.getByRole('button', { name: 'Add expense' }).first().click();

    const dialog = dana.getByRole('dialog');
    await dialog.getByLabel('Receipt file').setInputFiles(RECEIPT);
    await expect(
      dialog.getByText(/Auto-filled from the receipt|could not read it automatically/),
    ).toBeVisible({ timeout: 45_000 });
    if (EXPECT_OCR) {
      await expect(dialog.getByLabel('Merchant', { exact: true })).toHaveValue(/blue door/i);
    }
    await fillIfEmpty(dana, 'Merchant', 'Blue Door Bistro');
    await fillIfEmpty(dana, 'Date', '2026-11-30');
    await fillIfEmpty(dana, 'Amount', '63.39');
    await dialog.getByLabel('Meal').click();
    await dana.getByRole('option', { name: 'Dinner' }).click();
    await dialog.getByLabel('City', { exact: true }).fill('Chicago');
    await dialog.getByLabel('Engagement code').fill('ENG-4821');
    await dialog.getByRole('button', { name: 'Add expense' }).click();
    await expect(dana.getByText('Expense added')).toBeVisible();
    reportUrl = dana.url();

    await test.step('3. Submit and see the AI review', async () => {
      await dana.getByRole('button', { name: 'Submit for approval' }).click();
      await dana.getByRole('dialog').getByRole('button', { name: 'Submit' }).click();
      const outcome = dana
        .getByText('Risk score', { exact: true })
        .or(dana.getByText('AI review unavailable'))
        .first();
      await expect(outcome).toBeVisible({ timeout: 90_000 });
      if (EXPECT_AI) {
        await expect(dana.getByText('Risk score', { exact: true })).toBeVisible();
        await expect(dana.getByText(/dinner limit/i).first()).toBeVisible();
      }
      // A $63 dinner is over the $40 cap, so it must wait for the manager either way.
      await expect(dana.getByText('Pending Manager').first()).toBeVisible();
    });
  });

  await test.step('4-5. Manager sees the queue with AI flags and approves', async () => {
    const jordan = await signIn(browser, JORDAN);
    await jordan.getByRole('link', { name: 'Approvals' }).first().click();
    await jordan.getByRole('link', { name: title }).click();
    await expect(jordan.getByText('Your decision')).toBeVisible();
    await jordan.getByRole('button', { name: 'Approve' }).click();
    await jordan.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(jordan.getByText('Report approved')).toBeVisible();
  });

  await test.step('6-7. Finance reimburses, exports CSV, and the audit trail is complete', async () => {
    const riley = await signIn(browser, RILEY);
    await riley.getByRole('link', { name: 'Finance' }).first().click();
    await riley.getByRole('link', { name: title }).click();
    await riley.getByRole('button', { name: 'Mark reimbursed' }).click();
    await expect(riley.getByText('Marked as reimbursed').first()).toBeVisible();
    for (const text of ['Submitted the report', 'Approved at the manager step']) {
      await expect(riley.getByText(text).first()).toBeVisible();
    }
    expect(riley.url()).toBe(reportUrl);

    await riley.getByRole('link', { name: 'Finance' }).first().click();
    await riley.getByRole('combobox', { name: 'Choose a queue' }).click();
    await riley.getByRole('option', { name: 'Reimbursed' }).click();
    const [download] = await Promise.all([
      riley.waitForEvent('download'),
      riley.getByRole('button', { name: 'Export CSV' }).click(),
    ]);
    const csv = await readFile((await download.path()) ?? '', 'utf8');
    expect(csv).toContain(title);
    expect(csv).toMatch(/blue door bistro/i);
  });

  await test.step('8. Admin sees policy rules and people', async () => {
    const avery = await signIn(browser, AVERY);
    await avery.getByRole('link', { name: 'Admin' }).first().click();
    await expect(avery.getByLabel('Auto-approve up to ($)')).not.toHaveValue('');
    await expect(avery.getByRole('cell', { name: 'Dana Brooks', exact: true })).toBeVisible();
  });

  expect(consoleErrors).toEqual([]);
});
